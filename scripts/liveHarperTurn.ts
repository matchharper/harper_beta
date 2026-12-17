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
 *     [--type open_position_recommendation_request] [--model gpt-6.1-terra-medium] [--pace fast|balanced|thorough]
 *   --periodic instead of --message runs Harper's default periodic run now, as the scheduler hands it to the web
 *   (a career_schedule_due run for the career_check_in reservation), with the background model.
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
  const periodic = process.argv.includes("--periodic");
  if (!email || (!message && !periodic)) throw new Error("--email and --message (or --periodic) are needed");

  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { initialCareerCapabilityPayload } = await import("@/lib/career/capabilities/lease");
  const { getCareerCapabilityMode } = await import("@/lib/career/capabilities/registry");
  const { startCareerReply } = await import("@/lib/career/directReply.server");
  const { careerExecutionEnvironment } = await import("@/lib/career/executionEnvironment");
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

  if (periodic) {
    const { data: schedule } = await admin.from("talent_agent_schedules").select("*")
      .eq("talent_id", userId).eq("schedule_key", "career_check_in").maybeSingle();
    if (!schedule) throw new Error("No periodic reservation");
    const runId = randomUUID();
    const at = new Date().toISOString();
    const { error: insertError } = await admin.from("opportunity_discovery_run").insert({
      id: runId, talent_id: userId, conversation_id: conversation.id, trigger: "career_schedule_due", run_mode: "refresh",
      status: "handed_off", dedupe_key: `live-periodic:${runId}`,
      trigger_payload: {
        runContract: "career_agent_v1", contactScope: "career_periodic",
        sourceEvents: [{ sourceKind: "schedule", scheduleKey: "career_check_in", sourceId: schedule.id, revision: schedule.directive_revision ?? 1,
          scheduleRevision: schedule.revision, intervalDays: schedule.interval_days ?? 3, instruction: schedule.instruction,
          title: schedule.title, targetRefs: schedule.target_refs, occurredAt: at }],
        // The mark keeps a deployed recovery from taking this run (background/server.ts).
        agentInvocation: { replyId: `background:${runId}`, sourceMessageCursor: before, acceptedAt: at, executionEnvironment: careerExecutionEnvironment() },
      },
    });
    if (insertError) throw insertError;
    const startedAt = Date.now();
    console.log(`[live] periodic run ${runId} at ${at}`);
    const { processCareerBackgroundRun } = await import("@/lib/career/background/server");
    const result = await processCareerBackgroundRun({ admin, userId, conversationId: conversation.id, runId } as any);
    const { data: run } = await admin.from("opportunity_discovery_run").select("status,trigger_payload").eq("id", runId).maybeSingle();
    await printNew(admin, userId, before, `finished=${JSON.stringify(result)} run=${run?.status} elapsed=${Math.round((Date.now() - startedAt) / 1000)}s`);
    const conclusion = run?.trigger_payload?.agentConclusion ?? run?.trigger_payload?.conclusion;
    if (conclusion) console.log(`[live:conclusion] ${typeof conclusion === "string" ? conclusion : JSON.stringify(conclusion)}`);
    return;
  }

  const { data: source, error } = await admin.rpc("admit_career_request", {
    p_user_id: userId, p_conversation_id: conversation.id, p_content: message,
    p_message_type: messageType, p_is_mobile: false,
    p_payload: {
      ...initialCareerCapabilityPayload(getCareerCapabilityMode()),
      careerTextChatModel: model, careerTextChatModelPicked: true, careerConversationVersion: "professional", clientRequestId: randomUUID(),
      // --pace fast|balanced|thorough picks the recommendation guidance as dev controls do (recommendationPace.ts).
      ...(option("--pace") ? { careerRecommendationPace: option("--pace") } : {}),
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
  await printNew(admin, userId, before, `finished=${JSON.stringify(result)} elapsed=${Math.round((Date.now() - startedAt) / 1000)}s`);
}

async function printNew(admin: any, userId: string, before: number, summary: string) {
  const { data: rows } = await admin.from("talent_messages").select("id,role,message_type,content,payload,created_at")
    .eq("user_id", userId).gt("id", before).order("id", { ascending: true });
  console.log(`[live] ${summary} new messages=${rows?.length ?? 0}`);
  for (const row of rows ?? []) {
    const plan = Array.isArray(row.payload?.plan) ? ` plan=${JSON.stringify(row.payload.plan)}` : "";
    console.log(`[live:message] #${row.id} ${row.role}/${row.message_type}${plan}\n${String(row.content ?? "").slice(0, 4000)}\n`);
  }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
