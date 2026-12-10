import { formatCareerApplicationEvent } from "./background/prompt";
import { isTestTalentAccount, testAccountMaySubmitToRoles, TEST_ACCOUNT_OUTWARD_ACTION_REFUSAL } from "@/lib/testAccounts";
import { projectCareerConversationHistory } from "@/lib/talentOnboarding/conversationSummary";
import { formatTalentMessageContentForModel } from "./messageForModel";
import { fitCareerHistoryToModel } from "./modelInputFit";
import { selectCareerPreloads, type CareerPreviousTurn } from "./capabilities/decisions";
import { careerBackgroundPreload } from "./background/scheduledModel";
import { CAREER_FIRST_RECOMMENDATIONS_TRIGGER } from "./background/types";
import { withLlmUsageContext } from "@/lib/llm/usageContext";
import { readCareerPromptExperiment } from "./prompts/promptExperiment";
import { withCareerPromptReadCache, readCareerPromptValue, invalidateCareerPromptReadCache } from "./promptReadCache.server";
import { deliverContinuationResponse } from "./onboardingContinuation.server";
import { hasDeliveredCareerContact } from "./background/contactHistory";
import { createCareerAssistantMessageWriter } from "./assistantMessageWriter";
import type { CareerTurnToolCall } from "./turnDisplay";
import { UPSERT_PLAN_TOOL_NAME, type CareerTurnPlanItem, type CareerTurnPlanStore } from "./turnPlan";
import { readCareerConversationVersion } from "./conversationVersion";
import { readCareerRecommendationPace } from "./recommendationPace";
import { readCareerDecisionsModel } from "./evaluatorChoice";
import { readCareerReengagementOpportunities, REENGAGEMENT_OPPORTUNITY_PRELOAD } from "./reengagementOpportunities";
import { watchCareerTurnCancellation } from "./turnCancellation.server";
import { formatCareerInboxMessages } from "./work/inbox";
import { readDelegatedTaskEventInput, readWorkContext } from "./work/store";
import { listCareerActionItems } from "./actionItems.server";
import { prepareCareerAgentTurn, readCareerAgentResourceContext } from "./agentTurnRuntime.server";
import { getLlmChatProviderForModel } from "@/lib/llm/llm";
import { DEFAULT_CAREER_TEXT_CHAT_MODEL, readCareerSourceTextChatModel, resolveCareerTextChatModel, type CareerTextChatModelId } from "./textChatModelConfig";
import { readCareerConversationChoicePayload } from "./conversationTextChatModel.server";
import { CareerCapabilityRuntime, CareerReplyContinuation, type CareerReplyCheckpoint } from "./capabilities/runtime";
import { HarperRuntime, isHarperRuntime } from "./harper/runtime";
import { prepareHarperInput, type HarperInput } from "./harper/input";
import { executeHarperTool } from "./harper/tools/registry";
import { buildHarperChatTurnRequest, harperChannelForTurn } from "./harper/chatTurnRequest";
import type { OpenApplicationForm } from "./forms/waitingApplicationForms";
import { HARPER_NO_REPLY_MARKER } from "./events/channels";
import { buildDelegatedTaskEvent } from "./events/builders";
import { applyHarperCoachingCardAction } from "./harper/coachingCard";
import { throwIfToolControlError } from "@/lib/llm/toolError";
import { isCareerCapabilityTurn, readCareerCapabilityCoaching } from "@/lib/career/capabilities/server";
import { getCareerCapabilityMode } from "@/lib/career/capabilities/registry";
import { initialCareerCapabilityPayload } from "@/lib/career/capabilities/lease";
import { hydrateMockInterviewOffers } from "@/lib/career/mockInterviewOffers.server";
import { after } from "next/server";
import type { OpenAIResponsesReasoningEffort } from "@/lib/llm/responsesChatAdapter";
import type { ChatCompletionReasoningEffort } from "@/lib/llm/llm";
import {
  buildCareerInsightExtractionPrompt,
  buildCareerConversationPromptPlan,
  EARLY_USER_MESSAGE_COUNT,
} from "@/lib/career/prompts";
import {
  runCareerChatAssistant,
  runCareerChatAssistantStream,
} from "@/lib/career/llm";
import { normalizeNoMessageContent } from "@/lib/career/noMessageContent";
import {
  buildTalentProfileContext,
  buildTalentMemoryRetrievalQuery,
  countUserChatTurns,
  fetchAllTalentContexts,
  fetchTalentContextPromptSnapshot,
  fetchTalentContextsUpdatedAt,
  fetchRecentMessages,
  fetchTalentSetting,
  fetchTalentStructuredProfile,
  fetchTalentDocuments,
  serializeTalentDocuments,
  fetchTalentUserProfile,
  getCareerOnboardingChecklistProgress,
  normalizeTalentEngagementTypes,
  projectBriefsToLegacyInsights,
  renderTalentContextPrompt,
  toTalentContextResponse,
  toTalentMessageResponse,
  type TalentAdminClient,
  type TalentMessageRow,
  type TalentConversationRow,
} from "@/lib/talentOnboarding/server";
import type { OnboardingChecklistProgress } from "@/lib/talentOnboarding/calls";
import {
  normalizeTalentPeriodicIntervalDays,
  normalizeTalentRecommendationBatchSize,
} from "@/lib/talentOnboarding/recommendationSettings";
import {
  fetchRecentMessagesWithSummary,
  maybeSummarizeTalentConversation,
} from "@/lib/talentOnboarding/conversationSummary";
import { extractAndPersistChatInsights } from "@/lib/talentOnboarding/chatInsights";
import { buildSavedProfileChangesForExtractor } from "@/lib/talentOnboarding/profileChangesForExtractor";
import {
  executeTalentTool,
  TALENT_TOOL_NAMES,
} from "@/lib/talentOnboarding/tools";
import { fetchActiveInternalFitHoldQuestion } from "@/lib/talentOnboarding/internalFitHoldQuestion";
import { commitDeliveredProcessClosureNotices } from "@/lib/talentOnboarding/processClosureNotice";
import type { PendingProcessClosureNotice } from "@/lib/talentOnboarding/tools";
import { resolveCareerChatTools } from "@/lib/career/llmTools";
import {
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NOTICE,
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP,
} from "@/lib/talentOnboarding/onboarding";
import { TALENT_INTERVIEW_FINAL_STEP } from "@/lib/talentOnboarding/progress";
import {
  resolveTalentOnboardingCompletion,
  stripTalentOnboardingCompletionMarker,
} from "@/lib/talentOnboarding/completion";
import { createOnboardingCompletionMessages } from "@/lib/talentOnboarding/onboardingCompletionWrapup";
import {
  completeOnboardingAndQueueInitialOpportunityRun,
  fetchSerializedOpportunityRunForTalent,
  getActiveOpportunityRun,
  hasActiveConversationCompletedOpportunityRun,
  serializeOpportunityRun,
} from "@/lib/opportunityDiscovery/store";
import {
  createRecommendJobPostingStatusLog,
  type RecommendJobPostingStatus,
} from "@/lib/talentOnboarding/recommendJobPostingStatus";
import {
  fetchLatestTalentActivityEvent,
  fetchPendingOpportunityFeedbackPromptContext,
  fetchRecentTalentActivitySummaries,
} from "@/lib/talentOnboarding/activityEvents";
import {
  fetchRecentRecommendedOpportunitiesForPrompt,
  fetchTalentPostingCardsByRoleIds,
  formatRecentRecommendedOpportunitiesForPrompt,
  type TalentOpportunityHistoryItem,
} from "@/lib/talentOpportunity";
import {
  ensureStandalonePostingLinksInText,
  extractPostingRoleIdsFromText,
  normalizePostingRoleIds,
} from "@/lib/career/postingLinks";
import {
  formatTalentMessageContentForLlmPrompt,
  formatTalentConversationReferencesForLlm,
} from "@/lib/career/opportunityFeedbackNote";
import { stripCareerReengagementActions } from "@/lib/career/reengagementActions";
import { getCareerToolStartThinkingLog, isCareerApplicationBrowserRun } from "@/lib/career/toolThinkingLog";
import { fetchTalentCompanyContactContext } from "@/lib/companyTalentRequests/server";
import { withIsMobile } from "@/lib/requestDevice";
import {
  sanitizeSingleLineDbText,
  stripPostgresUnsafeChars,
} from "@/lib/textSanitization";
import { notifyUnsupportedUnicodeEscapeError } from "@/lib/errorAlert";
import {
  extractRecommendJobPostingsReceipt,
  type RecommendJobPostingsReceipt,
} from "@/lib/opportunityDiscovery/onDemandJobSearch";
import {
  ensureOpportunityRunMarker,
  stripOpportunityRunMarkers,
} from "@/lib/opportunityDiscovery/messageMarker";
import { fetchActiveTalentGmailIntegration } from "@/lib/integrations/gmail";
import { fetchCareerEntrySource } from "@/lib/career/postOnboardingContext";
import { readExploreCardLines, readExploreSignupPicks } from "@/lib/career/explore/server";
import { browserRunSubmits } from "@/lib/career/browser/submitFlag";
import { readGmailOfferFacts } from "@/lib/career/gmailOffer";

type TalentMessageResponse = ReturnType<typeof toTalentMessageResponse>;

export function includeCareerSourceMessage(
  recentMessages: TalentMessageRow[],
  sourceMessage?: TalentMessageRow
) {
  const messages = [...recentMessages];
  if (!sourceMessage || messages.some(row => Number(row.id) === Number(sourceMessage.id))) return messages;
  const index = messages.findIndex(row => row.message_type !== "conversation_summary" && Number(row.id) > Number(sourceMessage.id));
  messages.splice(index < 0 ? messages.length : index, 0, sourceMessage);
  return messages;
}

export type CareerChatTurnChannel = "chat" | "voice";

// Server channels can reuse the existing turn without changing the web route,
// its prompt builder, provider loop, or domain tool registry.
export type CareerTextTurnAdapter = {
  replyJobId?: string;
  /** Whether saved cards/forms themselves reach the user on this transport. */
  artifactsVisible?: boolean;
  onboardingActive?: boolean;
  sourceMessage: TalentMessageRow;
  /** Images that arrived with the source message, shown only with that input. */
  sourceImages?: import("@/lib/talentOnboarding/documentImages.server").CareerDocumentImage[];
  adaptPromptBlocks: (blocks: Parameters<typeof runCareerChatAssistant>[0]["systemBlocks"]) => Parameters<typeof runCareerChatAssistant>[0]["systemBlocks"];
  adaptTools: (selection: ReturnType<typeof resolveCareerChatTools>) => ReturnType<typeof resolveCareerChatTools>;
  executeTool: (args: {
    name: string;
    input: Record<string, unknown>;
    executeDefault: () => Promise<unknown>;
  }) => Promise<unknown>;
  beforeAssistantFinalization?: () => Promise<void>;
  persistAssistant: (args: {
    content: string;
    notices: PendingProcessClosureNotice[];
    agentTurn?: ReturnType<Awaited<ReturnType<typeof prepareCareerAgentTurn>>["getCompletionPayload"]>;
  }) => Promise<TalentMessageRow>;
};

