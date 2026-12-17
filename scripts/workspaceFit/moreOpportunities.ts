/**
 * Presses "기회 더 찾아줘" again on a real account, as it stood just before an earlier press, in the frozen
 * environment (env.ts): the production chat turn with the button's event, nothing written to the account.
 * For docs/career-recommendation-fast-flow-ko.md: how many model steps and seconds a request takes per pace.
 *
 *   node --env-file=.env.local --import tsx scripts/workspaceFit/moreOpportunities.ts --label f01 \
 *     --message-id 537830 --matching <goal's matching id> [--pace fast|balanced|thorough] [--runs 2] [--model gpt-6.1-terra-medium]
 *   (TSX_TSCONFIG_PATH=scripts/tsconfig.json)
 *
 * The button's material (the goal's options not yet recommended, recent recommendations) goes in as the production
 * turn puts it (agentTurnRuntime's readSearchCandidates); the preview path would otherwise leave it out.
 * Publishing and other writes answer "Saved." at once, so their own time (1–9 s for a publish) is not counted.
 * Runs go to docs/evaluation/career-workspace-fit/runs/<label>/ (git-ignored).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { installEnvironment, newRecord, runScope, TASK_DIR, type Config } from "./env";

const option = (name: string, fallback = "") => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const label = option("--label");
if (!/^[\w.-]+$/.test(label)) throw new Error("--label <name> is needed");
const runs = Number(option("--runs", "2"));
const model = option("--model", "gpt-6.1-terra-medium");
const pace = option("--pace", "fast");
const messageId = Number(option("--message-id"));
if (!messageId) throw new Error("--message-id <the earlier button message> is needed");

/** Tools that only read run as they would (search too: its writes are held); the others answer "Saved.". */
const RUN_TOOLS = new Set(["read", "search", "web_search", "open_url", "get_role_context", "search_opportunities", "read_companies"]);
const quiet = { log: console.log, error: console.error };

async function one(index: number, admin: any, previewCareerChatTurn: any, config: Config, workBundle: string[]) {
  const record = newRecord();
  const tools: Array<{ name: string; input: unknown; output: string; held: boolean; startMs: number; endMs: number }> = [];
  let answer = "";
  let error = "";
  const started = Date.now();
  // When the person would first see words of the reply, and when the last of them arrived (streamed text).
  const shown = { firstMs: 0, lastMs: 0, text: "" };
  const source = {
    id: config.sourceMessage.id, conversation_id: config.conversationId, user_id: config.userId, role: "user",
    message_type: config.sourceMessage.message_type, content: config.sourceMessage.content, thinking_logs: [], is_mobile: false,
    created_at: config.sourceMessage.created_at, payload: config.sourceMessage.payload,
  };
  await runScope.run(record, async () => {
    try {
      await previewCareerChatTurn({
        admin, userId: config.userId, conversationId: config.conversationId, userMessage: null,
        existingSourceMessage: source, agentReplyId: `more-opportunities:${label}:${index}`, timeZone: "Asia/Seoul",
        textChatModel: model, usageLabel: "eval/more-opportunities", skipConversationWrites: true, harper: { workBundle },
        scheduleAfter: () => {}, abortSignal: AbortSignal.timeout(600_000), deadlineAt: Date.now() + 580_000,
        onTextDelta: (delta: string) => {
          shown.firstMs ||= Date.now() - started;
          shown.lastMs = Date.now() - started;
          shown.text += delta;
        },
      }, {
        executeTool: async ({ name, input, executeRead }: any) => {
          const startMs = Date.now() - started;
          const held = !RUN_TOOLS.has(name);
          const result: any = held ? { ok: true, modelOutput: "Saved." } : await executeRead();
          const output = typeof result?.modelOutput === "string" ? result.modelOutput : JSON.stringify(result);
          tools.push({ name, input, output, held, startMs, endMs: Date.now() - started });
          return result;
        },
        onComplete: (text: string) => { answer = text; },
        onModelTurn: () => {},
      });
    } catch (caught) {
      error = caught instanceof Error ? `${caught.message}\n${caught.stack}` : String(caught);
    }
  });
  const seconds = (Date.now() - started) / 1000;
  const calls = record.modelCalls.filter(call => call.url.endsWith("/responses") || call.url.endsWith("/messages"));
  const usage = calls.reduce((sum, call) => {
    const u = call.response?.usage ?? {};
    return { input: sum.input + (u.input_tokens ?? 0), cached: sum.cached + (u.input_tokens_details?.cached_tokens ?? 0), output: sum.output + (u.output_tokens ?? 0) };
  }, { input: 0, cached: 0, output: 0 });
  const publish = tools.find(tool => tool.name === "upsert_opportunities");
  const dir = `${TASK_DIR}/runs/${label}`;
  writeFileSync(`${dir}/run-${index}.json`, JSON.stringify({
    label, pace, model, seconds, usage, error, answer, shown, tools, modelSteps: calls.map(call => call.ms),
    modelCalls: record.modelCalls, heldWrites: record.heldWrites, refused: record.refused,
  }, null, 2), { mode: 0o600 });
  const timeline = tools.map(tool => `${(tool.startMs / 1000).toFixed(1)}s ${tool.name}${tool.held ? "*" : ""} (${((tool.endMs - tool.startMs) / 1000).toFixed(1)}s)`);
  quiet.log(`\n===== ${label} run ${index} · ${pace} · ${seconds.toFixed(1)}s · model steps ${calls.length} (${calls.map(call => (call.ms / 1000).toFixed(1)).join(", ")}s)`
    + ` · first publish ${publish ? `${(publish.startMs / 1000).toFixed(1)}s` : "none"} · reply shown ${(shown.firstMs / 1000).toFixed(1)}–${(shown.lastMs / 1000).toFixed(1)}s`
    + ` · tools ${tools.length} · in ${usage.input} (cached ${usage.cached}) out ${usage.output}`
    + `\n${timeline.join("\n")}\n\n${(answer || error).slice(0, 1500)}`);
}

