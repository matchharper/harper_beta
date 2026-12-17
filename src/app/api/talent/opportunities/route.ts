import { after, NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  fetchTalentSetting,
  getTalentSupabaseAdmin,
  toTalentMessageResponse,
  type TalentAdminClient,
  type TalentMessageRow,
} from "@/lib/talentOnboarding/server";
import {
  assertCurrentTalentRecommendation,
  fetchTalentOpportunityActivityTimeline,
  fetchTalentOpportunityHistoryByIds,
  fetchTalentOpportunityHistoryByRoleIds,
  fetchTalentOpportunityHistoryCounts,
  fetchTalentOpportunityHistoryPage,
  fetchTalentOpportunitySavedStageHistoryPages,
  InternalRoleAcceptanceError,
  type TalentOpportunityHistoryTab,
  type TalentOpportunitySavedStageFilter,
  type TalentOpportunitySavedStage,
  updateTalentOpportunityHistoryItem,
  type TalentOpportunityFeedback,
  type TalentOpportunityHistoryItem,
  toCandidateOpportunityResponse,
} from "@/lib/talentOpportunity";
import { insertTalentOpportunityFeedbackActivityEvent } from "@/lib/talentOnboarding/activityEvents";
import {
  buildOpportunityFeedbackNoteContent,
  TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE,
} from "@/lib/career/opportunityFeedbackNote";
import {
  getSlackActivityDeviceLabel,
  notifySlackActivity,
} from "@/lib/slackActivity";
import { isMobileRequest, withIsMobile } from "@/lib/requestDevice";
import {
  CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER,
  type CareerOpportunityFeedbackFollowUpTrigger,
} from "@/lib/career/prompts/types";
import {
  buildOpsCareerUserUrl,
  getInternalOpportunityDecisionSlackChannelId,
  notifyInternalOpportunityDecisionSlack,
} from "@/lib/internalOpportunityDecisionSlack";
import {
  getInternalOpportunityDecisionAvailability,
  isInternalRoleCandidateDecisionAvailable,
  normalizeInternalOpportunityDecisionReason,
  type CareerInternalOpportunityDecisionAction,
} from "@/lib/career/internalOpportunityDecision";
import { fetchPendingInternalOpportunityCallRequests } from "@/lib/talentOnboarding/internalOpportunityCallRequest";
import { careerT } from "@/lib/career/translatedCareerMessage";
import { OpportunityType } from "@/lib/opportunityType";
import { OrgHttpError } from "@/lib/org/server";
import { isPostingRoleId } from "@/lib/career/postingLinks";
import { resolveCareerRequestTextChatModel } from "@/lib/career/requestTextChatModel";
import { careerTextChatModelRecord, type CareerTextChatModelId } from "@/lib/career/textChatModelConfig";

const POSITION_TAB_INTERACTION_SOURCE = "position_tab";
const EXTERNAL_FEEDBACK_DISPATCH_DELAY_SECONDS = 10;
const FEEDBACK_FOLLOW_UP_TRIGGER =
  CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER;

const parsePositiveIntegerParam = (
  value: string | null,
  fallback: number,
  max: number
) => {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(Math.floor(parsed), max));
};

const parseOffsetParam = (value: string | null) => {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor(parsed));
};

const parseHistoryTabParam = (
  value: string | null
): TalentOpportunityHistoryTab | undefined => {
  if (value === "new" || value === "saved" || value === "archived") {
    return value;
  }
  return undefined;
};

const parseSavedStageParam = (
  value: string | null
): TalentOpportunitySavedStageFilter | undefined => {
  if (
    value === "all" ||
    value === "saved" ||
    value === "applied" ||
    value === "connected" ||
    value === "offer" ||
    value === "closed" ||
    value === "hidden"
  ) {
    return value;
  }
  return undefined;
};

// 싫어요 under the trash icon: the archived list narrowed to dislikes. Other values are ignored.
const parseFeedbackParam = (value: string | null) =>
  value === "dislike" ? value : undefined;

const parseSavedStagesParam = (
  value: string | null
): TalentOpportunitySavedStage[] => {
  if (!value) return [];

  const stages: TalentOpportunitySavedStage[] = [];
  for (const rawStage of value.split(",")) {
    const savedStage = parseSavedStageParam(rawStage.trim());
    if (!savedStage || savedStage === "all") continue;
    if (!stages.includes(savedStage)) {
      stages.push(savedStage);
    }
  }
  return stages;
};

async function assertConversationAccess(args: {
  admin: TalentAdminClient;
  conversationId: string;
  userId: string;
}) {
  const { data, error } = await args.admin
    .from("talent_conversations")
    .select("id")
    .eq("id", args.conversationId)
    .eq("user_id", args.userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message ?? "Failed to read conversation");
  }
  if (!data) {
    throw new Error("Conversation not found");
  }
}

