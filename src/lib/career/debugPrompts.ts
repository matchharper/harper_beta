import { fetchActiveTalentGmailIntegration } from "@/lib/integrations/gmail";
import { countUserChatTurns } from "@/lib/talentOnboarding/messageStore";
import { CareerCapabilityRuntime } from "./capabilities/runtime";
import { getCareerCapabilityMode } from "./capabilities/registry";
import { isCareerCapabilityTurn, readCareerCapabilityCoaching, readCareerCapabilityLeases } from "./capabilities/server";
import {
  buildCareerConversationPromptPlan,
  type CareerPromptBlock,
} from "@/lib/career/prompts";
import { buildCareerRealtimeSessionInstructions } from "@/lib/career/realtimeInstructions";
import { getCareerConversationStarter } from "@/lib/career/prompts/conversationStarters";
import {
  getCareerRealtimeToolCandidates,
  resolveCareerChatTools,
  resolveCareerRealtimeTools,
} from "@/lib/career/llmTools";
import {
  formatTalentMessageContentForLlmPrompt,
  formatTalentConversationReferencesForLlm,
} from "@/lib/career/opportunityFeedbackNote";
import {
  buildTalentProfileContext,
  fetchTalentContextPromptSnapshot,
  fetchTalentSetting,
  fetchTalentStructuredProfile,
  fetchTalentUserProfile,
  getCareerOnboardingChecklistCoverage,
  projectBriefsToLegacyInsights,
  renderTalentContextPrompt,
  type TalentAdminClient,
} from "@/lib/talentOnboarding/server";
import { fetchRecentMessagesWithSummary } from "@/lib/talentOnboarding/conversationSummary";
import {
  fetchLatestTalentActivityEvent,
  fetchPendingOpportunityFeedbackPromptContext,
  fetchRecentTalentActivitySummaries,
} from "@/lib/talentOnboarding/activityEvents";
import { fetchActiveInternalFitHoldQuestion } from "@/lib/talentOnboarding/internalFitHoldQuestion";
import {
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NOTICE,
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP,
} from "@/lib/talentOnboarding/onboarding";
import {
  normalizeTalentPeriodicIntervalDays,
  normalizeTalentRecommendationBatchSize,
} from "@/lib/talentOnboarding/recommendationSettings";
import { TALENT_TOOL_NAMES } from "@/lib/talentOnboarding/tools";
import {
  fetchRecentRecommendedOpportunitiesForPrompt,
  formatRecentRecommendedOpportunitiesForPrompt,
} from "@/lib/talentOpportunity";
import {
  getActiveOpportunityRun,
  hasActiveConversationCompletedOpportunityRun,
  serializeOpportunityRun,
} from "@/lib/opportunityDiscovery/store";
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import type { CareerRealtimeTool } from "@/lib/career/llmTools";
import { fetchCareerPostOnboardingContext } from "@/lib/career/postOnboardingContext";
import { isHarperRuntime } from "./harper/runtime";
import { prepareHarperInput } from "./harper/input";
import { buildHarperChatTurnRequest } from "./harper/chatTurnRequest";
import { readCareerConversationVersion } from "./conversationVersion";
import { readCareerRecommendationPace } from "./recommendationPace";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";

type DebugMessage = {
  content: string;
  role: "assistant" | "user";
};

export type CareerDebugPromptPayload = {
  channel: "text" | "voice";
  enabledToolNames: string[];
  instructions?: string;
  messages?: DebugMessage[];
  promptBlocks: CareerPromptBlock[];
  renderedPrompt: string;
  stopAfterToolNames?: string[];
  summary: {
    conversationId: string;
    historyChars?: number;
    historyMessageCount?: number;
    instructionsChars?: number;
    promptBlockChars: number;
    promptBlockCount: number;
    toolSchemaChars: number;
    toolCount: number;
    userId: string;
  };
  tools: unknown[];
};

function countChars(value: string | null | undefined) {
  return typeof value === "string" ? value.length : 0;
}

function countPromptBlockChars(blocks: readonly CareerPromptBlock[]) {
  return blocks.reduce((sum, block) => sum + countChars(block.text), 0);
}

function countMessageChars(messages: readonly DebugMessage[]) {
  return messages.reduce(
    (sum, message) => sum + countChars(message.content),
    0
  );
}

