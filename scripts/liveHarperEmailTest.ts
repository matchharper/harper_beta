/**
 * One email to Harper from a real account, through the Ops email test: the email reply runtime runs as for an
 * inbound email, in its own test conversation, and the reply is stored instead of sent (email/runtime/reply.ts).
 *
 *   NODE_ENV=development NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/liveHarperEmailTest.ts \
 *     --env-file .env.local --email someone@example.com --subject "..." --message "..." [--model gpt-6.1-terra]
 */
import { randomUUID } from "node:crypto";

function option(name: string, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

async function main() {
  const envFile = option("--env-file");
  if (envFile) process.loadEnvFile(envFile);
  const email = option("--email"), subject = option("--subject"), content = option("--message"), model = option("--model");
  if (!email || !content) throw new Error("--email and --message are needed");
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { createOpsEmailTest, runOpsEmailTest, fetchOpsEmailTests } = await import("@/lib/ops/careerEmailTest.server");
  const admin = getTalentSupabaseAdmin() as any;
  const { data: user, error } = await admin.from("talent_users").select("user_id").ilike("email", email).is("deleted_at", null).limit(1).maybeSingle();
  if (error || !user) throw error ?? new Error(`No account for ${email}`);
  const userId = String(user.user_id);
  const started = Date.now();
  const created: any = await createOpsEmailTest({ userId, requestId: randomUUID(), subject, content, ...(model ? { model } : {}) } as any, userId);
  const jobId = created.jobId ?? created.id ?? created.job?.id;
  console.log(`[email-test] job ${jobId}`);
  await runOpsEmailTest(userId, jobId);
  const history = await fetchOpsEmailTests(userId);
  const item = history.items.find((entry: any) => entry.id === jobId);
  console.log(`[email-test] status=${item?.status} error=${item?.error ?? ""} elapsed=${Math.round((Date.now() - started) / 1000)}s`);
  console.log(`[email-test:reply]\n${item?.reply ?? ""}`);
  if (item?.replyHtml) console.log(`[email-test:html-length] ${item.replyHtml.length}`);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
