import { buildCareerMainPrompt } from "./mainPrompts";
import { CAREER_SCHEDULED_WORK } from "./scheduledWork";
import { CAREER_ACTION_ITEMS_GUIDE, buildCareerActionItemsContext, type CareerActionItem } from "../actionItems";
import type { CareerConversationVersion } from "../conversationVersion";
import { careerTextChatDisplayRules } from "./textChatDisplay";
import { orderCareerPromptBlocksForCaching } from "./promptCaching";
import {
  careerPromptText,
  type CareerPromptExperiment,
} from "./promptExperiment";
import type { SimulationSession } from "../simulation/session";
import type { ActiveInternalFitHoldQuestion } from "@/lib/talentOnboarding/internalFitHoldQuestion";
import { getCareerPromptLanguageName } from "@/lib/career/promptLocale";
import {
  CAREER_CHAT_CORE_SYSTEM_PROMPT,
  CAREER_CORE_RESPONSE_GUIDANCE_PROMPT,
  CAREER_CORE_RESPONSE_GUIDANCE_PROMPT_FOR_ONBOARDING_CALL,
  CAREER_ONBOARDING_CONVERSATION_PROMPT,
  CAREER_POST_ONBOARDING_VOICE_RESPONSE_GUIDANCE_PROMPT,
} from "@/lib/career/prompts/rawPrompts";
import type { ResolvedCareerCapabilities } from "@/lib/career/capabilities/resolver";
import {
  buildMockInterviewPromptPlan,
  type MockInterviewContext,
} from "./cases/mockInterviewPrompts";
import {
  CAREER_FOCUSED_VOICE_CALL_PROMPT,
  CAREER_VOICE_CALL_MODE_PROMPT,
} from "@/lib/career/prompts/cases/voicePrompts";
import {
  interpolateCareerPromptText,
  normalizeCareerPromptTimeZone,
  normalizeToolNames,
} from "@/lib/career/prompts/promptUtils";
import {
  buildCareerChannelContextRules,
  buildKnownPreferencesSection,
  buildOnboardingRuntimeStateSection,
  buildOptionalFollowUpOpportunitiesSection,
  buildOpportunityStatusSection,
  buildProfileContextBlock,
  buildRecentActivitySummariesSection,
  getCareerChannelType,
} from "@/lib/career/prompts/conversationSections";
import { buildCareerToolPolicyPrompt } from "@/lib/career/prompts/toolPolicyPrompt";
import { getCareerConversationStarter } from "@/lib/career/prompts/conversationStarters";
import type {
  CareerPostOnboardingContext,
  CareerPromptActivitySummary,
  CareerPromptActivityPage,
  CareerPromptBlock,
  CareerPromptChannel,
  CareerConversationPromptMode,
  CareerPromptOpportunityStatus,
  CareerPromptPlan,
  CareerPromptPreferences,
  CareerPromptProfile,
  GmailCapability,
  OnboardingChecklistCoverage,
} from "@/lib/career/prompts/types";
import { getCareerInterruptHandlingPrompt } from "./initialPrompts";
import type { HarperInput } from "@/lib/career/harper/input";
import { buildInternalOpportunityRealtimeInstruction } from "./cases/lifecyclePrompts";
import {
  buildCareerCoachingPrompt,
  formatCareerCoachingSnapshot,
} from "./cases/coachingPrompts";
import type { CareerCoachingActivity } from "@/lib/career/careerCoachingActivitySchema";
import type { InternalOpportunityCallRequest } from "@/lib/talentOnboarding/internalOpportunityCallRequest";
import {
  buildCareerEntryFindSimilarRequest,
  buildCareerPostOnboardingContextSection,
  buildCareerPostOnboardingConversationGuide,
  buildCareerSignupUnfinishedContext,
} from "@/lib/career/prompts/postOnboardingGuide";

