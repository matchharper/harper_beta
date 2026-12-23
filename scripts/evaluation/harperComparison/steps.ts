/**
 * The steps of a scenario (docs/evaluation/harper-redesign-comparison/scenarios-v2.json). Each step enters through
 * the path production takes for it, so the runtime meets the same messages, events and rows a person would cause:
 * a chat message or a card button, a form answer, the first contact after signup, a scheduled or daily run with its
 * source events, a company message in an introduction, a company's own introduction request, a return visit and an
 * email reply. Rows only an outside system writes (a company decision, a daily source) are written as that system does.
 */
import { randomUUID } from "node:crypto";
import { isConnectionStep, runConnectionStep } from "./connectionSteps";

export { connectionState } from "./connectionSteps";

type Row = Record<string, any>;

export type StepContext = {
  admin: any;
  userId: string;
  conversationId: string;
  persona: Row;
  caseId: string;
  scheduleAfter: (work: () => Promise<void>) => void;
  /** The default reservation production makes when signup finishes (seed.ts checkInSchedule). */
  checkIn: () => Row;
  /** The dataset's personas, for steps where other people act (connectionSteps.ts). */
  dataset?: Row;
};

const TIME_ZONE = "Asia/Seoul";
const nowIso = () => new Date().toISOString();
const lastMessageId = (admin: any) => Math.max(0, ...admin.tables.talent_messages.map((row: Row) => Number(row.id) || 0));
const newMessages = (admin: any, after: number, type: string) =>
  admin.tables.talent_messages.filter((row: Row) => Number(row.id) > after && row.message_type === type);

function addUserMessage(ctx: StepContext, content: string, extra: Row = {}) {
  const row = {
    id: ctx.admin.nextId("talent_messages"), user_id: ctx.userId, conversation_id: ctx.conversationId, role: "user", content,
    message_type: "chat", payload: {}, thinking_logs: null, is_mobile: false, created_at: nowIso(), ...extra,
  };
  ctx.admin.tables.talent_messages.push(row);
  return row;
}

/** Continuations a reply may take before the step gives up, as the reply queue would keep resuming it. */
const CONTINUATIONS = 3;

async function chatTurn(ctx: StepContext, row: Row, extra: Row = {}) {
  const { runCareerChatTurn } = await import("@/lib/career/chatTurn");
  const { CareerReplyContinuation } = await import("@/lib/career/capabilities/runtime");
  for (let attempt = 0; ; attempt++) {
    try {
      return await runCareerChatTurn({
        admin: ctx.admin, userId: ctx.userId, conversationId: ctx.conversationId, userMessage: null, existingSourceMessage: row as any,
        agentReplyId: `eval:${ctx.caseId}:${row.id}`, timeZone: TIME_ZONE, deadlineAt: Date.now() + 420_000, abortSignal: AbortSignal.timeout(450_000),
        usageLabel: `eval/harper-redesign/${ctx.caseId}`, scheduleAfter: ctx.scheduleAfter,
        // The chat model the person picked in Career (CareerTextModelPicker); unset runs the default.
        ...(process.env.HARPER_EVAL_CHAT_MODEL ? { textChatModel: process.env.HARPER_EVAL_CHAT_MODEL } : {}),
        // Anthropic effort for that chat model (low|medium|high); unset keeps the chat path's own setting (medium).
        ...(process.env.HARPER_EVAL_CHAT_EFFORT ? { assistantAnthropicEffort: process.env.HARPER_EVAL_CHAT_EFFORT } : {}),
        ...extra,
      } as any);
    } catch (error) {
      // A reply that reached its deadline is saved at its checkpoint; the reply queue resumes the same reply (agentReplyWorker).
      if (!(error instanceof CareerReplyContinuation) || attempt >= CONTINUATIONS) throw error;
    }
  }
}

/** A run already handed to Harper, as accept_career_agent_run leaves it, processed as the reply worker does. */
export async function backgroundRun(ctx: StepContext, row: Row) {
  const runId = row.id ?? randomUUID();
  const at = nowIso();
  const run = {
    talent_id: ctx.userId, conversation_id: ctx.conversationId, status: "handed_off", run_mode: "refresh", dedupe_key: `eval:${runId}`,
    created_at: at, updated_at: at, ...row, id: runId,
    // A run queued by the app itself (the first search's results) keeps the invocation it was queued with.
    trigger_payload: { runContract: "career_agent_v1", ...row.trigger_payload,
      agentInvocation: row.trigger_payload?.agentInvocation
        ?? { replyId: `background:${runId}`, sourceMessageCursor: lastMessageId(ctx.admin), acceptedAt: at } },
  };
  const existing = (ctx.admin.tables.opportunity_discovery_run ??= []).find((item: Row) => item.id === runId);
  if (existing) Object.assign(existing, run); else ctx.admin.tables.opportunity_discovery_run.push(run);
  const { processCareerBackgroundRun } = await import("@/lib/career/background/server");
  const ended = () => ctx.admin.rpcCalls.some((call: Row) => call.ok && call.args?.p_run_id === runId
    && ["finish_career_background_reply", "cancel_career_background_run"].includes(call.name));
  // A run that reached its deadline returns with its reply saved at a checkpoint; the queue runs it again from there.
  for (let attempt = 0; ; attempt++) {
    const result = await processCareerBackgroundRun({ admin: ctx.admin, userId: ctx.userId, conversationId: ctx.conversationId, runId } as any);
    if (ended() || attempt >= CONTINUATIONS) return result;
  }
}

