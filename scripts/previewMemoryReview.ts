/**
 * The nightly memory review for one real account and day, read-only: the input the review run builds
 * (background/server.ts) through the preview boundary of /ops Career run debug. Reads run; every other tool
 * call is recorded and skipped. Nothing is written.
 *
 *   NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/previewMemoryReview.ts --user <id> --day 2026-12-08 [--out <file>]
 */
import { writeFileSync } from "node:fs";

const option = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] ?? "" : "";
};

async function main() {
  process.loadEnvFile(option("--env-file") || ".env.local");
  const userId = option("--user");
  const day = option("--day");
  if (!userId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("--user and --day YYYY-MM-DD are needed");
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { previewCareerBackgroundTurn } = await import("@/lib/career/chatTurn");
  const { renderCareerBackgroundInvocation } = await import("@/lib/career/background/prompt");
  const { getScheduledCareerModelOptions } = await import("@/lib/career/background/scheduledModel");
  const review = await import("@/lib/career/background/memoryReview");
  const admin = getTalentSupabaseAdmin({ readOnly: true }) as any;

  const { data: conversation } = await admin.from("talent_conversations").select("id")
    .eq("user_id", userId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (!conversation) throw new Error("No conversation");
  const run = {
    id: crypto.randomUUID(), talent_id: userId, conversation_id: conversation.id, status: "preview",
    trigger: "career_memory_review", run_mode: "refresh", created_at: new Date().toISOString(),
    trigger_payload: { runContract: "career_agent_v1", contactScope: "none", reviewDay: day },
  } as any;
  const record = [
    await review.reviewDayRecord(admin, userId, day),
    await review.reviewDayReactions(admin, userId, day).catch(() => ""),
  ].filter(Boolean).join("\n\n");

  const calls: Array<{ name: string; input: unknown }> = [];
  let outcome = "";
  await previewCareerBackgroundTurn({
    admin, userId, conversationId: conversation.id,
    ...getScheduledCareerModelOptions(),
    backgroundInvocation: { runId: run.id, trigger: run.trigger, scheduledWork: false, discovery: false, sourceMessageCursor: 0 },
    proactiveContext: renderCareerBackgroundInvocation(run),
    harper: { backgroundRun: run, backgroundExtra: {}, historyBefore: review.reviewDayStart(day), workBundle: [record] },
  } as any, {
    onComplete: text => { outcome = text; },
    onModelTurn: () => undefined,
    executeTool: async ({ name, input, executeRead }) => {
      calls.push({ name, input });
      const path = typeof input.path === "string" ? input.path : "";
      if ((name === "read" || name === "search") && !/^\/?(mail|calendar)(\/|$)/.test(path)) return executeRead();
      return { status: "preview_skipped", modelOutput: "This action was not executed in the read-only preview. It has no side effects." };
    },
  });
  const report = [
    "## Day record given to the review", record, "",
    "## Tool calls", ...calls.map(call => `- ${call.name} ${JSON.stringify(call.input).slice(0, 600)}`), "",
    "## Final text", outcome,
  ].join("\n");
  if (option("--out")) writeFileSync(option("--out"), report);
  console.log(report);
}

main().catch(error => { console.error(error); process.exit(1); });
