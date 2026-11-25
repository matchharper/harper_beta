import { after, NextRequest, NextResponse } from "next/server";
import { resolveCareerRequestTextChatModel } from "@/lib/career/requestTextChatModel";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  buildCareerInsightExtractionPrompt,
  buildCareerOnboardingDeferCloseSystemPrompt,
  getCareerOnboardingDeferFallbackCloseText,
  getCareerOnboardingDeferPromptText,
} from "@/lib/career/prompts";
import { getTranslatedCareerMessage } from "@/lib/career/translatedCareerMessage";
import { runCareerOnboardingDeferClose } from "@/lib/career/llm";
import { extractAndPersistChatInsights } from "@/lib/talentOnboarding/chatInsights";
import { runHarperEventTurn } from "@/lib/career/harper/turn";
import { buildOnboardingDeferredEvent } from "@/lib/career/events";
import {
  TALENT_MESSAGE_TYPE_ONBOARDING_INTEREST_PROMPT,
  TALENT_MESSAGE_TYPE_ONBOARDING_PAUSE_CLOSE,
  TALENT_MESSAGE_TYPE_ONBOARDING_STATUS,
  TALENT_ONBOARDING_INTEREST_OPTIONS,
  type TalentOnboardingInterestOptionId,
} from "@/lib/talentOnboarding/onboarding";
import {
  TalentConversationRow,
  TalentMessageRow,
  fetchAllTalentContexts,
  fetchTalentContextsUpdatedAt,
  fetchTalentSetting,
  fetchTalentUserProfile,
  getCareerOnboardingChecklistProgress,
  getTalentSupabaseAdmin,
  projectBriefsToLegacyInsights,
  toTalentContextResponse,
} from "@/lib/talentOnboarding/server";
import { isMobileRequest, withIsMobile } from "@/lib/requestDevice";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";

type Body = {
  conversationId?: string;
  action?: "prompt" | "submit";
  locale?: string | null;
  selectedOptions?: TalentOnboardingInterestOptionId[];
};

const INTEREST_OPTIONS_BY_ID = new Map(
  TALENT_ONBOARDING_INTEREST_OPTIONS.map((option) => [option.id, option])
);

const normalizeSelectedOptions = (raw: unknown) => {
  if (!Array.isArray(raw)) return [];

  const validIds = new Set(
    TALENT_ONBOARDING_INTEREST_OPTIONS.map((option) => option.id)
  );
  const ordered: TalentOnboardingInterestOptionId[] = [];

  for (const value of raw) {
    const normalized = String(
      value ?? ""
    ).trim() as TalentOnboardingInterestOptionId;
    if (!validIds.has(normalized)) continue;
    if (ordered.includes(normalized)) continue;
    ordered.push(normalized);
  }

  return ordered;
};

const toResponseMessage = (message: TalentMessageRow) => ({
  id: message.id,
  role: message.role,
  content: message.content,
  messageType: message.message_type ?? "chat",
  createdAt: message.created_at,
});

/**
 * Harper runtime: Harper answers the choice in its own turn (redesign.json aux
 * `defer`); its reply is the conversation's next chat message.
 */
