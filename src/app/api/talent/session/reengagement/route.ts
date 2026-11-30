import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  ensureTalentUserRecord,
  fetchTalentSetting,
  getTalentSupabaseAdmin,
  type TalentConversationRow,
} from "@/lib/talentOnboarding/server";
import { TALENT_MESSAGE_TYPE_SESSION_REENGAGEMENT_SKIP } from "@/lib/talentOnboarding/onboarding";
import {
  runCareerChatTurn,
  type CareerChatTurnResult,
} from "@/lib/career/chatTurn";
import {
  buildCareerSessionStartTurnInstruction,
  CAREER_SESSION_START_NO_MESSAGE_MARKER,
} from "@/lib/career/prompts";
import {
  fetchCareerReengagementPendingActions,
  type CareerReengagementPendingActionsServerSnapshot,
} from "@/lib/career/reengagementPendingActions.server";
import {
  CAREER_REENGAGEMENT_MESSAGE_PAYLOAD,
  fetchCareerReengagementHistory,
} from "@/lib/career/reengagementHistory.server";
import { resolveCareerReengagementActionKeys } from "@/lib/career/reengagementActions";
import { createCareerPendingActionRef } from "@/lib/career/pendingActionRef.server";
import { CLAUDE_HAIKU_MODEL } from "@/lib/llm/modelConfig";
import { isMobileRequest, withIsMobile } from "@/lib/requestDevice";
import { resolveCareerRequestTimeZone } from "@/lib/career/requestTimeZone";
import { careerT } from "@/lib/career/translatedCareerMessage";
import { hideExpiredUnansweredExternalOpportunities } from "@/lib/talentOpportunity";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";
import { buildSessionReturnEvent } from "@/lib/career/events/builders";

const REENGAGEMENT_IDLE_MS = 12 * 60 * 60 * 1000; // 12시간
const REENGAGEMENT_TEMPERATURE = 0.8;
const USER_INITIATED_REENGAGEMENT_IDLE_MS = 60 * 60 * 1000; // 1시간

const parseTimestampMs = (value: string | null | undefined) => {
  if (typeof value !== "string") return 0;
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
};

const wantsSseStream = (req: NextRequest) =>
  (req.headers.get("accept") ?? "").includes("text/event-stream");

const createSseMessage = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const createSseHeaders = () => ({
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "Content-Type": "text/event-stream; charset=utf-8",
  "X-Accel-Buffering": "no",
});

type ReengagementBody = {
  conversationId?: string | null;
  devDeleteRecentMessages?: boolean;
  devForce?: boolean;
  timeZone?: string | null;
  userInitiated?: boolean;
};

async function finalizeSessionReengagement(args: {
  admin: ReturnType<typeof getTalentSupabaseAdmin>;
  conversation: TalentConversationRow;
  isReengagementAnchorCurrent: () => Promise<boolean>;
  isMobile?: boolean | null;
  now: string;
  hiddenExpiredExternalOpportunityCount: number;
  result: CareerChatTurnResult;
  userId: string;
}) {
  const {
    admin,
    conversation,
    isReengagementAnchorCurrent,
    isMobile,
    now,
    hiddenExpiredExternalOpportunityCount,
    result,
    userId,
  } = args;

  if (conversation.stage === "completed") {
    await admin
      .from("talent_conversations")
      .update({ stage: "completed" })
      .eq("id", conversation.id)
      .eq("user_id", userId);
  }

  if (
    (result.noMessage || result.assistantMessages.length === 0) &&
    (await isReengagementAnchorCurrent())
  ) {
    const { error: insertReengagementError } = await admin
      .from("talent_messages")
      .insert(
        withIsMobile(
          {
            conversation_id: conversation.id,
            user_id: userId,
            role: "assistant",
            content: CAREER_SESSION_START_NO_MESSAGE_MARKER,
            message_type: TALENT_MESSAGE_TYPE_SESSION_REENGAGEMENT_SKIP,
            created_at: now,
          },
          isMobile
        )
      );

    if (insertReengagementError) {
      throw new Error(
        insertReengagementError.message ?? "Failed to insert re-engagement skip"
      );
    }
  }

  return {
    ok: true,
    assistantMessage: result.assistantMessage,
    assistantMessages: result.assistantMessages,
    noMessage: result.noMessage,
    opportunityDiscoveryQueued: result.opportunityDiscoveryQueued,
    opportunityRun: result.opportunityRun,
    insightUpdatedAt: result.insightUpdatedAt,
    hiddenExpiredExternalOpportunityCount,
    preferencesUpdatedAt: result.preferencesUpdatedAt,
    skipped: false,
    talentInsights: result.talentInsights,
    talentBrief: result.talentBrief,
    talentContextsUpdatedAt: result.talentContextsUpdatedAt,
    talentPreferences: result.talentPreferences,
  };
}

