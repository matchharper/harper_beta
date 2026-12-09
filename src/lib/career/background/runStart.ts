/**
 * What a background run starts from around signup (Shaun 12/01):
 *
 * - Harper's first message after signup goes out right away. With material Harper can read (a resume, a profile it
 *   read in, or a few lines about their work) and no saved search yet, it says Harper is looking for them now: their
 *   first search runs once that message has gone out, and its results reach them in a message of their own within a
 *   few minutes (the career_first_recommendations run, queueFirstRecommendations). A saved search that already holds
 *   options comes with the first message itself. Without any material there is nothing to search from: the message
 *   asks the one thing that lets Harper search.
 * - The first default run after signup comes a day later. It is the follow-up for someone who has not answered
 *   Harper's first messages; for someone who has, it is skipped, and the cadence goes on.
 *
 * A run never finishes anyone's signup: that takes their own act (signupCompletion.server.ts). A reply that finishes
 * someone's signup (by email, or a profile Harper saves) stays one message: their first search runs before it.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { hasRecommendableMaterial, readRecommendableMaterialFor } from "@/lib/talentOnboarding/recommendableMaterial";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { CAREER_FIRST_RECOMMENDATIONS_TRIGGER, type CareerBackgroundRun } from "./types";
import { periodicSourceOf } from "./scheduledModel";
import type { CareerAgentReplyJob } from "../agentReplyQueue";
import { careerExecutionEnvironment } from "../executionEnvironment";

/** What the first message after signup was told about their first search (kept on its run's coverage). */
export type FirstMessagePlan = "search_follows" | "options" | "no_material";

type RunStartDependencies = {
  needsFirstSearch: (admin: TalentAdminClient, userId: string) => Promise<boolean>;
  firstRecommendationsInput: (admin: TalentAdminClient, userId: string) => Promise<string[]>;
  recordPlan: (admin: TalentAdminClient, runId: string, plan: FirstMessagePlan) => Promise<void>;
  publish: (job: CareerAgentReplyJob) => Promise<unknown>;
};

/** The search and the reply queue, loaded when used (runStart.test.ts replaces them). */
const dependencies: RunStartDependencies = {
  needsFirstSearch: async (admin: TalentAdminClient, userId: string) => (await import("./firstSearch")).needsFirstSearch(admin, userId),
  firstRecommendationsInput: async (admin: TalentAdminClient, userId: string) =>
    (await import("./firstSearch")).firstRecommendationsInput({ admin, userId }),
  recordPlan: recordFirstMessagePlan,
  publish: async (job: CareerAgentReplyJob) => (await import("../agentReplyQueue")).enqueueCareerAgentReply(job),
};

/** A follow-up later than this after signup is an ordinary default run. */
const FIRST_DAY_FOLLOWUP_WINDOW_MS = 48 * 3600_000;
/** Their messages that are not an answer: the signup receipt, stopping a reply, onboarding status. */
const NOT_AN_ANSWER = ["profile_submit", "career_turn_stop", "onboarding_status"];
/** The results follow the first message within minutes; a first message older than this gets none (an old run). */
const FIRST_RECOMMENDATIONS_WINDOW_MS = 6 * 3600_000;

export const NO_MATERIAL_FACT = "They finished signing up without a resume, a profile or a few lines about their work that Harper could read, so Harper has nothing to search from yet; no search ran before this message.";
export const SEARCH_FOLLOWS_FACT = "Their first search starts as soon as this message has gone out; its results usually reach them in a message of their own within a few minutes. No search ran before this message, so it has no search results; a posting they came from, and roles prepared for it, are not search results.";

async function hasMaterial(admin: TalentAdminClient, userId: string) {
  const material = await readRecommendableMaterialFor(admin, userId);
  return Boolean(material && hasRecommendableMaterial(material));
}

