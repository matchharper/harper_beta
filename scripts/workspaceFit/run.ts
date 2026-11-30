/**
 * Asks Harper about the recommended Workspace role, N times, in the frozen environment (env.ts).
 * The turn is the production chat turn (Harper input, fixed tools, the model the person used); nothing is
 * written to the account. Each run saves the model input, the tool calls and the answer under runs/<label>/.
 *
 *   pnpm eval:workspace-fit --label e00-baseline [--runs 3] [--question fit|how|plain] [--model gpt-6.1-terra] [--variant e01-data]
 *     [--message "…"] [--cutoff <ISO>]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { installEnvironment, newRecord, readConfig, runScope, TASK_DIR } from "./env";

const option = (name: string, fallback = "") => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

process.loadEnvFile(option("--env-file", ".env.local"));
const label = option("--label");
if (!/^[\w.-]+$/.test(label)) throw new Error("--label <name> is needed");
const runs = Number(option("--runs", "3"));
const model = option("--model", "gpt-6.1-terra");
const config = readConfig();
/** --variant <name>: scripts/workspaceFit/variants/<name>.ts changes what the model reads for this run. */
const variant = option("--variant");

/** The two ways the person asked: the report's wording and the message the app actually sent. */
function questionText() {
  const mention = config.sourceMessage.content.slice(config.sourceMessage.content.indexOf("\n\n[[HARPER_OPPORTUNITY_MENTIONS"));
  const kind = option("--question", "fit");
  const text = option("--message") || (kind === "how" ? "워프스페이스 · LLM Engineer 는 어때?"
    : kind === "plain" ? "워프스페이스 LLM Engineer 자리 나랑 잘 맞아?" : "나와 워프스페이스 · LLM Engineer와 잘 맞는지 알려줘");
  // --role <roleId> --role-label "회사 · 역할": ask the same question about another recommended role (a control).
  const role = option("--role");
  if (role) {
    const label = option("--role-label");
    if (!label) throw new Error("--role needs --role-label");
    return `나와 ${label}와 잘 맞는지 알려줘\n\n[[HARPER_OPPORTUNITY_MENTIONS_V1:${encodeURIComponent(JSON.stringify([{ label, roleId: role }]))}]]`;
  }
  // "plain" types the role's name without picking it, so Harper has to find it.
  return kind === "plain" ? text : `${text}${mention}`;
}

/** Tools that only read run as they would; the others report success without doing anything. */
const READ_TOOLS = new Set(["read", "search", "web_search", "open_url", "get_role_context", "search_opportunities", "read_companies"]);

const quiet = { log: console.log, info: console.info, warn: console.warn, error: console.error };
const say = quiet.log.bind(console);

async function one(index: number, admin: any, previewCareerChatTurn: any) {
  const record = newRecord();
  const lines: string[] = [];
  const tools: Array<{ name: string; input: unknown; output: string; held: boolean }> = [];
  let answer = "";
  const started = Date.now();
  const content = questionText();
  const source = {
    id: config.sourceMessage.id, conversation_id: config.conversationId, user_id: config.userId, role: "user",
    message_type: "chat", content, thinking_logs: [], is_mobile: false, created_at: config.sourceMessage.created_at,
    payload: config.sourceMessage.payload,
  };
  let error = "";
  await runScope.run(record, async () => {
    try {
      await previewCareerChatTurn({
        admin, userId: config.userId, conversationId: config.conversationId, userMessage: null,
        existingSourceMessage: source, agentReplyId: `workspace-fit:${label}:${index}`, timeZone: "Asia/Seoul",
        textChatModel: model, usageLabel: "eval/workspace-fit", skipConversationWrites: true,
        scheduleAfter: () => {}, abortSignal: AbortSignal.timeout(480_000), deadlineAt: Date.now() + 460_000,
      }, {
        executeTool: async ({ name, input, executeRead }: any) => {
          const held = !READ_TOOLS.has(name);
          const result: any = held ? { ok: true, modelOutput: "Saved." } : await executeRead();
          const output = typeof result?.modelOutput === "string" ? result.modelOutput : JSON.stringify(result);
          tools.push({ name, input, output, held });
          return result;
        },
        onComplete: (text: string) => { answer = text; },
        onModelTurn: () => {},
      });
    } catch (caught) {
      error = caught instanceof Error ? `${caught.message}\n${caught.stack}` : String(caught);
      lines.push(error);
    }
  });
  const seconds = Math.round((Date.now() - started) / 1000);
  const usage = record.modelCalls.reduce((sum, call) => {
    const u = call.response?.usage ?? {};
    return { input: sum.input + (u.input_tokens ?? 0), cached: sum.cached + (u.input_tokens_details?.cached_tokens ?? 0), output: sum.output + (u.output_tokens ?? 0) };
  }, { input: 0, cached: 0, output: 0 });
  const dir = `${TASK_DIR}/runs/${label}`;
  writeFileSync(`${dir}/run-${index}.json`, JSON.stringify({
    label, variant: variant || null, model, question: content, seconds, usage, error, answer, tools,
    modelCalls: record.modelCalls, heldWrites: record.heldWrites, refused: record.refused, web: { hits: record.webHits, misses: record.webMisses },
  }, null, 2), { mode: 0o600 });
  writeFileSync(`${dir}/run-${index}.md`, `# ${label} run ${index} · ${model} · ${seconds}s\n\n${content.split("\n\n[[")[0]}\n\ntools: ${tools.map(t => t.name).join(" → ")}\n\n---\n\n${answer || error}\n`, { mode: 0o600 });
  say(`\n===== ${label} run ${index} · ${seconds}s · in ${usage.input} (cached ${usage.cached}) out ${usage.output} · held writes ${record.heldWrites.length} refused ${record.refused.length}\ntools: ${tools.map(t => t.name).join(" → ")}\n\n${answer || error}`);
}

async function main() {
  const patch = variant ? (await import(`./variants/${variant}`)).default : undefined;
  installEnvironment(config, { cutoff: option("--cutoff", config.cutoff), patch });
  mkdirSync(`${TASK_DIR}/runs/${label}`, { recursive: true });
  if (!process.argv.includes("--verbose")) console.log = console.info = console.warn = console.error = () => {};
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { previewCareerChatTurn } = await import("@/lib/career/chatTurn");
  const admin = getTalentSupabaseAdmin();
  await Promise.all(Array.from({ length: runs }, (_, i) => one(i + 1, admin, previewCareerChatTurn)));
}

main().then(() => process.exit(0), error => { quiet.error(error); process.exit(1); });