async function main() {
  // Read the earlier press with a plain request: the app's database client is made only after the guard is in place.
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const found = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/talent_messages?id=eq.${messageId}`
    + "&select=id,user_id,conversation_id,created_at,content,message_type,payload", { headers: { apikey: key, authorization: `Bearer ${key}` } });
  const message = (await found.json())?.[0];
  if (!message) throw new Error(`message ${messageId} not found`);
  // Read the account as it stood a moment before the earlier press.
  const cutoff = new Date(new Date(message.created_at).getTime() - 1000).toISOString();
  const config = {
    userId: message.user_id, conversationId: message.conversation_id, roleId: "", companyWorkspaceId: "", recommendationId: "",
    recommendationMessageId: 0, cutoff, recommendationBaseline: {}, previousTurnRecord: null, questionTurnReplyIds: [],
    sourceMessage: {
      id: message.id, created_at: message.created_at, content: message.content, message_type: message.message_type,
      payload: { ...(message.payload ?? {}), careerRecommendationPace: pace, careerTextChatModel: model, careerTextChatModelPicked: true },
    },
  } as Config;
  installEnvironment(config, { cutoff });
  mkdirSync(`${TASK_DIR}/runs/${label}`, { recursive: true });
  if (!process.argv.includes("--verbose")) console.log = console.info = console.warn = console.error = () => {};
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { previewCareerChatTurn } = await import("@/lib/career/chatTurn");
  const admin = getTalentSupabaseAdmin();
  // Only the button brings material up front; a typed request starts from the ordinary input, as in production.
  const button = config.sourceMessage.message_type === "open_position_recommendation_request";
  const matchingId = option("--matching");
  const { readSearchCandidates } = await import("@/lib/career/agentTurnRuntime.server");
  const material = button ? await readSearchCandidates({ admin, userId: config.userId,
    promptArgs: { timeZone: "Asia/Seoul", currentPreferences: { preferredLocale: "ko" } } as any }, matchingId || undefined) : "";
  if (material) writeFileSync(`${TASK_DIR}/runs/${label}/material.md`, material, { mode: 0o600 });
  quiet.log(`button material: ${material.length} chars`);
  await Promise.all(Array.from({ length: runs }, (_, i) => one(i + 1, admin, previewCareerChatTurn, config, material ? [material] : [])));
}

main().then(() => process.exit(0), error => { quiet.error(error); process.exit(1); });