/**
 * Keeps what the first message is told about the search on its run, before the message is written: the results
 * message follows only a first message that said so. Compare-and-set on the whole coverage: other writers merge their
 * own keys into it (periodicInput.ts).
 */
export async function recordFirstMessagePlan(admin: TalentAdminClient, runId: string, plan: FirstMessagePlan): Promise<void> {
  const db = admin as any;
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await db.from("opportunity_discovery_run").select("coverage").eq("id", runId).maybeSingle();
    if (read.error) throw new Error(read.error.message);
    if (!read.data) throw new Error("First message run not found");
    const coverage: Record<string, any> | null = read.data.coverage ?? null;
    if (coverage?.firstMessage?.plan === plan) return;
    const next = { ...(coverage ?? {}), firstMessage: { plan, at: new Date().toISOString() } };
    let update = db.from("opportunity_discovery_run").update({ coverage: next }).eq("id", runId);
    update = coverage === null ? update.is("coverage", null) : update.contains("coverage", coverage).containedBy("coverage", coverage);
    const written = await update.select("id");
    if (written.error) throw new Error(written.error.message);
    if (written.data?.length) return;
  }
  throw new Error("First message run coverage changed concurrently");
}

const KEPT_PLANS: readonly FirstMessagePlan[] = ["search_follows", "options", "no_material"];

/**
 * Work bundle sections for the first message after signup (trigger conversation_completed). The plan is decided once
 * per run: a continuation of the same message (after tool work) or a retry reads the kept plan instead of deciding
 * again, so what the message tells them can't change while it is being written. Deciding again could find a saved
 * search that Harper's own search made meanwhile and drop the results message the first part already promised
 * (Shaun 12/02).
 */
export async function firstMessageInput(admin: TalentAdminClient, run: CareerBackgroundRun, deps: RunStartDependencies = dependencies): Promise<string[]> {
  const kept = run.coverage?.firstMessage?.plan;
  if (KEPT_PLANS.includes(kept)) {
    if (kept === "no_material") return [NO_MATERIAL_FACT];
    if (kept === "search_follows") return [SEARCH_FOLLOWS_FACT];
    return deps.firstRecommendationsInput(admin, run.talent_id);
  }
  const keep = (plan: FirstMessagePlan) => deps.recordPlan(admin, run.id, plan).then(() => true, (error) => {
    console.warn("[career] first message plan not kept", { runId: run.id, plan, error: String(error) });
    return false;
  });
  if (!(await hasMaterial(admin, run.talent_id))) {
    await keep("no_material");
    return [NO_MATERIAL_FACT];
  }
  if (await deps.needsFirstSearch(admin, run.talent_id)) {
    // Promised only once kept; otherwise the search runs before this message, as for a reply by email.
    if (await keep("search_follows")) return [SEARCH_FOLLOWS_FACT];
  } else {
    await keep("options");
  }
  // No search follows (a search already saved, or public postings off): what there is comes with this message.
  return deps.firstRecommendationsInput(admin, run.talent_id);
}

/** Work bundle sections for the messages around signup: the first message, and the one with its search's results. */
export async function signupMessageInput(admin: TalentAdminClient, run: CareerBackgroundRun, deps: RunStartDependencies = dependencies): Promise<string[]> {
  if (run.trigger === "conversation_completed") return firstMessageInput(admin, run, deps);
  if (run.trigger !== CAREER_FIRST_RECOMMENDATIONS_TRIGGER) return [];
  return deps.firstRecommendationsInput(admin, run.talent_id);
}

/**
 * After the first message (conversation_completed) has gone out: when it told them their first search was starting
 * (its kept plan, firstMessageInput), the message with its results is queued, once per person. Called wherever a
 * completed run is finished, so a lost step is picked up by the recovery scan.
 */
