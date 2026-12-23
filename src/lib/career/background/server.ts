import { scheduledMatchingIds } from "../matching/workContext";
import { listCoverage } from "@/lib/career/listCoverage";
import { prepareCareerInboxContext } from "./inbox";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { ensureEmailConversation } from "@/lib/email/runtime/store";
import { runCareerChatTurn } from "../chatTurn";
import { enqueueCareerAgentReply } from "../agentReplyQueue";
import { ownsCareerExecution } from "../executionEnvironment";
import { dispatchCareerCheckpoint, resumeCareerAgentAfterWork } from "../agentContinuation";
import { CareerAgentReplyUnavailable, type PrepareCareerAgentTurnArgs } from "../agentTurnRuntime.server";
import { CareerReplyContinuation } from "../capabilities/runtime";
import { assertCareerSourceEventsCurrent, finishCareerSourceEvents, CareerSourceChangedError, readCareerScheduleOrigins } from "../schedules/server";
import { GMAIL_CONNECTED_APPLICATION_EVENT, renderCareerBackgroundInvocation } from "./prompt";
import { CAREER_FIRST_RECOMMENDATIONS_TRIGGER, type CareerBackgroundRun } from "./types";
import * as runStartModule from "./runStart";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { runToolCall, unwrapToolCall } from "@/lib/llm/toolExecution";
import { prepareFollowedCompanies, readPreparedFollowContext, shouldPrepareFollowedCompanies } from "../companies/preparation";
import { withCareerBackgroundToolTrace } from "./toolTrace.server";
import { readCompanyIntroContext, readCompanyIntroFacts } from "./companyIntro";
import { isHarperRuntime } from "../harper/runtimeSwitch";
import { getScheduledCareerModelOptions, isCareerDiscoveryRun, isCareerPeriodicRun, isScheduledCareerRun, periodicSourceOf } from "./scheduledModel";
import type { PeriodicRunFacts } from "./periodicInput";
import { isCareerEmailNoticeRun } from "./unansweredForm";
import { CONNECTION_RUN_TRIGGER } from "@/lib/connections/types";

/** The facts Harper's periodic run starts from. The stalled steps it is shown are
 * recorded on the run, so the next periodic run only counts them while unchanged.
 * Unreadable facts leave the run to what it already has. */
