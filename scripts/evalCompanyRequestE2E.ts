/**
 * "나랑 잘맞는 회사를 찾아줘" through the production chat entry (runCareerChatTurn, as agentReplyWorker runs it)
 * on a persona's own conversation, for docs/evaluation/career-company-scoring. It writes to that account as a real
 * reply would: the message, the reply, recommendations and notes.
 *
 * Reads are limited to the account as it stood at the persona's `e2e.cutoff` plus what this run writes. Earlier
 * test turns stay in the database but out of the agent's view; otherwise a third identical request reads as
 * "show me different ones" and the agent re-picks what the last test published. A note that tests appended to
 * is cut where it ended at the cutoff (`e2e.noteEnds`: note id → its last words then).
 *
 * The cutoff hides everything written after it, the person's own use included: on 2026-11-26 a goal the app made
 * at 23:21 was hidden from a test at 23:26, which made it again. Remove a test's rows after the run and move the
 * cutoff to the last clean moment.
 *
 *   NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --env-file=.env.local --tsconfig scripts/tsconfig.json scripts/evalCompanyRequestE2E.ts \
 *     [--persona p1] [--model gpt-6.1-terra-medium] [--message "나랑 잘맞는 회사를 찾아줘."] [--hide-notes <id,…>] [--cutoff <ISO time>]
 */
import { readFileSync } from "node:fs";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const persona = JSON.parse(readFileSync("docs/evaluation/career-company-scoring/private/personas.json", "utf8"))[arg("--persona", "p1")];
const { userId, conversationId } = persona;
const config = persona.e2e as { cutoff: string; noteEnds?: Record<string, string> };
// --cutoff <ISO time>: read the account as of a later moment (to continue from an earlier test turn).
const cutoff = arg("--cutoff", config.cutoff);
const noteEnds = config.noteEnds ?? {};
// --hide-notes id,id: leave these notes out of the agent's view (to test a run without an old work note).
const hiddenNotes = arg("--hide-notes", "").split(",").map(id => id.trim()).filter(Boolean);
const ISOLATED = ["talent_messages", "talent_notes", "talent_opportunity_recommendation", "talent_opportunity_memberships",
  "talent_opportunity_membership_index", "talent_contexts"];

function isolate(admin: any, runStart: string) {
  const asAtCutoff = (row: any) => {
    const end = row && noteEnds[row.id];
    if (!end || typeof row.content !== "string") return row;
    const at = row.content.indexOf(end);
    return at < 0 ? row : { ...row, content: row.content.slice(0, at + end.length) };
  };
  return new Proxy(admin, {
    get(target, prop, receiver) {
      // Raw SQL readers (a search result's "recommended to them before") see the same window.
      if (prop === "rpc") return (fn: string, params: any, ...rest: unknown[]) =>
        target.rpc(fn, fn === "set_timeout_and_execute_raw_sql" && typeof params?.sql_query === "string"
          ? { ...params, sql_query: params.sql_query.replaceAll("WHERE prior.talent_id = ",
            `WHERE (prior.created_at <= '${cutoff}' OR prior.created_at >= '${runStart}') AND prior.talent_id = `) }
          : params, ...rest);
      if (prop !== "from") return Reflect.get(target, prop, receiver);
      return (table: string) => {
        const query = target.from(table);
        if (!ISOLATED.includes(table)) return query;
        return new Proxy(query, {
          get(q, key, r) {
            const value = Reflect.get(q, key, r);
            if (key !== "select") return typeof value === "function" ? value.bind(q) : value;
            return (...args: unknown[]) => {
              const builder = value.apply(q, args).or(`created_at.lte.${cutoff},created_at.gte.${runStart}`);
              if (table !== "talent_notes") return builder;
              if (hiddenNotes.length) builder.not("id", "in", `(${hiddenNotes.join(",")})`);
              const then = builder.then.bind(builder);
              builder.then = (ok: any, fail: any) => then((res: any) => ok({
                ...res, data: Array.isArray(res?.data) ? res.data.map(asAtCutoff) : asAtCutoff(res?.data),
              }), fail);
              return builder;
            };
          },
        });
      };
    },
  });
}

async function main() {
  const raw = getTalentSupabaseAdmin();
  const runStart = new Date().toISOString();
  const { data: msg, error } = await (raw.from("talent_messages") as any).insert({
    conversation_id: conversationId, user_id: userId, role: "user", message_type: "chat",
    content: arg("--message", "나랑 잘맞는 회사를 찾아줘."),
  }).select("*").single();
  if (error) throw new Error(error.message);
  console.log("user message", msg.id, "reads as of", cutoff);
  const admin = isolate(raw, runStart);
  const { runCareerChatTurn } = await import("@/lib/career/chatTurn");
  const { CareerReplyContinuation } = await import("@/lib/career/capabilities/runtime");
  const tasks: Promise<unknown>[] = [];
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      await runCareerChatTurn({
        admin, userId, conversationId, userMessage: null, existingSourceMessage: msg,
        agentReplyId: `e2e-company:${msg.id}`, timeZone: "Asia/Seoul", deadlineAt: Date.now() + 600_000,
        abortSignal: AbortSignal.timeout(660_000), usageLabel: "eval/company-scoring-e2e",
        textChatModel: arg("--model", "gpt-6.1-terra-medium"),
        scheduleAfter: (task: () => Promise<unknown>) => { tasks.push(Promise.resolve().then(task)); },
      } as any);
      break;
    } catch (caught) {
      if (!(caught instanceof CareerReplyContinuation) || attempt >= 3) throw caught;
      console.log("continuation", attempt + 1);
    }
  }
  await Promise.allSettled(tasks);
  console.log("elapsed seconds", Math.round((Date.now() - started) / 1000));
  const { data: rows } = await (raw.from("talent_messages") as any).select("id,message_type,content")
    .eq("conversation_id", conversationId).eq("role", "assistant").gt("id", msg.id).order("id");
  for (const row of rows ?? []) console.log(`\n--- ${row.id} ${row.message_type}\n${row.content}`);
}
main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
