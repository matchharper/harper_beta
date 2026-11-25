/**
 * One Career chat turn for a real account, through the same path as the chat route: admit_career_request
 * stores the message and its invocation, then startCareerReply runs it to completion.
 *
 * Runs against the database in --env-file. NODE_ENV=development stamps a development execution environment
 * on the message and its invocation (executionEnvironment.ts), so deployed workers never take the request.
 * Writes are real: the message, Harper's reply, recommendations and any files Harper changes.
 *
 *   NODE_ENV=development NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/liveHarperTurn.ts \
 *     --env-file ../harper_beta/.env.local --email someone@example.com --message "..." \
 *     [--type open_position_recommendation_request] [--model gpt-6.1-terra-medium]
 */
import { randomUUID } from "node:crypto";

function option(name: string, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

async function main() {
  const envFile = option("--env-file");
  if (envFile) process.loadEnvFile(envFile);
  const email = option("--email");
  const message = option("--message");
  const messageType = option("--type", "chat");
  const model = option("--model", "gpt-6.1-terra-medium");
  if (!email || !message) throw new Error("--email and --message are needed");

  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { initialCareerCapabilityPayload } = await import("@/lib/career/capabilities/lease");
  const { getCareerCapabilityMode } = await import("@/lib/career/capabilities/registry");
  const { startCareerReply } = await import("@/lib/career/directReply.server");
  const admin = getTalentSupabaseAdmin() as any;

  const { data: user, error: userError } = await admin.from("talent_users").select("user_id")
    .ilike("email", email).is("deleted_at", null).limit(1).maybeSingle();
  if (userError || !user) throw userError ?? new Error(`No account for ${email}`);
  const userId = String(user.user_id);
  const { data: conversation } = await admin.from("talent_conversations").select("*")
    .eq("user_id", userId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (!conversation) throw new Error("No conversation");
  const { data: setting } = await admin.from("talent_setting").select("*").eq("user_id", userId).maybeSingle();
  const { data: last } = await admin.from("talent_messages").select("id").eq("user_id", userId)
    .order("id", { ascending: false }).limit(1).maybeSingle();
  const before = Number(last?.id ?? 0);

  const { data: source, error } = await admin.rpc("admit_career_request", {
    p_user_id: userId, p_conversation_id: conversation.id, p_content: message,
    p_message_type: messageType, p_is_mobile: false,
    p_payload: {
      ...initialCareerCapabilityPayload(getCareerCapabilityMode()),
      careerTextChatModel: model, careerConversationVersion: "professional", clientRequestId: randomUUID(),
    },
  });
  if (error) throw error;
  const startedAt = Date.now();
  console.log(`[live] admitted message ${source.id} at ${new Date(startedAt).toISOString()}`);

  const pending: Promise<unknown>[] = [];
  const result = await startCareerReply({ admin, userId, conversationId: conversation.id }, source, work => { pending.push(work()); }, {
    initialSetting: setting, initialConversation: conversation, deadlineAt: Date.now() + 14 * 60_000,
  } as any);
  await Promise.allSettled(pending);
  const elapsed = Math.round((Date.now() - startedAt) / 1000);

  const { data: rows } = await admin.from("talent_messages").select("id,role,message_type,content,payload,created_at")
    .eq("user_id", userId).gt("id", before).order("id", { ascending: true });
  console.log(`[live] finished=${JSON.stringify(result)} elapsed=${elapsed}s new messages=${rows?.length ?? 0}`);
  for (const row of rows ?? []) {
    const plan = Array.isArray(row.payload?.plan) ? ` plan=${JSON.stringify(row.payload.plan)}` : "";
    console.log(`[live:message] #${row.id} ${row.role}/${row.message_type}${plan}\n${String(row.content ?? "").slice(0, 4000)}\n`);
  }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
