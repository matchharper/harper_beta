import { fetchRecentMessagesWithSummary } from "@/lib/talentOnboarding/conversationSummary";
import { readCareerCheckInContext } from './schedules/server';
import { readInternalProposalContext } from './internalSelections';
import { buildInternalOpportunityRealtimeInstruction } from "./prompts/cases/lifecyclePrompts";
import { buildMockInterviewCandidateContext } from "./mockInterviewCandidateContext";
import { fetchMockInterviewContext } from "./mockInterview";
import {
  buildTalentMemoryRetrievalQuery,
  buildTalentProfileContext,
  fetchTalentContextPromptSnapshot,
  fetchTalentSetting,
  fetchTalentStructuredProfile,
  fetchTalentUserProfile,
  getTalentSupabaseAdmin,
  renderTalentContextPrompt,
} from "@/lib/talentOnboarding/server";
import {
  buildCareerConversationPromptPlan,
  buildCareerRealtimeRecentConversationSection,
  renderCareerPromptBlocks,
} from "@/lib/career/prompts";
import {
  formatTalentMessageContentForLlmPrompt,
  formatTalentConversationReferencesForLlm,
} from "@/lib/career/opportunityFeedbackNote";
import { getCareerConversationStarter } from "@/lib/career/prompts/conversationStarters";
import { fetchCurrentCareerCoachingActivity } from "@/lib/career/careerCoachingActivity";
import {
  fetchRecentRecommendedOpportunitiesForPrompt,
  formatRecentRecommendedOpportunitiesForPrompt,
} from "@/lib/talentOpportunity";
import {
  fetchInternalOpportunityCallRequestById,
  isOpenInternalOpportunityCallRequestStatus,
} from "@/lib/talentOnboarding/internalOpportunityCallRequest";
import {
  normalizeTalentPeriodicIntervalDays,
  normalizeTalentRecommendationBatchSize,
} from "@/lib/talentOnboarding/recommendationSettings";
import { fetchRecentTalentActivitySummaries } from "@/lib/talentOnboarding/activityEvents";
import { TALENT_TOOL_NAMES } from "@/lib/talentOnboarding/tools";
import { shouldUseCareerRealtimeOnboarding } from "@/lib/career/realtimeCallScope";
import { fetchActiveTalentGmailIntegration } from "@/lib/integrations/gmail";
import { hasActiveConversationCompletedOpportunityRun } from "@/lib/opportunityDiscovery/store";
import { fetchCareerEntrySource } from "@/lib/career/postOnboardingContext";
import { buildCareerCoachingCallOpeningInstruction } from "@/lib/career/prompts/cases/coachingPrompts";
import {
  buildLiveBackendInstructions,
  buildLiveOnboardingContext,
} from "./liveOnboarding";
import { isHarperRuntime } from "./harper/runtime";
import { prepareHarperInput } from "./harper/input";
import { harperCallToolNames } from "./harper/voice";
import { buildVoiceTurnEvent } from "./events/builders";
import { CAREER_CONVERSATION_STARTER_IDS, type CareerConversationStarterId } from "./prompts/conversationStarters";
import { countUserChatTurns } from "@/lib/talentOnboarding/messageStore";
import type { CareerPromptPlan } from "./prompts/types";

type RealtimeSessionArgs = {
  careerCoachingActivityMessageId?: number | null;
  careerCoachingActivityRevision?: number | null;
  conversationId: string;
  conversationStarterId?: string | null;
  internalCallRequestId?: string | null;
  mockInterviewOpportunityId?: string | null;
  preferredLocale?: string | null;
  timeZone?: string | null;
  toolNames: string[];
  userId: string;
};

/**
 * Harper runtime: the call's backend gets the same input as every other channel, with the voice
 * channel rules and a voice event (docs/harper-redesign B5). A mock interview sees only the profile,
 * as before; the person's files and chat history stay out of it.
 */
