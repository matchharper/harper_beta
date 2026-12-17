import type { InternalCallChatSubmission } from "@/lib/career/internalCallAnswers";
import type { SimulationCardRequest } from "@/lib/career/simulation/session";
import type { User } from "@supabase/supabase-js";
import React, { createContext, useContext, useMemo, useRef, useState } from "react";
import { BrowserSessionProvider } from "./BrowserSessionDock";
import { CareerComposerReplyContext } from "./CareerComposerReplyContext";
import type {
  CallLiveTranscriptPlacement,
  CallTranscriptEntry,
  CareerCallStartRequest,
  CareerComposerReplyTarget,
  CareerMockInterviewCallDisplay,
  CareerInputMode,
  CareerHistoryOpportunity,
  CareerHistoryOpportunityFeedback,
  CareerInterviewProgress,
  CareerMessage,
  CareerOpportunityRun,
  CareerOpportunitySavedStage,
  CareerRecommendationSearchStatus,
  CareerStage,
} from "./types";
import type { TalentOnboardingInterestOptionId } from "@/lib/talentOnboarding/onboarding";
import type {
  CareerConversationStarterId,
  CareerConversationStarterMode,
} from "@/lib/career/prompts/conversationStarters";
import type { TalentUserChatMessageType } from "@/lib/talentOnboarding/onboarding";
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import type { CareerMessageReplyTo } from "@/lib/career/chatMessageContext";
import type {
  CareerPendingAction,
  CareerPendingActionReference,
} from "@/lib/career/pendingActions";
import type { CareerCoachingActivity } from "@/lib/career/careerCoachingActivitySchema";
import type { CareerCoachingActivityUiAction } from "@/components/career/chat/CareerCoachingActivityCard";
import type { CareerTasksSnapshot } from "@/lib/career/taskItems";