const DEV_SESSION_REENGAGEMENT_TEST_EMAILS = new Set([
  "hyunbin.bk@gmail.com",
  "khj605123@gmail.com",
]);

const canRunDevSessionReengagementTest = (email: string | null | undefined) => {
  if (process.env.NODE_ENV !== "production") return true;
  const normalizedEmail = String(email ?? "")
    .trim()
    .toLowerCase();
  return (
    normalizedEmail.endsWith("@matchharper.com") ||
    DEV_SESSION_REENGAGEMENT_TEST_EMAILS.has(normalizedEmail)
  );
};

export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as ReengagementBody;
    const promptTimeZone = resolveCareerRequestTimeZone(req, body.timeZone);
    const conversationId = String(body?.conversationId ?? "").trim();
    const devDeleteRecentMessages = body?.devDeleteRecentMessages === true;
    const devForce = body?.devForce === true;
    const userInitiated = body?.userInitiated === true;
    const isDevTestRequest = devDeleteRecentMessages || devForce;
    if (
      isDevTestRequest &&
      !canRunDevSessionReengagementTest(user.email ?? null)
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = getTalentSupabaseAdmin();
    const isMobile = isMobileRequest(req);

    await ensureTalentUserRecord({ admin, user });

    const conversationQuery = admin
      .from("talent_conversations")
      .select("*")
      .eq("user_id", user.id);
    const { data: conversationData, error: conversationError } = conversationId
      ? await conversationQuery.eq("id", conversationId).maybeSingle()
      : await conversationQuery
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

    if (conversationError) {
      return NextResponse.json(
        {
          error:
            conversationError.message ?? "Failed to read talent_conversations",
        },
        { status: 500 }
      );
    }

    const conversation = (conversationData ??
      null) as TalentConversationRow | null;
    if (!conversation || conversation.stage === "profile") {
      return NextResponse.json({ ok: true, skipped: true });
    }

    if (devDeleteRecentMessages) {
      const { data: recentMessages, error: recentMessagesError } = await admin
        .from("talent_messages")
        .select("id")
        .eq("conversation_id", conversation.id)
        .eq("user_id", user.id)
        .order("id", { ascending: false })
        .limit(6);

      if (recentMessagesError) {
        throw new Error(
          recentMessagesError.message ?? "Failed to read recent talent_messages"
        );
      }

      const deletedMessageIds = (recentMessages ?? []).map(
        (message) => message.id
      );
      if (deletedMessageIds.length > 0) {
        const { error: deleteMessagesError } = await admin
          .from("talent_messages")
          .delete()
          .in("id", deletedMessageIds)
          .eq("conversation_id", conversation.id)
          .eq("user_id", user.id);

        if (deleteMessagesError) {
          throw new Error(
            deleteMessagesError.message ??
              "Failed to delete recent talent_messages"
          );
        }
      }

      return NextResponse.json({ ok: true, deletedMessageIds });
    }

    const [latestChatResult, latestReengagementSkipResult, talentSetting] =
      await Promise.all([
        admin
          .from("talent_messages")
          .select(
            "id, conversation_id, user_id, role, content, message_type, thinking_logs, created_at"
          )
          .eq("conversation_id", conversation.id)
          .eq("message_type", "chat")
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from("talent_messages")
          .select("id, created_at")
          .eq("conversation_id", conversation.id)
          .eq("message_type", TALENT_MESSAGE_TYPE_SESSION_REENGAGEMENT_SKIP)
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle(),
        fetchTalentSetting({ admin, userId: user.id }).catch((error) => {
          console.warn("[TalentSessionReengagement] setting load failed", {
            error: error instanceof Error ? error.message : "Unknown error",
            userId: user.id,
          });
          return null;
        }),
      ]);

    const { data: latestChatMessage, error: latestChatError } =
      latestChatResult;
    const { data: latestReengagementSkip, error: latestReengagementSkipError } =
      latestReengagementSkipResult;

    if (latestChatError) {
      throw new Error(
        latestChatError.message ?? "Failed to read latest chat message"
      );
    }
    if (latestReengagementSkipError) {
      throw new Error(
        latestReengagementSkipError.message ??
          "Failed to read latest re-engagement skip"
      );
    }

    const latestChatAt = parseTimestampMs(latestChatMessage?.created_at);
    const latestReengagementSkipAt = parseTimestampMs(
      latestReengagementSkip?.created_at
    );
    const latestReengagementAnchorAt = Math.max(
      latestChatAt,
      latestReengagementSkipAt
    );
    const idleMs =
      latestReengagementAnchorAt <= 0
        ? 0
        : Date.now() - latestReengagementAnchorAt;
    const userInitiatedForce =
      userInitiated &&
      (latestReengagementAnchorAt <= 0 ||
        idleMs >= USER_INITIATED_REENGAGEMENT_IDLE_MS);
    const effectiveIdleMs = devForce
      ? Math.max(idleMs, REENGAGEMENT_IDLE_MS)
      : userInitiatedForce
        ? Math.max(idleMs, REENGAGEMENT_IDLE_MS)
        : idleMs;

    if (effectiveIdleMs < REENGAGEMENT_IDLE_MS) {
      return NextResponse.json({
        ok: true,
        skipped: true,
      });
    }

    // Progress messages from this turn must not look like a newer conversation.
    const turnMessageIds = new Set<number>();
    const rememberTurnMessage = (message: { id: number }) => {
      turnMessageIds.add(message.id);
    };
    const isReengagementAnchorCurrent = async () => {
      let latestChatQuery = admin
        .from("talent_messages")
        .select("id, created_at")
        .eq("conversation_id", conversation.id)
        .eq("message_type", "chat");
      if (turnMessageIds.size) {
        latestChatQuery = latestChatQuery.not("id", "in", `(${[...turnMessageIds].join(",")})`);
      }
      const [latestChatAfterResult, latestSkipAfterResult] = await Promise.all([
        latestChatQuery.order("id", { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from("talent_messages")
          .select("id, created_at")
          .eq("conversation_id", conversation.id)
          .eq("message_type", TALENT_MESSAGE_TYPE_SESSION_REENGAGEMENT_SKIP)
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (latestChatAfterResult.error || latestSkipAfterResult.error) {
        return false;
      }

      const latestChatAfterAt = parseTimestampMs(
        latestChatAfterResult.data?.created_at
      );
      const latestSkipAfterAt = parseTimestampMs(
        latestSkipAfterResult.data?.created_at
      );

      return (
        Math.max(latestChatAfterAt, latestSkipAfterAt) <=
        latestReengagementAnchorAt
      );
    };

    const now = new Date().toISOString();
    const hiddenExpiredExternalOpportunityCount =
      await hideExpiredUnansweredExternalOpportunities({
        admin,
        userId: user.id,
      });
    const assistantMessagePrefix =
      hiddenExpiredExternalOpportunityCount > 0
        ? hiddenExpiredExternalOpportunityCount === 1
          ? careerT(
              talentSetting?.preferred_locale ?? null,
              "career.api.session_reengagement.expired_external_hidden_one",
              "만료된 포지션 {count}개를 목록에서 제외했어요.",
              { values: { count: hiddenExpiredExternalOpportunityCount } }
            )
          : careerT(
              talentSetting?.preferred_locale ?? null,
              "career.api.session_reengagement.expired_external_hidden",
              "만료된 포지션 {count}개를 목록에서 제외했어요.",
              { values: { count: hiddenExpiredExternalOpportunityCount } }
            )
        : null;
    const [pendingActionsSnapshot, recentReengagementHistory] =
      await Promise.all([
        talentSetting?.is_onboarding_done
          ? fetchCareerReengagementPendingActions({
              admin,
              conversationId: conversation.id,
              includeReevaluationQuestion:
                talentSetting.profile_visibility !== "dont_share",
              locale: talentSetting.preferred_locale,
              userId: user.id,
            })
          : Promise.resolve<CareerReengagementPendingActionsServerSnapshot>({
              actionReferences: {},
              actions: [],
              promptActions: [],
            }),
        fetchCareerReengagementHistory({
          admin,
          conversationId: conversation.id,
          userId: user.id,
        }),
      ]);
    const pendingActionsForTurn = pendingActionsSnapshot.promptActions;
    const transformAssistantTextBeforeInsert = (content: string) =>
      resolveCareerReengagementActionKeys({
        content,
        resolvePendingCallTarget: (actionKey) => {
          const action = pendingActionsForTurn.find(
            (candidate) => candidate.actionKey === actionKey
          );
          if (action?.kind === "internal_opportunity_call") {
            return { internalCallRequestId: action.callRequestId };
          }
          if (action?.kind === "career_check_in_call") {
            return { starterId: "career_check_in" };
          }
          return null;
        },
        resolvePendingActionRef: (actionKey) => {
          const reference = pendingActionsSnapshot.actionReferences[actionKey];
          return reference
            ? createCareerPendingActionRef({
                reference,
                talentId: user.id,
              })
            : null;
        },
      });
    const proactiveContext = buildCareerSessionStartTurnInstruction({
      currentAccessAt: now,
      idleMs: effectiveIdleMs,
      isOnboardingDone: Boolean(talentSetting?.is_onboarding_done),
      pendingActions: pendingActionsForTurn,
      preferredLocale: talentSetting?.preferred_locale ?? null,
      previousChatAt: latestChatMessage?.created_at ?? null,
      recentReengagementHistory,
      timeZone: promptTimeZone,
    });

    // Harper runtime: the return is an event of facts; the candidates it starts from come with the turn.
    const harper = isHarperRuntime() ? {
      event: buildSessionReturnEvent({
        timeZone: promptTimeZone,
        previousMessageAt: latestChatMessage?.created_at ?? null,
        now: new Date(now),
        onboardingDone: Boolean(talentSetting?.is_onboarding_done),
        hiddenExpiredCount: hiddenExpiredExternalOpportunityCount,
        openItems: pendingActionsForTurn,
        earlierReturnMessages: recentReengagementHistory.slice(-3),
      }),
      // Steps waiting on them come with how to move them (follow-through).
      skillExtras: pendingActionsForTurn.length ? ["return_waiting"] : [],
    } : undefined;

    if (wantsSseStream(req)) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: string, data: unknown) => {
            if (req.signal.aborted) return;
            try {
              controller.enqueue(encoder.encode(createSseMessage(event, data)));
            } catch {
              // A disconnected reader must not turn a saved message into a model failure.
            }
          };

          try {
            const result = await runCareerChatTurn({
              admin,
              assistantModel: CLAUDE_HAIKU_MODEL,
              assistantMessagePayload: CAREER_REENGAGEMENT_MESSAGE_PAYLOAD,
              assistantMessagePrefix,
              assistantTemperature: REENGAGEMENT_TEMPERATURE,
              conversationId: conversation.id,
              isMobile,
              noMessageMarker: CAREER_SESSION_START_NO_MESSAGE_MARKER,
              onTextDelta: (delta) => send("text_delta", { delta }),
              onArtifactMessage: (message) => {
                rememberTurnMessage(message);
                send("assistant_message", { message });
              },
              onRecommendationStatus: (status) => {
                send("recommendation_search_status", status);
              },
              onThinkingLog: (message) => {
                send("tool_status", { message });
              },
              proactiveContext,
              harper,
              shouldInsertAssistantMessage: isReengagementAnchorCurrent,
              transformAssistantTextBeforeInsert,
              timeZone: promptTimeZone,
              usageLabel: "career/chat:session_reengagement",
              userId: user.id,
            });
            const payload = await finalizeSessionReengagement({
              admin,
              conversation,
              isReengagementAnchorCurrent,
              isMobile,
              now,
              hiddenExpiredExternalOpportunityCount,
              result,
              userId: user.id,
            });
            send("reengagement_result", payload);
            send("done", { ok: true });
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Failed to run session re-engagement";
            send("error", { error: message });
          } finally {
            try { controller.close(); } catch { /* Reader already disconnected. */ }
          }
        },
      });

      return new Response(stream, {
        headers: createSseHeaders(),
      });
    }

    const result = await runCareerChatTurn({
      admin,
      assistantModel: CLAUDE_HAIKU_MODEL,
      assistantMessagePayload: CAREER_REENGAGEMENT_MESSAGE_PAYLOAD,
      assistantMessagePrefix,
      assistantTemperature: REENGAGEMENT_TEMPERATURE,
      conversationId: conversation.id,
      isMobile,
      noMessageMarker: CAREER_SESSION_START_NO_MESSAGE_MARKER,
      onArtifactMessage: rememberTurnMessage,
      proactiveContext,
      harper,
      shouldInsertAssistantMessage: isReengagementAnchorCurrent,
      transformAssistantTextBeforeInsert,
      timeZone: promptTimeZone,
      usageLabel: "career/chat:session_reengagement",
      userId: user.id,
    });
    const payload = await finalizeSessionReengagement({
      admin,
      conversation,
      isReengagementAnchorCurrent,
      isMobile,
      now,
      hiddenExpiredExternalOpportunityCount,
      result,
      userId: user.id,
    });

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to run session re-engagement";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