export type RunCareerChatTurnArgs = {
  /**
   * Harper runtime: what the caller already knows about this turn (docs/harper-redesign B4, B5).
   * `event` replaces the event read from the input rows; `workBundle` sections and `skillExtras`
   * come up front; `backgroundRun` is the run row a background event is built from.
   */
  harper?: {
    event?: import("./harper/types").HarperEvent;
    workBundle?: string[];
    skillExtras?: string[];
    backgroundRun?: import("./background/types").CareerBackgroundRun;
    /** More facts for the background event (the periodic interval, a company's introduction request). */
    backgroundExtra?: Partial<import("./events/builders").BackgroundRunEventExtra>;
    /** The work bundle already carries the saved search's candidates (the periodic run's input). */
    candidatesIncluded?: boolean;
    /**
     * The conversation history stops before this time. The memory review gets its day in full in the work
     * bundle, with message ids; the history keeps the summary and what came before that day, so the day
     * isn't there twice and the next day's messages don't enter this day's review.
     */
    historyBefore?: string;
    /** Outside text the work bundle carries; what the run writes about the person from it waits unconfirmed. */
    externalSources?: import("@/lib/talentOnboarding/talentContexts").TalentContextSourceRef[];
    emailMode?: "reply" | "outbound";
  };
  claimedInbox?: import("./agentTurnRuntime.server").PrepareCareerAgentTurnArgs["claimedInbox"];
  initialInboxSnapshot?: import("./work/inbox").CareerInboxSnapshot;
  hasCheckpoint?: boolean;
  onLiveMessage?: Parameters<typeof createCareerAssistantMessageWriter>[0]["onLiveMessage"];
  previousTurn?: CareerPreviousTurn;
  previousHandbooks?: import("./handbooks/registry").CareerHandbookLease[];
  initialConversation?: TalentConversationRow;
  initialSetting?: Awaited<ReturnType<typeof fetchTalentSetting>>;
  initialChatInputs?: import("./chatInputCache.server").CareerChatInputs;
  onInvocationCompleted?: (nextInvocationId: string | null, completionEmail?: boolean) => void;
  invocationBrowserReturns?: unknown[];
  inboxId?: string;
  pendingInputMessageId?: number;
  resumeDependenciesPending?: boolean;
  workId?: string;
  workRevision?: number;
  /**
   * The delegated work this run carries and the revision it has read. A change made while it runs reaches it at its next
   * step and moves the revision forward (agentTurnRuntime's work inbox), so the run's tools act on the work as it reads it.
   */
  liveWork?: { id: string; revision: number };
  /** A delegated run Harper marked quick (delegate quick): it may only read and save company research. */
  workQuick?: boolean;
  backgroundInvocation?: import("./background/types").CareerBackgroundInvocation;
  scheduleAfter?: (task: () => Promise<void>) => void;
  adapter?: CareerTextTurnAdapter;
  existingSourceMessage?: TalentMessageRow;
  agentReplyId?: string;
  sourceMessageCursor?: number;
  abortSignal?: AbortSignal;
  deadlineAt?: number;
  onAgentCheckpoint?: (checkpoint: CareerReplyCheckpoint) => Promise<void>;
  onAgentTurnStarted?: (claimId: string) => Promise<void>;
  onArtifactMessage?: (message: TalentMessageResponse) => void;
  admin: TalentAdminClient;
  assistantMessagePayload?: TalentMessageRow["payload"];
  allowedToolNames?: readonly string[] | null;
  assistantModel?: string;
  assistantAnthropicEffort?: Parameters<typeof runCareerChatAssistant>[0]["anthropicEffort"];
  textChatModel?: CareerTextChatModelId;
  assistantChatCompletionReasoningEffort?: ChatCompletionReasoningEffort;
  assistantMessagePrefix?: string | null;
  assistantOpenAIResponsesReasoningEffort?: OpenAIResponsesReasoningEffort;
  assistantTemperature?: number;
  assistantMessageType?: string;
  channel?: CareerChatTurnChannel;
  conversationId: string;
  isMobile?: boolean | null;
  link?: string | null;
  noMessageMarker?: string;
  onRecommendationStatus?: (status: RecommendJobPostingStatus) => void;
  onThinkingLog?: (status: string, logs: string[]) => void;
  /** The tool this run is using now, null once it returns: a delegated run's face in the background tab. */
  onToolActivity?: (name: string | null) => void;
  /** Mirrors the reply checklist where a reloaded chat polls in-progress work. */
  onTurnPlan?: (items: CareerTurnPlanItem[]) => void;
  /** Mirrors that this reply's browser works on an application, reading or submitting it (see `workApplicationCheck`). */
  onApplicationCheck?: () => void;
  onTextDelta?: (delta: string) => void | Promise<void>;
  pendingOpportunityFeedbackContext?: string | null;
  proactiveContext?: string | null;
  /** Verified application event; never persisted as user speech or authorization. */
  applicationEvent?: string;
  shouldInsertAssistantMessage?: () => Promise<boolean>;
  skipConversationWrites?: boolean;
  suppressOnboarding?: boolean;
  timeZone?: string | null;
  transformAssistantTextBeforeInsert?: (content: string) => string;
  usageLabel?: string;
  userId: string;
  userMessage?: string | null;
};

export type CareerChatTurnResult = {
  assistantMessage: TalentMessageResponse | null;
  assistantMessages: TalentMessageResponse[];
  completed: boolean;
  noMessage: boolean;
  ok: true;
  opportunityDiscoveryQueued: boolean;
  opportunityRun: ReturnType<typeof serializeOpportunityRun>;
  onboardingChecklistProgress: OnboardingChecklistProgress | null;
  progress: {
    answeredCount: number;
    completed: boolean;
    currentStep: number;
    targetCount: number;
  };
  userMessage: TalentMessageResponse | null;
  talentInsights: Record<string, string> | null;
  talentBrief: ReturnType<typeof toTalentContextResponse>[];
  talentProfile: Awaited<ReturnType<typeof fetchTalentStructuredProfile>>;
  talentPreferences: {
    engagementTypes: string[];
    getExternalRecommendation: boolean;
    getInternalRecommendation: boolean;
    isOnboardingDone: boolean;
    periodicIntervalDays: number | null;
    recommendationBatchSize: number | null;
  };
  insightUpdatedAt: string | null;
  talentContextsUpdatedAt: string | null;
  preferencesUpdatedAt: string | null;
};


function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractRecommendationPostingRoleIds(result: unknown) {
  if (!isRecord(result)) return [];

  const roleIdsFromResult = Array.isArray(result.postingRoleIds)
    ? result.postingRoleIds
    : [];
  const roleIdsFromDraft =
    typeof result.answerDraft === "string"
      ? extractPostingRoleIdsFromText(result.answerDraft)
      : [];

  return normalizePostingRoleIds([...roleIdsFromResult, ...roleIdsFromDraft]);
}

function appendThinkingLog(logs: string[], status: string, allowRepeat = false) {
  const normalized = stripPostgresUnsafeChars(status)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  if (!normalized) return logs;
  if (!allowRepeat && logs[logs.length - 1] === normalized) return logs;
  // The activity writer consumes appended entries by index. Truncating this
  // sequence silently freezes visible progress after the first twelve tools.
  return [...logs, normalized];
}

function appendRecommendationStatusLog(
  logs: string[],
  status: RecommendJobPostingStatus
) {
  return appendThinkingLog(logs, createRecommendJobPostingStatusLog(status));
}

async function attachPostingPreviewsToMessages(args: {
  admin: TalentAdminClient;
  messages: TalentMessageResponse[];
  userId: string;
}) {
  args.messages = await hydrateMockInterviewOffers(args);
  const roleIdsByMessageId = new Map<number, string[]>();

  for (const message of args.messages) {
    const messageId = Number(message.id);
    if (!Number.isFinite(messageId)) continue;

    const roleIds = extractPostingRoleIdsFromText(message.content ?? "");
    if (roleIds.length > 0) {
      roleIdsByMessageId.set(messageId, roleIds);
    }
  }

  const roleIds = Array.from(
    new Set(Array.from(roleIdsByMessageId.values()).flatMap((ids) => ids))
  );
  if (roleIds.length === 0) return args.messages;

  const postingCards = await fetchTalentPostingCardsByRoleIds({
    admin: args.admin,
    roleIds,
    userId: args.userId,
  });
  const postingCardByRoleId = new Map(
    postingCards.map((item) => [item.roleId, item])
  );

  return args.messages.map((message) => {
    const messageId = Number(message.id);
    const messageRoleIds = roleIdsByMessageId.get(messageId) ?? [];
    const opportunityPreview = messageRoleIds
      .map((roleId) => postingCardByRoleId.get(roleId))
      .filter(
        (item): item is TalentOpportunityHistoryItem => item !== undefined
      );

    if (opportunityPreview.length === 0) return message;
    return {
      ...message,
      opportunityPreview,
    };
  });
}



async function buildTalentProfileSnapshot(args: {
  admin: TalentAdminClient;
  conversationId: string;
  includeDocuments?: boolean;
  userId: string;
}) {
  const [setting, brief, talentContextsUpdatedAt, talentProfile] =
    await Promise.all([
      fetchTalentSetting({ admin: args.admin, userId: args.userId }),
      readCareerPromptValue(args.userId, "briefs", () => fetchAllTalentContexts({
        admin: args.admin,
        collection: "brief",
        userId: args.userId,
      })),
      fetchTalentContextsUpdatedAt({ admin: args.admin, userId: args.userId }),
      fetchTalentStructuredProfile({ admin: args.admin, userId: args.userId }),
    ]);
  const normalizedInsights = projectBriefsToLegacyInsights(brief);
  const onboardingChecklistProgress = !Boolean(setting?.is_onboarding_done)
    ? await getCareerOnboardingChecklistProgress({
        admin: args.admin,
        context: talentProfile.talentUser,
        conversationId: args.conversationId,
        currentInsightContent: normalizedInsights,
        userId: args.userId,
      })
    : null;

  return {
    onboardingChecklistProgress,
    talentPreferences: {
      engagementTypes: normalizeTalentEngagementTypes(
        setting?.engagement_types ?? []
      ),
      getExternalRecommendation: setting?.get_external_recommendation ?? true,
      getInternalRecommendation: true,
      isOnboardingDone: Boolean(setting?.is_onboarding_done),
      periodicIntervalDays: normalizeTalentPeriodicIntervalDays(
        setting?.periodic_interval_days
      ),
      recommendationBatchSize: normalizeTalentRecommendationBatchSize(
        setting?.recommendation_batch_size
      ),
    },
    talentInsights: normalizedInsights,
    talentBrief: brief.map(toTalentContextResponse),
    talentProfile: {
      ...talentProfile,
      ...(args.includeDocuments
        ? {
            documents: await serializeTalentDocuments({
              admin: args.admin,
              documents: await fetchTalentDocuments({
                admin: args.admin,
                userId: args.userId,
              }),
            }),
          }
        : {}),
    },
    preferencesUpdatedAt: setting?.updated_at ?? null,
    insightUpdatedAt: talentContextsUpdatedAt,
    talentContextsUpdatedAt,
  };
}


export function runCareerChatTurn(args: RunCareerChatTurnArgs): Promise<CareerChatTurnResult> {
  return args.inboxId ? withCareerPromptReadCache(args.admin, args.userId, () => runCareerChatTurnImpl(args)) : runCareerChatTurnImpl(args);
}

/** Durable invocations deliver messages through callbacks and persist their own
 * completion. They do not consume the legacy HTTP response/profile snapshot. */
export function executeCareerChatTurn(args: RunCareerChatTurnArgs): Promise<void> {
  return args.inboxId ? withCareerPromptReadCache(args.admin, args.userId, () => runCareerChatTurnImpl(args, false)) : runCareerChatTurnImpl(args, false);
}

type CareerBackgroundPreview = {
  executeTool: (call: {
    name: string;
    input: Record<string, unknown>;
    executeRead: () => Promise<unknown>;
  }) => Promise<unknown>;
  onComplete: (text: string) => void;
  onModelTurn: NonNullable<CareerCapabilityRuntime["options"]["onModelTurn"]>;
};

export function previewCareerBackgroundTurn(
  args: Pick<RunCareerChatTurnArgs, "admin" | "userId" | "conversationId" | "assistantModel" |
    "assistantAnthropicEffort" | "assistantOpenAIResponsesReasoningEffort" | "assistantChatCompletionReasoningEffort" |
    "proactiveContext" | "abortSignal"> & {
    backgroundInvocation: NonNullable<RunCareerChatTurnArgs["backgroundInvocation"]>;
  },
  preview: CareerBackgroundPreview
) {
  return runCareerChatTurnImpl({
    ...args, skipConversationWrites: true, suppressOnboarding: true,
  }, false, preview);
}

/** The ordinary chat turn with the same preview boundary: no claim, no saved reply (scripts/workspaceFit/run.ts). */
export function previewCareerChatTurn(args: RunCareerChatTurnArgs, preview: CareerBackgroundPreview) {
  return runCareerChatTurnImpl(args, false, preview);
}