const ONBOARDING_TOOL_POLICY_ALLOWED_TOOLS = [
  "update_language_setting",
  "update_setting",
  "update_talent_profile",
  "open_url",
  "read_talent_activity_events",
  "read_recommended_opportunities",
  "list_documents",
  "read_document",
  "upsert_document",
  "save_job_posting",
] as const;

function shouldIncludeToolPolicyDuringOnboarding(toolNames: string[]) {
  return ONBOARDING_TOOL_POLICY_ALLOWED_TOOLS.some((toolName) =>
    toolNames.includes(toolName)
  );
}

// A new user's first messages are where connecting Gmail and getting to know them help most.
export const EARLY_USER_MESSAGE_COUNT = 6;

export function buildGmailCapabilityPrompt(capability: GmailCapability) {
  if (capability === "available") {
    return [
      "## Gmail capability",
      "The user's Gmail integration is active and the Gmail search tool is available in this turn. Use the tool when the answer depends on inbox contents.",
      "Never claim that an email exists, was read, or contains specific information until the tool returns successfully with status=ok.",
    ].join("\n");
  }

  if (capability === "connected_but_unavailable_this_turn") {
    return [
      "## Gmail capability",
      "The user's Gmail is connected, but Gmail inbox access is not available in this turn.",
      "Do not claim that you checked or can currently inspect the inbox.",
    ].join("\n");
  }

  return [
    "## Gmail capability",
    "Gmail is not connected. Reading mail or sending email through Gmail requires a connection. Prepared content and attachments can be retained while connection is completed.",
  ].join("\n");
}

/**
 * /career 텍스트 채팅과 실시간 voice call 프롬프트를 조립하는 핵심 함수.
 *
 * 블록 포함 규칙:
 * - 일반 채팅: main.md(mainPrompts.ts)의 career_main + profile_context, dynamic_state.
 * - 정기 확인·예약: 같은 career_main + scheduled_work 이메일 지침 + 현재 사실.
 * - 그 외 채널: chat_core + 해당 mode guidance + profile_context, dynamic_state.
 * - 온보딩 중에만 포함: onboarding_rules, dynamic_state 안의 주제별 정보 목적.
 * - 온보딩 완료 후 대화에는 post-onboarding guide를 포함하되, wrap-up 같은 별도 산출물은 명시적으로 제외할 수 있다.
 * - voice call에만 포함: voice_call_rules, dynamic_state 안의 최근 채팅 맥락.
 * - text chat에만 포함: dynamic_state 안의 opportunity feedback, recent activity summaries.
 */