async function buildHarperRealtimeSessionInstructions(args: RealtimeSessionArgs) {
  const admin = getTalentSupabaseAdmin();
  const timeZone = args.timeZone ?? "Asia/Seoul";
  const [talentSetting, mockInterviewContext] = await Promise.all([
    fetchTalentSetting({ admin, userId: args.userId }),
    args.mockInterviewOpportunityId
      ? fetchMockInterviewContext({ admin, userId: args.userId, opportunityId: args.mockInterviewOpportunityId })
      : Promise.resolve(null),
  ]);
  const locale = talentSetting?.preferred_locale ?? args.preferredLocale ?? null;
  const internalCallRequest = !mockInterviewContext && args.internalCallRequestId?.trim()
    ? await fetchInternalOpportunityCallRequestById({ admin, callId: args.internalCallRequestId.trim(), userId: args.userId })
    : null;
  const openInternalCallRequest = internalCallRequest && isOpenInternalOpportunityCallRequestStatus(internalCallRequest.status)
    ? internalCallRequest : null;
  const careerCoachingActivity = !mockInterviewContext && args.careerCoachingActivityMessageId
    ? await fetchCurrentCareerCoachingActivity({
        activityMessageId: args.careerCoachingActivityMessageId, admin,
        conversationId: args.conversationId, userId: args.userId,
      })
    : null;
  if (
    !mockInterviewContext && args.careerCoachingActivityMessageId &&
    (!careerCoachingActivity ||
      careerCoachingActivity.revision !== args.careerCoachingActivityRevision ||
      careerCoachingActivity.status !== "active" ||
      careerCoachingActivity.channel !== "call")
  ) {
    throw new Error("Career coaching call activity is stale or unavailable");
  }
  const starterId = args.conversationStarterId?.trim();
  const conversationStarterId = starterId && (CAREER_CONVERSATION_STARTER_IDS as readonly string[]).includes(starterId)
    ? starterId as CareerConversationStarterId : null;
  const onboardingActive = !mockInterviewContext && shouldUseCareerRealtimeOnboarding({
    hasConversationStarter: Boolean(conversationStarterId || careerCoachingActivity),
    hasMockInterview: false,
    hasInternalOpportunityCall: Boolean(openInternalCallRequest),
    isOnboardingDone: Boolean(talentSetting?.is_onboarding_done),
  });
  const [profile, visibleMessages, userChatTurnCount] = await Promise.all([
    fetchTalentUserProfile({ admin, userId: args.userId }),
    mockInterviewContext ? Promise.resolve([]) : fetchRecentMessagesWithSummary({ admin, conversationId: args.conversationId, userId: args.userId }),
    countUserChatTurns({ admin, conversationId: args.conversationId, messageTypes: ["chat", "call_transcript", "mail"] }),
  ]);
  const structuredProfile = mockInterviewContext
    ? await fetchTalentStructuredProfile({ admin, userId: args.userId, talentUser: profile })
    : null;
  const recentConversationSection = mockInterviewContext ? "" : buildCareerRealtimeRecentConversationSection(
    visibleMessages.map((message) => ({
      role: message.role,
      content: formatTalentMessageContentForLlmPrompt(message, { preferredLocale: locale, timeZone }),
      createdAt: message.created_at,
    })),
    locale,
    timeZone,
  );
  const event = buildVoiceTurnEvent({
    timeZone,
    phase: "opening",
    conversationStarterId,
    coachingActivity: careerCoachingActivity,
    mockInterview: mockInterviewContext ? { ...mockInterviewContext, opportunityId: args.mockInterviewOpportunityId ?? null } : null,
    internalCall: openInternalCallRequest,
    onboardingActive,
    preferredLocale: locale,
  });
  const toolNames = harperCallToolNames(args.toolNames.map(name => ({ name })), { internalCall: Boolean(openInternalCallRequest) });
  const harper = await prepareHarperInput({
    admin, userId: args.userId, conversationId: args.conversationId,
    channel: "voice", runKind: "chat", event, locale, timeZone, requestTime: new Date(),
    onboardingActive, userChatTurnCount, signupFinished: Boolean(talentSetting?.is_onboarding_done),
    voiceMode: mockInterviewContext ? "mock" : onboardingActive || careerCoachingActivity ? "focused" : "default",
    workBundle: [recentConversationSection].filter(Boolean),
    ...(mockInterviewContext && structuredProfile ? { workspaceText: buildMockInterviewCandidateContext(structuredProfile) } : {}),
  });
  const plan: CareerPromptPlan = {
    enabledToolNames: toolNames,
    isOnboardingActive: onboardingActive,
    promptBlocks: harper.blocks,
    toolPolicy: "",
  };
  return {
    ...plan,
    instructions: renderCareerPromptBlocks(plan.promptBlocks),
    liveInstructions: buildLiveBackendInstructions(plan),
    internalCallContext: openInternalCallRequest
      ? {
          callId: openInternalCallRequest.id,
          revision: openInternalCallRequest.updatedAt,
          text: buildInternalOpportunityRealtimeInstruction({
            ...openInternalCallRequest,
            preferredLocale: locale,
          }),
        }
      : null,
    liveOnboardingContext: onboardingActive ? buildLiveOnboardingContext({}) : null,
  };
}

/**
 * Build realtime instructions from the shared Harper system prompt plus
 * voice-only guidance and dynamic context.
 */