async function runCareerChatTurnImpl(args: RunCareerChatTurnArgs, returnResult: false, preview?: CareerBackgroundPreview): Promise<void>;
async function runCareerChatTurnImpl(args: RunCareerChatTurnArgs, returnResult?: true): Promise<CareerChatTurnResult>;
async function runCareerChatTurnImpl(args: RunCareerChatTurnArgs, returnResult = true, preview?: CareerBackgroundPreview): Promise<CareerChatTurnResult | void> {
  const {
    admin,
    conversationId,
    onRecommendationStatus,
    onThinkingLog,
    shouldInsertAssistantMessage,
    userId,
  } = args;
  const requestStartedAt = Date.now();
  const scheduleAfter = args.scheduleAfter ?? after;
  // One Harper for every channel (docs/harper-redesign B5); `CAREER_AGENT_RUNTIME=legacy` reverts.
  const savedInboxCheckpoint = args.hasCheckpoint ? args.claimedInbox?.state.checkpoint : undefined;
  const harperMode = isHarperRuntime() && (!savedInboxCheckpoint || savedInboxCheckpoint.harper?.contract === "harper_v1");
  const prepareLegacyInput = !harperMode || (args.hasCheckpoint && !args.claimedInbox);
  // Where the caller allows no reply, Harper says so with the marker its channel rules name.
  const noMessageMarker = harperMode && (args.noMessageMarker || args.harper?.event?.replyExpected === false)
    ? HARPER_NO_REPLY_MARKER : args.noMessageMarker;
  const existingSourceMessage = args.adapter?.sourceMessage ?? args.existingSourceMessage;
  const markLatency = (phase: string) => !preview && console.info("[career-latency]", JSON.stringify({
    phase, sourceMessageId: existingSourceMessage?.id, replyId: args.agentReplyId,
    elapsedMs: Date.now() - requestStartedAt,
  }));
  markLatency("turn_entered");
  // A source that records no request choices (a saved form or call answer reuses its own message, so the request
  // that sent it wrote none there) follows the choices this conversation last recorded, as server events do.
  const conversationChoices = !args.assistantModel && !args.textChatModel && !readCareerSourceTextChatModel(existingSourceMessage?.payload)
    ? await readCareerConversationChoicePayload({ admin, userId, conversationId }) : undefined;
  const choicesOf = (payload: unknown) =>
    conversationChoices !== undefined && !readCareerSourceTextChatModel(payload) ? conversationChoices : payload;
  const sourceModel = args.assistantModel ? undefined : (
    readCareerSourceTextChatModel(existingSourceMessage?.payload) ?? (
      args.textChatModel ? resolveCareerTextChatModel(args.textChatModel)
        : readCareerSourceTextChatModel(conversationChoices) ?? resolveCareerTextChatModel(undefined)
    )
  );
  const assistantModel = args.assistantModel ?? sourceModel?.model;
  const requestChannel = args.channel === "voice" ? "voice" : "chat";
  if (existingSourceMessage && (existingSourceMessage.user_id !== userId || existingSourceMessage.conversation_id !== conversationId || existingSourceMessage.role !== "user")) {
    throw new Error("Server channel source message does not belong to this turn");
  }
  const assistantMessageType =
    String(args.assistantMessageType ?? "").trim() || "chat";
  const isMobile = args.isMobile;
  const skipConversationWrites = Boolean(args.skipConversationWrites);
  const isConversationContinuation = args.backgroundInvocation?.replyChannel === "chat";
  const suppressOnboarding = Boolean(args.suppressOnboarding);
  const rawUserMessage = stripPostgresUnsafeChars(
    String(args.userMessage ?? "")
  ).trim();
  const link = sanitizeSingleLineDbText(args.link, 2000) ?? "";
  const explicitPendingOpportunityFeedbackContext =
    args.pendingOpportunityFeedbackContext === undefined
      ? undefined
      : stripPostgresUnsafeChars(
          String(args.pendingOpportunityFeedbackContext ?? "")
        ).trim();
  const proactiveContext = stripPostgresUnsafeChars(
    String(args.proactiveContext ?? "")
  ).trim();
  const assistantMessagePrefix = stripPostgresUnsafeChars(
    String(args.assistantMessagePrefix ?? "")
  ).trim();

  const settingsRead = args.initialSetting !== undefined ? Promise.resolve(args.initialSetting) : fetchTalentSetting({ admin, userId });
  const gmailRead = args.initialChatInputs ? Promise.resolve(args.initialChatInputs.gmail)
    : fetchActiveTalentGmailIntegration({ admin, talentId: userId });
  const historyRead = existingSourceMessage ? args.initialChatInputs
    ? Promise.resolve(projectCareerConversationHistory({ ...args.initialChatInputs, userId, conversationId,
      pendingUserMessageId: args.inboxId ? args.pendingInputMessageId : undefined }))
    : fetchRecentMessagesWithSummary({
    admin, userId, conversationId, recentLimit: 16,
    pendingUserMessageId: args.inboxId ? args.pendingInputMessageId : undefined,
  }) : undefined;
  const resourceContextRead = args.inboxId && !args.hasCheckpoint && !harperMode ? readCareerAgentResourceContext(args) : undefined;
  const workContextRead = args.inboxId && !args.hasCheckpoint ? readWorkContext(args, args.workId, args.claimedInbox?.state) : undefined;
  void resourceContextRead?.catch(() => undefined);
  void workContextRead?.catch(() => undefined);
  const eligibilityRead = prepareLegacyInput && args.inboxId && !args.hasCheckpoint
    ? Promise.all([settingsRead, gmailRead]).then(([setting, gmail]) => {
        if (!setting?.is_onboarding_done) return undefined;
        return { setting, eligible: resolveCareerChatTools({ channel: requestChannel,
          isOnboardingDone: true, hasActiveGmailIntegration: Boolean(gmail),
          activeInternalFitHoldQuestion: false, allowedToolNames: args.allowedToolNames,
          responseLocale: setting.preferred_locale }) };
      }) : undefined;
  const actionItemsRead = harperMode ? undefined : eligibilityRead?.then(eligibility =>
    eligibility?.eligible.toolNames.includes("manage_action_items")
      ? listCareerActionItems({ admin, userId }) : undefined).catch(() => null);
  const usageRequestId = crypto.randomUUID();
  // Selector starts from conversation evidence and caller eligibility. Profile,
  // Memory and the general resource index are inputs to the original assistant.
  // Harper has one fixed tool list: no model picks tools before the reply.
  const preloadRead = !harperMode && eligibilityRead && historyRead && existingSourceMessage
    ? Promise.all([eligibilityRead, historyRead]).then(async ([eligibility, history]) => {
        if (!eligibility) return undefined;
        const { setting, eligible } = eligibility;
        markLatency("selector_ready");
        return withLlmUsageContext({ requestId: usageRequestId, careerOrigin: "server", careerChannel: "chat",
          userId, conversationId, sourceMessageId: existingSourceMessage.id }, () => selectCareerPreloads({
          eligibleNames: new Set(eligible.toolNames), eligibleTools: eligible.tools,
          input: { messages: [...history.filter(row => row.message_type !== "conversation_summary")
            .map(row => ({ role: row.role, content: formatTalentMessageContentForModel(row, { preserveUserText: true }) }))
            .filter(row => row.content.trim()),
            { role: "user", content: formatCareerInboxMessages(args.initialInboxSnapshot?.messages ?? [existingSourceMessage], { preferredLocale: setting.preferred_locale, timeZone: args.timeZone }) }], previous: args.previousTurn },
          activeHandbooks: args.previousHandbooks?.filter(book => book.id !== "proactive_career"), signal: args.abortSignal, scheduleAfter,
          promptExperiment: readCareerPromptExperiment(choicesOf(existingSourceMessage.payload)),
        }));
      }) : undefined;
  // Attach a rejection observer while the other independent reads run.
  void preloadRead?.catch(() => undefined);
  const conversationRead = args.initialConversation
    ? Promise.resolve({ data: args.initialConversation, error: null })
    : admin.from("talent_conversations").select("*").eq("id", conversationId).eq("user_id", userId).maybeSingle();
  const activeRunRead = getActiveOpportunityRun({ admin, conversationId, userId });

  const summarizeConversationInBackground = (options?: {
    maxToMessageId?: number | null;
  }) => {
    scheduleAfter(async () => {
      try {
        await maybeSummarizeTalentConversation({
          admin,
          conversationId,
          maxToMessageId: options?.maxToMessageId,
          userId,
        });
      } catch (error) {
        console.error("[TalentChatTurn] Failed to summarize conversation", {
          conversationId,
          error: error instanceof Error ? error.message : String(error),
          userId,
        });
      }
    });
  };
  let completeConversationInTransaction = false;
  const updateConversationStageIfAllowed = async (isCompleted: boolean) => {
    if (skipConversationWrites || (completeConversationInTransaction && !isCompleted)) return;
    const now = new Date().toISOString();
    await admin
      .from("talent_conversations")
      .update({
        stage: isCompleted ? "completed" : "chat",
        updated_at: now,
      })
      .eq("id", conversationId)
      .eq("user_id", userId);
  };

  const [
    conversationResult,
    companyContactContext,
    initialCoachingActivity,
    activeRun,
    structuredProfile,
    profile,
    talentContextSnapshot,
    talentSetting,
    onboardingCompletionEvent,
    entrySource,
    fetchedPendingOpportunityFeedbackContext,
    recentActivitySummaries,
    recentRecommendedOpportunities,
    activeGmailIntegration,
    isConversationCompletedOpportunityRunActive,
  ] = await Promise.all([
    conversationRead,
    settingsRead.then(setting => setting?.is_onboarding_done ? fetchTalentCompanyContactContext({ admin: admin as any, talentId: userId }) : null),
    settingsRead.then(setting => isCareerCapabilityTurn({ channel: requestChannel,
      isOnboardingDone: Boolean(setting?.is_onboarding_done) || suppressOnboarding, allowedToolNames: args.allowedToolNames })
      ? Promise.resolve(conversationRead).then(({ data }) => readCareerCapabilityCoaching({
          admin, userId, conversationId, expire: !preview, activityMessageId: data?.career_coaching_activity_message_id ?? null,
        })) : null),
    activeRunRead,
    prepareLegacyInput ? fetchTalentStructuredProfile({ admin, userId }) : null,
    prepareLegacyInput ? fetchTalentUserProfile({ admin, userId }) : null,
    prepareLegacyInput ? (async () => {
      const recentContextMessages = historyRead ? await historyRead : await fetchRecentMessages({
        admin, conversationId, limit: 6, forModel: true,
      });
      return fetchTalentContextPromptSnapshot({
        admin,
        query: buildTalentMemoryRetrievalQuery([
          ...recentContextMessages
            .slice(-5)
            .map((item) => formatTalentMessageContentForLlmPrompt(item)),
          rawUserMessage,
        ]),
        userId,
      });
    })() : null,
    settingsRead,
    prepareLegacyInput ? fetchLatestTalentActivityEvent({
      admin,
      conversationId,
      eventType: "onboarding_completed",
      userId,
    }) : null,
    // An admitted message supplies the chat event. Its signup entry is used by
    // first contact and background work, where a person may not have written.
    harperMode && args.inboxId && existingSourceMessage && !args.backgroundInvocation
      ? null : Promise.all([
          fetchCareerEntrySource({
            admin,
            conversationId,
            userId,
            includePostingDetails: args.backgroundInvocation?.trigger === "conversation_completed",
          }),
          // The first message after signup also reads what they picked for Harper on the signup screen, and the
          // 둘러보기 cards it can offer when they came without a posting or a pick.
          args.backgroundInvocation?.trigger === "conversation_completed"
            ? Promise.all([readExploreSignupPicks(admin, userId), readExploreCardLines(admin, userId)]).catch(error => {
                console.error("[career-chat] signup picks unavailable", error instanceof Error ? error.message : String(error));
                return [null, null] as const;
              })
            : [null, null] as const,
        ]).then(([source, [handedOver, exploreCards]]) => ({ ...source, handedOver, exploreCards })),
    explicitPendingOpportunityFeedbackContext === undefined
      ? fetchPendingOpportunityFeedbackPromptContext({
          admin,
          conversationId,
          limit: 10,
          userId,
        })
      : Promise.resolve(explicitPendingOpportunityFeedbackContext),
    prepareLegacyInput ? fetchRecentTalentActivitySummaries({
      admin,
      limit: 5,
      userId,
    }) : null,
    prepareLegacyInput ? fetchRecentRecommendedOpportunitiesForPrompt({
      admin,
      limit: 10,
      userId,
    }) : [],
    gmailRead,
    prepareLegacyInput ? hasActiveConversationCompletedOpportunityRun({ admin, userId }) : false,
  ]);

  markLatency("context_loaded");
  if (conversationResult.error) throw conversationResult.error;
  const conversation = conversationResult.data;
  if (!conversation) throw new Error("Conversation not found");
  const structuredProfileText = prepareLegacyInput ? buildTalentProfileContext({
    profile,
    structuredProfile,
    setting: talentSetting,
    // The first messages after signup show that Harper read them, and say why each first recommendation fits.
    includeResumeText: args.backgroundInvocation?.trigger === "conversation_completed" ||
      args.backgroundInvocation?.trigger === CAREER_FIRST_RECOMMENDATIONS_TRIGGER,
    maxResumeChars: 3000,
  }) : "";
  const recentRecommendedOpportunitiesText =
    formatRecentRecommendedOpportunitiesForPrompt(
      recentRecommendedOpportunities
    );

  const talentContextSection = talentContextSnapshot ? renderTalentContextPrompt(talentContextSnapshot) : "";
  // The reply language comes from the saved language only. A lasting request
  // goes through update_language_setting and a one-off request is followed by
  // the model for that reply; conversation text such as "영어로 문서 작성 가능"
  // describes the talent and must not switch the reply language.
  const responseLocale = talentSetting?.preferred_locale ?? null;
  const continuingCareer = !talentSetting?.is_onboarding_done && !suppressOnboarding &&
    await hasDeliveredCareerContact({ admin, userId, conversationId });
  const careerCoachingActivity = initialCoachingActivity ?? (continuingCareer
    ? await readCareerCapabilityCoaching({ admin, userId, conversationId, expire: true }) : null);
  const isOnboardingActiveForTurn =
    !Boolean(talentSetting?.is_onboarding_done) &&
    (!suppressOnboarding || args.adapter?.onboardingActive === true) && !continuingCareer;
  const isSessionReengagement =
    (args.assistantMessagePayload as { kind?: string } | null)?.kind ===
      "session_reengagement";
  const reengagementOpportunities = isSessionReengagement && !isOnboardingActiveForTurn
    ? await readCareerReengagementOpportunities({
        admin,
        userId,
        blockedCompanies: talentSetting?.blocked_companies ?? [],
      }).catch((error) => {
        console.warn("[career] re-engagement opportunities unavailable", {
          error: error instanceof Error ? error.message : "Unknown error",
        });
        return "Saved search results could not be read for this return. Their absence is unknown; the ordinary matching tools can read current facts.";
      })
    : "";
  // Scheduled discovery starts from its saved search, as a return does: the candidates
  // not yet recommended arrive with the run instead of being rebuilt from the web.
  const scheduledOpportunities = args.backgroundInvocation?.scheduledWork && args.backgroundInvocation.discovery &&
    !isConversationContinuation && !isOnboardingActiveForTurn && !(harperMode && args.harper?.candidatesIncluded)
    ? await readCareerReengagementOpportunities({
        admin,
        userId,
        blockedCompanies: talentSetting?.blocked_companies ?? [],
        matchingId: args.backgroundInvocation.researchMatchingId,
        heading: "## Saved search for this run (times: Asia/Seoul)",
      }).catch((error) => {
        console.warn("[career] scheduled opportunities unavailable", {
          error: error instanceof Error ? error.message : "Unknown error",
        });
        return "Saved search results could not be read for this run. Their absence is unknown; the matching tools can read current facts.";
      })
    : "";
  const turnRuntimeInstruction = [proactiveContext, args.applicationEvent, reengagementOpportunities, scheduledOpportunities]
    .filter(Boolean)
    .join("\n\n");
  // Harper writes what it learns to USER.md itself; no second model extracts facts afterwards.
  const shouldAutoExtractInsights = isOnboardingActiveForTurn && !suppressOnboarding && !harperMode;
  const savedProfileChangesForExtraction = new Set<string>();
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
  const extractTurnInsights = (assistantContent: string) =>
    shouldAutoExtractInsights
      ? extractAndPersistChatInsights({
          admin,
          assistantContent,
          buildPrompt: (promptArgs) =>
            buildCareerInsightExtractionPrompt({
              currentChecklistCoverage: promptArgs.currentChecklistCoverage,
              onboardingChecklistContext: promptArgs.onboardingChecklistContext,
              preferredLocale: responseLocale,
            }),
          conversationId,
          logPrefix: "TalentChatTurn",
          onboardingChecklistContext: profile,
          profileChangesAlreadySaved: Array.from(
            savedProfileChangesForExtraction
          ).join("\n"),
          sourceChannel:
            requestChannel === "voice" ? "voice_call" : "text_chat",
          scheduleAfter,
          userId,
        })
      : Promise.resolve(0);

  const capabilityMode = getCareerCapabilityMode();
  const trackCapabilities = isCareerCapabilityTurn({ channel: requestChannel, isOnboardingDone: !isOnboardingActiveForTurn, allowedToolNames: args.allowedToolNames });
  let insertedUserMessage: TalentMessageRow | null = existingSourceMessage ?? null;
  const normalizedContent = link
    ? `${rawUserMessage}\n\nReference link: ${link}`
    : rawUserMessage;
  if (rawUserMessage && !insertedUserMessage) {
    const { data, error } = await admin
      .from("talent_messages")
      .insert(
        withIsMobile(
          {
            conversation_id: conversationId,
            user_id: userId,
            role: "user",
            content: normalizedContent,
            message_type: "chat",
            ...((trackCapabilities || sourceModel) ? { payload: {
              ...(trackCapabilities ? initialCareerCapabilityPayload(capabilityMode) : {}),
              ...(sourceModel ? { careerTextChatModel: sourceModel.model } : {}),
            } } : {}),
          },
          isMobile
        )
      )
      .select("*")
      .single();

    if (error) {
      await notifyUnsupportedUnicodeEscapeError({
        conversationId,
        error,
        metadata: {
          assistantMessageType,
          channel: requestChannel,
          hasLink: Boolean(link),
          normalizedContentLength: normalizedContent.length,
        },
        route: "runCareerChatTurn",
        stage: "talent_messages.insert:user_message",
        userId,
      });
      throw new Error(error.message ?? "Failed to insert user message");
    }
    insertedUserMessage = data as TalentMessageRow;
    summarizeConversationInBackground({
      maxToMessageId: insertedUserMessage.id - 1,
    });
  }

  const userTurnCount = isOnboardingActiveForTurn ? await countUserChatTurns({ admin, conversationId }) : 0;
  const currentProgressStep = Math.min(
    userTurnCount,
    TALENT_INTERVIEW_FINAL_STEP
  );
  const historyBefore = harperMode && args.harper?.historyBefore ? Date.parse(args.harper.historyBefore) : NaN;
  const recentMessages = (historyRead ? await historyRead : await fetchRecentMessagesWithSummary({
    admin,
    conversationId,
    recentLimit: 16,
    pendingUserMessageId: args.inboxId ? args.pendingInputMessageId : undefined,
    userId,
  })).filter(item => Number.isNaN(historyBefore) || item.message_type === "conversation_summary"
    || Date.parse(String(item.created_at ?? "")) < historyBefore);

  // The source identifies authorization and usage; it is not a history cutoff.
  // Current Career conversation includes work delivered while an external run
  // was in flight. Email adapters retain their existing inbound-message window.
  const sourceWindow = args.inboxId ? recentMessages : includeCareerSourceMessage(
    args.adapter && !args.workId
      ? recentMessages.filter(item => Number(item.id) <= Number(args.adapter!.sourceMessage.id))
      : recentMessages,
    existingSourceMessage
  );
  const llmMessages = sourceWindow
    .filter(
      (item) =>
        item.message_type !==
          TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NOTICE &&
        item.message_type !== TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP
    )
    .map((item) => ({
      role: item.role as "user" | "assistant",
      ...(args.adapter?.sourceImages?.length && Number(item.id) === Number(args.adapter.sourceMessage.id)
        ? { careerImages: args.adapter.sourceImages } : {}),
      content: formatTalentMessageContentForModel(item, {
        includeCreatedAt: item.message_type !== "conversation_summary",
        preferredLocale: responseLocale,
        timeZone: args.timeZone,
      }),
    }))
    .filter((item) => item.content.trim().length > 0);

  // Harper reads these as facts in its event block; a transport line is added below when needed.
  if (!harperMode && (args.applicationEvent || (isSessionReengagement && proactiveContext))) {
    // A real app event opens a new model turn after the historical transcript.
    // Ending on an assistant message would be an unsupported Claude prefill.
    // This transport message is never persisted as candidate speech/consent.
    llmMessages.push({
      role: "user",
      content: formatCareerApplicationEvent(args.applicationEvent || proactiveContext),
    });
  }

  const mergeAssistantText = !noMessageMarker && !isOnboardingActiveForTurn && !args.adapter && !args.backgroundInvocation && requestChannel === "chat" &&
    assistantMessageType === "chat" && (Boolean(args.onLiveMessage) || readCareerConversationVersion(choicesOf(insertedUserMessage?.payload)) === "professional");
  const resolvedToolSelection = resolveCareerChatTools({
    background: Boolean(args.backgroundInvocation) && !isConversationContinuation,
    activeInternalFitHoldQuestion: Boolean(activeInternalFitHoldQuestion),
    allowedToolNames: args.allowedToolNames,
    channel: requestChannel,
    hasActiveGmailIntegration: Boolean(activeGmailIntegration),
    isOnboardingDone: !isOnboardingActiveForTurn,
    responseLocale,
  });
  // The reply checklist is drawn only on a visible chat reply. Without one the
  // user would never see it, so the tool is not offered.
  const defaultToolSelection = mergeAssistantText ? resolvedToolSelection : {
    ...resolvedToolSelection,
    tools: resolvedToolSelection.tools.filter(tool => tool.function.name !== UPSERT_PLAN_TOOL_NAME),
    toolNames: resolvedToolSelection.toolNames.filter(name => name !== UPSERT_PLAN_TOOL_NAME),
  };
  const toolSelection = args.adapter?.adaptTools(defaultToolSelection) ?? defaultToolSelection;
  const gmailCapability = activeGmailIntegration
    ? toolSelection.toolNames.includes(TALENT_TOOL_NAMES.SEARCH_CONNECTED_GMAIL)
      ? ("available" as const)
      : ("connected_but_unavailable_this_turn" as const)
    : ("not_connected" as const);
  let toolDefinitions = toolSelection.tools;
  const currentPreferences = {
    engagementTypes: normalizeTalentEngagementTypes(talentSetting?.engagement_types ?? []),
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

  completeConversationInTransaction = Boolean(args.inboxId && args.onInvocationCompleted && !isOnboardingActiveForTurn && !args.adapter);
  const conversationReferences = formatTalentConversationReferencesForLlm(sourceWindow, {
    preferredLocale: responseLocale,
    timeZone: args.timeZone,
  });

  const capabilityPromptArgs: Parameters<typeof buildCareerConversationPromptPlan>[0] = {
      isMobile,
      careerCoachingActivity,
      conversationMode: careerCoachingActivity?.status === "active" ? "career_coaching" : "default",
      activeInternalFitHoldQuestion,
      channel: "chat",
      backgroundInvocation: Boolean(args.backgroundInvocation) && !isConversationContinuation,
      scheduledWork: args.backgroundInvocation?.scheduledWork,
      includePostOnboardingConversationGuide: args.backgroundInvocation?.trigger === "conversation_completed",
      companyTalentRequestText: companyContactContext,
      talentContextSection,
      currentPreferences,
      gmailCapability,
      // Email replies count: the person has written to Harper. A message this turn answers
      // but did not save (an email reply) is also theirs.
      userChatTurnCount: isOnboardingActiveForTurn ? userTurnCount
        : harperMode && args.initialChatInputs &&
          args.initialChatInputs.messages.filter(message => message.role === "user" &&
            ["chat", "call_transcript", "mail"].includes(message.message_type ?? "")).length > EARLY_USER_MESSAGE_COUNT
          ? EARLY_USER_MESSAGE_COUNT + 1
          : await countUserChatTurns({ admin, conversationId, messageTypes: ["chat", "call_transcript", "mail"] })
          + (rawUserMessage && !insertedUserMessage ? 1 : 0),
      isConversationCompletedOpportunityRunActive,
      isOnboardingDone: !isOnboardingActiveForTurn,
      // Same condition as the onboarding redirect: Career opens on the signup form until then.
      signupFinished: Boolean(talentSetting?.is_onboarding_done) ||
        Boolean(conversation?.stage && conversation.stage !== "profile"),
      // A Harper outreach mail's entry record is read after onboarding too (its first chat turns, conversationPlan.ts).
      officialJobSignupIntentPrompt: isOnboardingActiveForTurn || entrySource?.fromMail
        ? entrySource?.intentSummary
        : null,
      opportunityStatus,
      pendingOpportunityFeedbackContext:
        fetchedPendingOpportunityFeedbackContext,
      postOnboardingContext: entrySource?.opportunityContext,
      profile,
      runtimeInstruction: [
        isSessionReengagement ? reengagementOpportunities : turnRuntimeInstruction,
        conversationReferences,
      ].filter(Boolean).join("\n\n"),
      recentActivitySummaries,
      recentRecommendedOpportunitiesText,
      structuredProfileText,
      // Every completion of this turn renders the same time, so the prompt prefix stays reusable.
      requestTime: new Date(),
      timeZone: args.timeZone,
      toolNames: toolSelection.toolNames,
    };
  const legacyPrompt = prepareLegacyInput ? buildCareerConversationPromptPlan(capabilityPromptArgs) : null;
  const isOnboardingActive = legacyPrompt?.isOnboardingActive ?? isOnboardingActiveForTurn;
  const harperChannel = harperChannelForTurn({
    requestChannel,
    adapter: args.adapter && !args.workId ? { channel: "email" } : null,
    backgroundInvocation: args.backgroundInvocation,
    isConversationContinuation,
    workId: args.workId,
  });
  // Gmail's state for a reply in their first conversations, where the first-conversation skill says when asking them to
  // connect it fits (Shaun 12/02; gmailOffer.ts); read alongside the facts below. A connected mailbox needs no fact: its
  // tools are there. Replies to them only: a run's own message (the first message, the one with its results, the inbox
  // review after a connection) has the run as its event and gets none. Harper turns skip the legacy profile read above,
  // so the sign-in address comes from the same cached profile read that profile.md uses.
  const gmailOfferFactsRead: Promise<string[]> = harperMode && !preview && harperChannel === "web_chat" && !args.harper?.backgroundRun && !args.workId
    && !activeGmailIntegration && capabilityPromptArgs.signupFinished !== false
    && (capabilityPromptArgs.userChatTurnCount ?? 0) <= EARLY_USER_MESSAGE_COUNT
    ? Promise.resolve(profile ?? fetchTalentUserProfile({ admin, userId })).then(signIn => readGmailOfferFacts({
      admin, userId, conversationId, email: signIn?.email, timeZone: capabilityPromptArgs.timeZone ?? "Asia/Seoul",
    })).catch((error) => {
      console.warn("[career] Gmail offer state unavailable", { userId, error: String(error) });
      return [] as string[];
    })
    : Promise.resolve([]);
  // An application waiting on its form is work this reply may continue (a resume to change for it, an answer, the
  // approval), so the application skill comes up front, as it does for the button that started it (design 10).
  const openApplicationFormsRead: Promise<OpenApplicationForm[]> = harperMode && !args.workId
    ? import("./forms/server").then(({ readOpenApplicationForms }) => readOpenApplicationForms({ admin, userId, conversationId })).catch((error) => {
      console.warn("[career] open application forms unavailable", { userId, error: String(error) });
      return [];
    })
    : Promise.resolve([]);
  const openApplicationRead: Promise<boolean> = openApplicationFormsRead.then((forms) => forms.length > 0);
  // An application form the person wrote past instead of answering: the reply to this message can ask lightly whether
  // to go on with it or drop it (Shaun 12/10, in place of an email; forms/waitingApplicationForms.ts).
  const waitingFormFactsRead: Promise<string[]> = harperMode && !preview && harperChannel === "web_chat" && !args.harper?.backgroundRun
    && insertedUserMessage
    ? openApplicationFormsRead.then(async (forms) => {
      if (!forms.length) return [];
      const { readWaitingApplicationFormFacts } = await import("./forms/waitingApplicationForms");
      return readWaitingApplicationFormFacts({
        admin, userId, conversationId, forms, message: insertedUserMessage, timeZone: capabilityPromptArgs.timeZone ?? "Asia/Seoul",
      });
    }).catch((error) => {
      console.warn("[career] waiting application forms unavailable", { userId, error: String(error) });
      return [] as string[];
    })
    : Promise.resolve([]);
  // An application stopped at a site's verification screen: the person's next message (the code, a question about
  // it) is application work. The 4 replies of 11/30-12/04 that told the person to enter an emailed code in the
  // browser themselves all ran without the application skill, which says the code is Harper's to enter.
  const verificationRead: Promise<boolean> = harperMode && !args.workId
    ? import("./browser/submissionReceipt").then(({ conversationAwaitsVerification }) => conversationAwaitsVerification({ admin, userId }, conversationId)).catch((error) => {
      console.warn("[career] verification screens unavailable", { userId, error: String(error) });
      return false;
    })
    : Promise.resolve(false);
  // A coaching card's start or end is the person's own choice: applied here, reported to Harper as a fact.
  const coachingCardFacts = harperMode && !preview && insertedUserMessage ? await applyHarperCoachingCardAction({
    admin, userId, conversationId,
    rows: (args.initialInboxSnapshot?.messages as TalentMessageRow[] | undefined)?.length
      ? args.initialInboxSnapshot!.messages as TalentMessageRow[] : [insertedUserMessage],
    responseLocale,
    scheduleAfter,
    onArtifactMessage: message => args.onArtifactMessage?.(message),
  }) : [];
  // Someone who left the signup form: where they stopped, what they chose, and what gets them recommendations (Shaun 12/01).
  const unfinishedSignupFacts = harperMode && !preview && capabilityPromptArgs.signupFinished === false
    ? await (async () => {
      const [{ readUnfinishedSignupFacts }, { getConfiguredPublicSiteUrl }] = await Promise.all([
        import("@/lib/talentOnboarding/signupProgress"),
        import("@/lib/siteUrl"),
      ]);
      return readUnfinishedSignupFacts({
        admin, userId, formUrl: new URL("/career/onboarding", getConfiguredPublicSiteUrl()).href,
      });
    })().catch((error) => {
      console.warn("[career] unfinished signup facts unavailable", { userId, error: String(error) });
      return [] as string[];
    })
    : [];
  // While the message with their first search's results is still to come (Shaun 12/01; background/runStart.ts).
  const firstRecommendationsFacts = harperMode && !preview && !args.backgroundInvocation && !args.workId && capabilityPromptArgs.signupFinished !== false
    ? await import("./background/runStart")
      .then(({ readFirstRecommendationsPending }) => readFirstRecommendationsPending(admin, userId))
      .catch((error) => {
        console.warn("[career] first recommendations state unavailable", { userId, error: String(error) });
        return [] as string[];
      })
    : [];
  const gmailOfferFacts = await gmailOfferFactsRead;
  const waitingFormFacts = await waitingFormFactsRead;
  // A delegated run starts from its task: what it is, the person's messages behind it, where its report goes, and the
  // skills the reply that handed it over had for this work.
  const delegatedTask = harperMode && !args.harper?.event && args.workId
    ? await readDelegatedTaskEventInput({ admin, userId, conversationId }, args.workId)
    : null;
  const delegatedSkills = (delegatedTask?.work.request as { skills?: unknown } | undefined)?.skills;
  const harperTurn = harperMode ? { workspaceProfile: { setting: talentSetting, gmailConnected: Boolean(activeGmailIntegration) },
    // The person reads this reply live, and an OpenAI model writes no text beside its calls (harper/tools/reply.ts).
    replyCall: mergeAssistantText && getLlmChatProviderForModel(assistantModel ?? DEFAULT_CAREER_TEXT_CHAT_MODEL) === "openai",
    ...await buildHarperChatTurnRequest({
    admin, userId, conversationId, requestChannel,
    adapter: args.adapter && !args.workId ? { channel: "email", emailMode: args.harper?.emailMode ?? "reply" } : null,
    backgroundInvocation: args.backgroundInvocation,
    backgroundRun: args.harper?.backgroundRun,
    backgroundExtra: args.harper?.backgroundExtra,
    event: args.harper?.event ?? (delegatedTask ? buildDelegatedTaskEvent({
      ...delegatedTask,
      timeZone: capabilityPromptArgs.timeZone ?? "Asia/Seoul",
    }) : undefined),
    workBundle: args.harper?.workBundle,
    skillExtras: [
      ...(args.harper?.skillExtras ?? []),
      ...((await openApplicationRead) || (await verificationRead) ? ["application"] : []),
      ...(Array.isArray(delegatedSkills) ? delegatedSkills.filter((name): name is string => typeof name === "string") : []),
    ],
    externalSources: args.harper?.externalSources,
    isConversationContinuation,
    sourceMessage: insertedUserMessage,
    inboxMessages: args.initialInboxSnapshot?.messages as TalentMessageRow[] | undefined,
    proactiveContext,
    applicationEvent: args.applicationEvent,
    isSessionReengagement,
    reengagementOpportunities,
    scheduledOpportunities,
    pendingOpportunityFeedbackContext: fetchedPendingOpportunityFeedbackContext,
    entry: { intentSummary: entrySource?.intentSummary, opportunityContext: entrySource?.opportunityContext, fromMail: entrySource?.fromMail, handedOver: entrySource?.handedOver, exploreCards: entrySource?.exploreCards },
    signupFinished: capabilityPromptArgs.signupFinished ?? true,
    onboardingActive: isOnboardingActiveForTurn,
    userChatTurnCount: capabilityPromptArgs.userChatTurnCount ?? 0,
    gmailConnected: Boolean(activeGmailIntegration),
    careerCoachingActivity,
    opportunityStatus,
    companyTalentRequestText: companyContactContext,
    conversationReferences,
    locale: responseLocale,
    timeZone: capabilityPromptArgs.timeZone ?? "Asia/Seoul",
    requestTime: capabilityPromptArgs.requestTime ?? new Date(),
    version: readCareerConversationVersion(choicesOf(insertedUserMessage?.payload)),
    recommendationPace: readCareerRecommendationPace(choicesOf(insertedUserMessage?.payload)),
    promptExperiment: insertedUserMessage ? readCareerPromptExperiment(choicesOf(insertedUserMessage.payload)) : undefined,
    allowedToolNames: args.allowedToolNames,
    // The reply checklist is drawn only on a visible chat reply (as for the previous runtime above).
    excludeToolNames: mergeAssistantText ? [] : [UPSERT_PLAN_TOOL_NAME],
    extraFacts: [...coachingCardFacts, ...unfinishedSignupFacts, ...firstRecommendationsFacts, ...gmailOfferFacts, ...waitingFormFacts],
    workId: args.workId,
    assistantMessagePayload: args.assistantMessagePayload,
  }) } : undefined;
  // The transport needs the conversation to end on a user turn. A turn woken by an event rather
  // than the person's message gets one line saying so; the event block that follows it holds what woke it.
  if (harperTurn && llmMessages.at(-1)?.role !== "user") {
    llmMessages.push({ role: "user", content: "An event woke this turn; it is not a message from the person." });
  }
  const capabilityTurn = trackCapabilities && !preview ? await prepareCareerAgentTurn({
    origin: "server",
    admin, userId, conversationId, sourceMessage: insertedUserMessage, mode: capabilityMode,
    eligibleTools: toolSelection.tools, promptArgs: capabilityPromptArgs,
    agentReplyId: args.agentReplyId,
    claimedInbox: args.claimedInbox,
    initialInboxSnapshot: args.initialInboxSnapshot,
    resourceContextRead,
    workContextRead,
    actionItemsRead,
    inboxId: args.inboxId,
    resumeDependenciesPending: args.resumeDependenciesPending,
    workId: args.workId,
    workRevision: args.workRevision,
    liveWork: args.liveWork,
    backgroundRunId: args.backgroundInvocation?.runId,
    scheduledMatchingIds: args.backgroundInvocation?.matchingIds,
    scheduledResearchMatchingId: args.backgroundInvocation?.researchMatchingId,
    sourceMessageCursor: args.backgroundInvocation?.sourceMessageCursor ?? args.sourceMessageCursor,
    onInvocationCompleted: args.onInvocationCompleted,
    invocationBrowserReturns: args.invocationBrowserReturns,
    updateConversationOnComplete: completeConversationInTransaction && !skipConversationWrites,
    usageRequestId,
    ...(preloadRead ? { selectionSnapshot: preloadRead } : {}),
    ...(args.backgroundInvocation && !isConversationContinuation ? { selectionSnapshot: careerBackgroundPreload(args.backgroundInvocation) } : isSessionReengagement ? { selectionSnapshot: REENGAGEMENT_OPPORTUNITY_PRELOAD } : {}),
    continuation: {
      channel: args.backgroundInvocation ? "background" : args.adapter ? "adapter" : "career",
      ...(args.assistantModel ? { assistantModel: args.assistantModel } : {}),
      ...(sourceModel ? { textChatModel: sourceModel.model } : {}),
      ...(args.backgroundInvocation ? { backgroundRunId: args.backgroundInvocation.runId, sourceMessageCursor: args.backgroundInvocation.sourceMessageCursor } : {}),
      ...(args.adapter?.replyJobId ? { emailReplyJobId: args.adapter.replyJobId } : {}),
      ...(insertedUserMessage ? { sourceMessageId: insertedUserMessage.id } : {}),
      ...(turnRuntimeInstruction ? { runtimeInstruction: turnRuntimeInstruction } : {}),
      ...(noMessageMarker ? { noMessageMarker } : {}),
    },
    abortSignal: args.abortSignal,
    // The shared server path is also used by routes with a 240-second budget.
    // Leave time to persist the transcript and hand it to the continuation queue.
    deadlineAt: args.deadlineAt ?? (args.onAgentCheckpoint ? requestStartedAt + 200_000 : undefined),
    onCheckpoint: args.onAgentCheckpoint,
    selectorInput: {
      messages: llmMessages,
      currentContext: [
        `Gmail: ${gmailCapability}.`,
        proactiveContext,
        fetchedPendingOpportunityFeedbackContext,
      ].filter(Boolean).join("\n\n"),
    },
    adaptPromptBlocks: args.adapter
      ? blocks => args.adapter!.adaptPromptBlocks(blocks) as typeof blocks
      : undefined,
    harperTurn,
  }) : undefined;
  // Turns without a claim (onboarding, previews) still run on Harper's input and tools.
  const standaloneHarper: HarperInput | undefined = harperTurn && !capabilityTurn ? await prepareHarperInput({
    ...harperTurn, admin, userId, conversationId,
    replyId: args.agentReplyId ?? (insertedUserMessage ? `message:${insertedUserMessage.id}` : undefined),
  }) : undefined;
  const harperInput = capabilityTurn?.harper ?? standaloneHarper;
  const toolRuntime = preview ? standaloneHarper ? new HarperRuntime({
    harper: standaloneHarper,
    mode: capabilityMode,
    eligibleTools: standaloneHarper.tools,
    promptArgs: () => capabilityPromptArgs,
    abortSignal: args.abortSignal,
    onModelTurn: preview.onModelTurn,
  }) : new CareerCapabilityRuntime({
    mode: capabilityMode,
    eligibleTools: toolSelection.tools,
    promptArgs: () => capabilityPromptArgs,
    selection: careerBackgroundPreload(args.backgroundInvocation),
    abortSignal: args.abortSignal,
    onModelTurn: preview.onModelTurn,
  }) : capabilityTurn?.runtime;
  const standaloneCancellation = !capabilityTurn && insertedUserMessage
    ? watchCareerTurnCancellation({ admin, userId, conversationId, sourceMessageId: insertedUserMessage.id }, args.abortSignal) : undefined;
  args = { ...args, abortSignal: capabilityTurn?.runtime.abortSignal ?? standaloneCancellation?.signal ?? args.abortSignal };
  let messageWriter: Awaited<ReturnType<typeof createCareerAssistantMessageWriter>> | null = null;
  let thinkingLogs: string[] = [];
  try {
  if (capabilityTurn) await args.onAgentTurnStarted?.(capabilityTurn.claimId);
  await standaloneCancellation?.check();
  const initialCapabilityStep = toolRuntime?.resolveStep(false);
  if (initialCapabilityStep) toolDefinitions = initialCapabilityStep.tools;
  else if (standaloneHarper) toolDefinitions = standaloneHarper.tools;
  const defaultSystemBlocks = initialCapabilityStep?.systemBlocks ?? standaloneHarper?.blocks ?? legacyPrompt?.promptBlocks ?? [];
  const systemBlocks = initialCapabilityStep ? defaultSystemBlocks
    : args.adapter?.adaptPromptBlocks(defaultSystemBlocks) ?? defaultSystemBlocks;

  const artifactMessages = new Map<string | number, TalentMessageResponse>();
  const onArtifactMessage = (message: TalentMessageResponse) => {
    artifactMessages.set(message.id, message);
    args.onArtifactMessage?.(message);
  };
  let documentsChanged = false;
  let pendingRecommendationPostingRoleIds: string[] = [];
  const pendingProcessClosureNotices = new Map<string, PendingProcessClosureNotice>();
  const registerProcessClosureNotices = (notices: PendingProcessClosureNotice[]) => {
    for (const notice of notices) pendingProcessClosureNotices.set(notice.recommendationId, notice);
  };
  const recommendationReceiptRef: {
    current: RecommendJobPostingsReceipt | null;
  } = { current: null };
  // Local development shows which tool each log came from, numbered by the
  // model response that called it. Every call gets its own line there.
  const showToolCalls = process.env.NODE_ENV === "development";
  const thinkingLogTools = new Map<number, CareerTurnToolCall>();
  /** Tools running now; calls in one step run side by side (onToolActivity reports the latest still running). */
  const runningTools: string[] = [];
  let toolCallResponse = 0;
  let lastToolLoop: number | undefined;
  /** Returns the index of the log it added, if any. */
  const recordThinkingLog = (status: string, tool?: CareerTurnToolCall) => {
    const previousLength = thinkingLogs.length;
    thinkingLogs = appendThinkingLog(thinkingLogs, status, Boolean(tool));
    const currentLast = thinkingLogs[thinkingLogs.length - 1];
    if (currentLast && thinkingLogs.length > previousLength) {
      if (tool) thinkingLogTools.set(thinkingLogs.length - 1, tool);
      onThinkingLog?.(currentLast, thinkingLogs);
      void messageWriter?.logs(thinkingLogs).then(row => {
        if (row) onArtifactMessage(toTalentMessageResponse(row));
      });
      return thinkingLogs.length - 1;
    }
    return undefined;
  };
  const recordRecommendationStatus = (
    status: RecommendJobPostingStatus,
    options?: { persist?: boolean }
  ) => {
    onRecommendationStatus?.(status);
    if (options?.persist) {
      thinkingLogs = appendRecommendationStatusLog(thinkingLogs, status);
    }
  };
  const persistInsightExtractionForAssistantMessage = async (payload: {
    content: string;
    messageId: number | string | null | undefined;
  }) => {
    if (!shouldAutoExtractInsights || !payload.content.trim()) {
      return;
    }

    await extractTurnInsights(payload.content);
  };
  const rememberRecommendationPostingRoleIds = (result: unknown) => {
    pendingRecommendationPostingRoleIds = normalizePostingRoleIds([
      ...pendingRecommendationPostingRoleIds,
      ...extractRecommendationPostingRoleIds(result),
    ]);
  };
  const executeRecommendJobPostings = async (
    input: Record<string, unknown>
  ) => {
    recordRecommendationStatus({ state: "running" });

    try {
      const result = await executeTalentTool({
        context: {
          admin,
          conversationId,
          isMobile,
          responseLocale,
          scheduleAfter,
          userMessageId: insertedUserMessage?.id ?? null,
          resumeRequestId: capabilityTurn?.replyId ?? args.agentReplyId,
          abortSignal: args.abortSignal,
          onArtifactMessage,
          userId,
        },
        name: TALENT_TOOL_NAMES.RECOMMEND_JOB_POSTINGS,
        input,
      });
      recommendationReceiptRef.current =
        extractRecommendJobPostingsReceipt(result);
      rememberRecommendationPostingRoleIds(result);
      if (recommendationReceiptRef.current) return result;
      const recommendationResult = isRecord(result) ? result : {};
      const completedStatus: RecommendJobPostingStatus = {
        candidateCount:
          typeof recommendationResult.candidateCount === "number"
            ? recommendationResult.candidateCount
            : null,
        recommendationCount:
          typeof recommendationResult.recommendationCount === "number"
            ? recommendationResult.recommendationCount
            : null,
        state:
          recommendationResult.initialRecommendationPending === true
            ? "stopped"
            : "completed",
      };
      recordRecommendationStatus(completedStatus, { persist: true });
      return result;
    } catch (error) {
      recordRecommendationStatus({ state: "error" }, { persist: true });
      throw error;
    }
  };
  let turnPlanItems: CareerTurnPlanItem[] | undefined;
  const turnPlan: CareerTurnPlanStore = {
    read: () => turnPlanItems ?? messageWriter?.readPlan() ?? [],
    write: (items) => {
      turnPlanItems = items;
      args.onTurnPlan?.(items);
      void messageWriter?.plan(items).then(row => {
        if (row) onArtifactMessage(toTalentMessageResponse(row));
      });
    },
  };
  const executeDefaultTalentTool = async (toolArgs: {
    callId?: string;
    input: Record<string, unknown>;
    name: string;
  }) => {
    if (toolArgs.name === TALENT_TOOL_NAMES.RECOMMEND_JOB_POSTINGS) {
      return executeRecommendJobPostings(toolArgs.input);
    }

    const context = {
      admin,
      conversationId,
      isMobile,
      responseLocale,
      registerProcessClosureNotices,
      scheduleAfter,
      userMessageId: capabilityTurn?.runtime.options.inputInbox?.messageIds().at(-1) ?? insertedUserMessage?.id ?? null,
      userMessageIds: capabilityTurn?.runtime.options.inputInbox?.messageIds(),
      researchMatchingId: capabilityTurn?.researchMatchingId(),
      // Dev controls' evaluator for the searches this message starts; otherwise the configured one.
      decisionsModel: readCareerDecisionsModel(choicesOf(insertedUserMessage?.payload)),
      searchWorkSummary: capabilityTurn?.searchWorkSummary,
      companiesRead: capabilityTurn?.companiesRead,
      resumeRequestId: capabilityTurn?.replyId ?? args.agentReplyId,
      backgroundInvocation: args.backgroundInvocation,
      preview: Boolean(preview),
      toolCallId: toolArgs.callId,
      workId: args.workId,
      workRevision: args.liveWork?.revision ?? args.workRevision,
      absorbsWorkChanges: Boolean(args.liveWork),
      agentClaimId: capabilityTurn?.claimId,
      abortSignal: args.abortSignal,
      deadlineAt: capabilityTurn?.runtime.deadlineAt ?? args.deadlineAt,
      onArtifactMessage,
      turnPlan,
      userId,
    };
    // A reply that started on the previous runtime keeps its tools; Harper's names run through the fixed list.
    const result = harperInput
      ? await executeHarperTool(toolArgs.name, toolArgs.input, {
          ...context,
          workspace: harperInput.workspace,
          offloads: harperInput.offloads,
          harperChannel,
          delegated: Boolean(args.workId),
          delegatedQuick: Boolean(args.workId && args.workQuick),
          workSkills: harperInput.workSkills,
        })
      : await executeTalentTool({
          context,
          logging: false,
          persistTelemetry: !preview,
          name: toolArgs.name,
          input: toolArgs.input,
        });
    rememberRecommendationPostingRoleIds(result);
    if (
      shouldAutoExtractInsights &&
      toolArgs.name === TALENT_TOOL_NAMES.UPDATE_TALENT_PROFILE &&
      isRecord(result) &&
      result.ok === true
    ) {
      const savedProfileChanges = buildSavedProfileChangesForExtractor({
        input: toolArgs.input,
        result,
      });
      if (savedProfileChanges) {
        savedProfileChangesForExtraction.add(savedProfileChanges);
      }
    }
    return result;
  };

  messageWriter = mergeAssistantText && !preview ? await createCareerAssistantMessageWriter({
    admin, userId, conversationId, isMobile, onLiveMessage: args.onLiveMessage,
    replyId: capabilityTurn?.replyId ?? args.agentReplyId ?? `message:${insertedUserMessage?.id ?? requestStartedAt}`,
    startedAt: new Date(requestStartedAt).toISOString(),
    commitFinal: capabilityTurn?.commitFinal,
    restoreActivity: !(args.claimedInbox && !args.hasCheckpoint && args.onLiveMessage),
    toolOfLog: showToolCalls ? index => thinkingLogTools.get(index) : undefined,
    check: async () => {
      await (capabilityTurn?.runtime.options.checkCancellation ?? standaloneCancellation?.check)?.();
      return shouldInsertAssistantMessage ? shouldInsertAssistantMessage() : true;
    },
  }) : null;
  const initialActivity = await messageWriter?.start();
  // A resumed reply keeps its checklist; show it again to polling readers.
  const resumedPlan = messageWriter?.readPlan();
  if (resumedPlan?.length) args.onTurnPlan?.(resumedPlan);
  if (messageWriter?.readApplicationCheck()) args.onApplicationCheck?.();
  if (initialActivity) onArtifactMessage(toTalentMessageResponse(initialActivity));
  markLatency("model_prepared");
  let firstTextReceived = false;
  // Set when this reply first runs a tool; text before that is the reply's preface.
  let toolExecutedInReply = false;
  // New forms this live web chat reply saved, and the ones its delivered words already placed: the rest show at its
  // end (forms/replyFormMarkers.ts), so words written beside the saving call need no ID it hasn't returned yet.
  const formsSavedInReply: number[] = [];
  const formsShownInReply = new Set<number>();
  let assistantText: string;
  // Older history yields first when the whole request would exceed the
  // model's documented input limit; within it nothing changes.
  const fittedHistory = fitCareerHistoryToModel({
    model: assistantModel ?? DEFAULT_CAREER_TEXT_CHAT_MODEL,
    systemText: systemBlocks.map(block => block.text).join("\n"),
    toolsText: JSON.stringify(toolDefinitions),
    messages: llmMessages,
    isSummary: message => message === llmMessages[0] && sourceWindow[0]?.message_type === "conversation_summary",
  });
  if (fittedHistory.omitted > 0) {
    console.warn("[career-input-fit] history reduced", { userId, conversationId, omitted: fittedHistory.omitted });
    llmMessages.splice(0, llmMessages.length, ...fittedHistory.messages);
  }
  try {
    const assistantArgs: Omit<Parameters<typeof runCareerChatAssistant>[0], "onToolStart"> = {
      toolRuntime,
      // Large non-read results of a Harper reply are saved to its files and previewed.
      ...(harperInput ? { offloads: harperInput.offloads } : {}),
      hasDeliveredArtifact: () => (!args.adapter || args.adapter.artifactsVisible === true) && (Array.from(artifactMessages.values()).some(message => message.messageType !== "career_turn_activity" || message.workEvents?.some(event => event.kind === "message"))),
      // An email reply is one email, the text the reply ends with. Words written beside tool calls were sent with it
      // (2026-12-04) and carried notes to itself and chat-style progress lines into the email (2026-12-07~09).
      onAssistantMessage: args.backgroundInvocation ? undefined : args.adapter ? () => "held" as const : async (text) => {
        // An event that expects no reply shows only the reply's final text (events/channels.ts): words beside its
        // calls each became a chat message, notes to itself included (2026-12-01~04, returns to Career).
        if (harperMode && noMessageMarker) return false;
        const visibleText = normalizeNoMessageContent(text, noMessageMarker);
        if (!visibleText) return false;
        const content = stripPostgresUnsafeChars(stripTalentOnboardingCompletionMarker(
          args.transformAssistantTextBeforeInsert?.(visibleText) ?? visibleText
        ));
        if (!content.trim()) return false;
        if (shouldInsertAssistantMessage && !(await shouldInsertAssistantMessage())) return false;
        const { shownFormIds } = await import("./forms/replyFormMarkers");
        for (const id of shownFormIds(content)) formsShownInReply.add(id);
        if (messageWriter) {
          // Words before any of this reply's tools ran stay in the chat as their own message;
          // after that they are progress inside the reply's activity.
          const { message, activity } = toolExecutedInReply
            ? { message: null, activity: await messageWriter.progress(content, thinkingLogs) }
            : await messageWriter.preface(content, thinkingLogs);
          if (message) onArtifactMessage(toTalentMessageResponse(message));
          if (activity) onArtifactMessage(toTalentMessageResponse(activity));
          return;
        }
        const { data: row, error } = await admin.from("talent_messages").insert(withIsMobile({
          conversation_id: conversationId, user_id: userId, role: "assistant", content,
          message_type: "chat", thinking_logs: thinkingLogs,
          payload: { ...(sourceModel ? { careerTextChatModel: sourceModel.model } : {}), workStartedAt: new Date(requestStartedAt).toISOString(), workCompletedAt: new Date().toISOString() },
        }, isMobile)).select("*").single();
        if (error || !row) throw new Error(error?.message ?? "Failed to save assistant progress");
        onArtifactMessage(toTalentMessageResponse(row as TalentMessageRow));
        thinkingLogs = [];
        thinkingLogTools.clear();
      },
      abortSignal: args.abortSignal,
      // Local development: the reply call has its own line, so the time to write it is not counted as thinking.
      onReplyShown: (loop) => {
        if (!showToolCalls) return;
        if (loop !== lastToolLoop) toolCallResponse += 1;
        lastToolLoop = loop;
        const logged = recordThinkingLog("답을 보냈어요", { name: "reply", call: toolCallResponse });
        if (logged !== undefined) messageWriter?.toolEnded(logged);
      },
      executeTool: async ({ name, input, callId, loop }) => {
        // Local development: the tool's own time, apart from the model's thinking after it (ThinkingLogPanel).
        let loggedAt: number | undefined;
        runningTools.push(name);
        args.onToolActivity?.(name);
        try {
          return await runTool();
        } finally {
          runningTools.splice(runningTools.lastIndexOf(name), 1);
          args.onToolActivity?.(runningTools.at(-1) ?? null);
          if (loggedAt !== undefined) messageWriter?.toolEnded(loggedAt);
        }
        async function runTool() {
        toolExecutedInReply = true;
        invalidateCareerPromptReadCache();
        // A stray space around a key (" _uiStatusMessage") must not fail strict tool schemas.
        const { _uiStatusMessage: rawStatus, ...toolInput } = Object.fromEntries(
          Object.entries(input).map(([key, value]) => [key.trim(), value])
        );
        const status =
          typeof rawStatus === "string"
            ? stripPostgresUnsafeChars(rawStatus)
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 160)
            : "";
        // Without Harper's own status, name what this call opens or searches.
        const shown =
          status ||
          getCareerToolStartThinkingLog(name, responseLocale, toolInput);
        // The person waits while the browser reads or submits an application; a code it may need comes by mail.
        if (isCareerApplicationBrowserRun(name, toolInput)) {
          args.onApplicationCheck?.();
          void messageWriter?.applicationCheck().then(row => {
            if (row) onArtifactMessage(toTalentMessageResponse(row));
          });
        }
        // The checklist is shown on its own, so its updates are not work-log steps.
        const logged = name !== UPSERT_PLAN_TOOL_NAME;
        if (showToolCalls) {
          if (loop === undefined || loop !== lastToolLoop) toolCallResponse += 1;
          lastToolLoop = loop;
          if (logged) loggedAt = recordThinkingLog(shown || name, { name, call: toolCallResponse });
        } else if (logged && shown) {
          recordThinkingLog(shown);
        }

        if (preview) {
          return preview.executeTool({
            name, input: toolInput,
            executeRead: () => executeDefaultTalentTool({ name, input: toolInput, callId }),
          });
        }
        // Test accounts never send mail, write calendars or submit applications, except to a
        // test-only fixture Role that lists them. Harper's send_as_user and browser refuse in their own executors (harper/tools).
        if (
          (name === "write_email" ||
            name === "write_calendar" ||
            (name === "use_browser" && browserRunSubmits(toolInput))) &&
          (await isTestTalentAccount(userId)) &&
          !(name === "use_browser" &&
            (await testAccountMaySubmitToRoles(userId, { roleRefs: toolInput.role_refs, url: toolInput.url })))
        ) {
          throw new Error(TEST_ACCOUNT_OUTWARD_ACTION_REFUSAL);
        }
        if (args.adapter) {
          return args.adapter.executeTool({
            name,
            input: toolInput,
            executeDefault: () => executeDefaultTalentTool({ name, input: toolInput, callId }),
          });
        }


        const result = await executeDefaultTalentTool({ name, input: toolInput, callId });
        if (harperInput?.liveChat && (name === "message" || name === "suggest_form")) {
          const { savedFormIds } = await import("./forms/replyFormMarkers");
          formsSavedInReply.push(...savedFormIds(result));
        }
        return result;
        }
      },
      isOnboardingActive,
      messages: llmMessages,
      ...((args.assistantChatCompletionReasoningEffort ?? sourceModel?.chatCompletionReasoningEffort)
        ? { chatCompletionReasoningEffort: args.assistantChatCompletionReasoningEffort ?? sourceModel?.chatCompletionReasoningEffort }
        : {}),
      openAIResponsesReasoningEffort:
        args.assistantOpenAIResponsesReasoningEffort ?? sourceModel?.openAIResponsesReasoningEffort,
      primaryModel: assistantModel,
      anthropicEffort: args.assistantAnthropicEffort ?? sourceModel?.anthropicEffort,
      responseLocale,
      stopAfterToolNames: toolSelection.stopAfterToolNames,
      systemBlocks,
      temperature: args.assistantTemperature,
      tools: toolDefinitions,
      usageLabel: args.usageLabel,
    };
    assistantText = args.onTextDelta || (messageWriter && !args.transformAssistantTextBeforeInsert)
      ? await runCareerChatAssistantStream({
          ...assistantArgs,
          onTextDelta: async (delta) => {
            if (!firstTextReceived && delta) { firstTextReceived = true; markLatency("first_text"); }
            await args.onTextDelta?.(delta);
            const row = !args.transformAssistantTextBeforeInsert && await messageWriter?.delta(stripPostgresUnsafeChars(delta), thinkingLogs);
            if (row) onArtifactMessage(toTalentMessageResponse(row));
          },
        })
      : await runCareerChatAssistant(assistantArgs);
  } catch (error) {
    const row = error instanceof CareerReplyContinuation
      ? await messageWriter?.suspend(thinkingLogs).catch(() => null)
      : await messageWriter?.interrupt().catch(() => null);
    if (row) onArtifactMessage(toTalentMessageResponse(row));
    throwIfToolControlError(error);
    args.abortSignal?.throwIfAborted();
    const receipt = recommendationReceiptRef.current;
    if (!receipt) throw error;
    console.warn(
      "[TalentChatTurn] Falling back to deterministic recommendation receipt",
      {
        conversationId,
        error: error instanceof Error ? error.message : String(error),
        outcome: receipt.outcome,
        runId: receipt.statusRunId,
        userId,
      }
    );
    assistantText = receipt.answerDraft;
  }

  if (preview) return preview.onComplete(assistantText);

  const progress = {
    answeredCount: userTurnCount,
    targetCount: TALENT_INTERVIEW_FINAL_STEP,
    completed: false,
    currentStep: currentProgressStep,
  };

  const buildResult = async (
    assistantMessages: TalentMessageResponse[],
    options?: {
      completed?: boolean;
      opportunityRun?: typeof activeRun | null;
      opportunityDiscoveryQueued?: boolean;
      recommendationSearchRun?: ReturnType<typeof serializeOpportunityRun>;
    }
  ): Promise<CareerChatTurnResult | void> => {
    if (!returnResult) return;
    const profileSnapshot = await buildTalentProfileSnapshot({
      admin,
      conversationId,
      includeDocuments: documentsChanged,
      userId,
    });
    const completed = options?.completed === true;
    const responseMessages = await attachPostingPreviewsToMessages({
      admin,
      messages: [...new Map([...artifactMessages.values(), ...assistantMessages].map(message => [message.id, message])).values()].sort((a, b) => Number(a.id) - Number(b.id)),
      userId,
    });
    const assistantMessage =
      responseMessages.find(
        (message) =>
          assistantMessages[assistantMessages.length - 1] &&
          message.id === assistantMessages[assistantMessages.length - 1].id
      ) ??
      responseMessages[responseMessages.length - 1] ??
      null;

    return {
      ok: true,
      assistantMessage,
      assistantMessages: responseMessages,
      completed,
      noMessage: responseMessages.length === 0,
      opportunityDiscoveryQueued: Boolean(
        options?.opportunityRun || options?.opportunityDiscoveryQueued
      ),
      opportunityRun:
        serializeOpportunityRun(options?.opportunityRun ?? null) ??
        options?.recommendationSearchRun ??
        serializeOpportunityRun(activeRun),
      progress: {
        ...progress,
        completed,
      },
      userMessage: insertedUserMessage
        ? toTalentMessageResponse(insertedUserMessage)
        : null,
      ...profileSnapshot,
    };
  };


  // A transport may yield durable work before generating a reply that cannot
  // yet be delivered. Persistence rechecks ownership after finalization.
  await args.adapter?.beforeAssistantFinalization?.();
  // A reply that woke this conversation leaves its thread wait ready; it waits again before this turn lets go (mailWait.ts).
  if (harperMode && (!args.inboxId || capabilityTurn?.hasMailToRearm())) {
    const { rearmMailWaits } = await import("./harper/mailWait");
    await rearmMailWaits({ admin, userId, conversationId, execute: (name, input) => executeDefaultTalentTool({ name, input }) })
      .catch(error => console.warn("[career-mail] Thread waits not re-armed", String(error)));
  }
  if (args.backgroundInvocation) {
    const finalText = stripPostgresUnsafeChars(stripTalentOnboardingCompletionMarker(assistantText));
    // Harper: a run without the person present reaches them only by email through `message`, and a sent email also
    // appears in their Career chat. Its final text stays private as the run's conclusion; a leading no-reply marker
    // (OpenClaw NO_REPLY, Hermes [SILENT]) left over from older habits is dropped.
    const silent = harperMode && finalText.trimStart().startsWith(HARPER_NO_REPLY_MARKER);
    const conclusion = silent ? finalText.trimStart().slice(HARPER_NO_REPLY_MARKER.length).trim() : finalText;
    if (isConversationContinuation) {
      await deliverContinuationResponse(silent ? "" : finalText, executeDefaultTalentTool);
    }
    if (!isConversationContinuation && (args.backgroundInvocation.scheduledWork
      || args.backgroundInvocation.trigger === "career_company_follow_changed" || args.backgroundInvocation.trigger === "career_memory_review")) {
      // The next run for the same reservation or followed company starts from what this one concluded, and whether it
      // reached them: the next run and the nightly review read the conclusion with that.
      const { recordCareerRunConclusion } = await import("./background/conclusions");
      await recordCareerRunConclusion(admin, { userId, runId: args.backgroundInvocation.runId, text: harperMode ? conclusion : finalText, delivered: Boolean(args.backgroundInvocation.messageSent) })
        .catch(error => console.warn("[career] Scheduled run conclusion not saved", String(error)));
    }
    // Scheduled work keeps explicit delivery; conversational continuations
    // persist the original model's final text before acknowledging completion.
    await capabilityTurn?.complete();
    return buildResult([]);
  }
  let assistantTextSource = assistantText.trim();
  // A reply that is only the no-reply marker shows nothing, even where the caller expected one.
  if (harperMode && normalizeNoMessageContent(assistantTextSource, HARPER_NO_REPLY_MARKER) === null) assistantTextSource = "";
  const { readCareerDelegatedEvents } = await import("./work/events");
  const delegatedEvents = await readCareerDelegatedEvents({admin, userId, conversationId}, capabilityTurn?.runtime.options.inputInbox?.eventIds?.()).catch(error => {
    console.warn("[career] Delegated display logs unavailable", String(error));
    return [];
  });
  if (recommendationReceiptRef.current) {
    assistantTextSource = recommendationReceiptRef.current.answerDraft;
  }
  // A form this reply saved shows at its end, also when the reply says nothing else.
  const formsToShow = formsSavedInReply.filter(id => !formsShownInReply.has(id));
  if (formsToShow.length && !args.adapter) {
    const { withFormLines } = await import("./forms/replyFormMarkers");
    assistantTextSource = withFormLines(assistantTextSource, formsToShow);
  }
  // A reply whose words all went out as progress may end with nothing more to say. A review form saved in it still
  // reaches the chat, as it does at the end of any reply (forms/replyFormMarkers.ts).
  if (!assistantTextSource && !assistantMessagePrefix && !noMessageMarker && messageWriter && !args.adapter) {
    const { readUnshownReviewFormIds, withFormMarkers } = await import("./forms/replyFormMarkers");
    assistantTextSource = withFormMarkers("", await readUnshownReviewFormIds(admin, { userId, conversationId }).catch(error => {
      console.warn("[career] Could not check unshown review forms", conversationId, error);
      return [];
    }));
  }
  if (!assistantTextSource && !assistantMessagePrefix && !noMessageMarker && (messageWriter || args.adapter)) {
    // An empty final message can follow already delivered progress, a form or
    // delegated work. A second writer without that execution transcript/tools
    // would invent a new account of what happened.
    const agentTurn = capabilityTurn?.getCompletionPayload();
    // Woken only by execution updates (no message from the person was read):
    // when it also showed nothing, the chat need not draw an empty reply.
    const readMessageIds = capabilityTurn?.runtime.options.inputInbox?.messageIds();
    const row = args.adapter
      ? await args.adapter.persistAssistant({ content: "", notices: Array.from(pendingProcessClosureNotices.values()), agentTurn })
      : await messageWriter?.finish("", thinkingLogs, {
          ...(args.assistantMessagePayload as Record<string, unknown> ?? {}),
          ...(sourceModel ? { careerTextChatModel: sourceModel.model } : {}),
          ...(agentTurn ? { agentTurn } : {}),
          ...(readMessageIds && !readMessageIds.length ? { workUnprompted: true } : {}),
        }, delegatedEvents);
    if (row && !args.adapter) onArtifactMessage(toTalentMessageResponse(row));
    await capabilityTurn?.complete();
    await commitDeliveredProcessClosureNotices({
      admin, notices: pendingProcessClosureNotices.values(), talentId: userId,
    });
    return buildResult(Array.from(artifactMessages.values()));
  }
  let normalizedNoMessageContent = normalizeNoMessageContent(
    assistantTextSource,
    noMessageMarker
  );
  if (assistantMessagePrefix) {
    normalizedNoMessageContent = [
      assistantMessagePrefix,
      normalizedNoMessageContent,
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (!normalizedNoMessageContent && noMessageMarker) {
    await capabilityTurn?.complete({ delivered: false });
    if (!returnResult) return;
    const profileSnapshot = await buildTalentProfileSnapshot({
      admin,
      conversationId,
      userId,
    });
    return {
      ok: true,
      assistantMessage: null,
      assistantMessages: [],
      completed: false,
      noMessage: true,
      opportunityDiscoveryQueued: false,
      opportunityRun: serializeOpportunityRun(activeRun),
      progress,
      userMessage: insertedUserMessage
        ? toTalentMessageResponse(insertedUserMessage)
        : null,
      ...profileSnapshot,
    };
  }

  const assistantTextWithMarkers = normalizedNoMessageContent ?? "";
  const completion = resolveTalentOnboardingCompletion({
    assistantContent: assistantTextWithMarkers,
  });
  let safeAssistantText = stripPostgresUnsafeChars(
    stripTalentOnboardingCompletionMarker(assistantTextWithMarkers)
  );
  // Web cards need fallback links/markers. Transport adapters author their
  // complete reply through the model and supply usable links in its context.
  if (!args.adapter) safeAssistantText = ensureStandalonePostingLinksInText(
    safeAssistantText,
    pendingRecommendationPostingRoleIds
  );
  if (
    !args.adapter &&
    recommendationReceiptRef.current?.statusRunId &&
    recommendationReceiptRef.current.statusRelation
  ) {
    safeAssistantText = ensureOpportunityRunMarker(safeAssistantText, {
      relation: recommendationReceiptRef.current.statusRelation,
      runId: recommendationReceiptRef.current.statusRunId,
    });
  } else {
    safeAssistantText = stripOpportunityRunMarkers(safeAssistantText);
  }
  // A review form saved for this reply reaches the chat even when the reply
  // did not place it; otherwise it waits unseen on the opportunity page.
  if (!args.adapter) {
    const { readUnshownReviewFormIds, withFormMarkers } = await import("./forms/replyFormMarkers");
    safeAssistantText = withFormMarkers(safeAssistantText,
      await readUnshownReviewFormIds(admin, { userId, conversationId }).catch(error => {
        console.warn("[career] Could not check unshown review forms", conversationId, error);
        return [];
      }));
  }
  if (args.transformAssistantTextBeforeInsert) {
    safeAssistantText = stripPostgresUnsafeChars(
      args.transformAssistantTextBeforeInsert(safeAssistantText)
    ).trim();
    if (!safeAssistantText) {
      throw new Error("Career assistant text transform returned no content.");
    }
  }

  if (shouldInsertAssistantMessage && !(await shouldInsertAssistantMessage())) {
    await capabilityTurn?.complete({ delivered: false });
    if (!returnResult) return;
    const profileSnapshot = await buildTalentProfileSnapshot({
      admin,
      conversationId,
      userId,
    });
    return {
      ok: true,
      assistantMessage: null,
      assistantMessages: [],
      completed: false,
      noMessage: true,
      opportunityDiscoveryQueued: false,
      opportunityRun: serializeOpportunityRun(activeRun),
      progress,
      userMessage: insertedUserMessage
        ? toTalentMessageResponse(insertedUserMessage)
        : null,
      ...profileSnapshot,
    };
  }

  const { data: insertedAssistantMessage, error: assistantError } = args.adapter
    ? { data: await args.adapter.persistAssistant({ content: safeAssistantText, notices: Array.from(pendingProcessClosureNotices.values()), agentTurn: capabilityTurn?.getCompletionPayload() }), error: null }
    : messageWriter
      ? { data: await messageWriter.finish(safeAssistantText, thinkingLogs, {
          ...(args.assistantMessagePayload as Record<string, unknown> ?? {}),
          ...(sourceModel ? { careerTextChatModel: sourceModel.model } : {}),
          ...(capabilityTurn ? { agentTurn: capabilityTurn.getCompletionPayload() } : {}),
        }, delegatedEvents, !completion.completed && pendingProcessClosureNotices.size === 0), error: null }
    : await admin
    .from("talent_messages")
    .insert(
      withIsMobile(
        {
          conversation_id: conversationId,
          user_id: userId,
          role: "assistant",
          content: safeAssistantText,
          message_type: assistantMessageType,
          ...((args.assistantMessagePayload !== undefined || capabilityTurn || sourceModel)
            ? { payload: {
                ...(args.assistantMessagePayload as Record<string, unknown> ?? {}),
                ...(sourceModel ? { careerTextChatModel: sourceModel.model } : {}),
                workStartedAt: new Date(requestStartedAt).toISOString(), workCompletedAt: new Date().toISOString(),
                ...(capabilityTurn ? { agentTurn: capabilityTurn.getCompletionPayload() } : {}),
              } as TalentMessageRow["payload"] }
            : {}),
          thinking_logs: thinkingLogs,
        },
        isMobile
      )
    )
    .select("*")
    .single();

  if (assistantError || !insertedAssistantMessage) {
    await notifyUnsupportedUnicodeEscapeError({
      conversationId,
      error: assistantError,
      metadata: {
        assistantMessageType,
        assistantTextLength: safeAssistantText.length,
        channel: requestChannel,
        thinkingLogCount: thinkingLogs.length,
      },
      route: "runCareerChatTurn",
      stage: "talent_messages.insert:assistant_message",
      userId,
    });
    throw new Error(
      assistantError?.message ?? "Failed to insert assistant message"
    );
  }


  markLatency("final_persisted");
  args.onArtifactMessage?.(toTalentMessageResponse(insertedAssistantMessage as TalentMessageRow));

  if (!args.adapter) {
    await commitDeliveredProcessClosureNotices({
      admin,
      notices: pendingProcessClosureNotices.values(),
      talentId: userId,
    });
  }

  if (!args.workId) await persistInsightExtractionForAssistantMessage({
    content: stripCareerReengagementActions(
      stripOpportunityRunMarkers(safeAssistantText)
    ),
    messageId: insertedAssistantMessage.id,
  });
  const finalAssistantThinkingLogs = thinkingLogs;
  if (!args.workId) summarizeConversationInBackground();

  const resolvedCompletion = completion;
  const isCompleted = Boolean(
    insertedUserMessage && resolvedCompletion.completed
  );
  const shouldApplyCompletion = isCompleted && !skipConversationWrites;
  await updateConversationStageIfAllowed(isCompleted);

  const completedOpportunityRun =
    shouldApplyCompletion && resolvedCompletion.reason
      ? await completeOnboardingAndQueueInitialOpportunityRun({
          admin,
          completionReason: resolvedCompletion.reason,
          conversationId,
          source: "career_chat_completion",
          userId,
        })
      : null;
  // Under Harper the reply that finishes onboarding is itself the wrap-up; the separate wrap-up card call is
  // one of the LLM calls the redesign folds into Harper (README 6.7).
  const completionMessages =
    shouldApplyCompletion && insertedUserMessage && !harperMode
      ? await createOnboardingCompletionMessages({
          admin,
          conversationId,
          isMobile,
          latestUserMessageId: insertedUserMessage.id,
          opportunityRunId: completedOpportunityRun?.id ?? null,
          userId,
        })
      : null;
  const insertedCompletionWrapupMessage =
    completionMessages?.wrapupMessage ?? null;
  const insertedInitialSearchStartedMessage =
    completionMessages?.initialSearchStartedMessage ?? null;
  const insertedCompletionNextStepsMessage =
    completionMessages?.nextStepsMessage ?? null;

  await capabilityTurn?.complete();

  if (!returnResult) return;
  const recommendationSearchRun = recommendationReceiptRef.current?.statusRunId
    ? await fetchSerializedOpportunityRunForTalent({
        admin,
        runId: recommendationReceiptRef.current.statusRunId,
        userId,
      }).catch((error) => {
        console.error(
          "[TalentChatTurn] Failed to hydrate queued recommendation run",
          {
            error: error instanceof Error ? error.message : String(error),
            runId: recommendationReceiptRef.current?.statusRunId,
            userId,
          }
        );
        return null;
      })
    : null;
  return buildResult(
    [
      {
        ...toTalentMessageResponse(
          insertedAssistantMessage as TalentMessageRow
        ),
        thinkingLogs: finalAssistantThinkingLogs,
        ...(recommendationSearchRun
          ? {
              recommendationSearchRelation:
                recommendationReceiptRef.current?.statusRelation ?? null,
              recommendationSearchRun,
            }
          : {}),
      },
      insertedCompletionWrapupMessage
        ? toTalentMessageResponse(insertedCompletionWrapupMessage)
        : null,
      insertedInitialSearchStartedMessage
        ? {
            ...toTalentMessageResponse(insertedInitialSearchStartedMessage),
            recommendationSearchRelation: "accepted" as const,
            recommendationSearchRun: serializeOpportunityRun(
              completedOpportunityRun
            ),
          }
        : null,
      insertedCompletionNextStepsMessage
        ? toTalentMessageResponse(insertedCompletionNextStepsMessage)
        : null,
    ].filter((message): message is TalentMessageResponse => message !== null),
    {
      completed: shouldApplyCompletion,
      opportunityRun: completedOpportunityRun,
      opportunityDiscoveryQueued:
        recommendationReceiptRef.current?.newRunCreated === true,
      recommendationSearchRun,
    }
  );  } catch (error) {
    if (error instanceof CareerReplyContinuation)
      await messageWriter?.suspend(thinkingLogs).catch(() => undefined);
    throw error;
  } finally {
    await messageWriter?.interrupt().catch(() => undefined);
    standaloneCancellation?.dispose();
    await capabilityTurn?.release().catch(error => {
      console.warn("[TalentChatTurn] Failed to release agent reply", {
        replyId: capabilityTurn.replyId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
}