function countSerializedChars(value: unknown) {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

function renderPromptBlocks(blocks: readonly CareerPromptBlock[]) {
  return blocks
    .map((block) =>
      [
        `### system block: ${block.key}`,
        `cacheable: ${block.cacheable === true ? "true" : "false"}`,
        block.text.trim(),
      ].join("\n")
    )
    .join("\n\n");
}

function renderMessages(messages: readonly DebugMessage[]) {
  if (messages.length === 0) return "(none)";

  return messages
    .map((message, index) =>
      [
        `### message ${index + 1}: ${message.role}`,
        message.content.trim() || "(empty)",
      ].join("\n")
    )
    .join("\n\n");
}

function renderTools(tools: unknown[]) {
  if (tools.length === 0) return "(none)";

  return JSON.stringify(tools, null, 2);
}

function renderTextDebugPrompt(args: {
  messages: readonly DebugMessage[];
  promptBlocks: readonly CareerPromptBlock[];
  tools: unknown[];
}) {
  return [
    "# Career Text Chat Prompt Debug",
    "Actual chat calls send system blocks, conversation messages, and tool schemas as separate request fields. This render keeps those boundaries visible.",
    "",
    "## System Blocks",
    renderPromptBlocks(args.promptBlocks),
    "",
    "## Conversation Messages",
    renderMessages(args.messages),
    "",
    "## Tool Schemas",
    renderTools(args.tools),
  ].join("\n");
}

function renderVoiceDebugPrompt(args: {
  instructions: string;
  promptBlocks: readonly CareerPromptBlock[];
  tools: unknown[];
}) {
  return [
    "# Career Voice Realtime Prompt Debug",
    "Actual Realtime calls send `instructions` plus Realtime tool schemas. The prompt blocks below are the inputs used to render `instructions`.",
    "",
    "## Rendered Instructions",
    args.instructions.trim(),
    "",
    "## Prompt Blocks",
    renderPromptBlocks(args.promptBlocks),
    "",
    "## Realtime Tool Schemas",
    renderTools(args.tools),
  ].join("\n");
}

export async function buildCareerTextChatDebugPrompt(args: {
  admin: TalentAdminClient;
  allowedToolNames?: readonly string[] | null;
  conversationId: string;
  conversationStarterId?: string | null;
  preferredLocale?: string | null;
  timeZone?: string | null;
  userId: string;
}): Promise<CareerDebugPromptPayload> {
  const { admin, conversationId, userId } = args;

  const { data: conversation, error: conversationError } = await admin
    .from("talent_conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (conversationError) {
    throw new Error(conversationError.message ?? "Failed to read conversation");
  }
  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const [
    profile,
    talentSetting,
    onboardingCompletionEvent,
    postOnboardingContext,
    pendingOpportunityFeedbackContext,
    recentActivitySummaries,
    recentRecommendedOpportunities,
    activeRun,
    isConversationCompletedOpportunityRunActive,
    activeGmailIntegration,
    careerCoachingActivity,
  ] = await Promise.all([
    fetchTalentUserProfile({ admin, userId }),
    fetchTalentSetting({ admin, userId }),
    fetchLatestTalentActivityEvent({
      admin,
      conversationId,
      eventType: "onboarding_completed",
      userId,
    }),
    fetchCareerPostOnboardingContext({
      admin,
      conversationId,
      userId,
    }),
    fetchPendingOpportunityFeedbackPromptContext({
      admin,
      conversationId,
      limit: 10,
      userId,
    }),
    fetchRecentTalentActivitySummaries({ admin, limit: 5, userId }),
    fetchRecentRecommendedOpportunitiesForPrompt({
      admin,
      limit: 10,
      userId,
    }),
    getActiveOpportunityRun({ admin, conversationId, userId }),
    hasActiveConversationCompletedOpportunityRun({ admin, userId }),
    fetchActiveTalentGmailIntegration({ admin, talentId: userId }),
    readCareerCapabilityCoaching({ admin, userId, conversationId }),
  ]);

  const responseLocale =
    talentSetting?.preferred_locale ?? args.preferredLocale ?? null;
  const structuredProfile = await fetchTalentStructuredProfile({
    admin,
    userId,
    talentUser: profile,
  });
  const structuredProfileText = buildTalentProfileContext({
    maxResumeChars: 3000,
    profile,
    setting: talentSetting,
    structuredProfile,
  });
  const recentRecommendedOpportunitiesText =
    formatRecentRecommendedOpportunitiesForPrompt(
      recentRecommendedOpportunities
    );

  const talentContextSnapshot = await fetchTalentContextPromptSnapshot({
    admin,
    query: "career conversation prompt debug",
    userId,
  });
  const currentInsightContent = projectBriefsToLegacyInsights(
    talentContextSnapshot.allBriefs
  );
  const onboardingChecklistCoverage = !Boolean(
    talentSetting?.is_onboarding_done
  )
    ? await getCareerOnboardingChecklistCoverage({
        admin,
        conversationId,
        currentInsightContent,
        userId,
      })
    : null;

  const canUseInternalFitHoldQuestionTool = false;
  const activeInternalFitHoldQuestion =
    talentSetting?.is_onboarding_done &&
    talentSetting.profile_visibility !== "dont_share" &&
    canUseInternalFitHoldQuestionTool
      ? await fetchActiveInternalFitHoldQuestion({
          admin,
          locale: responseLocale,
          userId,
        })
      : null;

  const toolSelection = resolveCareerChatTools({
    activeInternalFitHoldQuestion: Boolean(activeInternalFitHoldQuestion),
    allowedToolNames: args.allowedToolNames,
    channel: "chat",
    isOnboardingDone: talentSetting?.is_onboarding_done,
    hasActiveGmailIntegration: Boolean(activeGmailIntegration),
    responseLocale,
  });
  const currentPreferences = {
    getExternalRecommendation:
      talentSetting?.get_external_recommendation ?? true,
    periodicIntervalDays: talentSetting
      ? normalizeTalentPeriodicIntervalDays(
          talentSetting.periodic_interval_days
        )
      : null,
    preferredLocale: responseLocale,
    profileVisibility: talentSetting?.profile_visibility ?? null,
    recommendationBatchSize: talentSetting
      ? normalizeTalentRecommendationBatchSize(
          talentSetting.recommendation_batch_size
        )
      : null,
    talentSettingStatus: talentSetting?.status ?? null,
  };
  const serializedActiveRun = serializeOpportunityRun(activeRun);
  const opportunityStatus = activeRun
    ? {
        activeRunCreatedAt: activeRun.created_at ?? null,
        activeRunStatus: activeRun.status ?? null,
        isInitialSearchRunning:
          Boolean(serializedActiveRun?.inputLocked) &&
          activeRun.run_mode === "initial",
        onboardingCompletedAt: onboardingCompletionEvent?.created_at ?? null,
      }
    : onboardingCompletionEvent
      ? {
          onboardingCompletedAt: onboardingCompletionEvent.created_at,
        }
      : null;

  const conversationStarterId = args.conversationStarterId?.trim();
  const conversationStarter = conversationStarterId
    ? getCareerConversationStarter(conversationStarterId, responseLocale)
    : null;

  const recentMessages = await fetchRecentMessagesWithSummary({
    admin,
    conversationId,
    recentLimit: 16,
    userId,
  });

  const promptArgs: Parameters<typeof buildCareerConversationPromptPlan>[0] = {
    careerCoachingActivity,
    runtimeInstruction: formatTalentConversationReferencesForLlm(recentMessages, { preferredLocale: responseLocale, timeZone: args.timeZone }),
    gmailCapability: activeGmailIntegration ? toolSelection.toolNames.includes(TALENT_TOOL_NAMES.SEARCH_CONNECTED_GMAIL) ? "available" : "connected_but_unavailable_this_turn" : "not_connected",
    userChatTurnCount: await countUserChatTurns({ admin, conversationId, messageTypes: ["chat", "call_transcript", "mail"] }),
    activeInternalFitHoldQuestion,
    channel: "chat",
    talentContextSection: renderTalentContextPrompt(talentContextSnapshot),
    currentPreferences,
    isConversationCompletedOpportunityRunActive,
    isOnboardingDone: talentSetting?.is_onboarding_done,
    onboardingChecklistCoverage,
    opportunityStatus,
    pendingOpportunityFeedbackContext,
    postOnboardingContext,
    profile,
    conversationMode: careerCoachingActivity?.status === "active" ? "career_coaching" : conversationStarter?.id === "career_coaching" ? "default" : conversationStarter?.id ?? "default",
    recentActivitySummaries,
    recentRecommendedOpportunitiesText,
    structuredProfileText,
    timeZone: args.timeZone,
    toolNames: toolSelection.toolNames,
  };
  // Harper runtime: the input the next reply to the latest message would get (docs/harper-redesign B5).
  const latestUserMessage = [...recentMessages].reverse().find(item => item.role === "user" && item.message_type !== "conversation_summary") as TalentMessageRow | undefined;
  const harperInput = isHarperRuntime() ? await prepareHarperInput({
    ...(await buildHarperChatTurnRequest({
      admin, userId, conversationId, requestChannel: "chat",
      isConversationContinuation: false,
      sourceMessage: latestUserMessage ?? null,
      proactiveContext: "",
      isSessionReengagement: false,
      reengagementOpportunities: "",
      scheduledOpportunities: "",
      pendingOpportunityFeedbackContext,
      entry: { opportunityContext: postOnboardingContext },
      signupFinished: Boolean(talentSetting?.is_onboarding_done),
      onboardingActive: !talentSetting?.is_onboarding_done,
      userChatTurnCount: promptArgs.userChatTurnCount ?? 0,
      gmailConnected: Boolean(activeGmailIntegration),
      careerCoachingActivity,
      opportunityStatus,
      conversationReferences: promptArgs.runtimeInstruction ?? "",
      locale: responseLocale,
      timeZone: args.timeZone ?? "Asia/Seoul",
      requestTime: new Date(),
      version: readCareerConversationVersion(latestUserMessage?.payload),
      recommendationPace: readCareerRecommendationPace(latestUserMessage?.payload),
      allowedToolNames: args.allowedToolNames,
    })),
    admin, userId, conversationId,
  }) : undefined;
  const capabilityStep = harperInput ? undefined : isCareerCapabilityTurn({ channel: "chat", isOnboardingDone: Boolean(talentSetting?.is_onboarding_done), allowedToolNames: args.allowedToolNames })
    ? new CareerCapabilityRuntime({
        mode: getCareerCapabilityMode(), eligibleTools: toolSelection.tools, promptArgs: () => promptArgs,
        remembered: await readCareerCapabilityLeases({ admin, userId, conversationId, currentCreatedAt: new Date().toISOString() }),
      }).resolveStep(false)
    : undefined;
  const promptBlocks = harperInput?.blocks ?? capabilityStep?.systemBlocks ?? buildCareerConversationPromptPlan(promptArgs).promptBlocks;

  const messages = recentMessages
    .filter(
      (item) =>
        item.message_type !==
          TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NOTICE &&
        item.message_type !== TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP
    )
    .map((item) => ({
      role: item.role as "assistant" | "user",
      content: formatTalentMessageContentForLlmPrompt(item, {
        includeCreatedAt: item.message_type !== "conversation_summary",
        preferredLocale: responseLocale,
        timeZone: args.timeZone,
      }),
    }))
    .filter((item) => item.content.trim().length > 0);
  const tools = harperInput?.tools ?? capabilityStep?.tools ?? toolSelection.tools as TalentChatTool[];
  const renderedPrompt = renderTextDebugPrompt({
    messages,
    promptBlocks,
    tools,
  });

  return {
    channel: "text",
    enabledToolNames: tools.map(tool => tool.function.name),
    messages,
    promptBlocks,
    renderedPrompt,
    stopAfterToolNames: toolSelection.stopAfterToolNames,
    summary: {
      conversationId,
      historyChars: countMessageChars(messages),
      historyMessageCount: messages.length,
      promptBlockChars: countPromptBlockChars(promptBlocks),
      promptBlockCount: promptBlocks.length,
      toolSchemaChars: countSerializedChars(tools),
      toolCount: tools.length,
      userId,
    },
    tools,
  };
}

export async function buildCareerVoiceDebugPrompt(args: {
  admin: TalentAdminClient;
  conversationId: string;
  conversationStarterId?: string | null;
  internalCallRequestId?: string | null;
  preferredLocale?: string | null;
  timeZone?: string | null;
  userId: string;
}): Promise<CareerDebugPromptPayload> {
  const realtimeToolCandidates = getCareerRealtimeToolCandidates(
    args.preferredLocale
  );
  const realtimePromptPlan = await buildCareerRealtimeSessionInstructions({
    conversationId: args.conversationId,
    conversationStarterId: args.conversationStarterId,
    internalCallRequestId: args.internalCallRequestId,
    preferredLocale: args.preferredLocale,
    timeZone: args.timeZone,
    toolNames: realtimeToolCandidates.map((tool) => tool.name),
    userId: args.userId,
  });
  const realtimeToolSelection = resolveCareerRealtimeTools({
    candidateTools: realtimeToolCandidates,
    enabledToolNames: realtimePromptPlan.enabledToolNames,
    preferredLocale: args.preferredLocale,
  });
  const tools = realtimeToolSelection.tools as CareerRealtimeTool[];
  const renderedPrompt = renderVoiceDebugPrompt({
    instructions: realtimePromptPlan.instructions,
    promptBlocks: realtimePromptPlan.promptBlocks,
    tools,
  });

  return {
    channel: "voice",
    enabledToolNames: realtimePromptPlan.enabledToolNames,
    instructions: realtimePromptPlan.instructions,
    promptBlocks: realtimePromptPlan.promptBlocks,
    renderedPrompt,
    summary: {
      conversationId: args.conversationId,
      instructionsChars: realtimePromptPlan.instructions.length,
      promptBlockChars: countPromptBlockChars(realtimePromptPlan.promptBlocks),
      promptBlockCount: realtimePromptPlan.promptBlocks.length,
      toolSchemaChars: countSerializedChars(tools),
      toolCount: tools.length,
      userId: args.userId,
    },
    tools,
  };
}