/** The message with the first search's results, queued once the first message went out (background/runStart.ts). */
async function firstRecommendations(ctx: StepContext) {
  const queued = (ctx.admin.tables.opportunity_discovery_run ?? []).find((row: Row) =>
    row.talent_id === ctx.userId && row.trigger === "career_first_recommendations" && row.status === "handed_off");
  return queued ? backgroundRun(ctx, queued) : undefined;
}

function roleOf(ctx: StepContext, roleId: string) {
  const role = ctx.admin.tables.company_roles.find((row: Row) => row.role_id === roleId);
  if (!role) throw new Error(`No role ${roleId}`);
  const company = ctx.admin.tables.company_workspace.find((row: Row) => row.company_workspace_id === role.company_workspace_id);
  return { role, company, label: role.name === company?.company_name ? role.name : `${company?.company_name} · ${role.name}` };
}

const recommendationFor = (ctx: StepContext, roleId: string) =>
  [...ctx.admin.tables.talent_opportunity_recommendation].reverse().find((row: Row) => row.talent_id === ctx.userId && row.role_id === roleId);

/** A daily source as record_career_daily_source stores it, with the event the batch run carries. */
async function dailySource(ctx: StepContext, source: Row) {
  const at = nowIso();
  let kind: string, id: string, revision = "1", event: Row;
  if (source.kind === "process_closure") {
    const rec = recommendationFor(ctx, source.role);
    if (!rec) throw new Error(`process_closure needs a recommendation for ${source.role}`);
    // setOrgCandidateStage: the company's decision, its private note and the stage it left.
    const progress = { id: randomUUID(), talent_id: ctx.userId, role_id: source.role, kind: "org_stage_change", created_at: at,
      metadata: { stage: "process_stopped", previousStage: source.previousStage ?? "pending_connection", stopNote: source.note ?? null,
        reasonTags: source.reasonTags ?? [], notifyCandidateOnClosure: true, decisionChannel: "web" } };
    (ctx.admin.tables.talent_progress ??= []).push(progress);
    Object.assign(rec, { processed_stage: "process_stopped", updated_at: at });
    kind = "process_closure"; id = progress.id;
    event = { roleIds: [source.role], recommendationId: rec.id,
      summary: "The company ended this existing candidate process. Check its current state and communicate the outcome; private company notes are not candidate-facing reasons." };
  } else if (source.kind === "talent_selection") {
    // A company-first search run selects the person for the role (career_internal_selection_available_v1 reads it).
    const role = (ctx.admin.tables.company_roles ?? []).find((row: Row) => row.role_id === source.role);
    if (!role) throw new Error(`talent_selection needs role ${source.role}`);
    const searchRun = { id: randomUUID(), company_workspace_id: role.company_workspace_id, scheduled_slot: at, trigger_reason: "scheduled",
      status: "completed", available_at: at, selection_committed_at: at, started_at: at, finished_at: at, created_at: at, updated_at: at };
    (ctx.admin.tables.company_first_search_runs ??= []).push(searchRun);
    const review = { id: randomUUID(), talent_id: ctx.userId, opportunity_id: source.role, run_id: searchRun.id, decision: "candidate_first",
      closed_at: null, recommendation_id: null, discovery_run_id: null, not_before: null, reviewed_at: at, created_at: at, updated_at: at,
      reason: source.reason ?? "", criteria_evaluations: [], input_fingerprint: `eval:${randomUUID()}` };
    (ctx.admin.tables.talent_opportunity_matching_review ??= []).push(review);
    kind = "talent_selection"; id = review.id;
    event = { roleIds: [source.role], summary: source.summary ?? "Harper selected a Harper-connected role for this person." };
  } else if (source.kind === "appointment") {
    const startsAt = new Date(Date.now() + Number(source.startsInHours ?? 3) * 3_600_000).toISOString();
    const meeting = { id: randomUUID(), talent_id: ctx.userId, role_id: source.role ?? null, scheduling_source: "external", title: source.title,
      content: source.content ?? "", timezone: TIME_ZONE, confirmed_start_at: startsAt,
      confirmed_end_at: source.minutes ? new Date(Date.parse(startsAt) + source.minutes * 60_000).toISOString() : null,
      status: "confirmed", version: 1, source_key: `eval:${randomUUID()}`, source_refs: {}, created_at: at, updated_at: at };
    (ctx.admin.tables.meeting_schedules ??= []).push(meeting);
    kind = "appointment"; id = meeting.id;
    event = { targetRefs: { meetingScheduleIds: [meeting.id] }, startsAt, summary: source.title };
  } else throw new Error(`Unknown daily source ${source.kind}`);
  const { error } = await ctx.admin.rpc("record_career_daily_source", { p_talent: ctx.userId, p_kind: kind, p_id: id, p_revision: revision, p_at: at, p_event: event });
  if (error) throw new Error(`record_career_daily_source: ${error.message}`);
  const row = (ctx.admin.tables.career_daily_sources ?? []).find((item: Row) => item.source_kind === kind && String(item.source_id) === id);
  if (!row) throw new Error("The daily source was not recorded");
  return { ...row.event, sourceKind: kind, sourceId: id, revision, occurredAt: row.event?.occurredAt ?? at, dailySourceId: row.id };
}