async function insertOpportunityFeedbackNoteMessage(args: {
  action: "positive" | "negative";
  admin: TalentAdminClient;
  conversationId: string | null;
  isMobile?: boolean | null;
  locale?: string | null;
  opportunity: TalentOpportunityHistoryItem | null;
  userId: string;
}) {
  const conversationId = String(args.conversationId ?? "").trim();
  if (!conversationId || !args.opportunity) {
    return null;
  }

  await assertConversationAccess({
    admin: args.admin,
    conversationId,
    userId: args.userId,
  });

  const { data, error } = await args.admin
    .from("talent_messages")
    .insert(
      withIsMobile(
        {
          conversation_id: conversationId,
          user_id: args.userId,
          role: "user",
          content: buildOpportunityFeedbackNoteContent({
            action: args.action,
            companyName: args.opportunity.companyName,
            locale: args.locale,
            roleId: args.opportunity.roleId,
            sourceType: args.opportunity.sourceType,
            targetKind: args.opportunity.targetKind,
            title: args.opportunity.title,
          }),
          message_type: TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE,
        },
        args.isMobile
      )
    )
    .select("*")
    .single();

  if (error) {
    throw new Error(error.message ?? "Failed to insert feedback note message");
  }

  return toTalentMessageResponse(data as TalentMessageRow);
}

/**
 * A recommendation button that Harper follows up: the note enters the
 * conversation inbox like a chat message, so its turn queues behind or joins
 * whatever Harper is already doing instead of writing alongside it.
 */
async function admitOpportunityFeedbackNote(args: {
  action: "positive" | "negative";
  admin: TalentAdminClient;
  conversationId: string;
  isMobile?: boolean | null;
  locale?: string | null;
  opportunity: TalentOpportunityHistoryItem;
  textChatModel: CareerTextChatModelId;
  trigger: CareerOpportunityFeedbackFollowUpTrigger;
  userId: string;
}) {
  const { opportunity } = args;
  const { data, error } = await (args.admin.rpc as any)("admit_career_request", {
    p_user_id: args.userId,
    p_conversation_id: args.conversationId,
    p_content: buildOpportunityFeedbackNoteContent({
      action: args.action,
      companyName: opportunity.companyName,
      locale: args.locale,
      roleId: opportunity.roleId,
      sourceType: opportunity.sourceType,
      targetKind: opportunity.targetKind,
      title: opportunity.title,
    }),
    p_message_type: TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE,
    p_is_mobile: args.isMobile ?? null,
    p_payload: {
      opportunityFeedback: { recommendationId: opportunity.id, trigger: args.trigger },
      ...careerTextChatModelRecord(args.textChatModel),
      clientRequestId: `opportunity-feedback:${opportunity.id}:${opportunity.feedbackAt ?? crypto.randomUUID()}`,
    },
  });
  if (error) throw error;
  return toTalentMessageResponse(data as TalentMessageRow);
}

/**
 * A decline of an internal opportunity saved with the candidate's own note,
 * when the company already knows this candidate for the Role: the note goes
 * to the original Career LLM as a durable request (the same mechanism as the
 * introduction button), which decides whether any part is meant for the
 * company. Otherwise null, and the ordinary note and follow-up apply.
 */
async function admitInternalDeclineNote(args: {
  admin: TalentAdminClient;
  conversationId: string;
  feedbackReason: string | null;
  isMobile?: boolean;
  locale?: string | null;
  opportunity: TalentOpportunityHistoryItem | null;
  userId: string;
}) {
  if (!args.opportunity || args.opportunity.sourceType !== "internal") return null;
  const { admitDeclineNoteAction, declineNote } = await import(
    "@/lib/agentContacts/introductionAction"
  );
  const { note } = declineNote(args.feedbackReason);
  if (!note) return null;
  const known = await (args.admin.rpc as any)(
    "company_knows_candidate_for_role_v1",
    { p_recommendation_id: args.opportunity.id }
  );
  if (known.error) throw known.error;
  if (known.data !== true) return null;
  const message = await admitDeclineNoteAction({
    admin: args.admin,
    talentId: args.userId,
    conversationId: args.conversationId,
    opportunity: args.opportunity,
    content: buildOpportunityFeedbackNoteContent({
      action: "negative",
      companyName: args.opportunity.companyName,
      locale: args.locale,
      roleId: args.opportunity.roleId,
      sourceType: args.opportunity.sourceType,
      targetKind: args.opportunity.targetKind,
      title: args.opportunity.title,
    }),
    note,
    isMobile: args.isMobile,
  });
  return toTalentMessageResponse(message as TalentMessageRow);
}