export async function queueFirstRecommendations(admin: TalentAdminClient, run: CareerBackgroundRun, deps: RunStartDependencies = dependencies): Promise<string | null> {
  if (run.trigger !== "conversation_completed" || run.status !== "completed" || !run.conversation_id) return null;
  if (run.coverage?.firstMessage?.plan !== "search_follows") return null;
  const completedAt = Date.parse(String(run.completed_at ?? ""));
  if (Number.isFinite(completedAt) && Date.now() - completedAt > FIRST_RECOMMENDATIONS_WINDOW_MS) return null;
  const db = admin as any;
  // Their messages from here on are new to the results message (readCareerContinuationUserContext).
  const { data: last, error: lastError } = await db.from("talent_messages").select("id")
    .eq("conversation_id", run.conversation_id).eq("user_id", run.talent_id).eq("role", "user")
    .order("id", { ascending: false }).limit(1).maybeSingle();
  if (lastError) throw new Error(lastError.message);
  const id = crypto.randomUUID();
  const replyId = `background:${id}`;
  // Created handed off, as the first message's run is (enqueue_career_onboarding_continuation): the row is durable
  // before its reply is published, and the recovery scan publishes it if that is lost.
  const { error } = await db.from("opportunity_discovery_run").insert({
    id, talent_id: run.talent_id, conversation_id: run.conversation_id,
    trigger: CAREER_FIRST_RECOMMENDATIONS_TRIGGER, run_mode: "immediate", status: "handed_off",
    dedupe_key: `career-first-recommendations:${run.talent_id}`, target_recommendation_count: 0,
    trigger_payload: {
      runContract: "career_agent_v1",
      instruction: "Bring the results of their first search, which Harper's first message after signup said would follow.",
      firstMessageRunId: run.id,
      // Whoever sent the first message finishes this one too (a developer's machine on the shared database included).
      agentInvocation: {
        replyId, sourceMessageCursor: Number(last?.id ?? 0), acceptedAt: new Date().toISOString(),
        executionEnvironment: careerExecutionEnvironment(),
      },
    },
  });
  if (error) {
    if (error.code === "23505") return null; // Already queued.
    throw new Error(error.message);
  }
  // The row is kept either way: a publish that fails here is the recovery scan's to redo (recoverCareerBackgroundRuns).
  await deps.publish({
    userId: run.talent_id, conversationId: run.conversation_id, replyId, backgroundRunId: id, checkpointKey: `accepted:${id}`,
  }).catch((error) => console.warn("[career] first recommendations not published; the recovery scan will", { runId: id, error: String(error) }));
  return id;
}

/** A results message still unsent this long after it was queued is stuck, not running (the search waits 150 s). */
const FIRST_RECOMMENDATIONS_PENDING_MS = 30 * 60_000;

/** For a reply in their conversation while the message with their first recommendations is still to come. */
export async function readFirstRecommendationsPending(admin: TalentAdminClient, userId: string): Promise<string[]> {
  const { data, error } = await (admin as any).from("opportunity_discovery_run").select("id")
    .eq("talent_id", userId).eq("trigger", CAREER_FIRST_RECOMMENDATIONS_TRIGGER).eq("status", "handed_off")
    .gt("created_at", new Date(Date.now() - FIRST_RECOMMENDATIONS_PENDING_MS).toISOString()).limit(1);
  if (error) throw new Error(error.message);
  return data?.length
    ? ["Their first search is running: it started right after Harper's first message, and its results reach them in a message of their own when it finishes. A reply before then answers what they said and leaves the options to that message; searching for the same thing now would repeat it."]
    : [];
}

const UNFINISHED_RUN_STATUSES = ["queued", "running", "handed_off"];

/**
 * Whether their first search is on its way, for the workspace to show it: from the first message that said it would
 * follow (its kept plan) until the message with its results has gone out.
 */