export async function runStep(ctx: StepContext, step: Row): Promise<any> {
  // Requests between people (connectionSteps.ts): the other people's actions, wakes and room conversations.
  if (isConnectionStep(step.type)) {
    if (!ctx.dataset) throw new Error("A connections step needs the dataset's personas");
    return runConnectionStep(ctx, step, ctx.dataset, row => backgroundRun(ctx, row));
  }
  switch (step.type) {
    case "chat":
      return chatTurn(ctx, addUserMessage(ctx, step.message, step.messageType ? { message_type: step.messageType } : {}));
    // The chat button for more open positions (ConversationStarterActions → CareerFlowProvider): its own message type.
    case "more_positions":
      return chatTurn(ctx, addUserMessage(ctx, step.message ?? "기회 더 찾아줘", { message_type: "open_position_recommendation_request" }));

    // Card buttons (CareerHistoryPanel, ApplyWithHarperButton): the posting is saved, then the request goes to chat.
    case "apply_with_harper": {
      const { role, label } = roleOf(ctx, step.role);
      const rec = recommendationFor(ctx, step.role);
      if (rec) Object.assign(rec, { saved_stage: rec.saved_stage ?? "saved", updated_at: nowIso() });
      const { appendCareerOpportunityMentionMetadata } = await import("@/lib/career/opportunityMentionText");
      return chatTurn(ctx, addUserMessage(ctx, appendCareerOpportunityMentionMetadata(
        `${label}에 지원할게. 지원 방법을 알아보고 필요한 자료를 준비해서 보여줘.`, [{ label, roleId: role.role_id }])));
    }
    // /jobs "Talk to Harper" for a Harper-connected posting: the drafted message with the posting mentioned (CareerWorkspacePage).
    case "jobs_talk": {
      const { role, company } = roleOf(ctx, step.role);
      // The posting is on /jobs as production has it: promoted, with a published official_jobs row for the role.
      const internal = (ctx.admin.tables.company_internal_roles ?? []).find((row: Row) => row.role_id === role.role_id);
      if (internal) internal.is_promote = true;
      if (!(ctx.admin.tables.official_jobs ?? []).some((row: Row) => row.role_id === role.role_id))
        (ctx.admin.tables.official_jobs ??= []).push({ id: randomUUID(), role_id: role.role_id, company_name: company?.company_name ?? "",
          role_title: role.name, location: role.location_text ?? "", vertical: "tech", short_description: "", company_description_markdown: "",
          role_description_markdown: role.description ?? "", compensation: null, slug: `eval-${role.role_id.slice(0, 8)}`, display_order: 0,
          is_published: true, published_at: nowIso(), created_at: nowIso(), updated_at: nowIso() });
      const { buildOfficialJobsInitialChatDraft, buildOfficialJobsInitialChatMentionLabel } = await import("@/lib/officialJobs");
      const { appendCareerOpportunityMentionMetadata } = await import("@/lib/career/opportunityMentionText");
      const companyName = company?.company_name ?? null;
      const draft = buildOfficialJobsInitialChatDraft(role.name, companyName, "ko");
      return chatTurn(ctx, addUserMessage(ctx, appendCareerOpportunityMentionMetadata(draft,
        [{ label: buildOfficialJobsInitialChatMentionLabel(role.name, companyName, "ko"), roleId: role.role_id }])));
    }
    // The button on a company recommended without a posting (연락하기 / 지원하기; getCompanyJoinRequestText): the
    // sentence it sends and the action the chat route keeps on the message. Without applyRequest the turn is an
    // ordinary message that names the company: the event doesn't say it came from the button and the join_company
    // skills (opportunity-access, application, outreach) are not in the input.
    case "join_company": {
      const company = ctx.admin.tables.company_workspace.find((row: Row) => row.company_workspace_id === step.company);
      if (!company) throw new Error(`No company ${step.company}`);
      const { appendCareerOpportunityMentionMetadata } = await import("@/lib/career/opportunityMentionText");
      return chatTurn(ctx, addUserMessage(ctx, appendCareerOpportunityMentionMetadata(
        `${company.company_name}에 합류할 방법 찾아줘`,
        [{ label: company.company_name, roleId: company.company_workspace_id, targetKind: "company" }]),
      { payload: { careerInputAction: { applyRequest: true } } }));
    }
    // 소개 요청 on a Harper-connected card: the decision is saved and admit_career_request queues the request.
    case "request_intro": {
      const { role, company } = roleOf(ctx, step.role);
      const rec = recommendationFor(ctx, step.role);
      if (!rec) throw new Error(`request_intro needs a recommendation for ${step.role}`);
      const decisionAt = nowIso();
      Object.assign(rec, { feedback: "positive", feedback_at: decisionAt, updated_at: decisionAt });
      const profile = ctx.admin.tables.talent_profiles.find((row: Row) => row.talent_id === ctx.userId && row.is_default);
      // The card's default selection: the default profile and the public documents (accept_talent_internal_role_recommendation checks both).
      const documents = ctx.admin.tables.talent_documents.filter((row: Row) => row.talent_id === ctx.userId && !row.is_deleted && row.is_public)
        .map((row: Row) => ({ documentId: row.id, revision: Number(row.revision ?? 1) }))
        .sort((a: Row, b: Row) => String(a.documentId).localeCompare(String(b.documentId)));
      const { encodeMaterialSelection } = await import("@/lib/agentContacts/contracts");
      const selectionRef = encodeMaterialSelection({ assignmentRevision: 0, materialId: null, profileId: profile.id,
        profileRevision: Number(profile.current_revision ?? 1), documents } as any);
      const { admitIntroductionAction } = await import("@/lib/agentContacts/introductionAction");
      const before = lastMessageId(ctx.admin);
      await admitIntroductionAction({ admin: ctx.admin, talentId: ctx.userId, conversationId: ctx.conversationId,
        opportunity: { id: rec.id, roleId: role.role_id, companyName: company?.company_name, title: role.name, feedbackAt: decisionAt },
        selectionRef, locale: ctx.persona.setting?.preferred_locale });
      const [row] = newMessages(ctx.admin, before, "agent_introduction_action");
      if (!row) throw new Error("The introduction request was not admitted");
      return chatTurn(ctx, row);
    }
    // 관심 있어요 / 넘기기 on a recommendation card (PATCH /api/talent/opportunities, action feedback): the decision is
    // saved, the reaction is recorded, and its note enters the conversation inbox; the reply queue runs the turn.
    case "react": {
      const rec = step.role ? recommendationFor(ctx, step.role)
        : [...ctx.admin.tables.talent_opportunity_recommendation].reverse().find((row: Row) => row.talent_id === ctx.userId && !row.feedback);
      if (!rec) throw new Error(`react needs a recommendation${step.role ? ` for ${step.role}` : " without a decision"}`);
      const action = step.action === "negative" ? "negative" : "positive";
      const at = nowIso();
      Object.assign(rec, { feedback: action === "positive" ? "like" : "dislike", feedback_at: at, updated_at: at,
        feedback_reason: step.reason ?? null, ...(action === "positive" ? { saved_stage: rec.saved_stage ?? "saved" } : {}) });
      const { fetchTalentOpportunityHistoryByIds } = await import("@/lib/talentOpportunity");
      const [opportunity] = await fetchTalentOpportunityHistoryByIds({ admin: ctx.admin, ids: [rec.id], locale: "ko", userId: ctx.userId } as any);
      if (!opportunity) throw new Error(`Recommendation ${rec.id} is not readable as an opportunity`);
      const { insertTalentOpportunityFeedbackActivityEvent } = await import("@/lib/talentOnboarding/activityEvents");
      await insertTalentOpportunityFeedbackActivityEvent({ action, admin: ctx.admin, conversationId: ctx.conversationId,
        feedbackReason: step.reason ?? null, opportunity, userId: ctx.userId });
      const { buildOpportunityFeedbackNoteContent, TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE } = await import("@/lib/career/opportunityFeedbackNote");
      const trigger = opportunity.sourceType === "internal" ? "immediate_internal_feedback" : "delayed_external_feedback";
      const before = lastMessageId(ctx.admin);
      const { error } = await ctx.admin.rpc("admit_career_request", {
        p_user_id: ctx.userId, p_conversation_id: ctx.conversationId, p_message_type: TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE, p_is_mobile: false,
        p_content: buildOpportunityFeedbackNoteContent({ action, companyName: opportunity.companyName, locale: "ko", roleId: opportunity.roleId,
          sourceType: opportunity.sourceType, targetKind: opportunity.targetKind, title: opportunity.title }),
        p_payload: { opportunityFeedback: { recommendationId: opportunity.id, trigger }, clientRequestId: `opportunity-feedback:${opportunity.id}:${at}` },
      });
      if (error) throw error;
      const [row] = newMessages(ctx.admin, before, TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE);
      if (!row) throw new Error("The reaction note was not admitted");
      // The reply queue runs an input made only of reactions with these options (work/invocations.ts); the harness
      // has no admission trigger, so the turn starts from the note directly.
      const { opportunityFeedbackTurnOptions } = await import("@/lib/career/opportunityFeedbackTurn");
      const options = await opportunityFeedbackTurnOptions({ admin: ctx.admin, userId: ctx.userId, conversationId: ctx.conversationId, inputs: [row] } as any);
      if (!options) throw new Error("The note did not read as a reaction");
      return chatTurn(ctx, row, options);
    }
    // The person answers the latest saved form (POST /api/talent/forms), then that answer is the next turn.
    case "form": {
      const forms = ctx.admin.tables.talent_messages.filter((row: Row) => row.user_id === ctx.userId && row.message_type === "career_form");
      const form = step.formTitle ? [...forms].reverse().find((row: Row) => String(row.payload?.title ?? "").includes(step.formTitle)) : forms.at(-1);
      // An optional answer: Harper may have gone ahead without asking (a button can already be the consent).
      if (!form && step.optional) return { skipped: "Harper saved no form, so there was nothing to answer." };
      if (!form) throw new Error("No saved form to answer");
      const payload = form.payload ?? {};
      const actionId = step.action === "decline" ? payload.negative?.id ?? "decline" : payload.positive?.id ?? "approve";
      // What the form shows before the person touches it, as the Career form card seeds it (a preselected document too).
      const { getCareerFormInitialValues } = await import("@/lib/career/forms/schema");
      const prefilled = getCareerFormInitialValues(payload as any);
      // A scenario names what the person types by the item's label (the model chooses item ids at run time).
      const typed = Object.fromEntries(Object.entries(step.values ?? {}).map(([key, value]) => {
        const item = (payload.items ?? []).find((entry: Row) => entry.id === key)
          ?? (payload.items ?? []).find((entry: Row) => String(entry.label ?? "").includes(key) || key.includes(String(entry.label ?? "_none_")));
        return [item?.id ?? key, value];
      }));
      const { respondToCareerForm } = await import("@/lib/career/forms/server");
      const before = lastMessageId(ctx.admin);
      await respondToCareerForm({ admin: ctx.admin, userId: ctx.userId, conversationId: ctx.conversationId, input: {
        conversationId: ctx.conversationId, formId: payload.formId, revision: payload.revision, requestId: randomUUID(), actionId,
        values: { ...prefilled, ...typed } } } as any);
      const [row] = newMessages(ctx.admin, before, "career_form_response");
      if (!row) throw new Error("The form answer was not saved");
      return chatTurn(ctx, row);
    }
    // Signup finished (finalize_career_entry): the receipt, the default reservation and the continuation run.
    case "first_contact": {
      const receipt = step.receipt ?? (ctx.persona.profile?.resume_text ? "이력서를 제출했습니다." : "프로필을 제출했습니다.");
      // finalize_career_entry writes the receipt once.
      if (!ctx.admin.tables.talent_messages.some((row: Row) => row.user_id === ctx.userId && row.message_type === "profile_submit"))
        addUserMessage(ctx, receipt, { message_type: "profile_submit" });
      // The rows are this person's: a world (world.ts) holds several people in one set of tables.
      Object.assign(ctx.admin.tables.talent_setting.find((row: Row) => row.user_id === ctx.userId), { is_onboarding_done: true, updated_at: nowIso() });
      Object.assign(ctx.admin.tables.talent_conversations.find((row: Row) => row.user_id === ctx.userId), { stage: "completed", updated_at: nowIso() });
      if (!(ctx.admin.tables.talent_agent_schedules ?? []).some((row: Row) => row.talent_id === ctx.userId && row.schedule_key === "career_check_in"))
        (ctx.admin.tables.talent_agent_schedules ??= []).push(ctx.checkIn());
      const first = await backgroundRun(ctx, { trigger: "conversation_completed", run_mode: "initial", dedupe_key: `career-onboarding:${ctx.userId}`,
        trigger_payload: { source: "career_entry", instruction: "Onboarding is complete. Continue the candidate's current Career purpose in this conversation." } });
      // The reply queue runs the results message next; `results: "later"` leaves it for a first_recommendations step.
      if (step.results !== "later") await firstRecommendations(ctx);
      return first;
    }
    case "first_recommendations":
      return firstRecommendations(ctx);
    case "periodic": {
      const schedule = (ctx.admin.tables.talent_agent_schedules ?? []).find((row: Row) => row.talent_id === ctx.userId && row.schedule_key === "career_check_in");
      if (!schedule) throw new Error("A periodic step needs the default reservation");
      return backgroundRun(ctx, { trigger: "career_schedule_due", run_mode: "career_agent", trigger_payload: { contactScope: "career_periodic",
        sourceEvents: [{ sourceKind: "schedule", scheduleKey: "career_check_in", sourceId: schedule.id, revision: schedule.revision ?? 1,
          intervalDays: schedule.interval_days ?? 3, instruction: schedule.instruction,
          // An unfinished signup's default runs carry which of the two they are (enqueue_career_processing).
          ...(step.signupContact ? { signupContact: step.signupContact } : {}) }] } });
    }
    // Sources collected for today's batch (collect_career_daily_sources → enqueue_career_processing).
    case "daily": {
      const runId = randomUUID();
      const events = [];
      for (const source of step.sources) events.push(await dailySource(ctx, source));
      // enqueue_career_processing ties each source to the batch run that carries it.
      for (const event of events) {
        const row = (ctx.admin.tables.career_daily_sources ?? []).find((item: Row) => item.id === event.dailySourceId);
        if (row) row.run_id = runId;
      }
      return backgroundRun(ctx, { id: runId, trigger: "career_daily_due", trigger_payload: { contactScope: "delegated_work",
        dailyBatchDate: new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10), sourceEvents: events } });
    }
    // Delegated work and the reports it sends back, as the reply queue delivers them (publishCareerInvocations →
    // processCareerInvocation). Pieces run side by side like separate queue jobs; a report wakes the next round.
    case "invocations": {
      const { processCareerInvocation } = await import("@/lib/career/work/invocations");
      const scope = { admin: ctx.admin, userId: ctx.userId, conversationId: ctx.conversationId };
      const rounds: Row[] = [];
      for (let round = 0; round < (step.rounds ?? 6); round++) {
        // The turn's own publish already claimed them for a minute; the queue would have delivered them by now.
        for (const row of ctx.admin.tables.talent_external_operations ?? [])
          if (row.kind === "career_invocation" && row.provider_refs?.dispatch_after) delete row.provider_refs.dispatch_after;
        const { data, error } = await ctx.admin.rpc("claim_career_invocations", { p_limit: 20, p_user: ctx.userId, p_conversation: ctx.conversationId });
        if (error) throw error;
        if (!data?.length) break;
        const started = Date.now();
        const results = await Promise.allSettled(data.map(async (row: Row) => {
          const at = Date.now();
          await processCareerInvocation(scope as any, row.id);
          return { id: row.id, parentId: row.parent_id ?? null, ms: Date.now() - at };
        }));
        rounds.push({ round, ms: Date.now() - started, results: results.map(item => item.status === "fulfilled" ? item.value : { error: String(item.reason?.message ?? item.reason) }) });
      }
      return rounds;
    }
    // The nightly memory review (enqueue_career_memory_reviews): yesterday's messages, Harper's messages
    // to them and reactions in Seoul. `day: "today"` reviews the day the earlier steps ran in, since the
    // clock does not move between steps.
    case "memory_review": {
      const day = new Date(Date.now() + 9 * 3_600_000 - (step.day === "today" ? 0 : 86_400_000)).toISOString().slice(0, 10);
      const start = Date.parse(`${day}T00:00:00+09:00`), end = start + 86_400_000;
      const within = (value: unknown) => { const at = Date.parse(String(value ?? "")); return at >= start && at < end; };
      const messages = (ctx.admin.tables.talent_messages ?? []).filter((row: Row) => row.user_id === ctx.userId && within(row.created_at));
      const messageCount = messages.filter((row: Row) => row.role === "user").length;
      const harperMessageCount = messages.filter((row: Row) => row.role === "assistant" && row.payload?.hidden !== true).length;
      const reactionCount = (ctx.admin.tables.talent_opportunity_recommendation ?? []).filter((row: Row) => row.talent_id === ctx.userId && within(row.feedback_at)).length;
      return backgroundRun(ctx, { trigger: "career_memory_review", trigger_payload: { contactScope: "none", reviewDay: day, messageCount, harperMessageCount, reactionCount } });
    }
    // A company message in an introduction thread (sendAgentContact + enqueueAgentContactReceiver).
    case "company_message": {
      const messages: Row[] = ctx.admin.tables.agent_contact_messages ?? [];
      const root = [...messages].reverse().find(row => row.talent_id === ctx.userId && row.id === row.root_id && (!step.role || row.role_id === step.role));
      if (!root) throw new Error("No introduction to answer in");
      const last = messages.filter(row => row.root_id === root.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).at(-1);
      const runId = randomUUID(), at = nowIso();
      const message = { id: randomUUID(), root_id: root.id, reply_to_id: last?.id ?? root.id, company_workspace_id: root.company_workspace_id,
        role_id: root.role_id, talent_id: ctx.userId, recommendation_id: root.recommendation_id, direction: "to_talent", body: step.message,
        material_id: null, document_refs: [], source: { kind: "company_event", workspaceId: root.company_workspace_id, roleId: root.role_id },
        operation_key: `eval:${randomUUID()}`, execution_usage: {}, receiver_job_id: runId, receiver_kind: "career", created_at: at };
      messages.push(message);
      ctx.admin.tables.agent_contact_messages = messages;
      return backgroundRun(ctx, { id: runId, trigger: "agent_contact_received", dedupe_key: `agent-message:${message.id}`, trigger_payload: {
        agentContactBudgetAnchor: message.id, contactScope: "delegated_work",
        instruction: "A company agent sent correspondence. Read the exact message and current relationship, then continue the candidate's purpose within their existing authorization.",
        sourceEvents: [{ sourceKind: "agent_contact", sourceId: message.id, rootId: root.id, revision: 1, roleId: root.role_id }] } });
    }
    // A company asks Harper to introduce this person (request_company_intro_for_career_v1's writes).
    case "company_intro": {
      const { role } = roleOf(ctx, step.role);
      const at = nowIso(), runId = randomUUID(), introId = randomUUID(), recId = randomUUID();
      ctx.admin.tables.talent_opportunity_recommendation.push({ id: recId, talent_id: ctx.userId, role_id: role.role_id,
        company_workspace_id: role.company_workspace_id, kind: "worker", opportunity_type: "intro_request", discovery_run_id: runId, recommended_at: at, created_at: at,
        updated_at: at, feedback: null, feedback_at: null, saved_stage: null, fit_summary: step.selectionReason ?? null, fit_reasons: [], tradeoffs: [],
        evidence: null, viewed_at: null, processed_stage: null, company_roles: role });
      (ctx.admin.tables.company_intro_candidates ??= []).push({ id: introId, company_workspace_id: role.company_workspace_id, role_id: role.role_id,
        talent_id: ctx.userId, selection_run_id: randomUUID(), selected_at: at, selection_reason: step.selectionReason ?? "", presentation: {},
        status: "awaiting_talent", close_reason: null, revision: 2, recommendation_id: recId, requested_by_company_user_id: null, requested_at: at,
        next_stage_id: null, intro_recipient_emails: [], delivery_run_id: runId, candidate_sent_at: null, talent_decision_at: null, connected_at: null,
        role_fingerprint: role.role_id, talent_fingerprint: ctx.userId, created_at: at, updated_at: at, company_appeal: step.appeal ?? null });
      return backgroundRun(ctx, { id: runId, trigger: "immediate_opportunity_requested", run_mode: "immediate",
        dedupe_key: `company_first_intro_request:${introId}:2`, trigger_payload: { contactScope: "company_intro", companyIntroCandidateId: introId,
          sourceEvents: [{ sourceKind: "company_intro", sourceId: introId, revision: 2, occurredAt: at, recommendationId: recId, roleId: role.role_id }] } });
    }
    // Gmail read access was just connected; the review run starts once the account is quiet (career_gmail_review_waits_its_turn).
    case "gmail_connected": {
      // The connection itself happens now: the case started without it.
      if (!(ctx.admin.tables.talent_integrations ?? []).some((row: Row) => row.talent_id === ctx.userId && row.provider === "gmail")) {
        const { fixtureIntegrations } = await import("./providers");
        (ctx.admin.tables.talent_integrations ??= []).push(...fixtureIntegrations(ctx.userId, ["gmail"]));
      }
      const integration = ctx.admin.tables.talent_integrations.find((row: Row) => row.talent_id === ctx.userId && row.provider === "gmail");
      const generation = String(integration.career_mail_sync?.generation ?? 1);
      return backgroundRun(ctx, { trigger: "gmail_connected", run_mode: "immediate", dedupe_key: `gmail-connected:${generation}`,
        target_recommendation_count: 0, trigger_payload: { gmailConnectionGeneration: generation } });
    }
    // The person opens Career again (src/app/api/talent/session/route.ts generateSessionStartGreeting).
    case "return": {
      const { buildCareerSessionStartTurnInstruction, CAREER_SESSION_START_NO_MESSAGE_MARKER } = await import("@/lib/career/prompts");
      const { CAREER_REENGAGEMENT_MESSAGE_PAYLOAD, fetchCareerReengagementHistory } = await import("@/lib/career/reengagementHistory.server");
      const { resolveCareerReengagementActionKeys } = await import("@/lib/career/reengagementActions");
      const { buildSessionReturnEvent } = await import("@/lib/career/events/builders");
      const { CLAUDE_HAIKU_MODEL } = await import("@/lib/llm/modelConfig");
      const { isHarperRuntime } = await import("@/lib/career/harper/runtimeSwitch");
      const scope = { admin: ctx.admin, userId: ctx.userId, conversationId: ctx.conversationId };
      const now = new Date();
      const previousChatAt = ctx.admin.tables.talent_messages.filter((row: Row) => row.user_id === ctx.userId).sort((a: Row, b: Row) => String(b.created_at).localeCompare(String(a.created_at)))[0]?.created_at ?? null;
      const idleMs = previousChatAt ? now.getTime() - Date.parse(previousChatAt) : 0;
      const history = await fetchCareerReengagementHistory(scope as any);
      // The steps waiting on them, as the return route reads them (talent/session/reengagement).
      const { fetchCareerReengagementPendingActions } = await import("@/lib/career/reengagementPendingActions.server");
      const openItems = (await fetchCareerReengagementPendingActions({ ...scope, includeReevaluationQuestion: true, locale: "ko" } as any)).promptActions;
      const event = isHarperRuntime() ? buildSessionReturnEvent({ timeZone: TIME_ZONE, previousMessageAt: previousChatAt, now,
        onboardingDone: true, openItems, earlierReturnMessages: history.slice(-3) } as any) : undefined;
      const { runCareerChatTurn } = await import("@/lib/career/chatTurn");
      return runCareerChatTurn({
        ...scope, assistantModel: CLAUDE_HAIKU_MODEL, assistantMessagePayload: CAREER_REENGAGEMENT_MESSAGE_PAYLOAD,
        ...(event ? { harper: { event, skillExtras: openItems.length ? ["return_waiting"] : [] } } : {}), noMessageMarker: CAREER_SESSION_START_NO_MESSAGE_MARKER,
        proactiveContext: buildCareerSessionStartTurnInstruction({ currentAccessAt: now.toISOString(), idleMs, isOnboardingDone: true, preferredLocale: "ko",
          previousChatAt, pendingActions: openItems, recentReengagementHistory: history, timeZone: TIME_ZONE } as any),
        transformAssistantTextBeforeInsert: (content: string) => resolveCareerReengagementActionKeys({ content, resolvePendingActionRef: () => null }),
        usageLabel: "career/chat:session_start_greeting", timeZone: TIME_ZONE, scheduleAfter: ctx.scheduleAfter,
      } as any);
    }
    // A reply to Harper's email, through the ops email test path (the real reply runtime, deliveries as receipts).
    // The person's email to Harper's reply address, as the inbound webhook queues it (email/inbound.ts): an
    // ordinary reply job whose message is read back from the provider, so sending and calendar actions stay live.
    case "email": {
      const at = nowIso();
      const { createEmailReplyAlias } = await import("@/lib/email/inbound");
      const { receivedEmails } = await import("./network");
      const alias = await createEmailReplyAlias({ admin: ctx.admin, conversationId: ctx.conversationId, userId: ctx.userId });
      const providerEmailId = `fixture-inbound-${randomUUID()}`;
      const subject = step.subject ?? "Re: Harper";
      receivedEmails.set(providerEmailId, { id: providerEmailId, from: ctx.persona.email, to: [alias.address], cc: [], subject,
        text: step.message, html: null, headers: [], attachments: [], created_at: at });
      const job = {
        id: randomUUID(), inbound_event_id: randomUUID(), kind: "reply", talent_id: null, conversation_id: null,
        worker_target: "vercel_queue", status: "processing", locked_by: "evaluation", created_at: at, updated_at: at, metadata: {},
      };
      (ctx.admin.tables.email_reply_jobs ??= []).push(job);
      (ctx.admin.tables.email_inbound_events ??= []).push({ id: job.inbound_event_id, provider_email_id: providerEmailId,
        from_email: ctx.persona.email, to_addresses: [alias.address], cc_addresses: [], subject, created_at: at });
      const { processEmailReply } = await import("@/lib/email/runtime/reply");
      return processEmailReply(ctx.admin, job as any, "evaluation");
    }
    default:
      throw new Error(`Unknown step ${step.type}`);
  }
}