async function notifyInternalPositionDecisionChangeSlack(args: {
  action: CareerInternalOpportunityDecisionAction;
  admin: TalentAdminClient;
  deviceLabel?: string | null;
  opportunity: TalentOpportunityHistoryItem;
  previousFeedback: TalentOpportunityFeedback;
  reason?: string | null;
  user: User;
}) {
  const isRevert = args.action === "revert";
  const actionLabel = isRevert
    ? args.previousFeedback === "positive"
      ? "Internal position acceptance reverted ↩️"
      : "Internal position rejection reverted ↩️"
    : "Internal position process stopped ⛔";
  const resultLabel = isRevert
    ? "결정 취소 · 새 포지션으로 되돌림"
    : "후보자 요청으로 진행 중단";
  const previousStage =
    args.opportunity.internalProgress?.stage ??
    (args.previousFeedback === "positive" ? "accepted" : "rejected");
  const opsFollowUp = isRevert
    ? args.previousFeedback === "positive"
      ? "회사 전달 여부를 확인하고, 이미 전달됐다면 필요한 후속 조치를 진행해 주세요."
      : "거절 상태가 해제되었습니다."
    : "회사 연락 또는 일정 진행 여부를 확인하고 중단 의사를 전달해 주세요.";

  try {
    const { data: role, error: roleError } = await args.admin
      .from("company_roles")
      .select("company_workspace_id")
      .eq("role_id", args.opportunity.roleId)
      .maybeSingle();
    if (roleError) {
      throw new Error(
        roleError.message ?? "Failed to resolve opportunity workspace"
      );
    }

    // A Role's own company channel (getInternalOpportunityDecisionSlackChannelId)
    // gets the stop without the candidate's reason; that reason stays with Harper.
    const companyChannelId = getInternalOpportunityDecisionSlackChannelId(
      role?.company_workspace_id
    );
    await notifySlackActivity({
      action: actionLabel,
      channelId: companyChannelId,
      nameUrl: buildOpsCareerUserUrl(args.user.id),
      user: args.user,
      userId: args.user.id,
      details: [
        {
          label: "Previous decision",
          value: args.previousFeedback === "positive" ? "수락" : "거절",
        },
        { label: "Previous stage", value: previousStage },
        { label: "Result", value: resultLabel },
        { label: "Ops follow-up", value: opsFollowUp },
        ...(args.action === "stop_process" && !companyChannelId
          ? [
              {
                label: "Stop reason",
                value: args.reason ?? "미입력",
              },
            ]
          : []),
        { label: "Source", value: `/career 포지션 탭, ${args.deviceLabel}` },
        { label: "Company", value: args.opportunity.companyName },
        { label: "Role", value: args.opportunity.title },
        { label: "Location", value: args.opportunity.location },
      ],
    });
  } catch (error) {
    console.error("[career-history:internal-position-change-slack]", {
      action: args.action,
      error: error instanceof Error ? error.message : String(error),
      opportunityId: args.opportunity.id,
      userId: args.user.id,
    });
  }
}