export async function isFirstSearchInProgress(admin: TalentAdminClient, userId: string, deps: RunStartDependencies = dependencies): Promise<boolean> {
  const db = admin as any;
  const sinceMs = Date.now() - FIRST_RECOMMENDATIONS_PENDING_MS;
  const since = new Date(sinceMs).toISOString();
  const { data: results, error } = await db.from("opportunity_discovery_run").select("status, created_at")
    .eq("talent_id", userId).eq("trigger", CAREER_FIRST_RECOMMENDATIONS_TRIGGER)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (results) return UNFINISHED_RUN_STATUSES.includes(results.status) && Date.parse(String(results.created_at)) > sinceMs;
  // Not queued yet: the first message that promises it is being written, or has just gone out.
  const { data: first, error: firstError } = await db.from("opportunity_discovery_run").select("status, coverage")
    .eq("talent_id", userId).eq("trigger", "conversation_completed")
    .in("status", [...UNFINISHED_RUN_STATUSES, "completed"]).gt("created_at", since)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (firstError) throw new Error(firstError.message);
  if (!first) return false;
  const plan = first.coverage?.firstMessage?.plan;
  if (plan) return plan === "search_follows";
  // Its plan is kept a few seconds into the run (firstMessageInput); until then, decided from what it is decided by.
  return UNFINISHED_RUN_STATUSES.includes(first.status)
    && await hasMaterial(admin, userId) && await deps.needsFirstSearch(admin, userId);
}

export type FirstDayFollowup =
  | { firstDay: false }
  /** resultsUnseen: someone new to Harper left before the message with their first recommendations and hasn't seen it. */
  | { firstDay: true; answered: boolean; signupAt: string; resultsUnseen?: boolean };

/** Whether this default run is the day-after follow-up to Harper's first messages, and whether they answered. */
export async function readFirstDayFollowup(admin: TalentAdminClient, run: CareerBackgroundRun): Promise<FirstDayFollowup> {
  if (!periodicSourceOf(run)) return { firstDay: false };
  const db = admin as any;
  const { data: receipt, error } = await db.from("talent_messages").select("created_at")
    .eq("user_id", run.talent_id).eq("role", "user").eq("message_type", "profile_submit")
    .order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  const signupAt = receipt?.created_at ? String(receipt.created_at) : null;
  const runAt = Date.parse(String(run.created_at ?? ""));
  if (!signupAt || !Number.isFinite(runAt) || runAt - Date.parse(signupAt) > FIRST_DAY_FOLLOWUP_WINDOW_MS) return { firstDay: false };
  // Only the first default run after signup is the follow-up.
  const { data: earlier, error: earlierError } = await db.from("opportunity_discovery_run").select("id")
    .eq("talent_id", run.talent_id).neq("id", run.id).gt("created_at", signupAt).lt("created_at", run.created_at)
    .contains("trigger_payload", { sourceEvents: [{ scheduleKey: "career_check_in" }] }).limit(1);
  if (earlierError) throw new Error(earlierError.message);
  if (earlier?.length) return { firstDay: false };
  // Anything they did in reply counts: a message, an email, a call, a reaction to an opportunity, a form answer.
  const { data: own, error: ownError } = await db.from("talent_messages").select("id")
    .eq("user_id", run.talent_id).eq("role", "user")
    // An untyped message is a chat message (older rows).
    .or(`message_type.is.null,message_type.not.in.(${NOT_AN_ANSWER.join(",")})`)
    .gt("created_at", signupAt).limit(1);
  if (ownError) throw new Error(ownError.message);
  const answered = Boolean(own?.length);
  // Someone who wrote and then left before their first recommendations arrived still gets them by email, unless
  // Harper had recommended to them before this signup.
  const resultsUnseen = answered ? await firstResultsUnseen(admin, run, signupAt).catch((error) => {
    console.warn("[career] first-day follow-up: unseen results not read", { runId: run.id, error: String(error) });
    return false;
  }) : false;
  return { firstDay: true, answered, signupAt, resultsUnseen };
}

/**
 * Harper's latest chat message since signup (the first recommendations, when they came) is unseen, every Harper page
 * of theirs closed after it, and no opportunity was recommended to them before signup.
 */