export type CareerChatPanelContextValue = {
  user: User | null;
  conversationId: string | null;
  stage: CareerStage;
  messages: CareerMessage[];
  scrollRef: React.RefObject<HTMLDivElement | null>;
  hasOlderMessages: boolean;
  loadingOlderMessages: boolean;

  authLoading: boolean;
  authPending: boolean;
  authError: string;
  authInfo: string;

  sessionPending: boolean;
  sessionError: string;
  isOnboardingDone: boolean;

  resumeFile: File | null;
  profileLinks: string[];
  profilePending: boolean;
  profileError: string;

  chatError: string;
  assistantTyping: boolean;
  toolStatusMessage: string;
  activeThinkingLogs: string[];
  activeRecommendationSearchStatus: CareerRecommendationSearchStatus | null;
  onCancelActiveRecommendationSearch?: () => void;
  onCancelChat?: () => void;
  canStopChat?: boolean;
  stopPending?: boolean;
  initialChatDraft?: string;
  initialChatDraftKey?: string;
  initialChatOpportunityMention?: CareerOpportunityMention;
  initialChatDraftReplace?: boolean;
  onboardingWrapupPending: boolean;
  thinkingLogsByMessageId: Record<string, string[]>;
  chatPending: boolean;
  chatAdmissionPending?: boolean;
  sessionReengagementPending: boolean;
  sessionReengagementThinkingLogs: string[];
  sessionReengagementRecommendationStatus: CareerRecommendationSearchStatus | null;
  sessionReengagementActionMessageId?: string | null;
  opportunityRun: CareerOpportunityRun | null;
  unlinkedOpportunityRuns?: CareerOpportunityRun[];
  opportunitySearchLocked: boolean;
  historyUpdatingOpportunityIds: string[];
  emailOnboardingToken?: string;
  onboardingBeginPending: boolean;
  callStartPending?: boolean;
  callWrapUpPending?: boolean;
  pendingActionsOverride?: CareerPendingAction[];
  tasksOverride?: CareerTasksSnapshot;
  onboardingPausePending: boolean;

  onGoogleLogin: () => void | Promise<void>;
  onEmailAuth: (args: {
    mode: "signin" | "signup";
    email: string;
    password: string;
  }) => boolean | Promise<boolean>;

  onResumeFileChange: (file: File | null) => void;
  onProfileLinkChange: (index: number, value: string) => void;
  onRemoveProfileLink: (index: number) => void;
  onAddProfileLink: () => void;
  onProfileSubmit: () => void | Promise<void>;

  onSendChatMessage: (args: {
    formResponseMessageId?: number;
    internalCallAnswerSubmission?: InternalCallChatSubmission;
    applicationPreparationContinuation?: {sessionMessageId:number; continuationId:string};
    applicationInputSubmission?: {batchId:string; sessionMessageId:number; expectedRevision:number};
    files?: File[];
    channel?: "chat" | "voice";
    conversationStarterId?: CareerConversationStarterId;
    text: string;
    link?: string;
    messageType?: TalentUserChatMessageType;
    opportunityMentions?: CareerOpportunityMention[];
    /** Sent by the Apply with Harper button of the mentioned opportunity. */
    applyRequest?: boolean;
    /** 시작하기 on a 둘러보기 card: the card, where it was pressed and the title on screen. */
    exploreCard?: { id: string; surface: "home" | "all"; title: string };
    viewedRoleId?: string;
    viewedFormId?: number;
    /** The document page open when the message was sent. */
    viewedDocumentId?: string;
    /** Written about their criteria, from 수정 on 원하는 조건. */
    aboutBrief?: boolean;
    /** The earlier message this one is sent as a reply to. */
    replyTo?: CareerMessageReplyTo;
    selectedMatchingId?: string;
    pendingAction?: CareerPendingActionReference;
    actionItem?: { id: string; revision: number };
    onSuccess?: () => void;
    onError?: () => void;
  }) => void | Promise<void>;
  /** Sets or replaces the person's emoji on a saved message; null removes it. */
  onReactToMessage?: (messageId: string | number, emoji: string | null) => void | Promise<void>;
  onPrepareChatDraft?: (args: {
    opportunityMention: CareerOpportunityMention;
    text: string;
  }) => void;
  onShowSameCompanyRoles?: (
    item: CareerHistoryOpportunity,
    onOpenChat?: () => void
  ) => void;
  onStartConversationStarter?: (args: {
    mode: CareerConversationStarterMode;
    starterId: CareerConversationStarterId;
  }) => boolean | Promise<boolean>;
  onSimulationAction?: (action:SimulationCardRequest,text:string)=>void|Promise<void>;
  onUpdateCareerCoachingActivity?: (args: {
    action: CareerCoachingActivityUiAction;
    activity: CareerCoachingActivity;
  }) => boolean | Promise<boolean>;
  onRunSessionReengagement?: () => boolean | Promise<boolean>;
  onUpdateHistoryOpportunityFeedback: (
    opportunityId: string,
    feedback: CareerHistoryOpportunityFeedback | null,
    options?: {
      feedbackReason?: string | null;
      fallbackOpportunity?: CareerHistoryOpportunity;
      beforeCommit?: () => Promise<boolean>;
      interactionSource?: "position_tab";
      promptImmediately?: boolean;
      savedStage?: CareerOpportunitySavedStage | null;
    }
  ) => boolean | void | Promise<boolean | void>;
  onDeleteMessage?: (messageId: string | number) => boolean | Promise<boolean>;
  onLoadOlderMessages: () => void | Promise<void>;
  onRegenerateOnboardingWrapup?: () => void | Promise<void>;
  forceCompletePending?: boolean;
  interviewProgress: CareerInterviewProgress;
  onForceCompleteOnboarding?: () => boolean | Promise<boolean>;

  showVoiceStartPrompt: boolean;
  onUseChatOnly: () => void;
  onPauseOnboarding: () => void | Promise<void>;
  onSubmitOnboardingInterest: (
    selectedOptions: TalentOnboardingInterestOptionId[]
  ) => boolean | Promise<boolean>;
  onContinueOnboardingConversation: () => void | Promise<void>;
  inputMode: CareerInputMode;
  voiceTranscript: string;
  voiceMuted: boolean;
  onToggleVoiceMute: () => void;

  // Call mode (optional — not provided by preview.tsx)
  onStartCallMode?: (
    args?: CareerCallStartRequest
  ) => boolean | Promise<boolean>;
  onOpenHistoryOpportunity?: (roleId: string) => void;
  onEndCallMode?: (options?: { forceCompleteOnboarding?: boolean }) => void;
  callTranscriptEntries?: CallTranscriptEntry[];
  liveUserTranscriptPlacement?: CallLiveTranscriptPlacement;
  callConnectionStatus?: "connected" | "reconnecting" | "disconnected";
  isAssistantSpeaking?: boolean;
  isVoiceToolExecuting?: boolean;
  voiceActiveToolNames?: string[];
  idleWarningVisible?: boolean;
  onAcknowledgeIdleWarning?: () => void;
};