function getInternalDecisionChangeErrorMessage(
  errorMessage: string,
  locale?: string | null
) {
  if (errorMessage.includes("internal_acceptance_revert_window_expired")) {
    return careerT(
      locale,
      "career.api.opportunities.internal_revert_expired",
      "수락 후 24시간이 지나 되돌릴 수 없습니다."
    );
  }
  if (errorMessage.includes("internal_acceptance_already_progressed")) {
    return careerT(
      locale,
      "career.api.opportunities.internal_revert_progressed",
      "이미 회사 전달 또는 후속 단계가 시작되어 수락을 되돌릴 수 없습니다."
    );
  }
  if (errorMessage.includes("ended_internal_role_cannot_be_reverted")) {
    return careerT(
      locale,
      "career.api.opportunities.ended_rejection_revert_forbidden",
      "이미 종료된 포지션이라 거절을 되돌릴 수 없습니다."
    );
  }
  if (errorMessage.includes("inactive_internal_role_cannot_be_reverted")) {
    return careerT(
      locale,
      "career.api.opportunities.inactive_rejection_revert_forbidden",
      "현재 종료되었거나 이용할 수 없는 포지션이라 거절을 되돌릴 수 없습니다."
    );
  }
  if (errorMessage.includes("internal_process_already_closed")) {
    return careerT(
      locale,
      "career.api.opportunities.internal_process_closed",
      "이미 종료된 프로세스입니다."
    );
  }
  if (errorMessage.includes("only_accepted_internal_role_can_be_stopped")) {
    return careerT(
      locale,
      "career.api.opportunities.only_accepted_can_stop",
      "수락하여 진행 중인 포지션만 중단할 수 있습니다."
    );
  }
  if (errorMessage.includes("internal_decision_cannot_be_reverted")) {
    return careerT(
      locale,
      "career.api.opportunities.internal_decision_revert_forbidden",
      "현재 상태에서는 결정을 되돌릴 수 없습니다."
    );
  }
  if (errorMessage.includes("internal_opportunity_not_found")) {
    return careerT(
      locale,
      "career.api.opportunities.internal_opportunity_not_found",
      "포지션을 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요."
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = getTalentSupabaseAdmin();
    if (req.nextUrl.searchParams.get("summary") === "true") {
      const counts = await fetchTalentOpportunityHistoryCounts({ admin, userId: user.id });
      return NextResponse.json({ ok: true, counts });
    }
    const limit = parsePositiveIntegerParam(
      req.nextUrl.searchParams.get("limit"),
      10,
      100
    );
    const offset = parseOffsetParam(req.nextUrl.searchParams.get("offset"));
    const roleId = String(req.nextUrl.searchParams.get("id") ?? "").trim();
    const historyTab = parseHistoryTabParam(
      req.nextUrl.searchParams.get("historyTab")
    );
    const savedStage = parseSavedStageParam(
      req.nextUrl.searchParams.get("savedStage")
    );
    const savedStages = parseSavedStagesParam(
      req.nextUrl.searchParams.get("savedStages")
    );
    const feedback = parseFeedbackParam(
      req.nextUrl.searchParams.get("feedback")
    );
    const latestFirst =
      req.nextUrl.searchParams.get("sort") === "recommended_at_desc";
    const locale =
      req.nextUrl.searchParams.get("locale") ??
      req.cookies.get("NEXT_LOCALE")?.value ??
      null;

    // Batch an explicit collection without recording views, recommendations or feedback.
    const requestedRoleIds = req.nextUrl.searchParams.get("roleIds");
    if (requestedRoleIds !== null) {
      const roleIds = [...new Set(requestedRoleIds.split(",").map(id => id.trim().toLowerCase()))];
      if (!roleIds.length || !roleIds.every(isPostingRoleId))
        return NextResponse.json({ error: "Invalid roleIds" }, { status: 400 });
      const items = await fetchTalentOpportunityHistoryByRoleIds({ admin, locale, roleIds, userId: user.id });
      return NextResponse.json({ ok: true, items: items.map(toCandidateOpportunityResponse) });
    }

    // Only the detail timeline of an opportunity the browser already listed.
    const timelineRecommendationId = req.nextUrl.searchParams.get("timeline");
    if (timelineRecommendationId !== null) {
      if (!isPostingRoleId(timelineRecommendationId) || !isPostingRoleId(roleId))
        return NextResponse.json({ error: "Invalid timeline request" }, { status: 400 });
      const timeline = await fetchTalentOpportunityActivityTimeline({
        admin,
        recommendationId: timelineRecommendationId.toLowerCase(),
        roleId: roleId.toLowerCase(),
        userId: user.id,
      });
      return NextResponse.json({ ok: true, ...timeline });
    }

    if (roleId) {
      const items = await fetchTalentOpportunityHistoryByRoleIds({
        admin,
        includeActivityTimeline: true,
        locale,
        roleIds: [roleId],
        userId: user.id,
      });

      return NextResponse.json({
        counts: null,
        items: items.map(toCandidateOpportunityResponse),
        limit: 1,
        nextOffset: null,
        offset: 0,
        ok: true,
      });
    }

    if (historyTab === "saved" && savedStages.length > 0) {
      const stagePages = await fetchTalentOpportunitySavedStageHistoryPages({
        includeCounts: false,
        admin,
        limit,
        locale,
        offset,
        savedStages,
        userId: user.id,
      });

      return NextResponse.json({
        counts: stagePages.counts,
        ok: true,
        savedStagePages: Object.fromEntries(
          Object.entries(stagePages.pages).map(([stage, stagePage]) => [
            stage,
            { ...stagePage, items: stagePage.items.map(toCandidateOpportunityResponse) },
          ])
        ),
      });
    }

    const page = await fetchTalentOpportunityHistoryPage({
      includeCounts: false,
      admin,
      historyTab,
      latestFirst,
      limit,
      locale,
      offset,
      savedStage,
      userId: user.id,
      ...(feedback ? { feedback } : {}),
    });

    return NextResponse.json({
      ...page,
      items: page.items.map(toCandidateOpportunityResponse),
      ok: true,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load opportunities";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let responseLocale: string | null =
    req.cookies.get("NEXT_LOCALE")?.value ?? null;
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      acceptanceMaterial?: { materialId: string | null; assignmentRevision: number; selectionRef?: string };
      action?:
        | "feedback"
        | "saved_stage"
        | "view"
        | "click"
        | "memo"
        | "internal_decision_change";
      feedback?: TalentOpportunityFeedback | null;
      feedbackReason?: string | null;
      conversationId?: string | null;
      internalDecisionAction?: CareerInternalOpportunityDecisionAction;
      internalDecisionReason?: string | null;
      interactionSource?: string | null;
      locale?: string | null;
      opportunityId?: string;
      promptImmediately?: boolean;
      savedStage?: TalentOpportunitySavedStage | null;
      talentMemo?: string | null;
    };
    const isMobile = isMobileRequest(req);

    const action = body.action;
    if (
      action !== "feedback" &&
      action !== "saved_stage" &&
      action !== "view" &&
      action !== "click" &&
      action !== "memo" &&
      action !== "internal_decision_change"
    ) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    const opportunityId = String(body.opportunityId ?? "").trim();
    if (!opportunityId) {
      return NextResponse.json(
        { error: "opportunityId is required" },
        { status: 400 }
      );
    }

    if (
      action === "feedback" &&
      body.feedback !== "positive" &&
      body.feedback !== "negative" &&
      body.feedback !== "keep" &&
      body.feedback !== null
    ) {
      return NextResponse.json({ error: "Invalid feedback" }, { status: 400 });
    }

    if (
      action === "saved_stage" &&
      body.savedStage !== "saved" &&
      body.savedStage !== "applied" &&
      body.savedStage !== "connected" &&
      body.savedStage !== "offer" &&
      body.savedStage !== "closed" &&
      body.savedStage !== "hidden"
    ) {
      return NextResponse.json(
        { error: "Invalid savedStage" },
        { status: 400 }
      );
    }

    if (
      action === "memo" &&
      (!String(body.talentMemo ?? "").trim() ||
        String(body.talentMemo ?? "").trim().length > 10_000)
    ) {
      return NextResponse.json(
        { error: "Memo must be between 1 and 10,000 characters." },
        { status: 400 }
      );
    }

    if (
      action === "internal_decision_change" &&
      body.internalDecisionAction !== "revert" &&
      body.internalDecisionAction !== "stop_process"
    ) {
      return NextResponse.json(
        { error: "Invalid internalDecisionAction" },
        { status: 400 }
      );
    }

    const admin = getTalentSupabaseAdmin();
    // These reads do not depend on each other; each is a round trip to the database region.
    const [talentSetting, previousLookup] = await Promise.all([
      (action === "feedback" && body.conversationId) || action === "internal_decision_change"
        ? fetchTalentSetting({
            admin,
            userId: user.id,
          })
        : null,
      action === "feedback" ||
      action === "saved_stage" ||
      action === "internal_decision_change"
        ? fetchTalentOpportunityHistoryByIds({
            admin,
            ids: [opportunityId],
            userId: user.id,
          }).then(
            (items) => ({ item: items[0] ?? null, error: null }),
            (error: unknown) => ({ item: null, error })
          )
        : null,
      action === "internal_decision_change"
        ? assertCurrentTalentRecommendation({ admin, userId: user.id, recommendationId: opportunityId })
        : null,
    ]);
    responseLocale =
      talentSetting?.preferred_locale ?? body.locale ?? responseLocale ?? null;
    const previousOpportunity: TalentOpportunityHistoryItem | null =
      previousLookup?.item ?? null;
    if (previousLookup?.error) {
      if (action === "saved_stage" || action === "internal_decision_change") {
        throw previousLookup.error;
      }
      console.warn("[career-history:previous-opportunity]", {
        error:
          previousLookup.error instanceof Error
            ? previousLookup.error.message
            : String(previousLookup.error),
        opportunityId,
        userId: user.id,
      });
    }

    // An acceptance needs the current opportunity: an internal one goes to the
    // introduction request below, never to the history update.
    if (action === "feedback" && body.feedback === "positive" && !previousOpportunity) {
      return NextResponse.json(
        { error: "Reload this opportunity to review its current introduction materials.", historyShouldRefresh: true },
        { status: 409 }
      );
    }

    if (
      previousOpportunity?.sourceType === "internal" &&
      previousOpportunity.feedback !== "positive" &&
      action === "saved_stage"
    ) {
      return NextResponse.json(
        { error: "Internal role status cannot be changed." },
        { status: 403 }
      );
    }

    if (
      previousOpportunity?.sourceType === "internal" &&
      action === "feedback" &&
      previousOpportunity.feedback !== null &&
      (previousOpportunity.feedback !== "keep" || body.feedback === null) &&
      previousOpportunity.feedback !== body.feedback
    ) {
      return NextResponse.json(
        { error: "Internal role status cannot be changed." },
        { status: 403 }
      );
    }

    if (action === "internal_decision_change") {
      if (
        !previousOpportunity ||
        previousOpportunity.sourceType !== "internal"
      ) {
        return NextResponse.json(
          { error: "Internal role not found." },
          { status: 404 }
        );
      }

      const internalDecisionAction = body.internalDecisionAction!;
      const internalDecisionReason =
        internalDecisionAction === "stop_process"
          ? normalizeInternalOpportunityDecisionReason(
              body.internalDecisionReason
            )
          : null;
      const availability =
        getInternalOpportunityDecisionAvailability(previousOpportunity);
      const allowed =
        internalDecisionAction === "revert"
          ? availability.canRevert
          : availability.canStopProcess;
      if (!allowed) {
        const error =
          internalDecisionAction === "revert" &&
          previousOpportunity.feedback === "negative" &&
          (!isInternalRoleCandidateDecisionAvailable(
            previousOpportunity.status
          ) ||
            previousOpportunity.isExpired)
            ? careerT(
                responseLocale,
                "career.api.opportunities.inactive_rejection_revert_forbidden",
                "현재 종료되었거나 이용할 수 없는 포지션이라 거절을 되돌릴 수 없습니다."
              )
            : internalDecisionAction === "revert"
              ? careerT(
                  responseLocale,
                  "career.api.opportunities.internal_revert_unavailable",
                  "수락 후 24시간이 지났거나 이미 후속 단계가 시작되어 되돌릴 수 없습니다."
                )
              : careerT(
                  responseLocale,
                  "career.api.opportunities.internal_stop_unavailable",
                  "현재 상태에서는 진행을 중단할 수 없습니다."
                );
        return NextResponse.json({ error }, { status: 409 });
      }

      const previousFeedback = previousOpportunity.feedback;
      if (!previousFeedback) {
        return NextResponse.json(
          {
            error: careerT(
              responseLocale,
              "career.api.opportunities.internal_decision_missing",
              "되돌리거나 중단할 결정이 없습니다."
            ),
          },
          { status: 409 }
        );
      }

      const changedAt = new Date().toISOString();
      const { error: changeError } = await (admin.rpc as any)(
        "change_internal_talent_opportunity_decision_v2",
        {
          p_action: internalDecisionAction,
          p_changed_at: changedAt,
          p_reason: internalDecisionReason,
          p_recommendation_id: previousOpportunity.id,
          p_talent_id: user.id,
        }
      );
      if (changeError) {
        const errorMessage = String(changeError.message ?? "");
        const userMessage = getInternalDecisionChangeErrorMessage(
          errorMessage,
          responseLocale
        );
        if (!userMessage) {
          console.error("[career-history:internal-decision-change]", {
            action: internalDecisionAction,
            error: errorMessage,
            opportunityId,
            userId: user.id,
          });
        }
        return NextResponse.json(
          {
            error:
              userMessage ??
              careerT(
                responseLocale,
                "career.api.opportunities.internal_status_update_failed",
                "상태를 변경하지 못했습니다. 잠시 후 다시 시도해 주세요."
              ),
          },
          { status: userMessage ? 409 : 500 }
        );
      }

      let updatedOpportunity: TalentOpportunityHistoryItem | null = null;
      let historyCounts: Awaited<
        ReturnType<typeof fetchTalentOpportunityHistoryCounts>
      > | null = null;
      let pendingInternalOpportunityCallRequests: Awaited<
        ReturnType<typeof fetchPendingInternalOpportunityCallRequests>
      > | null = null;
      try {
        [updatedOpportunity] = await fetchTalentOpportunityHistoryByIds({
          admin,
          ids: [previousOpportunity.id],
          locale: responseLocale,
          userId: user.id,
        });
      } catch (refreshError) {
        console.warn("[career-history:internal-decision-refresh]", {
          error:
            refreshError instanceof Error
              ? refreshError.message
              : String(refreshError),
          opportunityId,
          userId: user.id,
        });
      }
      try {
        historyCounts = await fetchTalentOpportunityHistoryCounts({
          admin,
          userId: user.id,
        });
      } catch (countError) {
        console.warn("[career-history:internal-decision-counts]", {
          error:
            countError instanceof Error
              ? countError.message
              : String(countError),
          opportunityId,
          userId: user.id,
        });
      }
      try {
        pendingInternalOpportunityCallRequests =
          await fetchPendingInternalOpportunityCallRequests({
            admin,
            userId: user.id,
          });
      } catch (callRequestError) {
        console.warn("[career-history:internal-decision-call-requests]", {
          error:
            callRequestError instanceof Error
              ? callRequestError.message
              : String(callRequestError),
          opportunityId,
          userId: user.id,
        });
      }

      await notifyInternalPositionDecisionChangeSlack({
        action: internalDecisionAction,
        admin,
        deviceLabel: getSlackActivityDeviceLabel(req),
        opportunity: previousOpportunity,
        previousFeedback,
        reason: internalDecisionReason,
        user,
      });

      return NextResponse.json({
        counts: historyCounts,
        historyShouldRefresh: true,
        ok: true,
        opportunity: updatedOpportunity && toCandidateOpportunityResponse(updatedOpportunity),
        pendingInternalOpportunityCallRequests,
        updatedAt: changedAt,
      });
    }

    if (
      action === "feedback" &&
      body.feedback === "positive" &&
      previousOpportunity?.sourceType === "internal" &&
      previousOpportunity.opportunityType !== OpportunityType.IntroRequest &&
      (!isInternalRoleCandidateDecisionAvailable(previousOpportunity.status) ||
        previousOpportunity.isExpired)
    ) {
      return NextResponse.json(
        {
          error: careerT(
            responseLocale,
            "career.api.opportunities.inactive_acceptance_forbidden",
            "현재 종료되었거나 이용할 수 없는 포지션이라 연결을 수락할 수 없습니다."
          ),
        },
        { status: 409 }
      );
    }

    if(action === "feedback" && body.feedback === "positive" && previousOpportunity?.sourceType === "internal") {
      const conversationId=String(body.conversationId ?? "").trim();
      const selectionRef=body.acceptanceMaterial?.selectionRef;
      if(!conversationId || !selectionRef) return NextResponse.json({error:"Reload this opportunity to review its current introduction materials."},{status:409});
      const {admitIntroductionAction}=await import("@/lib/agentContacts/introductionAction");
      const message=await admitIntroductionAction({admin,talentId:user.id,conversationId,opportunity:previousOpportunity,selectionRef,locale:responseLocale,isMobile,feedbackReason:body.feedbackReason});
      after(async()=>{
        const {publishCareerInvocations}=await import("@/lib/career/work/invocations");
        await publishCareerInvocations({admin,userId:user.id,conversationId});
      });
      return NextResponse.json({ok:true,accepted:true,introductionPending:true,opportunity:toCandidateOpportunityResponse(previousOpportunity),userMessage:toTalentMessageResponse(message as TalentMessageRow),historyShouldRefresh:true},{status:202});
    }

    const savedStageForUpdate =
      action === "feedback" &&
      body.feedback === "positive" &&
      previousOpportunity?.sourceType === "internal"
        ? "connected"
        : body.savedStage;
    const isNeutralExternalHide =
      action === "saved_stage" &&
      savedStageForUpdate === "hidden" &&
      previousOpportunity?.sourceType === "external" &&
      previousOpportunity.feedback === null;

    const result = await updateTalentOpportunityHistoryItem({
      acceptanceMaterial: body.acceptanceMaterial ?? previousOpportunity?.acceptanceMaterial,
      action,
      admin,
      clearEmailAcceptanceConfirmation:
        action === "feedback" && previousOpportunity?.sourceType === "internal",
      feedback: body.feedback,
      feedbackReason: body.feedbackReason,
      opportunityId,
      recordTalentRoleActivity: !isNeutralExternalHide,
      savedStage: savedStageForUpdate,
      stageActor: "user",
      talentMemo: body.talentMemo,
      userId: user.id,
    });
    const updatedOpportunityId = result.opportunityId ?? opportunityId;
    const historyCountsRead =
      action === "feedback" && body.feedback && body.interactionSource === POSITION_TAB_INTERACTION_SOURCE
        ? fetchTalentOpportunityHistoryCounts({
            admin,
            userId: user.id,
          }).catch((countError) => {
            console.warn("[career-history:feedback-counts]", {
              error:
                countError instanceof Error
                  ? countError.message
                  : String(countError),
              opportunityId,
              userId: user.id,
            });
            return null;
          })
        : Promise.resolve(null);
    const promptsAfterClearedPositionTab = async () =>
      action === "feedback" &&
      (body.feedback === "positive" || body.feedback === "negative") &&
      body.interactionSource === POSITION_TAB_INTERACTION_SOURCE &&
      (previousOpportunity?.feedback === null ||
        body.promptImmediately === true) &&
      (await historyCountsRead)?.new === 0;

    const conversationId = String(body.conversationId ?? "").trim() || null;
    const noteFeedback =
      action === "feedback" &&
      (body.feedback === "positive" || body.feedback === "negative") &&
      conversationId
        ? body.feedback
        : null;
    // The note goes to the chat as soon as it is written, so it does not wait for the
    // response's opportunity read. It uses the role's own facts, which the update does
    // not change; the feedback fields are this request's.
    const writeFeedbackNote = async () => {
      if (!noteFeedback || !conversationId) return null;
      try {
        const opportunity =
          previousOpportunity && previousOpportunity.id === updatedOpportunityId
            ? {
                ...previousOpportunity,
                feedback: noteFeedback,
                feedbackAt: result.updatedAt,
                feedbackReason: body.feedbackReason ?? null,
              }
            : (
                await fetchTalentOpportunityHistoryByIds({
                  admin,
                  ids: [updatedOpportunityId],
                  locale: responseLocale,
                  userId: user.id,
                })
              )[0];

        const [activityInserted, declineMessage] = await Promise.all([
          opportunity
            ? insertTalentOpportunityFeedbackActivityEvent({
                action: noteFeedback,
                admin,
                conversationId,
                feedbackReason: body.feedbackReason ?? null,
                opportunity,
                userId: user.id,
              })
            : false,
          noteFeedback === "negative"
            ? admitInternalDeclineNote({
                admin,
                conversationId,
                feedbackReason: body.feedbackReason ?? null,
                isMobile,
                locale: responseLocale,
                opportunity: opportunity ?? null,
                userId: user.id,
              }).catch((declineError) => {
                console.error("[career-history:decline-note]", {
                  error:
                    declineError instanceof Error
                      ? declineError.message
                      : String(declineError),
                  opportunityId,
                  userId: user.id,
                });
                return null;
              })
            : null,
        ]);
        // An admitted decline note has its own durable Career turn.
        const followUpTrigger: CareerOpportunityFeedbackFollowUpTrigger | null =
          declineMessage || !opportunity
            ? null
            : opportunity.sourceType === "internal"
              ? FEEDBACK_FOLLOW_UP_TRIGGER.ImmediateInternalFeedback
              : (await promptsAfterClearedPositionTab())
                ? FEEDBACK_FOLLOW_UP_TRIGGER.AllRecommendedOpportunitiesCleared
                : activityInserted && opportunity.sourceType === "external"
                  ? FEEDBACK_FOLLOW_UP_TRIGGER.DelayedExternalFeedback
                  : null;
        const message =
          declineMessage ??
          (followUpTrigger
            ? await admitOpportunityFeedbackNote({
                action: noteFeedback,
                admin,
                conversationId,
                isMobile,
                locale: responseLocale,
                opportunity,
                textChatModel: resolveCareerRequestTextChatModel(req, user).model,
                trigger: followUpTrigger,
                userId: user.id,
              })
            : await insertOpportunityFeedbackNoteMessage({
                action: noteFeedback,
                admin,
                conversationId,
                isMobile,
                locale: responseLocale,
                opportunity: opportunity ?? null,
                userId: user.id,
              }));
        if (declineMessage || followUpTrigger) {
          // The note is an input of the conversation's single execution: a running
          // turn reads it at its next step, otherwise it starts the next turn. External
          // reactions start theirs a little later so a run of clicks gets one answer.
          const delaySeconds =
            followUpTrigger ===
              FEEDBACK_FOLLOW_UP_TRIGGER.DelayedExternalFeedback &&
            body.promptImmediately !== true
              ? EXTERNAL_FEEDBACK_DISPATCH_DELAY_SECONDS
              : 0;
          after(async () => {
            const [{ publishCareerInvocations }, { enqueueCareerAgentReply }] =
              await Promise.all([
                import("@/lib/career/work/invocations"),
                import("@/lib/career/agentReplyQueue"),
              ]);
            await publishCareerInvocations(
              { admin, userId: user.id, conversationId },
              (job) => enqueueCareerAgentReply(job, { delaySeconds })
            );
          });
        }
        return message;
      } catch (noteError) {
        console.error("[career-history:feedback-note]", {
          error:
            noteError instanceof Error ? noteError.message : String(noteError),
          opportunityId,
          userId: user.id,
        });
        return null;
      }
    };

    const [[updatedOpportunity], historyCounts, shouldPromptAfterClearedPositionTab, userMessage] =
      await Promise.all([
        fetchTalentOpportunityHistoryByIds({
          admin,
          ids: [updatedOpportunityId],
          includeActivityTimeline:
            action === "memo" || action === "saved_stage" ||
            (action === "feedback" && Boolean(body.conversationId)),
          locale: responseLocale,
          userId: user.id,
        }),
        historyCountsRead,
        promptsAfterClearedPositionTab(),
        writeFeedbackNote(),
      ]);

    if (
      action === "feedback" &&
      (body.feedback === "positive" || body.feedback === "negative") &&
      body.interactionSource === POSITION_TAB_INTERACTION_SOURCE
    ) {
      // Only an internal opportunity notifies the team, and the response does not use it.
      const decision = body.feedback;
      const deviceLabel = getSlackActivityDeviceLabel(req);
      after(() =>
        notifyInternalOpportunityDecisionSlack({
          admin,
          decision,
          deviceLabel,
          feedbackReason: body.feedbackReason ?? null,
          opportunity: updatedOpportunity ?? null,
          sourceLabel: "/career 포지션 탭",
          user,
          userId: user.id,
        })
      );
    }

    return NextResponse.json({
      ...result,
      assistantMessage: null,
      followUpRunId: null,
      counts: historyCounts,
      historyShouldRefresh: shouldPromptAfterClearedPositionTab,
      opportunity: updatedOpportunity ? toCandidateOpportunityResponse(updatedOpportunity) : null,
      opportunityDiscoveryQueued: false,
      userMessage,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("role_assignment_revision_conflict")) {
      return NextResponse.json({ error: careerT(responseLocale,"career.api.opportunities.materials_changed","소개할 자료가 변경됐어요. 현재 자료를 확인한 뒤 다시 수락해 주세요."),historyShouldRefresh:true },{status:409});
    }
    if (error instanceof InternalRoleAcceptanceError && error.reason === "introduction_requires_agent_contact") {
      return NextResponse.json(
        { error: "Reload this opportunity to review its current introduction materials.", historyShouldRefresh: true },
        { status: 409 }
      );
    }
    if (error instanceof InternalRoleAcceptanceError && error.reason === "internal_recommendation_superseded") {
      return NextResponse.json({
        error: careerT(responseLocale, "career.api.opportunities.superseded", "회사에서 새 Intro 요청을 보냈습니다. 최신 요청에서 응답해 주세요."),
        errorCode: "internal_recommendation_superseded",
        currentRecommendationId: error.currentRecommendationId,
        historyShouldRefresh: true,
      }, { status: 409 });
    }
    if (
      error instanceof InternalRoleAcceptanceError &&
      error.reason === "target_role_unavailable"
    ) {
      return NextResponse.json(
        {
          error: careerT(
            responseLocale,
            "career.api.opportunities.inactive_acceptance_forbidden",
            "현재 종료되었거나 이용할 수 없는 포지션이라 연결을 수락할 수 없습니다."
          ),
        },
        { status: 409 }
      );
    }
    if (error instanceof OrgHttpError && error.status === 409) {
      return NextResponse.json(
        {
          error: careerT(
            responseLocale,
            "career.api.opportunities.inactive_acceptance_forbidden",
            "현재 종료되었거나 이용할 수 없는 포지션이라 연결을 수락할 수 없습니다."
          ),
        },
        { status: 409 }
      );
    }
    const message =
      error instanceof Error ? error.message : "Failed to update opportunity";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