export async function buildCareerRealtimeSessionInstructions(args: RealtimeSessionArgs) {
  if (isHarperRuntime()) return buildHarperRealtimeSessionInstructions(args);
  const admin = getTalentSupabaseAdmin();
  const mockInterviewContext = args.mockInterviewOpportunityId
    ? await fetchMockInterviewContext({
        admin,
        userId: args.userId,
        opportunityId: args.mockInterviewOpportunityId,
      })
    : null;

  // Mock calls never retrieve recommendation, Gmail, Brief/Memory or chat history.
  if (mockInterviewContext) {
    const [profile, setting] = await Promise.all([
      fetchTalentUserProfile({ admin, userId: args.userId }),
      fetchTalentSetting({ admin, userId: args.userId }),
    ]);
    const structuredProfile = await fetchTalentStructuredProfile({
      admin,
      userId: args.userId,
      talentUser: profile,
    });
    const plan = buildCareerConversationPromptPlan({
      channel: "voice",
      conversationMode: "mock_interview",
      mockInterviewContext,
      currentPreferences: {
        preferredLocale: setting?.preferred_locale ?? args.preferredLocale,
      },
      profile: null,
      structuredProfileText:
        buildMockInterviewCandidateContext(structuredProfile),
      talentContextSection: "",
      toolNames: args.toolNames,
    });
    return {
      ...plan,
      instructions: renderCareerPromptBlocks(plan.promptBlocks),
      liveInstructions: buildLiveBackendInstructions(plan),
      liveOnboardingContext: null,
      internalCallContext: null,
    };
  }

  const [
    profile,
    talentSetting,
    entrySource,
    recentRecommendedOpportunities,
    activeGmailIntegration,
    isConversationCompletedOpportunityRunActive,
    recentActivitySummaries,
    checkInContext,
  ] = await Promise.all([
    fetchTalentUserProfile({ admin, userId: args.userId }),
    fetchTalentSetting({ admin, userId: args.userId }),
    fetchCareerEntrySource({
      admin,
      conversationId: args.conversationId,
      userId: args.userId,
    }),
    fetchRecentRecommendedOpportunitiesForPrompt({
      admin,
      limit: 10,
      userId: args.userId,
    }),
    fetchActiveTalentGmailIntegration({
      admin,
      talentId: args.userId,
    }),
    hasActiveConversationCompletedOpportunityRun({
      admin,
      userId: args.userId,
    }),
    fetchRecentTalentActivitySummaries({admin,userId:args.userId,limit:5}),
    readCareerCheckInContext({ admin, userId: args.userId }).catch(() => 'Persistent Career check-in could not be read; its timing and active state are unknown.'),
  ]);

  const structuredProfile = await fetchTalentStructuredProfile({
    admin,
    userId: args.userId,
    talentUser: profile,
  });

  const structuredProfileText = buildTalentProfileContext({
    profile,
    structuredProfile,
    setting: talentSetting,
    maxResumeChars: 3000,
  });
  const recentRecommendedOpportunitiesText =
    formatRecentRecommendedOpportunitiesForPrompt(
      recentRecommendedOpportunities
    );

  const visibleMessages = await fetchRecentMessagesWithSummary({
    admin,
    conversationId: args.conversationId,
    userId: args.userId,
  });
  const conversationStarterId = args.conversationStarterId?.trim();
  const conversationStarterForRetrieval = conversationStarterId
    ? getCareerConversationStarter(conversationStarterId, args.preferredLocale)
    : null;
  const memoryRetrievalInputs = visibleMessages
    .slice(-6)
    .map((message) => formatTalentMessageContentForLlmPrompt(message));
  const talentContextSnapshot = await fetchTalentContextPromptSnapshot({
    admin,
    query: buildTalentMemoryRetrievalQuery(memoryRetrievalInputs),
    userId: args.userId,
  });
  const talentContextSection = renderTalentContextPrompt(talentContextSnapshot);
  const currentPreferences = {
    getExternalRecommendation:
      talentSetting?.get_external_recommendation ?? true,
    periodicIntervalDays: talentSetting
      ? normalizeTalentPeriodicIntervalDays(
          talentSetting.periodic_interval_days
        )
      : null,
    preferredLocale:
      talentSetting?.preferred_locale ?? args.preferredLocale ?? null,
    profileVisibility: talentSetting?.profile_visibility ?? null,
    recommendationBatchSize: talentSetting
      ? normalizeTalentRecommendationBatchSize(
          talentSetting.recommendation_batch_size
        )
      : null,
    talentSettingStatus: talentSetting?.status ?? null,
  };
  const conversationStarter = conversationStarterId
    ? getCareerConversationStarter(
        conversationStarterId,
        currentPreferences.preferredLocale
      )
    : null;
  const internalCallRequestId = args.internalCallRequestId?.trim();
  const internalCallRequest = internalCallRequestId
    ? await fetchInternalOpportunityCallRequestById({
        admin,
        callId: internalCallRequestId,
        userId: args.userId,
      })
    : null;
  const openInternalCallRequest =
    internalCallRequest &&
    isOpenInternalOpportunityCallRequestStatus(internalCallRequest.status)
      ? internalCallRequest
      : null;
  const careerCoachingActivity = args.careerCoachingActivityMessageId
    ? await fetchCurrentCareerCoachingActivity({
        activityMessageId: args.careerCoachingActivityMessageId,
        admin,
        conversationId: args.conversationId,
        userId: args.userId,
      })
    : null;
  if (
    args.careerCoachingActivityMessageId &&
    (!careerCoachingActivity ||
      careerCoachingActivity.revision !== args.careerCoachingActivityRevision ||
      careerCoachingActivity.status !== "active" ||
      careerCoachingActivity.channel !== "call")
  ) {
    throw new Error("Career coaching call activity is stale or unavailable");
  }
  const isOnboardingActiveForSession = shouldUseCareerRealtimeOnboarding({
    hasConversationStarter: Boolean(
      conversationStarter || careerCoachingActivity
    ),
    hasMockInterview: false,
    hasInternalOpportunityCall: Boolean(openInternalCallRequest),
    isOnboardingDone: Boolean(talentSetting?.is_onboarding_done),
  });
  const promptToolNames = openInternalCallRequest
    ? args.toolNames.filter(
        (name) =>
          name === TALENT_TOOL_NAMES.END_CALL ||
          name === TALENT_TOOL_NAMES.RECORD_CALL_ANSWERS,
      )
    : isOnboardingActiveForSession
      ? args.toolNames.filter((name) => name === TALENT_TOOL_NAMES.END_CALL)
      : args.toolNames.filter(
          (name) => name !== TALENT_TOOL_NAMES.RECORD_CALL_ANSWERS,
        );

  const recentConversationSection =
    buildCareerRealtimeRecentConversationSection(
      visibleMessages.map((message) => ({
        role: message.role,
        content: formatTalentMessageContentForLlmPrompt(message, {
          preferredLocale: currentPreferences.preferredLocale,
          timeZone: args.timeZone,
        }),
        createdAt: message.created_at,
      })),
      currentPreferences.preferredLocale,
      args.timeZone
    );

  const promptPlan = buildCareerConversationPromptPlan({
    careerCoachingActivity,
    channel: "voice",
    talentContextSection,
    recentActivitySummaries,
    currentPreferences,
    gmailCapability: activeGmailIntegration
      ? "connected_but_unavailable_this_turn"
      : "not_connected",
    isConversationCompletedOpportunityRunActive,
    isOnboardingDone: !isOnboardingActiveForSession,
    officialJobSignupIntentPrompt: isOnboardingActiveForSession
      ? entrySource.intentSummary
      : null,
    postOnboardingContext: entrySource.opportunityContext,
    profile,
    conversationMode: openInternalCallRequest
      ? "internal_opportunity_call"
      : careerCoachingActivity
        ? "career_coaching"
        : (conversationStarter?.id ?? "default"),
    internalCallRequest,
    recentConversationSection,
    recentRecommendedOpportunitiesText,
    runtimeInstruction: [
      checkInContext,
      await readInternalProposalContext({ admin, userId: args.userId }).catch(() => "Selected Harper-connected proposals could not be read; availability is unknown."),
      formatTalentConversationReferencesForLlm(visibleMessages, {
        preferredLocale: currentPreferences.preferredLocale,
        timeZone: args.timeZone,
      }),
      careerCoachingActivity
        ? buildCareerCoachingCallOpeningInstruction({
            activity: careerCoachingActivity,
            preferredLocale: currentPreferences.preferredLocale,
          })
        : undefined,
    ].filter(Boolean).join("\n\n"),
    structuredProfileText,
    timeZone: args.timeZone,
    toolNames: promptToolNames,
  });

  return {
    ...promptPlan,
    instructions: renderCareerPromptBlocks(promptPlan.promptBlocks),
    liveInstructions: buildLiveBackendInstructions(promptPlan),
    internalCallContext: openInternalCallRequest
      ? {
          callId: openInternalCallRequest.id,
          revision: openInternalCallRequest.updatedAt,
          text: buildInternalOpportunityRealtimeInstruction({
            ...openInternalCallRequest,
            preferredLocale: currentPreferences.preferredLocale,
          }),
        }
      : null,
    liveOnboardingContext: promptPlan.isOnboardingActive
      ? buildLiveOnboardingContext({
          checklistContext: profile,
          structuredProfileText,
          talentContextSection,
          recentConversationSection,
        })
      : null,
  };
}