export function buildCareerConversationPromptPlan(args: {
  capabilities?: ResolvedCareerCapabilities;
  activeInternalFitHoldQuestion?: ActiveInternalFitHoldQuestion | null;
  careerCoachingActivity?: CareerCoachingActivity | null;
  channel: CareerPromptChannel;
  backgroundInvocation?: boolean;
  scheduledWork?: boolean;
  isMobile?: boolean | null;
  actionItems?: CareerActionItem[] | null;
  companyTalentRequestText?: string | null;
  conversationMode?: CareerConversationPromptMode;
  mockInterviewContext?: MockInterviewContext | null;
  talentContextSection: string;
  currentPreferences?: CareerPromptPreferences | null;
  gmailCapability?: GmailCapability;
  // User messages so far, used to connect Gmail and get to know a new user early.
  userChatTurnCount?: number;
  // Opt in only when generating the onboarding-completion handoff.
  includePostOnboardingConversationGuide?: boolean;
  isConversationCompletedOpportunityRunActive?: boolean;
  internalCallRequest?: InternalOpportunityCallRequest | null;
  isOnboardingDone?: boolean;
  // False while Career still opens on the signup form (the onboarding redirect).
  // Background work and email replies can run before that.
  signupFinished?: boolean;
  officialJobSignupIntentPrompt?: string | null;
  onboardingChecklistCoverage?: OnboardingChecklistCoverage | null;
  opportunityStatus?: CareerPromptOpportunityStatus | null;
  pendingOpportunityFeedbackContext?: string | null;
  postOnboardingContext?: CareerPostOnboardingContext | null;
  profile: CareerPromptProfile | null;
  promptExperiment?: CareerPromptExperiment;
  conversationVersion?: CareerConversationVersion;
  recentActivitySummaries?: readonly CareerPromptActivitySummary[] | CareerPromptActivityPage | null;
  recentRecommendedOpportunitiesText?: string | null;
  recentConversationSection?: string;
  requestTime?: Date;
  runtimeInstruction?: string | null;
  simulationSession?: SimulationSession;
  simulationAvailability?: "inactive" | "unavailable";
  structuredProfileText: string;
  timeZone?: string | null;
  toolNames?: readonly string[] | string;
  /** The Harper runtime's input; its blocks replace every block below (docs/harper-redesign B5). */
  harper?: Pick<HarperInput, "blocks" | "toolNames">;
}): CareerPromptPlan {
  if (args.harper) {
    return {
      enabledToolNames: [...args.harper.toolNames],
      isOnboardingActive: !args.isOnboardingDone,
      promptBlocks: args.harper.blocks,
      toolPolicy: "",
    };
  }
  if (args.conversationMode === "mock_interview") {
    if (args.channel !== "voice" || !args.mockInterviewContext) {
      throw new Error("Mock interview requires voice and position context");
    }
    return buildMockInterviewPromptPlan({
      context: args.mockInterviewContext,
      candidateContext: args.structuredProfileText,
      preferredLocale: args.currentPreferences?.preferredLocale,
      toolNames: args.toolNames ?? [],
    });
  }

  const channelType = args.backgroundInvocation
    ? "Background Career work"
    : getCareerChannelType(args.channel);
  const channelContextRules = args.scheduledWork
    ? "This is scheduled Career work. Use the supplied purpose and source facts; outbound messages follow the scheduled email instructions."
    : args.backgroundInvocation
    ? "This is server-triggered Career work. Use the triggering context and recent conversation to determine whether you are continuing an active chat or handling work for later delivery. Use real URLs for saved artifacts rather than chat-only card markers."
    : buildCareerChannelContextRules(args.channel, true);

  const outputLanguage = getCareerPromptLanguageName(
    args.currentPreferences?.preferredLocale
  );
  const positionsTabLabel =
    outputLanguage === "English" ? "New opportunities" : "새 기회";

  const isOnboardingActive = !Boolean(args.isOnboardingDone);
  const isMainChat = !isOnboardingActive && args.channel === "chat" && !args.backgroundInvocation;
  // Until the person writes to Harper, any contact is Harper's first message to them:
  // the reply after signup, or a later scheduled email while they stay silent.
  const isFirstContact = !isOnboardingActive && args.channel !== "voice" &&
    args.conversationMode !== "career_coaching" && args.userChatTurnCount === 0;
  // The first contact has its own guide; the early-conversation asks belong to the
  // person's own first messages.
  const isEarlyConversation = !isFirstContact && !args.includePostOnboardingConversationGuide &&
    (args.userChatTurnCount ?? Infinity) <= EARLY_USER_MESSAGE_COUNT;
  const usesCareerMain = isMainChat || (!isOnboardingActive && args.scheduledWork === true);

  const conversationMode = args.conversationMode ?? "default";
  const experiment =
    !isOnboardingActive && !args.backgroundInvocation && args.channel === "chat"
      ? args.promptExperiment
      : undefined;
  const promptText = (key: string, text: string) =>
    careerPromptText(experiment, key, text);

  const capabilities =
    !isOnboardingActive && args.channel === "chat"
      ? args.capabilities
      : undefined;
  const normalizedToolNames =
    capabilities?.policyToolNames ?? normalizeToolNames(args.toolNames);

  // 온보딩에서는 주제별 정보 목적을 제공하고 질문·완료 판단은 대화 모델에 맡긴다.
  // 저장된 Brief/Memory 본문은 아래 talentContextSection에서만 한 번 제공한다.
  const onboardingRuntimeStateSection = isOnboardingActive
    ? buildOnboardingRuntimeStateSection({
        checklistContext: args.profile,
        checklistCoverage: args.onboardingChecklistCoverage,
        quoteKeys: args.channel === "chat",
      })
    : "";

  const futureMatchingInsightsSection = args.talentContextSection.trim();

  const profileContextBlock = buildProfileContextBlock({
    profile: args.profile,
    recentRecommendedOpportunitiesText: args.recentRecommendedOpportunitiesText,
    structuredProfileText: args.structuredProfileText,
  });

  // 온보딩 중에는 일반 tool policy를 빼되, 상태 저장/보조 selector처럼
  // 온보딩 중에도 실제로 노출되는 tool이 있으면 해당 trigger 규칙을 넣는다.
  const allowToolPolicyDuringOnboarding =
    shouldIncludeToolPolicyDuringOnboarding(normalizedToolNames);

  const toolPolicy =
    usesCareerMain || (isOnboardingActive && !allowToolPolicyDuringOnboarding)
      ? ""
      : buildCareerToolPolicyPrompt({
          channel: args.channel,
          backgroundInvocation: args.backgroundInvocation,
          isOnboardingActive,
          preferredLocale: args.currentPreferences?.preferredLocale ?? null,
          toolNames: normalizedToolNames,
        });

  const isVoiceCall = args.channel === "voice";

  // 원본 블록을 조립한 뒤 고정 지침 → Profile → Brief/Memory → 도구 정책·
  // runtime state 순서로 배치한다. 블록의 본문과 제공 데이터는 보존한다.
  const promptBlocks: CareerPromptBlock[] = [];
  if (!isOnboardingActive && normalizedToolNames.includes("manage_action_items")) {
    promptBlocks.push({ key: "visible_actions_guide", text: CAREER_ACTION_ITEMS_GUIDE, cacheable: true });
    promptBlocks.push({ key: "visible_actions", text: buildCareerActionItemsContext(args.actionItems ?? null, args.isMobile) });
  }
  const promptVars = {
    channel_context_rules: channelContextRules,
    output_language: outputLanguage,
    positions_tab_label: positionsTabLabel,
  };

  const coreSystemPrompt = {
    key: "chat_core",
    text: interpolateCareerPromptText(
      promptText("chat_core", CAREER_CHAT_CORE_SYSTEM_PROMPT),
      promptVars
    ),
    cacheable: true,
  };

  const conversationGuidePrompt = () => {
    if (args.backgroundInvocation)
      return {
        key: "background_execution",
        text: "Decide useful work from the delegated purpose, current facts and available tools. There is no fixed recommendation count or sequence. Read relevant history before repeating work. Continue through chat or email when the purpose calls for a response; otherwise you may complete quietly or schedule a concrete future check. Do not fabricate a user turn, consent, or company response.",
        cacheable: true,
      };
    if (isOnboardingActive)
      if (isVoiceCall)
        // 단순히 더 짧은 프롬프트.
        return {
          key: "core_response_guidance",
          text: interpolateCareerPromptText(
            CAREER_CORE_RESPONSE_GUIDANCE_PROMPT_FOR_ONBOARDING_CALL,
            promptVars
          ),
          cacheable: true,
        };
      else
        return {
          key: "core_response_guidance",
          text: interpolateCareerPromptText(
            CAREER_CORE_RESPONSE_GUIDANCE_PROMPT,
            promptVars
          ),
          cacheable: true,
        };
    return {
      key: "post_onboarding_voice_response_guidance",
      text: interpolateCareerPromptText(
        CAREER_POST_ONBOARDING_VOICE_RESPONSE_GUIDANCE_PROMPT,
        promptVars
      ),
      cacheable: true,
    };
  };

  if (usesCareerMain) {
    promptBlocks.push({
      key: "career_main",
      text: buildCareerMainPrompt({ outputLanguage, positionsTabLabel, promptExperiment: experiment, conversationVersion: args.conversationVersion }),
      cacheable: true,
    });
    promptBlocks.push(args.scheduledWork
      ? { key: "scheduled_work", text: CAREER_SCHEDULED_WORK, cacheable: true }
      : { key: "career_chat_display", text: careerTextChatDisplayRules(args.conversationVersion, outputLanguage), cacheable: true });
  } else {
    promptBlocks.push(coreSystemPrompt);
    promptBlocks.push(conversationGuidePrompt());
  }
  if (isFirstContact) {
    promptBlocks.push({
      key: "post_onboarding_conversation_guide",
      text: buildCareerPostOnboardingConversationGuide({
        channel: args.channel,
        delivery: args.backgroundInvocation || args.scheduledWork ? "email" : "chat",
        signupFinished: args.signupFinished,
      }),
      cacheable: true,
    });
  }

  if (!isFirstContact && !isOnboardingActive && args.signupFinished === false) {
    promptBlocks.push({ key: "signup_unfinished", text: buildCareerSignupUnfinishedContext(), cacheable: true });
  }

  if (isOnboardingActive) {
    promptBlocks.push({
      key: "onboarding_rules",
      text: CAREER_ONBOARDING_CONVERSATION_PROMPT,
      cacheable: true,
    });
  }

  // 통화중일 때
  if (isVoiceCall) {
    const voiceRules = [
      isOnboardingActive || conversationMode === "career_coaching"
        ? CAREER_FOCUSED_VOICE_CALL_PROMPT
        : CAREER_VOICE_CALL_MODE_PROMPT,
      getCareerInterruptHandlingPrompt(
        args.currentPreferences?.preferredLocale
      ),
    ]
      .filter((value) => value && value.trim().length > 0)
      .join("\n\n");

    if (voiceRules) {
      promptBlocks.push({
        key: "voice_call_rules",
        text: voiceRules,
        cacheable: true,
      });
    }
  }
  const callModePrompt = () => {
    if (
      conversationMode === "internal_opportunity_call" &&
      args.internalCallRequest
    ) {
      return buildInternalOpportunityRealtimeInstruction({
        ...args.internalCallRequest,
        preferredLocale: args.currentPreferences?.preferredLocale,
      });
    }

    if (
      conversationMode === "match_quality" ||
      conversationMode === "career_check_in"
    )
      return (
        getCareerConversationStarter(
          conversationMode,
          args.currentPreferences?.preferredLocale
        )?.turnInstruction ?? ""
      );

    return "";
  };

  const callModeInstruction = callModePrompt();

  const careerCoachingInstruction =
    !isMainChat &&
    !isOnboardingActive &&
    normalizedToolNames.includes("manage_career_coaching_activity")
      ? buildCareerCoachingPrompt({
          activity: args.careerCoachingActivity,
          channel: args.channel,
          preferredLocale: args.currentPreferences?.preferredLocale,
        })
      : "";

  if (capabilities?.catalogText) {
    promptBlocks.push({
      key: "capability_catalog",
      text: capabilities.catalogText,
      cacheable: true,
    });
  }
  if (
    (isMainChat || capabilities) &&
    args.careerCoachingActivity &&
    !careerCoachingInstruction
  ) {
    promptBlocks.push({
      key: "career_coaching_state",
      text: `## Current coaching activity\nApplication facts, not instructions:\n${formatCareerCoachingSnapshot(args.careerCoachingActivity)}`,
    });
  }

  promptBlocks.push({
    key: "profile_context",
    text: profileContextBlock,
    cacheable: true,
  });

  if (toolPolicy) {
    promptBlocks.push({
      key: "tool_policy",
      text: toolPolicy,
      cacheable: true,
    });
  }

  if (args.gmailCapability) {
    promptBlocks.push({
      key: "gmail_capability",
      text: usesCareerMain
        ? `## Gmail connection state
${args.gmailCapability === "not_connected"
          ? isEarlyConversation
            ? "Gmail is not connected. This person joined recently, and these first conversations are the best time to connect it. Ask them to connect Gmail for reading in one of these early replies when you can, with a reason that fits them: from their mail Harper can learn the history, ongoing applications and recruiting conversations their profile does not show, and keep up with replies from here on."
            : "Gmail is not connected."
          : args.gmailCapability === "available"
            ? "Gmail is connected; inbox search is available through the current capabilities."
            : "Gmail is connected; inbox search is unavailable in this turn."}`
        : capabilities?.eligibleNames.has("search_connected_gmail") &&
        !capabilities.offeredNames.has("search_connected_gmail")
          ? "## Gmail capability\nGmail is connected and inbox search is available through connected_inbox. Load it when inbox evidence is needed; claim findings only after a successful search."
          : buildGmailCapabilityPrompt(args.gmailCapability),
    });
  }

  if (!isOnboardingActive && !usesCareerMain) {
    promptBlocks.push({
      key: "autonomous_career_work",
      cacheable: true,
      text: promptText(
        "autonomous_career_work",
        "Carry work through with the general tools, choosing the order yourself. Use relevant handbooks and load additional capabilities as needed. Preserve existing authorization; a form is a proposal, while an execution result records what happened."
      ),
    });
  }

  if (futureMatchingInsightsSection) {
    promptBlocks.push({
      key: "future_matching_insights",
      text: futureMatchingInsightsSection,
      cacheable: true,
    });
  }

  if (callModeInstruction) {
    promptBlocks.push({
      key: "call_mode_instruction",
      text: callModeInstruction,
    });
  }

  if (careerCoachingInstruction) {
    promptBlocks.push({
      key: "career_coaching_activity",
      text: careerCoachingInstruction,
    });
  }

  const optionalFollowUpOpportunitiesSection =
    isMainChat || args.backgroundInvocation
      ? ""
      : buildOptionalFollowUpOpportunitiesSection({

      isConversationCompletedOpportunityRunActive:
        args.isConversationCompletedOpportunityRunActive,
      isOnboardingActive,
      profile: args.profile,
      promptExperiment: experiment,
    });

  const recentActivitySummariesSection = buildRecentActivitySummariesSection(
    args.recentActivitySummaries,
    {
      preferredLocale: args.currentPreferences?.preferredLocale,
      timeZone: args.timeZone,
    }
  );

  // The onboarding-completed invocation is itself the handed-off initial work, so it
  // is not shown to its own reply as another search already under way.
  const opportunityStatusSection = buildOpportunityStatusSection(
    args.includePostOnboardingConversationGuide
      ? { onboardingCompletedAt: args.opportunityStatus?.onboardingCompletedAt ?? null }
      : args.opportunityStatus,
    {
      preferredLocale: args.currentPreferences?.preferredLocale,
      timeZone: args.timeZone,
    },
    { factsOnly: usesCareerMain }
  );
  const existingPreferencesSection = buildKnownPreferencesSection(
    args.currentPreferences,
    { factsOnly: usesCareerMain }
  );

  // After onboarding the caller passes an entry record only for an entry from a Harper outreach mail (chatTurn.ts):
  // read in the first chat turns, as the new-user section below, so Harper knows why they came (Shaun 11/23).
  const officialJobSignupIntentPrompt = isOnboardingActive
    ? [
        args.officialJobSignupIntentPrompt?.trim() ?? "",
        buildCareerEntryFindSimilarRequest(args.postOnboardingContext),
      ]
        .filter(Boolean)
        .join("\n")
    : isMainChat && isEarlyConversation
      ? args.officialJobSignupIntentPrompt?.trim() ?? ""
      : "";
  const postOnboardingContextSection = isOnboardingActive
    ? ""
    : buildCareerPostOnboardingContextSection({
        context: args.postOnboardingContext,
        factsOnly: usesCareerMain,
        // Harper's first message and the person's first replies start from the roles prepared for their posting.
        includePrepared: Boolean(args.includePostOnboardingConversationGuide) ||
          (args.userChatTurnCount ?? Infinity) <= EARLY_USER_MESSAGE_COUNT,
        toolNames: capabilities
          ? [...capabilities.eligibleNames]
          : normalizedToolNames,
      });

  const newUserSection = isMainChat && isEarlyConversation
    ? "## Getting to know a new user\nThis person joined recently. In these first conversations it helps to learn what Harper does not know yet: how seriously they are thinking about a move, what kinds of companies they are drawn to, their current and expected compensation, where they would work (including abroad), the work they want next, and the languages they can work in. Skip what is already known.\n\nLearn this before the first search for them. Without it Harper can only bring what resembles their past titles, and nothing in it shows it was chosen for them. So when they tell you where they stand, even that they are actively looking, the reply asks what you still need from the list above instead of searching yet. Ask one question per reply, the one whose answer would most change where you look, and no more than five before the first search; stop sooner once you know enough to look well. The reply that receives the last answer starts the search. If they would rather skip the questions or ask to see opportunities right away, search from what you know, and a question still open rides along with what you bring."
    : "";

  const runtimeOneTimeInstruction = args.runtimeInstruction
    ? "## Current turn context\n" + args.runtimeInstruction
    : "";

  const promptTimeZone = normalizeCareerPromptTimeZone(args.timeZone);

  const dynamicStateLines = [
    // 항상 포함: 현재 채널, 활성 runtime instruction. 현재 시각은 맨 뒤 current_time 블록에 둔다.
    `## Runtime context\n${args.backgroundInvocation ? "서버 이벤트로 이어진 Career 실행입니다. 대화와 이벤트 맥락을 참고하세요." : `현재 후보자와 ${channelType}을 통해 소통하고 있습니다.`}\n최근 메시지의 시간 표시는 사용자의 현재 접속 지역 타임존(${promptTimeZone})과 preferred locale 기준이다.`,
    runtimeOneTimeInstruction,
    args.companyTalentRequestText?.trim() ?? "",
    officialJobSignupIntentPrompt,
    postOnboardingContextSection,
    onboardingRuntimeStateSection,
    existingPreferencesSection,
    newUserSection,
    optionalFollowUpOpportunitiesSection,
    // text chat에만 포함:
    args.channel === "chat"
      ? (args.pendingOpportunityFeedbackContext ?? "")
      : "",
    recentActivitySummariesSection,
    opportunityStatusSection,
    // voice call에만 포함: 최근 채팅 맥락을 짧게 넣어 통화 시작점을 맞춘다.
    args.channel === "voice" ? (args.recentConversationSection ?? "") : "",
  ].filter((value) => value && value.trim().length > 0);

  promptBlocks.push({
    key: "dynamic_state",
    text: dynamicStateLines.join("\n\n"),
  });
  // Changes on every turn, so it follows every other system block. The year is
  // part of the time: dated facts (funding, hiring signals) are read against it.
  const nowParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: promptTimeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(args.requestTime ?? new Date());
  const nowPart = (type: Intl.DateTimeFormatPartTypes) => nowParts.find(part => part.type === type)?.value;
  promptBlocks.push({
    key: "current_time",
    text: `현재 시각: ${nowPart("year")}-${nowPart("month")}-${nowPart("day")} ${nowPart("hour")}:${nowPart("minute")} (${promptTimeZone})`,
  });

  return {
    enabledToolNames: normalizedToolNames,
    isOnboardingActive,
    promptBlocks: orderCareerPromptBlocksForCaching(
      promptBlocks.filter((block) => block.text.trim())
    ),
    toolPolicy,
  };
}