export type CareerCallContextValue = Pick<
  CareerChatPanelContextValue,
  | "callConnectionStatus"
  | "callTranscriptEntries"
  | "isAssistantSpeaking"
  | "isVoiceToolExecuting"
  | "voiceActiveToolNames"
  | "idleWarningVisible"
  | "onAcknowledgeIdleWarning"
  | "liveUserTranscriptPlacement"
  | "onEndCallMode"
  | "onToggleVoiceMute"
  | "voiceMuted"
  | "voiceTranscript"
> & {
  mockInterviewDisplay?: CareerMockInterviewCallDisplay | null;
};

export type CareerChatPanelCoreContextValue = Omit<
  CareerChatPanelContextValue,
  keyof CareerCallContextValue
>;

const CareerChatPanelContext =
  createContext<CareerChatPanelCoreContextValue | null>(null);
const CareerCallContext = createContext<CareerCallContextValue | null>(null);

type CareerChatActivityContextValue = Pick<
  CareerChatPanelCoreContextValue,
  | "inputMode"
  | "chatPending"
  | "chatAdmissionPending"
  | "assistantTyping"
  | "canStopChat"
  | "sessionPending"
  | "onboardingWrapupPending"
  | "callWrapUpPending"
  | "pendingActionsOverride"
  | "tasksOverride"
  | "forceCompletePending"
  | "interviewProgress"
  | "onForceCompleteOnboarding"
>;

const CareerChatActivityContext =
  createContext<CareerChatActivityContextValue | null>(null);

/**
 * The conversation on screen, alone. The whole chat context changes with every streamed word (it holds the
 * messages), so a part that needs only the conversation (the rail, the chat header, Harper's panel) reads this one.
 */
const CareerConversationIdContext = createContext<string | null>(null);

/**
 * The chat context as it is now, read when something is pressed rather than subscribed to: a list that only sends
 * to the chat from its buttons (추천, 진행 상황) does not re-render with every streamed word.
 */
/** Who is chatting and where onboarding stands: what decides whether a list can send to the chat at all. */
type CareerChatSessionContextValue = Pick<
  CareerChatPanelCoreContextValue,
  "user" | "stage" | "isOnboardingDone" | "profilePending" | "sessionPending"
>;
const CareerChatSessionContext = createContext<CareerChatSessionContextValue | null>(null);

/** What a list or a page does with the chat from its buttons. See useCareerChatActions. */
type CareerChatActionName =
  | "onSendChatMessage"
  | "onPrepareChatDraft"
  | "onShowSameCompanyRoles"
  | "onStartCallMode"
  | "onOpenHistoryOpportunity";
type CareerChatActions = Pick<CareerChatPanelCoreContextValue, CareerChatActionName>;
const CareerChatActionsContext = createContext<CareerChatActions | null>(null);