async function firstResultsUnseen(admin: TalentAdminClient, run: CareerBackgroundRun, signupAt: string) {
  if (!(await latestChatUnseen(admin, run, signupAt))) return false;
  const db = admin as any;
  const [{ data: latest, error }, { data: earlier, error: earlierError }] = await Promise.all([
    db.from("talent_messages").select("created_at").eq("user_id", run.talent_id).eq("conversation_id", run.conversation_id)
      .eq("role", "assistant").gt("created_at", signupAt).order("id", { ascending: false }).limit(1).maybeSingle(),
    db.from("talent_opportunity_recommendation").select("id").eq("talent_id", run.talent_id).lt("recommended_at", signupAt).limit(1),
  ]);
  if (error) throw new Error(error.message);
  if (earlierError) throw new Error(earlierError.message);
  if (!latest || earlier?.length) return false;
  const { data: closed, error: closedError } = await db.rpc("career_pages_closed_v1", { p_user: run.talent_id, p_since: latest.created_at });
  if (closedError) throw new Error(closedError.message);
  return closed === true;
}

/** Whether Harper's latest chat message since signup is past what they have seen of the conversation. */
async function latestChatUnseen(admin: TalentAdminClient, run: CareerBackgroundRun, signupAt: string) {
  if (!run.conversation_id) return false;
  const db = admin as any;
  const [latest, seen] = await Promise.all([
    db.from("talent_messages").select("id").eq("user_id", run.talent_id).eq("conversation_id", run.conversation_id)
      .eq("role", "assistant").gt("created_at", signupAt).order("id", { ascending: false }).limit(1).maybeSingle(),
    db.from("career_conversation_seen").select("message_id")
      .eq("user_id", run.talent_id).eq("conversation_id", run.conversation_id).maybeSingle(),
  ]);
  if (latest.error) throw new Error(latest.error.message);
  if (seen.error) throw new Error(seen.error.message);
  return Boolean(latest.data) && Number(seen.data?.message_id ?? 0) < Number(latest.data.id);
}

/** The fact the follow-up run starts from. */
export async function firstDayFollowupFact(admin: TalentAdminClient, run: CareerBackgroundRun, followup: Extract<FirstDayFollowup, { firstDay: true }>) {
  const since = `This is the first default run since they finished signing up (${formatLlmDateTime(followup.signupAt)} Asia/Seoul), about a day after Harper first wrote to them.`;
  if (followup.answered)
    return `${since} They wrote to Harper, then closed Harper before its message with their first recommendations and have not seen it; Harper had recommended nothing to them before. This email brings those recommendations: what it recommended there is in their opportunities, unseen.`;
  const opening = `${since} They have not answered, written to Harper or reacted to anything it sent since. This email is the follow-up to what Harper sent them:`;
  if (!(await hasMaterial(admin, run.talent_id)))
    return `${opening} Harper still has nothing about their work to search from, so it asks again, in a line, the one thing that lets it recommend.`;
  // The results of their first search come a few minutes after the first message; someone who left before then
  // has not seen them (the conversation's seen mark, /api/talent/chat/seen).
  const unseen = await latestChatUnseen(admin, run, followup.signupAt).catch((error) => {
    console.warn("[career] first-day follow-up: seen state unavailable", { runId: run.id, error: String(error) });
    return false;
  });
  return unseen
    ? `${opening} it brings recommendations. They have not seen Harper's latest chat message: what it recommended there is in their opportunities, unseen.`
    : `${opening} it brings recommendations.`;
}

/** Whether Harper can search for them at all: a finished signup, or material on their profile. */
export async function canSearchFor(admin: TalentAdminClient, userId: string) {
  const { data: setting } = await (admin as any).from("talent_setting").select("is_onboarding_done").eq("user_id", userId).maybeSingle();
  if (setting?.is_onboarding_done) return true;
  return hasMaterial(admin, userId);
}
