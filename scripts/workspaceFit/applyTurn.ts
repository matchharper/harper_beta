/**
 * Presses "Harper와 지원하기" again on a real account, as it stood just before an earlier press, in the frozen
 * environment (env.ts): the production chat turn with the button's event, nothing written to the account.
 * For career-background-apply-and-resume-tailoring-design-ko.md 10: does Harper ask first, prepare here or hand it
 * to the background, and what goes on the form.
 *
 *   node --env-file=.env.local --import tsx scripts/workspaceFit/applyTurn.ts --label a01 --message-id 548946 \
 *     [--model claude-sonnet-5-5-low] [--runs 1] [--text "<what the button now sends, before the mention>"] \
 *     [--delegated "<task>"]   (run as the background run that was handed this task, with the application skill)
 *     [--company "<company workspace id>=<name>"]   (the press is on that company's card instead: its mention and the
 *                                                   button flag replace the message's own)
 *   (TSX_TSCONFIG_PATH=scripts/tsconfig.json)
 *
 * Reads run as they would. upsert_document and message run too: their writes are held, and later reads of the same
 * run see the rows they made (env.ts), so a resume item is checked against the resume made for it. Other writes
 * (delegate, browser, sends) answer "Saved.". Runs go to docs/evaluation/career-workspace-fit/runs/<label>/ (git-ignored).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { installEnvironment, newRecord, runScope, TASK_DIR, type Config } from "./env";

const option = (name: string, fallback = "") => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const label = option("--label");
if (!/^[\w.-]+$/.test(label)) throw new Error("--label <name> is needed");
const runs = Number(option("--runs", "1"));
const model = option("--model", "claude-sonnet-5-5-low");
const messageId = Number(option("--message-id"));
if (!messageId) throw new Error("--message-id <the earlier button message> is needed");
const text = option("--text");
const delegatedTask = option("--delegated");

const RUN_TOOLS = new Set(["read", "search", "web_search", "open_url", "get_role_context", "read_companies", "upsert_document", "message"]);
const quiet = { log: console.log, error: console.error };

async function one(index: number, admin: any, previewCareerChatTurn: any, buildDelegatedTaskEvent: any, config: Config) {
  const record = newRecord();
  const tools: Array<{ name: string; input: unknown; output: string; held: boolean; startMs: number; endMs: number }> = [];
  let answer = "";
  let error = "";
  const started = Date.now();
  const source = {
    id: config.sourceMessage.id, conversation_id: config.conversationId, user_id: config.userId, role: "user",
    message_type: config.sourceMessage.message_type, content: config.sourceMessage.content, thinking_logs: [], is_mobile: false,
    created_at: config.sourceMessage.created_at, payload: config.sourceMessage.payload,
  };
  const workId = delegatedTask ? randomUUID() : undefined;
  const harper = delegatedTask ? {
    skillExtras: ["application"],
    event: buildDelegatedTaskEvent({
      work: { id: workId, user_id: config.userId, conversation_id: config.conversationId, kind: "delegated_work", status: "running", revision: 1,
        request: { instruction: delegatedTask, execution_route: "independent", skills: ["application"] }, result: {},
        created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      sourceMessages: [{ id: source.id, text: source.content }],
      timeZone: "Asia/Seoul",
    }),
  } : undefined;
  await runScope.run(record, async () => {
    try {
      await previewCareerChatTurn({
        admin, userId: config.userId, conversationId: config.conversationId, userMessage: null,
        existingSourceMessage: source, agentReplyId: `apply-turn:${label}:${index}`, timeZone: "Asia/Seoul",
        textChatModel: model, usageLabel: "eval/apply-turn", skipConversationWrites: true,
        ...(harper ? { harper, workId } : {}),
        scheduleAfter: () => {}, abortSignal: AbortSignal.timeout(900_000), deadlineAt: Date.now() + 880_000,
        onTextDelta: () => {},
      }, {
        executeTool: async ({ name, input, executeRead }: any) => {
          const startMs = Date.now() - started;
          const held = !RUN_TOOLS.has(name);
          let result: any;
          try {
            result = held ? { ok: true, modelOutput: "Saved." } : await executeRead();
          } catch (caught) {
            // The model reads a tool's error as the tool result; keep it for the record and pass it on.
            tools.push({ name, input, output: `ERROR ${caught instanceof Error ? caught.message : String(caught)}`, held, startMs, endMs: Date.now() - started });
            throw caught;
          }
          const output = typeof result?.modelOutput === "string" ? result.modelOutput : JSON.stringify(result);
          tools.push({ name, input, output, held, startMs, endMs: Date.now() - started });
          return result;
        },
        onComplete: (completed: string) => { answer = completed; },
        onModelTurn: () => {},
      });
    } catch (caught) {
      error = caught instanceof Error ? `${caught.message}\n${caught.stack}` : String(caught);
    }
  });
  const seconds = (Date.now() - started) / 1000;
  const calls = record.modelCalls.filter(call => call.url.endsWith("/responses") || call.url.endsWith("/messages"));
  const dir = `${TASK_DIR}/runs/${label}`;
  writeFileSync(`${dir}/run-${index}.json`, JSON.stringify({
    label, model, seconds, error, answer, tools, modelSteps: calls.map(call => call.ms),
    modelCalls: record.modelCalls, heldWrites: record.heldWrites, refused: record.refused,
  }, null, 2), { mode: 0o600 });
  const timeline = tools.map(tool => `${(tool.startMs / 1000).toFixed(1)}s ${tool.name}${tool.held ? "*" : ""} (${((tool.endMs - tool.startMs) / 1000).toFixed(1)}s)`);
  quiet.log(`\n===== ${label} run ${index} · ${model} · ${seconds.toFixed(1)}s · model steps ${calls.length} · tools ${tools.length}`
    + `\n${timeline.join("\n")}\n\n${(answer || error).slice(0, 3000)}`);
}

async function main() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const found = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/talent_messages?id=eq.${messageId}`
    + "&select=id,user_id,conversation_id,created_at,content,message_type,payload", { headers: { apikey: key, authorization: `Bearer ${key}` } });
  const message = (await found.json())?.[0];
  if (!message) throw new Error(`message ${messageId} not found`);
  const cutoff = new Date(new Date(message.created_at).getTime() - 1000).toISOString();
  // The button's sentence as it is sent now; the opportunity mention after it stays.
  let content = text ? String(message.content).replace(/^[^\n]*/, text) : message.content;
  let payload = { ...(message.payload ?? {}), careerTextChatModel: model, careerTextChatModelPicked: true };
  const company = option("--company");
  if (company) {
    const [roleId, label] = [company.slice(0, company.indexOf("=")), company.slice(company.indexOf("=") + 1)];
    const mention = encodeURIComponent(JSON.stringify([{ label, roleId, targetKind: "company" }]));
    content = `${String(content).split("\n")[0]}\n\n[[HARPER_OPPORTUNITY_MENTIONS_V1:${mention}]]`;
    payload = { ...payload, careerInputAction: { ...(payload.careerInputAction ?? {}), applyRequest: true } };
  }
  const config = {
    userId: message.user_id, conversationId: message.conversation_id, roleId: "", companyWorkspaceId: "", recommendationId: "",
    recommendationMessageId: 0, cutoff, recommendationBaseline: {}, previousTurnRecord: null, questionTurnReplyIds: [],
    sourceMessage: {
      id: message.id, created_at: message.created_at, content, message_type: message.message_type,
      payload,
    },
  } as Config;
  installEnvironment(config, { cutoff });
  mkdirSync(`${TASK_DIR}/runs/${label}`, { recursive: true });
  if (!process.argv.includes("--verbose")) console.log = console.info = console.warn = console.error = () => {};
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { previewCareerChatTurn } = await import("@/lib/career/chatTurn");
  const { buildDelegatedTaskEvent } = await import("@/lib/career/events/builders");
  const admin = getTalentSupabaseAdmin();
  await Promise.all(Array.from({ length: runs }, (_, i) => one(i + 1, admin, previewCareerChatTurn, buildDelegatedTaskEvent, config)));
}

main().then(() => process.exit(0), error => { quiet.error(error); process.exit(1); });