function forwardChatAction<K extends CareerChatActionName>(
  latest: { current: CareerChatPanelCoreContextValue | null },
  key: K
) {
  return ((...args: unknown[]) => {
    const action = latest.current?.[key] as ((...values: unknown[]) => unknown) | undefined;
    return action?.(...args);
  }) as NonNullable<CareerChatActions[K]>;
}

const CareerChatPanelLatestContext = createContext<{ current: CareerChatPanelCoreContextValue | null }>({
  current: null,
});

type CareerChatPanelProviderProps =
  | {
      callValue: CareerCallContextValue;
      children: React.ReactNode;
      value: CareerChatPanelCoreContextValue;
    }
  | {
      callValue?: never;
      children: React.ReactNode;
      value: CareerChatPanelContextValue;
    };

export const CareerChatPanelProvider = ({
  callValue,
  value,
  children,
}: CareerChatPanelProviderProps) => {
  const userId = value.user?.id ?? null;
  const [scope, setScope] = useState({
    userId,
    conversationId: value.conversationId,
    key: 0,
  });
  const [replyTarget, setReplyTarget] = useState<CareerComposerReplyTarget | null>(null);
  // Resolving the initial ID must not remount the composer and erase its draft.
  // Keep the reset boundary for account changes and actual conversation switches.
  if (
    scope.userId !== userId ||
    (scope.conversationId && value.conversationId &&
      scope.conversationId !== value.conversationId)
  ) {
    setScope({ userId, conversationId: value.conversationId, key: scope.key + 1 });
    // A reply target names a message or opportunity of the conversation that was on screen.
    setReplyTarget(null);
  } else if (!scope.conversationId && value.conversationId) {
    setScope({ ...scope, conversationId: value.conversationId });
  }
  const compatibilityValue = value as CareerChatPanelContextValue;
  const resolvedCallValue = callValue ?? compatibilityValue;
  const {
    inputMode,
    chatPending,
    chatAdmissionPending,
    assistantTyping,
    canStopChat,
    sessionPending,
    onboardingWrapupPending,
    callWrapUpPending,
    pendingActionsOverride,
    tasksOverride,
    forceCompletePending,
    interviewProgress,
    onForceCompleteOnboarding,
  } = value;
  const activityValue = useMemo(
    () => ({
      inputMode,
      chatPending,
      chatAdmissionPending,
      assistantTyping,
      canStopChat,
      sessionPending,
      onboardingWrapupPending,
      callWrapUpPending,
      pendingActionsOverride,
      tasksOverride,
      forceCompletePending,
      interviewProgress,
      onForceCompleteOnboarding,
    }),
    [
      inputMode,
      chatPending,
      chatAdmissionPending,
      assistantTyping,
      canStopChat,
      sessionPending,
      onboardingWrapupPending,
      callWrapUpPending,
      pendingActionsOverride,
      tasksOverride,
      forceCompletePending,
      interviewProgress,
      onForceCompleteOnboarding,
    ]
  );

  const replyValue = useMemo(() => ({ replyTarget, setReplyTarget }), [replyTarget]);
  const latest = useRef<CareerChatPanelCoreContextValue | null>(value);
  latest.current = value;
  const { user, stage, isOnboardingDone, profilePending } = value;
  // Each action is a function that never changes and calls the chat's current one; an optional one is there exactly
  // while the chat has it, so a button that needs it is enabled and disabled as before.
  const hasDraft = Boolean(value.onPrepareChatDraft);
  const hasSameCompany = Boolean(value.onShowSameCompanyRoles);
  const hasCall = Boolean(value.onStartCallMode);
  const hasOpenRole = Boolean(value.onOpenHistoryOpportunity);
  const actionsValue = useMemo<CareerChatActions>(
    () => ({
      onSendChatMessage: forwardChatAction(latest, "onSendChatMessage"),
      onPrepareChatDraft: hasDraft ? forwardChatAction(latest, "onPrepareChatDraft") : undefined,
      onShowSameCompanyRoles: hasSameCompany ? forwardChatAction(latest, "onShowSameCompanyRoles") : undefined,
      onStartCallMode: hasCall ? forwardChatAction(latest, "onStartCallMode") : undefined,
      onOpenHistoryOpportunity: hasOpenRole ? forwardChatAction(latest, "onOpenHistoryOpportunity") : undefined,
    }),
    [hasDraft, hasSameCompany, hasCall, hasOpenRole]
  );
  const sessionValue = useMemo(
    () => ({ user, stage, isOnboardingDone, profilePending, sessionPending }),
    [user, stage, isOnboardingDone, profilePending, sessionPending]
  );

  return (
    <CareerChatPanelContext.Provider value={value}>
      <CareerConversationIdContext.Provider value={value.conversationId ?? null}>
      <CareerChatPanelLatestContext.Provider value={latest}>
      <CareerChatSessionContext.Provider value={sessionValue}>
      <CareerChatActionsContext.Provider value={actionsValue}>
      <CareerChatActivityContext.Provider value={activityValue}>
        <CareerCallContext.Provider value={resolvedCallValue}>
          <CareerComposerReplyContext.Provider value={replyValue}>
            <BrowserSessionProvider
              key={scope.key}
              conversationId={value.conversationId}
              enabled={Boolean(value.user)}
              messages={value.messages}
            >
              {children}
            </BrowserSessionProvider>
          </CareerComposerReplyContext.Provider>
        </CareerCallContext.Provider>
      </CareerChatActivityContext.Provider>
      </CareerChatActionsContext.Provider>
      </CareerChatSessionContext.Provider>
      </CareerChatPanelLatestContext.Provider>
      </CareerConversationIdContext.Provider>
    </CareerChatPanelContext.Provider>
  );
};