async function replyToDeferWithHarper(args: {
  admin: ReturnType<typeof getTalentSupabaseAdmin>;
  conversationId: string;
  selectedOptions: TalentOnboardingInterestOptionId[];
  statusMessage: TalentMessageRow;
  userId: string;
}) {
  try {
    const turn = await runHarperEventTurn({
      admin: args.admin,
      userId: args.userId,
      conversationId: args.conversationId,
      event: buildOnboardingDeferredEvent({ selectedOptions: args.selectedOptions }),
      // The saved choice is the event; answering it twice would repeat the reply.
      idempotencyKey: `onboarding_deferred:${args.statusMessage.id}`,
      mode: "await",
    });
    if (turn.status !== "completed" || !turn.replyMessageId) return null;
    const { data, error } = await args.admin
      .from("talent_messages")
      .select("*")
      .eq("id", turn.replyMessageId)
      .eq("user_id", args.userId)
      .eq("conversation_id", args.conversationId)
      .maybeSingle();
    if (error) throw error;
    return (data as TalentMessageRow | null) ?? null;
  } catch (error) {
    // The choice is already saved; the response goes out without a reply row.
    console.error("[TalentOnboardingDefer] Harper reply did not complete", {
      conversationId: args.conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json()) as Body;
    const isMobile = isMobileRequest(req);
    const conversationId = body.conversationId?.trim();
    const action = body.action;

    if (!conversationId) {
      return NextResponse.json(
        { error: "conversationId is required" },
        { status: 400 }
      );
    }
    if (action !== "prompt" && action !== "submit") {
      return NextResponse.json(
        { error: "action must be prompt or submit" },
        { status: 400 }
      );
    }

    const admin = getTalentSupabaseAdmin();
    const { data: conversation, error: conversationError } = await admin
      .from("talent_conversations")
      .select("*")
      .eq("id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (conversationError) {
      return NextResponse.json(
        { error: conversationError.message ?? "Failed to read conversation" },
        { status: 500 }
      );
    }
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();
    const talentSetting = await fetchTalentSetting({
      admin,
      userId: user.id,
    });
    const responseLocale =
      talentSetting?.preferred_locale ??
      body.locale ??
      req.cookies.get("NEXT_LOCALE")?.value;

    if (action === "prompt") {
      const deferPromptText = getCareerOnboardingDeferPromptText({
        preferredLocale: responseLocale,
      });
      const { data: insertedAssistantMessage, error: insertError } = await admin
        .from("talent_messages")
        .insert(
          withIsMobile(
            {
              conversation_id: conversationId,
              user_id: user.id,
              role: "assistant",
              content: deferPromptText,
              message_type: TALENT_MESSAGE_TYPE_ONBOARDING_INTEREST_PROMPT,
            },
            isMobile
          )
        )
        .select("*")
        .single();

      if (insertError) {
        return NextResponse.json(
          {
            error:
              insertError.message ?? "Failed to create onboarding defer prompt",
          },
          { status: 500 }
        );
      }

      const { error: updateError } = await admin
        .from("talent_conversations")
        .update({
          stage: "chat",
          updated_at: now,
        })
        .eq("id", conversationId)
        .eq("user_id", user.id);

      if (updateError) {
        return NextResponse.json(
          { error: updateError.message ?? "Failed to update conversation" },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        conversation: {
          id: (conversation as TalentConversationRow).id,
          stage: "chat",
        },
        assistantMessage: toResponseMessage(
          insertedAssistantMessage as TalentMessageRow
        ),
      });
    }

    const selectedOptions = normalizeSelectedOptions(body.selectedOptions);
    if (selectedOptions.length === 0) {
      return NextResponse.json(
        { error: "At least one option must be selected" },
        { status: 400 }
      );
    }
    const [currentContexts, profile] = await Promise.all([
      fetchAllTalentContexts({
        admin,
        collection: "brief",
        userId: user.id,
      }),
      fetchTalentUserProfile({
        admin,
        userId: user.id,
      }),
    ]);
    const currentInsightContent =
      projectBriefsToLegacyInsights(currentContexts);

    const selectedLabels = selectedOptions.map((optionId) => {
      const option = INTEREST_OPTIONS_BY_ID.get(optionId);
      if (!option) return optionId;

      return getTranslatedCareerMessage({
        fallback: option.label,
        key: option.labelKey,
        locale: responseLocale,
      });
    });
    const selectedPrefix = getTranslatedCareerMessage({
      fallback: "현재 찾고 있는 기회:",
      key: "career.onboarding.interest.selected_prefix",
      locale: responseLocale,
    });
    const userContent = [
      selectedPrefix,
      ...selectedLabels.map((label) => `- ${label}`),
    ].join("\n");

    if (isHarperRuntime()) {
      const { data: statusMessage, error: statusError } = await admin
        .from("talent_messages")
        .insert(
          withIsMobile(
            {
              conversation_id: conversationId,
              user_id: user.id,
              role: "user",
              content: userContent,
              message_type: TALENT_MESSAGE_TYPE_ONBOARDING_STATUS,
            },
            isMobile
          )
        )
        .select("*")
        .single();
      if (statusError || !statusMessage) {
        return NextResponse.json(
          {
            error:
              statusError?.message ??
              "Failed to store onboarding status answers",
          },
          { status: 500 }
        );
      }
      const { error: stageError } = await admin
        .from("talent_conversations")
        .update({ stage: "chat", updated_at: now })
        .eq("id", conversationId)
        .eq("user_id", user.id);
      if (stageError) {
        return NextResponse.json(
          { error: stageError.message ?? "Failed to update conversation" },
          { status: 500 }
        );
      }
      const reply = await replyToDeferWithHarper({
        admin,
        conversationId,
        selectedOptions,
        statusMessage: statusMessage as TalentMessageRow,
        userId: user.id,
      });
      // Harper may have written what it learned to USER.md during its turn.
      const [harperBrief, harperContextsUpdatedAt] = await Promise.all([
        fetchAllTalentContexts({ admin, collection: "brief", userId: user.id }),
        fetchTalentContextsUpdatedAt({ admin, userId: user.id }),
      ]);
      const harperInsights = projectBriefsToLegacyInsights(harperBrief);
      return NextResponse.json({
        ok: true,
        conversation: {
          id: (conversation as TalentConversationRow).id,
          stage: "chat",
        },
        insightUpdatedAt: harperContextsUpdatedAt,
        talentContextsUpdatedAt: harperContextsUpdatedAt,
        onboardingChecklistProgress: !talentSetting?.is_onboarding_done
          ? await getCareerOnboardingChecklistProgress({
              admin,
              context: profile,
              conversationId,
              currentInsightContent: harperInsights,
              userId: user.id,
            })
          : null,
        talentInsights: harperInsights,
        talentBrief: harperBrief.map(toTalentContextResponse),
        userMessage: toResponseMessage(statusMessage as TalentMessageRow),
        assistantMessage: reply ? toResponseMessage(reply) : null,
      });
    }

    let assistantContent = "";
    try {
      assistantContent = await runCareerOnboardingDeferClose({
        textChatModel: resolveCareerRequestTextChatModel(req, user).model,
        messages: [
          {
            role: "system",
            content: buildCareerOnboardingDeferCloseSystemPrompt({
              preferredLocale: responseLocale,
            }),
          },
          {
            role: "user",
            content: selectedLabels.join("\n"),
          },
        ],
      });
    } catch {
      assistantContent = "";
    }

    const safeAssistantContent =
      assistantContent.trim() ||
      getCareerOnboardingDeferFallbackCloseText({
        preferredLocale: responseLocale,
      });

    const { data: insertedMessages, error: insertError } = await admin
      .from("talent_messages")
      .insert([
        withIsMobile(
          {
            conversation_id: conversationId,
            user_id: user.id,
            role: "user",
            content: userContent,
            message_type: TALENT_MESSAGE_TYPE_ONBOARDING_STATUS,
          },
          isMobile
        ),
        withIsMobile(
          {
            conversation_id: conversationId,
            user_id: user.id,
            role: "assistant",
            content: safeAssistantContent,
            message_type: TALENT_MESSAGE_TYPE_ONBOARDING_PAUSE_CLOSE,
          },
          isMobile
        ),
      ])
      .select("*");

    if (insertError) {
      return NextResponse.json(
        {
          error:
            insertError.message ?? "Failed to store onboarding status answers",
        },
        { status: 500 }
      );
    }

    const { error: updateError } = await admin
      .from("talent_conversations")
      .update({
        stage: "chat",
        updated_at: now,
      })
      .eq("id", conversationId)
      .eq("user_id", user.id);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message ?? "Failed to update conversation" },
        { status: 500 }
      );
    }

    const insertedRows = (insertedMessages ?? []) as TalentMessageRow[];
    const userMessage = insertedRows.find((message) => message.role === "user");
    const assistantMessage = insertedRows.find(
      (message) => message.role === "assistant"
    );

    if (!userMessage || !assistantMessage) {
      return NextResponse.json(
        { error: "Failed to create defer conversation messages" },
        { status: 500 }
      );
    }

    await extractAndPersistChatInsights({
      admin,
      assistantContent: safeAssistantContent,
      buildPrompt: (promptArgs) =>
        buildCareerInsightExtractionPrompt({
          currentChecklistCoverage: promptArgs.currentChecklistCoverage,
          onboardingChecklistContext: promptArgs.onboardingChecklistContext,
          preferredLocale: responseLocale,
        }),
      conversationId,
      logPrefix: "TalentOnboardingDefer",
      onboardingChecklistContext: profile,
      sourceChannel: "text_chat",
      scheduleAfter: (task) => after(task),
      userId: user.id,
    });

    const [latestBrief, talentContextsUpdatedAt] = await Promise.all([
      fetchAllTalentContexts({
        admin,
        collection: "brief",
        userId: user.id,
      }),
      fetchTalentContextsUpdatedAt({ admin, userId: user.id }),
    ]);
    const normalizedLatestInsights = projectBriefsToLegacyInsights(latestBrief);
    const onboardingChecklistProgress = !Boolean(
      talentSetting?.is_onboarding_done
    )
      ? await getCareerOnboardingChecklistProgress({
          admin,
          context: profile,
          conversationId,
          currentInsightContent: normalizedLatestInsights,
          userId: user.id,
        })
      : null;

    return NextResponse.json({
      ok: true,
      conversation: {
        id: (conversation as TalentConversationRow).id,
        stage: "chat",
      },
      insightUpdatedAt: talentContextsUpdatedAt,
      talentContextsUpdatedAt,
      onboardingChecklistProgress,
      talentInsights: normalizedLatestInsights,
      talentBrief: latestBrief.map(toTalentContextResponse),
      userMessage: toResponseMessage(userMessage),
      assistantMessage: toResponseMessage(assistantMessage),
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to defer talent onboarding";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