export async function readCareerPeriodicFacts(admin: TalentAdminClient, run: CareerBackgroundRun): Promise<PeriodicRunFacts | null> {
  if (!isCareerPeriodicRun(run)) return null;
  try {
    const { buildPeriodicRunInput, recordPeriodicCoverage } = await import("./periodicInput");
    const facts = await buildPeriodicRunInput({
      admin, userId: run.talent_id, run, scheduleId: periodicSourceOf(run)?.sourceId ?? null, now: new Date(),
    });
    await recordPeriodicCoverage(admin, run.id, facts.stalled.map(step => step.key), facts.candidateFacts, facts.linkedin?.readAt ?? null).catch(error =>
      console.warn("[career] periodic run coverage not saved", { runId: run.id, error: error instanceof Error ? error.message : String(error) }));
    return facts;
  } catch (error) {
    console.warn("[career] periodic run facts unavailable", { runId: run.id, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

const STALL_SKILL_EXTRAS: Record<string, string[]> = {
  interested_no_next_step: ["stall_interested", "stall_interested_route"],
  prepared_not_approved: ["stall_prepared"],
  applied_no_reply: ["stall_no_reply"],
  connected_no_answer: ["stall_connected"],
};

export async function readCareerBackgroundRun(admin: TalentAdminClient, runId: string) {
  const { data, error } = await (admin.from as any)("opportunity_discovery_run").select("*").eq("id", runId).single();
  if (error) throw error;
  if (data.trigger_payload?.runContract !== "career_agent_v1") throw new Error("Not a Career agent invocation");
  return data as CareerBackgroundRun;
}

export async function acceptCareerBackgroundRun(args: { admin: TalentAdminClient; discoveryRunId: string; leaseToken: string }) {
  const run = await readCareerBackgroundRun(args.admin, args.discoveryRunId);
  const conversationId = await ensureEmailConversation(args.admin, run.talent_id, run.conversation_id);
  const { data: accepted, error } = await (args.admin.rpc as any)("accept_career_agent_run", {
    p_run_id: run.id, p_lease_token: args.leaseToken, p_conversation_id: conversationId,
  });
  if (error) throw error;
  if (accepted.status === "handed_off") {
    // The durable ledger already owns recovery if the queue response is lost.
    await enqueueCareerAgentReply({ userId: run.talent_id, conversationId, replyId: accepted.trigger_payload.agentInvocation.replyId,
      backgroundRunId: run.id, checkpointKey: `accepted:${run.id}` });
  }
  return { accepted: true, status: accepted.status, discoveryRunId: run.id };
}

/**
 * A run whose reply has completed: what follows it, then its sources are finished. Until they are, the recovery scan
 * keeps coming back to it, so a step lost here is taken again. The first message after signup is followed by the
 * message with its search's results (runStart.ts).
 */
async function finishCompletedCareerRun(admin: TalentAdminClient, run: CareerBackgroundRun) {
  if (run.trigger === "conversation_completed" && isHarperRuntime())
    await runStartModule.queueFirstRecommendations(admin, run);
  // Their opportunities page stops saying that Harper is looking (harper/categoryRuns.ts).
  if (run.trigger === CONNECTION_RUN_TRIGGER) await (await import("../harper/categoryRuns")).finishCategoryFill(admin, run)
    .catch(error => console.warn("[career] category fill not finished", { runId: run.id, error: error instanceof Error ? error.message : String(error) }));
  // Someone else's request that this run read for them shows on their page from here on (harper/connectionWakes.ts).
  if (run.trigger === CONNECTION_RUN_TRIGGER) await (await import("../harper/connectionWakes")).finishAskRun(admin, run)
    .catch(error => console.warn("[career] ask not marked as read for them", { runId: run.id, error: error instanceof Error ? error.message : String(error) }));
  await finishCareerSourceEvents({ admin, run });
}

/**
 * Whether the person has just written and waits for the answer. A run about their requests or their opportunities page
 * (CONNECTION_RUN_TRIGGER) often goes on while they are in the conversation, and a conversation runs one reply at a time:
 * such a run starts after that answer, and one under way steps aside for it and goes on afterwards. Only for a few
 * minutes: an answer that itself waits on something long (a browser) holds nothing back.
 */
const ANSWER_FIRST_MS = 180_000;
async function personWaitsForAnswer(args: BackgroundRunScope): Promise<boolean> {
  const { data, error } = await (args.admin.from as any)("talent_external_operations").select("id")
    .eq("user_id", args.userId).eq("conversation_id", args.conversationId).eq("kind", "career_invocation")
    .is("parent_id", null).neq("status", "completed").gte("created_at", new Date(Date.now() - ANSWER_FIRST_MS).toISOString()).limit(1);
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}

type BackgroundRunScope = { admin: TalentAdminClient; userId: string; conversationId: string; runId: string };
type ReplyClaim = { p_user_id: string; p_conversation_id: string; p_reply_id: string; p_claim_id: string };

/**
 * One delivery of a run at a time. The run's reply is claimed in the conversation before anything is read or
 * prepared, so a second delivery of the same run (queue redelivery, a continuation racing the release, a recovery
 * publish) stops at the claim instead of preparing the run again. Returning false asks the queue to try again shortly.
 */
export async function processCareerBackgroundRun(args: BackgroundRunScope): Promise<false | void> {
  let run = await readCareerBackgroundRun(args.admin, args.runId);
  if (run.talent_id !== args.userId || run.conversation_id !== args.conversationId) throw new Error("Background invocation owner mismatch");
  if (run.status === "completed") {
    await (await import("./signupMailRun")).resumeSignupMail(args.admin, run);
    await finishCompletedCareerRun(args.admin, run);
    return;
  }
  if (run.status !== "handed_off") return;
  const replyId = run.trigger_payload.agentInvocation?.replyId;
  if (!replyId) throw new Error("Background invocation has not been accepted");
  if (run.trigger === CONNECTION_RUN_TRIGGER && await personWaitsForAnswer(args).catch(() => false)) return false;
  const identity = { p_user_id: args.userId, p_conversation_id: args.conversationId, p_reply_id: replyId, p_claim_id: crypto.randomUUID() };
  const { data: claim, error: claimError } = await (args.admin.rpc as any)("claim_career_agent_turn", identity);
  if (claimError) throw claimError;
  if (!claim?.accepted) {
    // Another reply, or another delivery of this one, holds the conversation.
    if (!claim?.completed) return false;
    run = await readCareerBackgroundRun(args.admin, args.runId);
    if (run.status === "completed") await finishCompletedCareerRun(args.admin, run);
    return;
  }
  try {
    return await processClaimedCareerBackgroundRun(args, run, identity);
  } finally {
    // The turn releases or finishes its own claim; this frees it when the run returned before the turn took it over.
    const released = await (args.admin.rpc as any)("release_career_agent_turn", identity);
    if (released.error) console.warn("[career-background] reply claim not released", { runId: run.id, error: released.error.message });
  }
}

async function processClaimedCareerBackgroundRun(args: BackgroundRunScope, claimedRun: CareerBackgroundRun, identity: ReplyClaim): Promise<false | void> {
  let deadlineAt = Date.now() + 1_150_000;
  let run = claimedRun;
  // The message with the first search's results stands on Harper's runtime (runStart.ts); after a switch back to the
  // legacy runtime there is no search or event for it.
  if (run.trigger === CAREER_FIRST_RECOMMENDATIONS_TRIGGER && !isHarperRuntime()) {
    const result = await (args.admin.rpc as any)("cancel_career_background_run", {
      p_run_id: run.id, p_reason: "first_recommendations_needs_harper_runtime",
    });
    if (result.error) throw result.error;
    return;
  }
  try { await assertCareerSourceEventsCurrent({ admin: args.admin, run }); }
  catch (error) {
    if (error instanceof CareerSourceChangedError) {
      const result = await (args.admin.rpc as any)("cancel_career_background_run", { p_run_id: run.id, p_reason: error.message });
      if (result.error) throw result.error;
      return;
    }
    throw error;
  }
  // An unfinished signup's default run is a fixed email unless they came through a Harper email (signupMailRun.ts).
  if (isHarperRuntime() && await (await import("./signupMailRun")).runSignupMail(args.admin, run)) {
    await finishCareerSourceEvents({ admin: args.admin, run });
    return;
  }
  // The first default run after signup is the follow-up to Harper's first messages, a day later; someone who answered
  // doesn't need it, and the cadence goes on (Shaun 12/01; runStart.ts).
  const firstDayFollowup = isHarperRuntime()
    ? await runStartModule.readFirstDayFollowup(args.admin, run).catch((error) => {
      console.warn("[career] first-day follow-up not read", { runId: run.id, error: String(error) });
      return { firstDay: false as const };
    })
    : { firstDay: false as const };
  if (firstDayFollowup.firstDay && firstDayFollowup.answered && !firstDayFollowup.resultsUnseen
    && (run.trigger_payload.sourceEvents ?? []).length === 1) {
    const result = await (args.admin.rpc as any)("cancel_career_background_run", {
      p_run_id: run.id, p_reason: "first_day_followup_not_needed: they are already talking with Harper",
    });
    if (result.error) throw result.error;
    return;
  }
  const continuesChat = run.trigger === "conversation_completed" || run.trigger === "gmail_connected" ||
    run.trigger === CAREER_FIRST_RECOMMENDATIONS_TRIGGER;
  const emailNotice = isCareerEmailNoticeRun(run);
  // News from another person about a request (harper/connectionWakes.ts): like a notice, it is about one thing.
  const connectionWake = run.trigger === CONNECTION_RUN_TRIGGER;
  // Pending discovery events belong to their own runs, not to a notice.
  if (!continuesChat && !emailNotice && !connectionWake) {
    const { admitDiscoveryEvents } = await import("../resources/discovery");
    await admitDiscoveryEvents(args.admin, args.userId, run.id);
    run = await readCareerBackgroundRun(args.admin, args.runId);
  }
  // A room's request is looked for in the room, and there is nothing left for this person's own conversation.
  if (connectionWake && isHarperRuntime()
    && await (await import("../harper/connectionWakes")).lookForRoom(args.admin, { personId: args.userId, payload: run.trigger_payload.connection })) {
    const result = await (args.admin.rpc as any)("cancel_career_background_run", {
      p_run_id: run.id, p_reason: "looked_in_the_room: this request belongs to a room, and its run was there",
    });
    if (result.error) throw result.error;
    return;
  }
  const invocation = run.trigger_payload.agentInvocation;
  if (!invocation?.replyId) throw new Error("Background invocation has not been accepted");
  const prepare = async () => unwrapToolCall(await runToolCall(
    () => prepareFollowedCompanies({ admin: args.admin, run }),
    { name: "prepare_followed_companies", input: { runId: run.id } },
  ));
  const preparation = run.trigger_payload.createdBy === "career_dev_controls"
    ? await withCareerBackgroundToolTrace(args, prepare) : await prepare();
  if (!preparation.ready) return; // Existing recovery resumes this same invocation.
  const followedContext = shouldPrepareFollowedCompanies(run)
    ? await readPreparedFollowContext(args.admin, args.userId, preparation.state) : "";
  // User instructions or consent may have changed while preparation ran.
  try { await assertCareerSourceEventsCurrent({ admin: args.admin, run }); }
  catch (error) {
    if (!(error instanceof CareerSourceChangedError)) throw error;
    const result = await (args.admin.rpc as any)("cancel_career_background_run", { p_run_id: run.id, p_reason: error.message });
    if (result.error) throw result.error;
    return;
  }
  const { data: history, error: historyError } = run.trigger === "gmail_connected" ? { data: null, error: null } : await args.admin.from("career_email_messages")
    .select("id,subject,body_text,occurred_at").eq("talent_id", args.userId).eq("direction", "outbound").eq("status", "sent")
    .order("occurred_at", { ascending: false }).limit(6);
  if (historyError) throw historyError;
  const inboxContext = run.trigger === "gmail_connected" ? { text: "", meetingScheduleVersions: {}, mailSources: [] } : await prepareCareerInboxContext({
    admin: args.admin, userId: args.userId, run,
  });
  const { readAgentCorrespondence } = await import("@/lib/agentContacts/read");
  const correspondence: string[] = [];
  for (const event of run.trigger_payload.sourceEvents ?? []) {
    if (event.sourceKind !== "agent_contact") continue;
    const result = await readAgentCorrespondence({
      kind: "career", talentId: args.userId, conversationId: args.conversationId,
      backgroundRunId: run.id,
    }, { contextMessageId: event.sourceId });
    correspondence.push(result.modelOutput);
  }
  const historyText = (history ?? []).slice(0, 5).map(row => `Sent email ${row.id}, ${formatLlmDateTime(row.occurred_at)} Asia/Seoul\nSubject: ${row.subject}\n${row.body_text}`).join("\n\n");
  const companyIntroContext = await readCompanyIntroContext(args.admin, run);
  // A role the company side selected for them, or whose process ended, comes with its facts, the employer's card
  // and where it stands for them (redesign.json: talent_selection and closures bundles).
  const sourceRoleContext = isHarperRuntime() ? await readSourceRoleContext(args.admin, args.userId, run) : "";
  // An introduction still waiting on the company (3 and 7 days): what may be told about it (Shaun 12/01).
  const introductionWaiting = isHarperRuntime()
    ? await (await import("./introductionWaiting")).readIntroductionWaitingFacts(args.admin, run).catch((error) => {
      console.warn("[career-background] waiting introduction facts unavailable", { runId: run.id, error: String(error) });
      return "";
    })
    : "";
  const {reserveAgentExecution,settleAgentExecution,AgentContactBudgetExhaustedError}=await import('@/lib/agentContacts/executionBudget');
  const budgetAnchor=String(run.trigger_payload.agentContactBudgetAnchor ?? '');
  const budgetKey=`career:${run.id}:${crypto.randomUUID()}`;
  if(budgetAnchor) {
    try {deadlineAt=Math.min(deadlineAt,Date.now()+1000*await reserveAgentExecution(budgetAnchor,budgetKey,430));}
    catch(error) {
      if(!(error instanceof AgentContactBudgetExhaustedError)) throw error;
      const result=await (args.admin.rpc as any)('cancel_career_background_run',{p_run_id:run.id,p_reason:error.message});
      if(result.error) throw result.error;
      return;
    }
  }
  try {
    const sourceEvents = run.trigger_payload.sourceEvents ?? [];
    const matchingIds = scheduledMatchingIds(sourceEvents);
    const researchMatchingId = matchingIds.length === 1 && sourceEvents.every(
      (event: { targetRefs?: { matchingId?: string } }) => event.targetRefs?.matchingId === matchingIds[0]
    ) ? matchingIds[0] : undefined;
    const { readPreviousConclusions } = await import("./conclusions");
    const previousConclusions = await readPreviousConclusions(args.admin, { userId: args.userId, runId: run.id, sourceEvents });
    // The nightly memory review keeps the files as they are now on the run, so its changes can be undone,
    // and starts from the day as the records hold it: the whole conversation in original words (its
    // history holds only the rolling summary and what came after), the day's reactions, runs,
    // recommendations and searches, and its earlier journal (README 6.6, harness 4.6).
    const memoryReview = run.trigger === "career_memory_review" ? await import("./memoryReview") : null;
    if (memoryReview) await memoryReview.keepMemorySnapshot(args.admin, run.id, await memoryReview.snapshotMemory(args.admin, args.userId));
    const reviewDay = String(run.trigger_payload?.reviewDay ?? "");
    const reviewDayStart = memoryReview ? memoryReview.reviewDayStart(reviewDay) : null;
    const reviewReactions = memoryReview
      ? [
        await memoryReview.reviewDayRecord(args.admin, args.userId, reviewDay).catch(() => `What happened on ${reviewDay} could not be read from the records; records/conversation/ still opens.`),
        await memoryReview.reviewDayReactions(args.admin, args.userId, reviewDay).catch(() => ""),
      ].filter(Boolean).join("\n\n")
      : "";
    // Someone Harper has never searched for gets their first saved search before the default run, so the run
    // starts from candidates like every other (firstSearch.ts). Not for someone who left the signup form with
    // nothing on their profile: there is nothing to search from.
    const runStart = isHarperRuntime() ? runStartModule : null;
    const firstSearch = runStart && periodicSourceOf(run) && await runStart.canSearchFor(args.admin, args.userId)
      ? await (await import("./firstSearch")).prepareFirstSearch({ admin: args.admin, userId: args.userId })
        .catch(error => { console.warn("[career] first search not prepared", { runId: run.id, error: String(error) }); return ""; })
      : "";
    // The first message after signup goes out right away, and their first search's results follow in a message of
    // their own (Shaun 12/01; runStart.ts).
    const firstMessage = runStart
      ? await runStart.signupMessageInput(args.admin, run).catch(error => {
        console.warn("[career] signup message input unavailable", { runId: run.id, error: String(error) });
        return [] as string[];
      })
      : [];
    // The saved search's candidates (chatTurn) and the previous conclusion (above) already reach this runtime.
    const periodic = await readCareerPeriodicFacts(args.admin, run);
    const periodicInput = periodic ? await import("./periodicInput") : null;
    const periodicText = periodic && periodicInput ? periodicInput.renderPeriodicRunFacts(periodic) : "";
    // Harper runtime: the run row becomes the event (buildBackgroundRunEvent); what the run starts
    // from — candidates, changes since the last run, stalled steps, correspondence, inbox state and
    // sent mail — comes up front as the work bundle instead of an instruction text.
    // Outside text this input carries: a company's messages or introduction request, mail from an appointment's thread.
    const externalSources = [
      ...(run.trigger_payload.sourceEvents ?? []).filter((event: { sourceKind?: string }) =>
        (event.sourceKind === "agent_contact" && correspondence.length) || (event.sourceKind === "company_intro" && companyIntroContext))
        .map((event: { rootId?: unknown; sourceId?: unknown }) => ({ type: "company", originId: String(event.rootId ?? event.sourceId ?? "") || null })),
      ...((inboxContext as { mailSources?: Array<{ type: string; originId: string | null }> }).mailSources ?? []),
      // Their LinkedIn page as read for this run (linkedinRecheck.ts).
      ...(periodic?.linkedin ? [{ type: "linkedin", originId: periodic.linkedin.url }] : []),
    ];
    // News of a room's request is said in the room's conversation first (harper/connectionWakes.ts tellRoom); this
    // run, for the member who made the request, starts from what was said there.
    if (connectionWake && isHarperRuntime() && run.trigger_payload.connection) {
      run.trigger_payload.connection = await (await import("../harper/connectionWakes")).joinGathered(args.admin, { runId: run.id, personId: args.userId, payload: run.trigger_payload.connection })
        .catch(error => { console.warn("[career] gathered news not joined", { runId: run.id, error: String(error) }); return run.trigger_payload.connection; });
    }
    const roomNews = connectionWake && isHarperRuntime()
      ? await (await import("../harper/connectionWakes")).tellRoom(args.admin, { runId: run.id, personId: args.userId, payload: run.trigger_payload.connection })
        .catch(error => { console.warn("[career] room not told", { runId: run.id, error: String(error) }); return ""; })
      : "";
    const categoryBundle = connectionWake && isHarperRuntime()
      ? await (await import("../harper/categoryRuns")).categoryWorkBundle(args.admin, run) : [];
    if (roomNews) run.trigger_payload.connection = { ...run.trigger_payload.connection, toldRoom: true };
    const harper = isHarperRuntime() ? {
      backgroundRun: run,
      ...(externalSources.length ? { externalSources } : {}),
      // A stalled step the run is shown wakes it with that work's skill (redesign README 6.10).
      skillExtras: [...new Set((periodic?.stalled ?? []).flatMap(step => STALL_SKILL_EXTRAS[step.kind] ?? []))],
      backgroundExtra: {
        ...(periodic?.everyDays ? { everyDays: periodic.everyDays } : {}),
        companyIntro: await readCompanyIntroFacts(args.admin, run).catch(() => null),
        schedules: await readRunScheduleOrigins(args.admin, args.userId, sourceEvents),
      },
      candidatesIncluded: Boolean(periodic),
      ...(memoryReview && reviewDayStart ? { historyBefore: reviewDayStart } : {}),
      workBundle: [
        ...firstMessage,
        firstDayFollowup.firstDay && (!firstDayFollowup.answered || firstDayFollowup.resultsUnseen) && runStart
          ? await runStart.firstDayFollowupFact(args.admin, run, firstDayFollowup) : "",
        firstSearch, reviewReactions, roomNews, ...categoryBundle,
        ...(periodic && periodicInput ? periodicInput.periodicWorkBundle(periodic) : [previousConclusions]),
        sourceRoleContext, introductionWaiting, ...correspondence, followedContext, inboxContext.text,
        history?.length ? `Sent email history (${listCoverage(Math.min(history.length, 5), history.length > 5)}):\n${historyText}` : "",
      ].filter((section): section is string => Boolean(section && section.trim())),
    } : undefined;
    // Preparation can outlast the claim's lease; the same claim is taken again, with the state the turn starts from.
    const renewed = await (args.admin.rpc as any)("claim_career_agent_turn", identity);
    if (renewed.error) throw renewed.error;
    if (!renewed.data?.accepted) {
      if (!renewed.data?.completed) return false;
      throw new CareerAgentReplyUnavailable(identity.p_reply_id, true);
    }
    const claimed: NonNullable<PrepareCareerAgentTurnArgs["claimedInbox"]> = { claimId: identity.p_claim_id, state: renewed.data.state };
    const execute = () => runCareerChatTurn({
      admin: args.admin, userId: args.userId, conversationId: args.conversationId, userMessage: null,
      ...(run.trigger === "gmail_connected" ? { applicationEvent: GMAIL_CONNECTED_APPLICATION_EVENT } : {}),
      agentReplyId: invocation.replyId, claimedInbox: claimed,
      // News from another person runs on the conversation's own model, not the scheduled runs' one: its whole point
      // is the email, and on the scheduled model the run ended on a final text without sending it in 4 of 14 runs,
      // against 0 of 9 on the conversation's model (docs/evaluation/harper-redesign-comparison, 2026-12-22).
      ...(isScheduledCareerRun(run) || emailNotice || memoryReview ? getScheduledCareerModelOptions() : {}),
      backgroundInvocation: {
        runId: run.id,
        trigger: run.trigger,
        scheduledWork: isScheduledCareerRun(run),
        periodic: isCareerPeriodicRun(run),
        discovery: isScheduledCareerRun(run) && isCareerDiscoveryRun(run),
        matchingIds, researchMatchingId,
        ...(continuesChat ? { replyChannel: "chat" as const } : {}),
        ...(run.trigger === "gmail_connected" ? { gmailConnectionGeneration: run.trigger_payload.gmailConnectionGeneration } : {}),
        meetingScheduleVersions: inboxContext.meetingScheduleVersions,
        sourceMessageCursor: Number(invocation.sourceMessageCursor ?? 0),
      },
      proactiveContext: [renderCareerBackgroundInvocation(run), previousConclusions, periodicText, companyIntroContext, ...correspondence, followedContext, inboxContext.text, history && `Sent email history (${listCoverage(Math.min(history?.length ?? 0, 5), (history?.length ?? 0) > 5)}):\n${historyText}`].filter(Boolean).join("\n\n"),
      ...(harper ? { harper } : {}),
      suppressOnboarding: true, skipConversationWrites: true,
      usageLabel: "career:background-agent", deadlineAt,
      ...(connectionWake ? { yieldWhen: () => personWaitsForAnswer(args) } : {}),
      onAgentCheckpoint: checkpoint => dispatchCareerCheckpoint({ ...args, checkpoint }).then(() => undefined),
    });
    if (run.trigger_payload.createdBy === "career_dev_controls")
      await withCareerBackgroundToolTrace(args, execute);
    else await execute();
  } catch (error) {
    if (error instanceof CareerReplyContinuation) return;
    if (!(error instanceof CareerAgentReplyUnavailable && error.completed)) throw error;
  } finally {
    if(budgetAnchor) await settleAgentExecution(budgetAnchor,budgetKey);
  }
  run = await readCareerBackgroundRun(args.admin, args.runId);
  if (run.status === "completed") await finishCompletedCareerRun(args.admin, run);
}

export async function recoverCareerBackgroundRuns(admin: TalentAdminClient) {
  const { data, error } = await (admin.from as any)("opportunity_discovery_run").select("id,talent_id,conversation_id,status,trigger,trigger_payload,coverage,completed_at")
    .eq("trigger_payload->>runContract", "career_agent_v1").in("status", ["handed_off", "completed"])
    .is("coverage->>sourceEventsFinishedAt", null).order("updated_at").limit(20);
  if (error) throw error;
  // The scan is already bounded to 20 durable runs. Each run has independent
  // ownership, so a slow receipt must not consume the HTTP budget of the rest.
  const results = await Promise.allSettled((data ?? []).map(async (run: any) => {
    // Advance the recovery scan even while a child is still running, so a
    // waiting first page cannot starve later candidates.
    const touched = await (admin.from as any)("opportunity_discovery_run").update({ updated_at: new Date().toISOString() }).eq("id", run.id).eq("status", run.status);
    if (touched.error) throw touched.error;
    // A run started from a developer's machine on the shared database is that machine's to finish; production
    // took such runs and answered them with its own code (2026-11-27). Runs without the mark are production's.
    if (!ownsCareerExecution(run.trigger_payload?.agentInvocation?.executionEnvironment)) return;
    if (run.status === "completed") {
      // A fixed signup email not confirmed sent goes out before the run leaves the scan (signupMailRun.ts).
      await (await import("./signupMailRun")).resumeSignupMail(admin, run);
      await finishCompletedCareerRun(admin, run);
      return;
    }
    const replyId = run.trigger_payload.agentInvocation?.replyId;
    if (!replyId || !run.conversation_id) return;
    const state = await (admin.from as any)("talent_agent_runtime").select("state").eq("user_id", run.talent_id).eq("conversation_id", run.conversation_id).maybeSingle();
    if (state.error) throw state.error;
    // A delivery holds this reply's claim from before it prepares the run until the turn ends: it is running, not lost.
    const active = state.data?.state?.activeReply;
    if (active?.replyId === replyId && Date.parse(String(active.expiresAt ?? "")) > Date.now()) return;
    if (state.data?.state?.checkpoints?.[replyId]) {
      await resumeCareerAgentAfterWork({ admin, userId: run.talent_id, conversationId: run.conversation_id, replyId });
    } else if (state.data?.state?.completedReplyIds?.[replyId] === undefined) {
      await enqueueCareerAgentReply({ userId: run.talent_id, conversationId: run.conversation_id, replyId, backgroundRunId: run.id,
        checkpointKey: `recover:${Math.floor(Date.now() / 120000)}` });
    }
  }));
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
  return { inspected: data?.length ?? 0 };
}

/** The roles a daily source is about, as get_role_context shows them, so the run starts from them. Only stored
 * overviews and cards are read: a run is not held up researching while it reads (redesign README 6.2). */
async function readSourceRoleContext(admin: TalentAdminClient, userId: string, run: CareerBackgroundRun) {
  const roleIds = [...new Set((run.trigger_payload.sourceEvents ?? []).flatMap((event: Record<string, any>) =>
    ["talent_selection", "process_closure", "introduction_waiting"].includes(event.sourceKind) ? (Array.isArray(event.roleIds) ? event.roleIds : [])
      : event.sourceKind === "role_closure" && event.sourceId ? [event.sourceId] : []).map(String))] as string[];
  if (!roleIds.length) return "";
  try {
    const { readRoleContextBundle } = await import("@/lib/career/harper/roleBundle");
    return await readRoleContextBundle(admin, userId, roleIds);
  } catch (error) {
    // The run can still read the roles itself; the event names them.
    console.warn("[career-background] source role context unavailable", { runId: run.id, error: error instanceof Error ? error.message : String(error) });
    return "";
  }
}

/** The person's message behind each schedule this run continues (Harper's default run has none to show). */
async function readRunScheduleOrigins(admin: TalentAdminClient, userId: string, sourceEvents: unknown) {
  const events = Array.isArray(sourceEvents) ? sourceEvents as Array<{ sourceKind?: unknown; scheduleKey?: unknown; sourceId?: unknown }> : [];
  const scheduleIds = [...new Set(events
    .filter(event => event?.sourceKind === "schedule" && event.scheduleKey !== "career_check_in" && event.sourceId)
    .map(event => String(event.sourceId)))];
  if (!scheduleIds.length) return null;
  // The instruction still comes with the event; this only adds the person's own words beside it.
  return readCareerScheduleOrigins({ admin, userId, scheduleIds }).catch(error => {
    console.warn("[career] schedule origins not read", { userId, error: error instanceof Error ? error.message : String(error) });
    return null;
  });
}