export const useOptionalCareerChatPanelContext = () => useContext(CareerChatPanelContext);

/** The conversation on screen; null outside a chat or before it has one. */
export const useCareerConversationId = () => useContext(CareerConversationIdContext);

/**
 * What a list or a page does with the chat from its buttons (send, put a draft in, open a role, start a call), as
 * functions that never change. Reading these instead of the whole chat context keeps a list from re-rendering with
 * every streamed word. Null outside a chat.
 */
export const useOptionalCareerChatActions = () => useContext(CareerChatActionsContext);

export const useCareerChatActions = () => {
  const context = useContext(CareerChatActionsContext);
  if (!context) {
    throw new Error("useCareerChatActions must be used inside CareerChatPanelProvider");
  }
  return context;
};

/** Who is chatting and where onboarding stands; null outside a chat. */
export const useOptionalCareerChatSession = () => useContext(CareerChatSessionContext);

/** The chat context as it is when read (`.current`), without re-rendering when it changes; null outside a chat. */
export const useCareerChatPanelLatest = () => useContext(CareerChatPanelLatestContext);

/** What the chat is doing (sending, writing, can be stopped); null outside a chat. */
export const useOptionalCareerChatActivityContext = () => useContext(CareerChatActivityContext);

export const useCareerChatActivityContext = () => {
  const context = useContext(CareerChatActivityContext);
  if (!context) {
    throw new Error(
      "useCareerChatActivityContext must be used inside CareerChatPanelProvider"
    );
  }
  return context;
};

export const useCareerChatPanelContext = () => {
  const context = useContext(CareerChatPanelContext);
  if (!context) {
    throw new Error(
      "useCareerChatPanelContext must be used inside CareerChatPanelProvider"
    );
  }
  return context;
};

export const useCareerCallContext = () => {
  const context = useContext(CareerCallContext);
  if (!context) {
    throw new Error(
      "useCareerCallContext must be used inside CareerChatPanelProvider"
    );
  }
  return context;
};
