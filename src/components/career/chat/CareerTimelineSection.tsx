import { createCareerTurnProjection, projectCareerInputDelivery } from "@/hooks/career/careerTurnProjection";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";
import { ApplicationQuestionHistoryRow } from "./ApplicationQuestionHistoryRow";
import { ApplicationReviewEntry } from "./ApplicationReviewPanel";
import { orderApplicationMessages } from "@/lib/career/simulation/presentation";
import { useApplicationHistory } from "./ApplicationPreparationContext";
import { choiceRepliesByMessageId, latestChoiceMessageIndex } from "@/lib/career/latestChoiceMessage";
import { ApplicationSimulationCard } from "./elements/ApplicationSimulationCard";
import { ApplicationStartCard } from "./ApplicationStartCard";
import { SimulationNextActionCard } from "./SimulationNextActionCard";
import type { SimulationCardRequest } from "@/lib/career/simulation/session";
import { ChevronDown, Loader2, Plus, Upload, X } from "lucide-react";
import {
  FormEvent,
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getCareerLinkLabels } from "@/components/career/constants";
import { useCareerChatPanelContext } from "@/components/career/CareerChatPanelContext";
import {
  ChatDateDivider,
  getChatMessageDateKey,
} from "@/components/chat/ChatTimeline";
import {
  type CareerCallStartRequest,
  type CareerMessage,
  type CareerHistoryOpportunity,
  type CareerRecommendationSearchStatus,
} from "@/components/career/types";
import type {
  CareerConversationStarterId,
  CareerConversationStarterMode,
} from "@/lib/career/prompts/conversationStarters";
import {
  RECOMMEND_JOB_POSTINGS_CHAT_PREAMBLES,
  splitRecommendJobPostingStatusLogs,
} from "@/lib/talentOnboarding/recommendJobPostingStatus";
import {
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NOTICE,
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP,
  TALENT_MESSAGE_TYPE_ONBOARDING_PAUSE_CLOSE,
  TALENT_ONBOARDING_INTEREST_OPTIONS,
  type TalentOnboardingInterestOptionId,
} from "@/lib/talentOnboarding/onboarding";
import {
  shouldShowContinueConversationAction,
  shouldShowOnboardingInterestSelector,
} from "@/hooks/career/careerHelpers";
import {
  PrimaryButton,
  SecondaryButton,
  BareButton,
  MuteButton,
} from "@/components/ui/button";
import { Input, Input as UiInput } from "@/components/ui/input";
import { FaceLoading } from "@/components/ui/face-loading";
import { InlinePanel } from "@/components/ui/panel";
import { cn } from "@/lib/utils";
import CareerMessageBubble, {
  type CareerAssistantChoiceSelection,
  type CareerReengagementActionSelection,
} from "./CareerMessageBubble";
import { BrowserSessionAnchor } from "../BrowserSessionDock";
import { CareerMessageActions } from "./CareerMessageActions";
import { useRouter } from "next/router";
import React from "react";
import {
  careerTimelineMetaTextClassName,
  useCareerTimelineTypography,
} from "./careerTimelineTypography";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import { DOTS_CHAT } from "../dots/dotsChat";
import { OnboardingCompletionNotice } from "./elements/OnboardingCompletionNotice";
import { OnboardingCompletionWrapup } from "./elements/OnboardingCompletionWrapup";
import { OpportunityPreviewCards } from "./elements/OpportunityPreviewCards";
import { RecommendationSearchStatusPanel } from "./elements/RecommendationSearchStatusPanel";
import { ThinkingLogPanel } from "./elements/ThinkingLogPanel";
import { CareerTurnPlan } from "./CareerTurnPlan";
import { CareerReplyEmailToggle } from "./CareerReplyEmailToggle";
import { CareerWorkActivity, CareerWorkActivityStatus } from "./CareerWorkActivity";
import { CareerGmailWaitOffer } from "./CareerGmailWaitOffer";
import { TimelinePendingPanel } from "./elements/TimelinePendingPanel";
import {
  CareerCoachingActivityCard,
  type CareerCoachingActivityUiAction,
} from "./CareerCoachingActivityCard";
import type { CareerCoachingActivity } from "@/lib/career/careerCoachingActivitySchema";
import { useMessages } from "@/i18n/useMessage";
import { formatChatDateDividerLabel } from "@/lib/chat/dateDivider";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useEventCallback } from "@/hooks/useEventCallback";
import { showToast } from "@/components/toast/toast";
import { MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES } from "@/lib/talentOnboarding/documentUploadLimits";

const BOTTOM_THRESHOLD_PX = 120;
const TIMELINE_SCROLL_STYLE: React.CSSProperties = {
  paddingBottom: "var(--career-timeline-bottom-padding, 192px)",
  scrollPaddingBottom: "var(--career-timeline-bottom-padding, 192px)",
};
const HISTORY_TAB_QUERY_KEY = "historyTab";
const HISTORY_ROLE_QUERY_KEY = "id";
const getSingleQueryValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const TimelinePanel = ({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <InlinePanel className={cn("max-w-[980px]", className)}>
    {children}
  </InlinePanel>
);

const TimelineDateDivider = ({
  ariaPrefix,
  label,
}: {
  ariaPrefix: string;
  label: string;
}) => <ChatDateDivider ariaLabel={`${ariaPrefix} ${label}`} label={label} />;

const getRecommendationStatusAnchor = (
  message: CareerMessage,
  latestStatus: CareerRecommendationSearchStatus | null
) => {
  if (!latestStatus) return null;
  const explicitAnchor = message.recommendationStatusAfterCharCount;
  if (
    typeof explicitAnchor === "number" &&
    Number.isFinite(explicitAnchor) &&
    explicitAnchor > 0 &&
    explicitAnchor <= message.content.length
  ) {
    return Math.floor(explicitAnchor);
  }

  const leadingWhitespaceLength =
    message.content.length - message.content.trimStart().length;
  const trimmedContent = message.content.slice(leadingWhitespaceLength);
  const matchedPreamble = RECOMMEND_JOB_POSTINGS_CHAT_PREAMBLES.find(
    (preamble) => trimmedContent.startsWith(preamble)
  );
  if (!matchedPreamble) {
    if (latestStatus.state !== "stopped") return null;
    const stoppedAnchor = message.content.trimEnd().length;
    return stoppedAnchor > 0 ? stoppedAnchor : null;
  }

  const fallbackAnchor = leadingWhitespaceLength + matchedPreamble.length;
  return fallbackAnchor <= message.content.length ? fallbackAnchor : null;
};

const InterestChoiceButton = ({
  selected,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  selected?: boolean;
}) => (
  <BareButton
    type="button"
    {...props}
    className={cn(
      "w-fit rounded-md border border-neutral-1000-a05 px-3 py-1.5 text-left text-[14px] leading-6 transition-colors",
      selected
        ? "border-neutral-800 bg-surface-inverse text-neutral-00"
        : "bg-bg-floating text-neutral-muted hover:border-neutral-400 hover:bg-bg-weak hover:text-neutral-primary",
      props.className
    )}
  >
    {children}
  </BareButton>
);

type StartConversationStarterHandler = (args: {
  mode: CareerConversationStarterMode;
  starterId: CareerConversationStarterId;
}) => boolean | Promise<boolean>;

type TimelineMessageListProps = {
  messages: CareerMessage[];
  assistantTyping: boolean;
  thinkingLogsByMessageId: Record<string, string[]>;
  isStartingCall: boolean;
  assistantChoiceActionsDisabled: boolean;
  onSelectAssistantChoice?: (
    selection: CareerAssistantChoiceSelection
  ) => void | Promise<void>;
  onSelectReengagementAction?: (
    selection: CareerReengagementActionSelection
  ) => void | Promise<void>;
  onSimulationAction?: (
    action: SimulationCardRequest,
    text: string
  ) => void | Promise<void>;
  onUpdateCareerCoachingActivity?: (args: {
    action: CareerCoachingActivityUiAction;
    activity: CareerCoachingActivity;
  }) => boolean | Promise<boolean>;
  onDeleteMessage?: (messageId: string | number) => boolean | Promise<boolean>;
  onReactToMessage?: (
    messageId: string | number,
    emoji: string | null
  ) => void | Promise<void>;
  onRegenerateOnboardingWrapup?: () => void | Promise<void>;
  onCancelActiveRecommendationSearch?: () => void;
  onboardingWrapupPending: boolean;
  onStartCallMode?: (
    args?: CareerCallStartRequest
  ) => boolean | Promise<boolean>;
  onStartConversationStarter?: StartConversationStarterHandler;
  sessionReengagementActionMessageId?: string | null;
  onOpenOpportunity: (opportunity: CareerHistoryOpportunity) => void;
};

const EMPTY_THINKING_LOGS: string[] = [];

type TimelineMessageRowProps = Omit<
  TimelineMessageListProps,
  | "messages"
  | "thinkingLogsByMessageId"
  | "onStartConversationStarter"
  | "sessionReengagementActionMessageId"
> & {
  message: CareerMessage;
  followingAssistantThinkingLogs?: string[];
  startsNewSpeaker: boolean;
  thinkingLogs: string[];
  isLatestAssistantMessage: boolean;
  isChoiceMessage: boolean;
  selectedAssistantChoice?: string;
  isSimulationMode: boolean;
  suppressRolePreviews: boolean;
  turnStartedAt?: string;
  stopDisplay?: "label" | "search" | "failed";
  dateLabel: string;
  dateAriaPrefix: string;
  simulationSession?: CareerMessage["simulationSession"];
  simulationSessionMessage?: CareerMessage;
};

const TimelineMessageRow = memo(function TimelineMessageRow({
  message,
  followingAssistantThinkingLogs,
  startsNewSpeaker,
  thinkingLogs,
  isLatestAssistantMessage,
  isChoiceMessage,
  selectedAssistantChoice,
  isSimulationMode,
  suppressRolePreviews,
  turnStartedAt,
  stopDisplay,
  dateLabel,
  dateAriaPrefix,
  simulationSession,
  simulationSessionMessage,
  assistantTyping,
  onOpenOpportunity,
  onRegenerateOnboardingWrapup,
  onCancelActiveRecommendationSearch,
  onboardingWrapupPending,
  onStartCallMode,
  isStartingCall,
  assistantChoiceActionsDisabled,
  onSelectAssistantChoice,
  onSelectReengagementAction,
  onUpdateCareerCoachingActivity,
  onSimulationAction,
  onDeleteMessage,
  onReactToMessage,
}: TimelineMessageRowProps) {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const isUser = message.role === "user";
  const { latestStatus, textLogs } = useMemo(
    () => splitRecommendJobPostingStatusLogs(thinkingLogs),
    [thinkingLogs]
  );
  const followingAssistantHasStoppedStatus =
    isUser &&
    splitRecommendJobPostingStatusLogs(
      followingAssistantThinkingLogs ?? EMPTY_THINKING_LOGS
    ).latestStatus?.state === "stopped";
  const isRunningRecommendationSearch = latestStatus?.state === "running";
  const isActivity = message.messageType === "career_turn_activity";
  const stoppedLabel = t("career.chat.stopped", "중단됨");
  const failedLabel = t("career.chat.turn_failed", "답을 만들지 못했어요. 같은 내용을 다시 보내면 처음부터 다시 할게요.");
  const displayEvents = message.workBackgroundLogs?.length ? [
    ...(message.workEvents?.length ? message.workEvents : (message.thinkingLogs ?? []).map((text, index) => ({ id: `tool:${index}`, kind: "tool" as const, text }))),
    ...message.workBackgroundLogs.map((text, index) => ({ id: `delegate:${index}`, kind: "tool" as const, text })),
  ] : message.workEvents;
  const recommendationSearchRun = !isUser
    ? (message.recommendationSearchRun ?? null)
    : null;
  const isOnboardingCompletionNotice =
    message.messageType === TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NOTICE;
  const isOnboardingCompletionWrapup =
    message.messageType === TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP;
  const isAssistantStreamActive = isLatestAssistantMessage && assistantTyping;
  const disableAssistantChoiceActions =
    assistantChoiceActionsDisabled ||
    !isChoiceMessage ||
    isAssistantStreamActive;
  const shouldRenderChatBubble =
    isUser ||
    Boolean(message.typing) ||
    Boolean(message.careerForm) ||
    message.content.trim().length > 0;
  const recommendationStatusAnchor =
    !isUser && !isOnboardingCompletionWrapup && !isOnboardingCompletionNotice
      ? getRecommendationStatusAnchor(message, latestStatus)
      : null;
  const recommendationSearchPreambleContent =
    recommendationStatusAnchor === null
      ? ""
      : message.content.slice(0, recommendationStatusAnchor).trim();
  const recommendationSearchResultContent =
    recommendationStatusAnchor === null
      ? ""
      : message.content.slice(recommendationStatusAnchor).trim();
  const shouldRenderSplitRecommendationSearch =
    !isUser &&
    !recommendationSearchRun &&
    Boolean(latestStatus) &&
    recommendationStatusAnchor !== null &&
    recommendationSearchPreambleContent.length > 0 &&
    shouldRenderChatBubble;
  const recommendationSearchPreambleMessage: CareerMessage =
    shouldRenderSplitRecommendationSearch
      ? {
          ...message,
          content: recommendationSearchPreambleContent,
          typing: false,
          // One reaction per message, shown on its last bubble.
          reaction: recommendationSearchResultContent.length > 0 ? undefined : message.reaction,
        }
      : message;
  const recommendationSearchResultMessage: CareerMessage =
    shouldRenderSplitRecommendationSearch
      ? {
          ...message,
          content: recommendationSearchResultContent,
          typing: message.typing,
        }
      : message;

  const messageNode = (
    <div
      data-career-message-container="true"
      data-career-message-id={String(message.id)}
      data-career-message-role={message.role}
      data-career-input-pending={isUser ? Boolean(message.inputPending) : undefined}
      aria-busy={isUser && message.inputPending ? true : undefined}
      className={cn(
        "group relative flex flex-col gap-2",
        dots && [DOTS_CHAT.rows, DOTS_CHAT.messageRow],
        isUser && "career-user-message",
        startsNewSpeaker && "mt-3"
      )}
    >
      {!isUser && (textLogs.length > 0 || message.workEvents || message.workStartedAt || message.workPending) && (
        <ThinkingLogPanel
          active={
            message.workPending || isAssistantStreamActive ||
            (isOnboardingCompletionWrapup && onboardingWrapupPending)
          }
          completedAt={message.workCompletedAt ?? message.createdAt}
          logs={textLogs}
          events={displayEvents}
          startedAt={message.workStartedAt ?? turnStartedAt}
        />
      )}
      {!isUser && message.workPlan?.length ? (
        <CareerTurnPlan
          items={message.workPlan}
          active={Boolean(message.workPending || isAssistantStreamActive)}
          // Only while the reply is still being made, and only for replies the unseen-reply email covers.
          footer={(message.workPending || isAssistantStreamActive) && message.workReplyId?.startsWith("invocation:")
            ? <CareerReplyEmailToggle key={message.workReplyId} replyId={message.workReplyId} />
            : null}
        />
      ) : null}
      {!isUser && message.workApplicationCheck && message.workReplyId ? (
        <CareerGmailWaitOffer replyId={message.workReplyId} active={Boolean(message.workPending || isAssistantStreamActive)} />
      ) : null}
      {message.workArtifacts?.map(artifact => (
        artifact.browserSession ? (
          <BrowserSessionAnchor key={artifact.id} sessionId={artifact.browserSession.sessionId} source="artifact" />
        ) : (
          <CareerMessageBubble
            key={artifact.id}
            message={artifact}
            isUser={false}
          />
        )
      ))}
      {!isUser &&
        !recommendationSearchRun &&
        latestStatus &&
        !isRunningRecommendationSearch &&
        !shouldRenderSplitRecommendationSearch && (
          <RecommendationSearchStatusPanel
            active={isAssistantStreamActive}
            status={latestStatus}
          />
        )}
      {message.browserSession ? (
        <BrowserSessionAnchor sessionId={message.browserSession.sessionId} source="artifact" />
      ) : message.applicationQuestions ? (
        <>
          <ApplicationQuestionHistoryRow batch={message.applicationQuestions} />
          {message.applicationReviewMessageId && (
            <ApplicationReviewEntry
              messageId={message.applicationReviewMessageId}
              inline
            />
          )}
        </>
      ) : message.applicationActivity?.view ===
        "questions" ? null : message.applicationStartOffer ? (
        <ApplicationStartCard
          offer={message.applicationStartOffer}
          messageId={Number(message.id)}
          disabled={assistantChoiceActionsDisabled}
          onAction={onSimulationAction}
        />
      ) : message.messageType ===
        "application_draft_progress" ? null : message.applicationDraft ? (
        <div className="whitespace-pre-wrap">
          {message.applicationDraft.content.resume}
          {message.applicationDraft.content.materials
            .map((m) => `\n\n${m.title}\n${m.content}`)
            .join("")}
        </div>
      ) : message.simulationSession ? null : message.simulationAction ? (
        <SimulationNextActionCard
          card={message.simulationAction}
          session={simulationSession}
          disabled={assistantChoiceActionsDisabled}
          onAction={onSimulationAction}
        />
      ) : message.simulation ? (
        <ApplicationSimulationCard
          messageId={message.id}
          simulation={message.simulation}
          sessionMessage={simulationSessionMessage}
          disabled={assistantChoiceActionsDisabled}
          onAction={onSimulationAction}
        />
      ) : message.coachingActivity ? (
        <CareerCoachingActivityCard
          activity={message.coachingActivity}
          disabled={assistantChoiceActionsDisabled}
          onAction={
            onUpdateCareerCoachingActivity
              ? (action) =>
                  onUpdateCareerCoachingActivity({
                    action,
                    activity: message.coachingActivity!,
                  })
              : undefined
          }
        />
      ) : shouldRenderSplitRecommendationSearch && latestStatus ? (
        <>
          <CareerMessageBubble
            message={recommendationSearchPreambleMessage}
            selectedAssistantChoice={selectedAssistantChoice}
            isUser={false}
            choiceActionsDisabled={disableAssistantChoiceActions}
            hideAssistantChoices={isSimulationMode}
            isCallStartPending={isStartingCall}
            onReactToMessage={onReactToMessage}
            onSelectAssistantChoice={onSelectAssistantChoice}
            onSelectReengagementAction={onSelectReengagementAction}
            onStartCallMode={onStartCallMode}
          />
          <RecommendationSearchStatusPanel
            active={isAssistantStreamActive}
            onCancel={
              isRunningRecommendationSearch
                ? onCancelActiveRecommendationSearch
                : undefined
            }
            status={latestStatus}
          />
          {recommendationSearchResultContent.length > 0 && (
            <CareerMessageBubble
              message={recommendationSearchResultMessage}
              selectedAssistantChoice={selectedAssistantChoice}
              isUser={false}
              choiceActionsDisabled={disableAssistantChoiceActions}
              hideAssistantChoices={isSimulationMode}
              isCallStartPending={isStartingCall}
              onReactToMessage={onReactToMessage}
              onSelectAssistantChoice={onSelectAssistantChoice}
              onSelectReengagementAction={onSelectReengagementAction}
              onStartCallMode={onStartCallMode}
            />
          )}
        </>
      ) : isOnboardingCompletionWrapup ? (
        <OnboardingCompletionWrapup
          content={message.content}
          onRegenerate={onRegenerateOnboardingWrapup}
          regenerating={onboardingWrapupPending}
        />
      ) : isOnboardingCompletionNotice ? (
        <OnboardingCompletionNotice content={message.content} />
      ) : shouldRenderChatBubble ? (
        <CareerMessageBubble
          message={message}
          isUser={isUser}
          selectedAssistantChoice={selectedAssistantChoice}
          choiceActionsDisabled={disableAssistantChoiceActions}
          hideAssistantChoices={isSimulationMode}
          isCallStartPending={isStartingCall}
          onReactToMessage={onReactToMessage}
          onSelectAssistantChoice={onSelectAssistantChoice}
          onSelectReengagementAction={onSelectReengagementAction}
          onStartCallMode={onStartCallMode}
        />
      ) : null}
      {isUser &&
        latestStatus?.state === "stopped" &&
        !followingAssistantHasStoppedStatus && (
          <RecommendationSearchStatusPanel
            active={false}
            status={latestStatus}
          />
        )}
      {!isUser && recommendationSearchRun && (
        <RecommendationSearchStatusPanel
          active={recommendationSearchRun.active}
          relation={message.recommendationSearchRelation}
          run={recommendationSearchRun}
        />
      )}
      {!isUser &&
        !recommendationSearchRun &&
        latestStatus &&
        isRunningRecommendationSearch &&
        !shouldRenderSplitRecommendationSearch && (
          <RecommendationSearchStatusPanel
            active={isAssistantStreamActive}
            onCancel={onCancelActiveRecommendationSearch}
            status={latestStatus}
          />
        )}
      {!isUser &&
        !suppressRolePreviews &&
        (message.opportunityPreview?.length ?? 0) > 0 && (
          <OpportunityPreviewCards
            items={message.opportunityPreview ?? []}
            onOpenOpportunity={onOpenOpportunity}
          />
        )}
      {stopDisplay === "label" && (
        <div role="status" className="text-[12px] text-neutral-muted">
          {stoppedLabel}
        </div>
      )}
      {stopDisplay === "failed" && (
        <div role="status" className="text-[12px] text-neutral-muted">
          {failedLabel}
        </div>
      )}
      <CareerMessageActions
        message={message}
        copyText={isActivity
          ? displayEvents?.map(event => event.text).join("\n\n") || textLogs.join("\n\n") || (stopDisplay === "failed" ? failedLabel : stopDisplay ? stoppedLabel : message.content)
          : undefined}
        onDeleteMessage={onDeleteMessage}
        onReactToMessage={onReactToMessage}
      />
    </div>
  );

  return (
    <Fragment>
      {dateLabel && (
        <TimelineDateDivider ariaPrefix={dateAriaPrefix} label={dateLabel} />
      )}
      {messageNode}
    </Fragment>
  );
});

export const TimelineMessageList = memo(function TimelineMessageList({
  messages,
  assistantTyping,
  thinkingLogsByMessageId,
  onOpenOpportunity,
  onRegenerateOnboardingWrapup,
  onCancelActiveRecommendationSearch,
  onboardingWrapupPending,
  onStartCallMode,
  isStartingCall,
  assistantChoiceActionsDisabled,
  onSelectAssistantChoice,
  onSelectReengagementAction,
  onUpdateCareerCoachingActivity,
  onSimulationAction,
  onDeleteMessage,
  onReactToMessage,
}: TimelineMessageListProps) {
  const t = useCareerT();
  const { locale } = useMessages();
  const dateAriaPrefix = t(
    "career.chat.career_timeline_section.17u6jy7",
    "대화 날짜"
  );
  const choiceMessageIndex = latestChoiceMessageIndex(messages);
  const choiceReplies = choiceRepliesByMessageId(messages);
  const isSimulationMode = messages.some(
    (m) => m.simulationSession?.status === "active"
  );
  const sessionsByMessageId = new Map<
    number,
    CareerMessage["simulationSession"]
  >();
  const sessionsByAnalysisId = new Map<number, CareerMessage>();
  const previewSuppressionCounts = [0];
  const turnEnds: number[] = [];
  let nextUserIndex = messages.length;
  for (let index = messages.length - 1; index >= 0; index--) {
    turnEnds[index] = nextUserIndex;
    if (messages[index].role === "user") nextUserIndex = index;
  }
  for (const message of messages) {
    const id = Number(message.id);
    if (!sessionsByMessageId.has(id))
      sessionsByMessageId.set(id, message.simulationSession);
    const analysisId = message.simulationSession?.analysisMessageId;
    if (analysisId != null && !sessionsByAnalysisId.has(analysisId)) {
      sessionsByAnalysisId.set(analysisId, message);
    }
    previewSuppressionCounts.push(
      previewSuppressionCounts[previewSuppressionCounts.length - 1] +
        Number(
          Boolean(
            message.applicationStartOffer ||
            message.simulation ||
            message.simulationAction ||
            message.suppressRolePreviews
          )
        )
    );
  }
  let turnStart = 0;
  let previousDateKey = "";
  let turnStopped = false;
  let turnFailed = false;
  let turnHasStoppedSearch = false;
  const rows: React.ReactNode[] = [];
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === "user") {
      turnStopped = false;
      turnFailed = false;
      turnHasStoppedSearch = false;
    }
    turnStopped ||= Boolean(message.turnStopped);
    turnFailed ||= Boolean(message.turnFailed);
    turnHasStoppedSearch ||=
      splitRecommendJobPostingStatusLogs(
        message.thinkingLogs ?? EMPTY_THINKING_LOGS
      ).latestStatus?.state === "stopped";
    if (index > 0 && messages[index - 1].role === "user") turnStart = index;
    const messageDateKey = getChatMessageDateKey(message.createdAt);
    const dateLabel =
      messageDateKey !== previousDateKey
        ? formatChatDateDividerLabel(message.createdAt, locale)
        : "";
    if (messageDateKey) previousDateKey = messageDateKey;
    const stopDisplay = turnHasStoppedSearch ? "search" : turnStopped ? "label" : turnFailed ? "failed" : undefined;
    // A previous user message is not an execution start: autonomous greetings
    // and resumed work may arrive much later. Only measured timing can supply
    // a duration; message chronology must not manufacture hours of work.
    rows.push(
      <TimelineMessageRow
        key={message.workSegmentId ?? message.workReplyId ?? message.clientRequestId ?? String(message.id)}
        message={message}
        startsNewSpeaker={
          !dateLabel && index > 0 && messages[index - 1].role !== message.role
        }
        followingAssistantThinkingLogs={
          messages[index + 1]?.role === "assistant"
            ? messages[index + 1].thinkingLogs
            : undefined
        }
        thinkingLogs={
          message.workBackgroundLogs?.length
            ? [...(message.thinkingLogs ?? []), ...message.workBackgroundLogs]
            : message.workEvents !== undefined
            ? (message.thinkingLogs ?? EMPTY_THINKING_LOGS)
            : message.thinkingLogs?.length
            ? message.thinkingLogs
            : message.role === "user"
              ? EMPTY_THINKING_LOGS
              : (thinkingLogsByMessageId[String(message.id)] ??
                EMPTY_THINKING_LOGS)
        }
        assistantTyping={index === messages.length - 1 && assistantTyping}
        isLatestAssistantMessage={
          message.role !== "user" && index === messages.length - 1
        }
        isChoiceMessage={index === choiceMessageIndex}
        selectedAssistantChoice={choiceReplies.get(String(message.id))}
        isSimulationMode={isSimulationMode}
        suppressRolePreviews={
          previewSuppressionCounts[turnEnds[index]] >
          previewSuppressionCounts[turnStart]
        }
        stopDisplay={index + 1 === turnEnds[index] ? stopDisplay : undefined}
        dateLabel={dateLabel}
        dateAriaPrefix={dateAriaPrefix}
        simulationSession={
          message.simulationAction
            ? sessionsByMessageId.get(message.simulationAction.sessionMessageId)
            : undefined
        }
        simulationSessionMessage={
          message.simulation
            ? sessionsByAnalysisId.get(Number(message.id))
            : undefined
        }
        onOpenOpportunity={onOpenOpportunity}
        onRegenerateOnboardingWrapup={onRegenerateOnboardingWrapup}
        onCancelActiveRecommendationSearch={onCancelActiveRecommendationSearch}
        onboardingWrapupPending={onboardingWrapupPending}
        onStartCallMode={onStartCallMode}
        isStartingCall={isStartingCall}
        assistantChoiceActionsDisabled={assistantChoiceActionsDisabled}
        onSelectAssistantChoice={onSelectAssistantChoice}
        onSelectReengagementAction={onSelectReengagementAction}
        onUpdateCareerCoachingActivity={onUpdateCareerCoachingActivity}
        onSimulationAction={onSimulationAction}
        onDeleteMessage={onDeleteMessage}
        onReactToMessage={onReactToMessage}
      />
    );
  }
  return <>{rows}</>;
});

type CareerTimelineSectionProps = {
  active?: boolean;
  onOpenPendingAction?: (ref: string) => void | Promise<void>;
  pendingActionActivationPending?: boolean;
};

const CareerTimelineSection = ({
  active = true,
  onOpenPendingAction,
  pendingActionActivationPending = false,
}: CareerTimelineSectionProps) => {
  const t = useCareerT();
  const friendly = useCareerWorkspaceUiStore(state => state.conversationVersion === "friendly");
  const dots = useCareerDotsSkin();
  const typography = useCareerTimelineTypography();
  const timelineStyle = useMemo(() => ({ ...typography.style, ...TIMELINE_SCROLL_STYLE }), [typography.style]);

  const router = useRouter();
  const { m } = useMessages();
  const logCareerEvent = useCareerLogEvent();
  const careerLinkLabels = useMemo(() => getCareerLinkLabels(t), [t]);
  const loginGreetingText = t(
    "career.chat.career_timeline_section.0arsq09",
    "안녕하세요. 회원님의 정보를 저장하기 위해서 우선 계정으로 로그인을 해주세요."
  );
  const loadingExamples = useMemo(
    () => [
      t(
        "career.chat.career_timeline_section.0or3a9m",
        "미국 법인 AI Product 팀 Senior Software Engineer"
      ),
      t(
        "career.chat.career_timeline_section.00l29f9",
        "글로벌 SaaS 팀 ML Engineer (비자 스폰서 가능)"
      ),
      t(
        "career.chat.career_timeline_section.13lt218",
        "국내 딥테크 스타트업 Applied AI Engineer"
      ),
    ],
    [t]
  );
  const {
    user,
    conversationId,
    stage,
    messages: historyMessages,
    scrollRef,
    hasOlderMessages,
    loadingOlderMessages,
    authPending,
    authError,
    authInfo,
    sessionPending,
    sessionError,
    resumeFile,
    profileLinks,
    profilePending,
    profileError,
    chatError,
    assistantTyping,
    activeThinkingLogs,
    activeRecommendationSearchStatus,
    onCancelActiveRecommendationSearch,
    onboardingWrapupPending,
    thinkingLogsByMessageId,
    chatPending,
    chatAdmissionPending,
    sessionReengagementPending,
    sessionReengagementThinkingLogs,
    sessionReengagementRecommendationStatus,
    sessionReengagementActionMessageId,
    unlinkedOpportunityRuns,
    onboardingBeginPending,
    callStartPending = false,
    callWrapUpPending = false,
    onboardingPausePending,
    onGoogleLogin,
    onEmailAuth,
    onResumeFileChange,
    onProfileLinkChange,
    onRemoveProfileLink,
    onAddProfileLink,
    onProfileSubmit,
    onDeleteMessage,
    onReactToMessage,
    onLoadOlderMessages,
    onRegenerateOnboardingWrapup,
    onSendChatMessage,
    onStartConversationStarter,
    onUpdateCareerCoachingActivity,
    onSimulationAction,
    showVoiceStartPrompt,
    onStartCallMode,
    onUseChatOnly,
    onPauseOnboarding,
    onSubmitOnboardingInterest,
    onContinueOnboardingConversation,
    inputMode,
  } = useCareerChatPanelContext();
  const preparation = useApplicationHistory();
  const messages = useMemo(() => {
    const merged = new Map(historyMessages.map((m) => [String(m.id), m]));
    for (const output of preparation.drafts) {
      const previous = merged.get(String(output.id));
      if (
        previous?.applicationActivity &&
        output.applicationActivity &&
        previous.applicationActivity.revision >
          output.applicationActivity.revision
      )
        continue;
      if (
        previous?.simulation &&
        output.simulation &&
        Date.parse(previous.simulation.updatedAt) >
          Date.parse(output.simulation.updatedAt)
      )
        continue;
      merged.set(String(output.id), output);
    }
    return orderApplicationMessages([...merged.values()]);
  }, [historyMessages, preparation.drafts]);

  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPressed, setAuthPressed] = useState<"google" | "email" | null>(null);
  const [stickToBottom, setStickToBottom] = useState(true);
  const historyStartRef = useRef<HTMLDivElement>(null);
  const olderPageRequestRef = useRef<HTMLDivElement | null>(null);
  const olderPageAnchorRef = useRef<{
    element: HTMLElement;
    top: number;
    oldestMessageId: CareerMessage["id"] | undefined;
  } | null>(null);
  const oldestHistoryMessageId = historyMessages[0]?.id;
  const [interestSelectionState, setInterestSelectionState] = useState<{
    messageKey: string;
    options: TalentOnboardingInterestOptionId[];
  }>({
    messageKey: "",
    options: [],
  });
  const isStartingCall =
    (onboardingBeginPending && !callWrapUpPending) || callStartPending;
  const isConversationActionLocked = isStartingCall || callWrapUpPending;
  const assistantChoiceActionsDisabled =
    isConversationActionLocked ||
    chatPending ||
    assistantTyping ||
    onboardingWrapupPending ||
    onboardingPausePending ||
    profilePending ||
    sessionPending ||
    pendingActionActivationPending ||
    inputMode === "call";
  const showSessionReengagementPending =
    sessionReengagementPending &&
    !isConversationActionLocked &&
    !chatPending &&
    !assistantTyping &&
    !onboardingWrapupPending &&
    !onboardingPausePending &&
    !profilePending &&
    !sessionPending &&
    inputMode !== "call" &&
    stage !== "profile";
  const visibleSessionReengagementActionMessageId =
    !isConversationActionLocked &&
    !chatPending &&
    !assistantTyping &&
    !onboardingWrapupPending &&
    !onboardingPausePending &&
    !profilePending &&
    !sessionPending &&
    inputMode !== "call" &&
    stage !== "profile"
      ? sessionReengagementActionMessageId
      : null;
  const initialBottomSyncDoneRef = useRef(false);

  const handleEmailAuthSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthPressed("email");
    const ok = await onEmailAuth({
      mode: authMode,
      email: authEmail,
      password: authPassword,
    });
    if (!ok) return;
    setAuthEmail("");
    setAuthPassword("");
    setAuthMode("signin");
  };

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTo({ top: el.scrollHeight, behavior });
    },
    [scrollRef]
  );

  // Following the newest message is the reader's choice: scrolling up stops it at once, and coming back to the
  // bottom resumes it. Growing content never changes it, so a streaming reply cannot pull the reader back down.
  const followingRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const setFollowing = useCallback((following: boolean) => {
    followingRef.current = following;
    setStickToBottom(following);
  }, []);

  const handleTimelineScroll = useCallback(() => {
    const anchor = olderPageAnchorRef.current;
    if (anchor) anchor.top = anchor.element.getBoundingClientRect().top;
    const el = scrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.clientHeight - el.scrollTop;
    const movedUp = el.scrollTop < lastScrollTopRef.current - 1;
    lastScrollTopRef.current = el.scrollTop;
    // Content that shrinks clamps the position upward but leaves the reader at the bottom.
    if (distanceToBottom <= 1) setFollowing(true);
    else if (movedUp) setFollowing(false);
    else if (distanceToBottom <= BOTTOM_THRESHOLD_PX) setFollowing(true);
  }, [scrollRef, setFollowing]);

  const handleJumpToLatest = useCallback(() => {
    setFollowing(true);
    scrollToBottom("auto");
  }, [scrollToBottom, setFollowing]);

  const loadOlderAtTop = useEventCallback(async () => {
    const el = scrollRef.current;
    if (
      !active ||
      !el?.clientHeight ||
      !hasOlderMessages ||
      sessionPending ||
      loadingOlderMessages ||
      olderPageRequestRef.current === el
    ) {
      return;
    }

    const element = el.querySelector<HTMLElement>(
      "[data-career-message-container]"
    );
    olderPageAnchorRef.current = element
      ? {
          element,
          top: element.getBoundingClientRect().top,
          oldestMessageId: oldestHistoryMessageId,
        }
      : null;
    olderPageRequestRef.current = el;
    try {
      await onLoadOlderMessages();
    } finally {
      if (olderPageRequestRef.current === el) olderPageRequestRef.current = null;
    }
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = olderPageAnchorRef.current;
    if (!el || !anchor) return;
    if (
      anchor.oldestMessageId !== oldestHistoryMessageId &&
      el.contains(anchor.element)
    ) {
      // Use the existing row so changes at the bottom do not affect the reading position.
      el.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
      lastScrollTopRef.current = el.scrollTop;
      olderPageAnchorRef.current = null;
    } else if (!loadingOlderMessages) {
      olderPageAnchorRef.current = null;
    }
  }, [loadingOlderMessages, oldestHistoryMessageId, scrollRef]);

  useEffect(() => {
    const root = scrollRef.current;
    const start = historyStartRef.current;
    if (!active || !root || !start || !hasOlderMessages || sessionPending) return;
    if (typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) void loadOlderAtTop();
      },
      { root }
    );
    observer.observe(start);
    return () => observer.disconnect();
  }, [
    active,
    hasOlderMessages,
    loadOlderAtTop,
    oldestHistoryMessageId,
    scrollRef,
    sessionPending,
    user?.id,
  ]);

  const workStatus = useCareerOpenForms(conversationId);
  const projectTurns = useMemo(() => createCareerTurnProjection(), [conversationId]);
  const [deletedReplyIds, setDeletedReplyIds] = useState<string[]>([]);
  const projectedMessages = useMemo(() => projectTurns(projectCareerInputDelivery(messages, workStatus.data), friendly ? undefined : workStatus.data, deletedReplyIds), [messages, workStatus.data, projectTurns, friendly, deletedReplyIds]);
  // Read when a delete is asked for, so the handler every row holds does not change with each token.
  const projectedMessagesRef = useRef(projectedMessages);
  projectedMessagesRef.current = projectedMessages;
  const handleDeleteTimelineMessage = useCallback(async (messageId: string | number) => {
    const replyId = projectedMessagesRef.current.find(message => String(message.id) === String(messageId))?.workReplyId;
    const deleted = await onDeleteMessage?.(messageId);
    if (deleted && replyId) {
      setDeletedReplyIds(ids => [...ids, replyId]);
    }
    return Boolean(deleted);
  }, [onDeleteMessage]);
  // The signup screen's first message (profile_submit, a greeting sent for them) opens the conversation like any of theirs.
  const timelineMessages = projectedMessages;
  const hasTimelineMessages = timelineMessages.length > 0;
  // Signed up, and Harper's first message has not arrived yet.
  const awaitingFirstMessage =
    projectedMessages.some((message) => message.messageType === "profile_submit") &&
    !projectedMessages.some((message) => message.role === "assistant");
  const latestTimelineMessage = timelineMessages[timelineMessages.length - 1];
  const latestTimelineMessageKey = latestTimelineMessage
    ? [
        latestTimelineMessage.id,
        latestTimelineMessage.role,
        latestTimelineMessage.messageType,
        latestTimelineMessage.content.length,
        latestTimelineMessage.typing ? "typing" : "settled",
      ].join(":")
    : "";
  const pauseCloseTyping = useMemo(
    () =>
      messages.some(
        (message) =>
          message.messageType === TALENT_MESSAGE_TYPE_ONBOARDING_PAUSE_CLOSE &&
          Boolean(message.typing)
      ),
    [messages]
  );
  const showInterestSelector = useMemo(
    () => shouldShowOnboardingInterestSelector(messages),
    [messages]
  );
  const selectedInterestOptions = useMemo(
    () =>
      showInterestSelector &&
      interestSelectionState.messageKey === latestTimelineMessageKey
        ? interestSelectionState.options
        : [],
    [interestSelectionState, latestTimelineMessageKey, showInterestSelector]
  );
  const showContinueConversation = useMemo(
    () => shouldShowContinueConversationAction(messages) && !pauseCloseTyping,
    [messages, pauseCloseTyping]
  );

  useLayoutEffect(() => {
    initialBottomSyncDoneRef.current = false;
  }, [conversationId, inputMode]);

  useLayoutEffect(() => {
    if (initialBottomSyncDoneRef.current) return;
    if (!conversationId || sessionPending || inputMode === "call") return;
    const el = scrollRef.current;
    if (!el || !hasTimelineMessages) return;

    const scrollToInitialPosition = () => {
      if (!el.clientHeight) return false;
      initialBottomSyncDoneRef.current = true;
      scrollToBottom("auto");
      lastScrollTopRef.current = el.scrollTop;
      setFollowing(true);
      return true;
    };
    if (scrollToInitialPosition() || typeof ResizeObserver === "undefined") return;

    // Mobile can mount the chat while the home tab still hides it.
    const observer = new ResizeObserver(() => {
      if (scrollToInitialPosition()) observer.disconnect();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    conversationId,
    inputMode,
    hasTimelineMessages,
    scrollRef,
    scrollToBottom,
    sessionPending,
    setFollowing,
  ]);

  // Sending a message brings the reader back to the conversation's end.
  const latestUserMessageId = latestTimelineMessage?.role === "user" ? latestTimelineMessage.id : undefined;
  useEffect(() => {
    if (latestUserMessageId !== undefined) setFollowing(true);
  }, [latestUserMessageId, setFollowing]);

  // Content that grows while the reader follows (a streaming reply, Harper's steps, a card that loads) keeps them at
  // the end. A reader who scrolled up has already stopped following, so nothing here moves them.
  const timelineContentRef = useRef<HTMLDivElement>(null);
  const hasUser = Boolean(user);
  useEffect(() => {
    const content = timelineContentRef.current;
    if (!hasUser || !content || inputMode === "call" || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (followingRef.current) scrollToBottom("auto");
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [hasUser, inputMode, scrollToBottom]);

  const replyStreaming = assistantTyping || Boolean(latestTimelineMessage?.typing);
  useEffect(() => {
    if (!stickToBottom || inputMode === "call") return;
    if (!hasTimelineMessages) return;

    const id = window.requestAnimationFrame(() => {
      // The ref, not the rendered state: a scroll up in this frame has already stopped following.
      // While a reply streams, a jump rather than an animation, so nothing is left moving against the reader.
      if (followingRef.current) scrollToBottom(replyStreaming ? "auto" : "smooth");
    });
    return () => window.cancelAnimationFrame(id);
  }, [
    assistantTyping,
    callWrapUpPending,
    chatPending,
    hasTimelineMessages,
    inputMode,
    latestTimelineMessageKey,
    replyStreaming,
    scrollToBottom,
    showSessionReengagementPending,
    stickToBottom,
  ]);

  const handleToggleInterestOption = useCallback(
    (optionId: TalentOnboardingInterestOptionId) => {
      setInterestSelectionState((prev) => {
        const currentOptions =
          prev.messageKey === latestTimelineMessageKey ? prev.options : [];
        const options = currentOptions.includes(optionId)
          ? currentOptions.filter((item) => item !== optionId)
          : [...currentOptions, optionId];
        return {
          messageKey: latestTimelineMessageKey,
          options,
        };
      });
    },
    [latestTimelineMessageKey]
  );

  const handleSubmitInterestOptions = useCallback(async () => {
    const saved = await onSubmitOnboardingInterest(selectedInterestOptions);
    if (!saved) return;
    setInterestSelectionState({
      messageKey: latestTimelineMessageKey,
      options: [],
    });
  }, [
    latestTimelineMessageKey,
    onSubmitOnboardingInterest,
    selectedInterestOptions,
  ]);

  const handleOpenOpportunity = useCallback(
    (opportunity: CareerHistoryOpportunity) => {
      const roleId = String(opportunity.roleId ?? "").trim();
      if (!roleId) return;

      const query: Record<string, string> = {
        [HISTORY_TAB_QUERY_KEY]: "new",
        [HISTORY_ROLE_QUERY_KEY]: roleId,
      };
      const invite = getSingleQueryValue(router.query.invite);
      const mail = getSingleQueryValue(router.query.mail);

      if (invite) query.invite = invite;
      if (mail) query.mail = mail;

      void router.push(
        {
          pathname: "/career/history",
          query,
        },
        undefined,
        { scroll: false, shallow: true }
      );
    },
    [router]
  );

  const handleSelectAssistantChoice = useCallback(
    async (selection: CareerAssistantChoiceSelection) => {
      const text = selection.choice.trim();
      if (!text || assistantChoiceActionsDisabled) return;

      logCareerEvent("click_chat_choice_button", {
        assistantMessageId: selection.assistantMessageId,
        choiceCount: selection.choiceCount,
        choiceIndex: selection.choiceIndex,
      });

      await onSendChatMessage({
        channel: "chat",
        text,
      });
    },
    [assistantChoiceActionsDisabled, logCareerEvent, onSendChatMessage]
  );

  const handleSelectReengagementAction = useCallback(
    async (selection: CareerReengagementActionSelection) => {
      if (assistantChoiceActionsDisabled) return;

      logCareerEvent("click_chat_reengagement_action", {
        actionCount: selection.actionCount,
        actionIndex: selection.actionIndex,
        actionType: selection.action.action.type,
        assistantMessageId: selection.assistantMessageId,
        label: selection.action.label,
      });

      if (selection.action.action.type === "start_call") {
        if ("internalCallRequestId" in selection.action.action) {
          await onStartCallMode?.({
            internalCallRequestId:
              selection.action.action.internalCallRequestId,
          });
          return;
        }
        await onStartConversationStarter?.({
          mode: "call",
          starterId: selection.action.action.starterId,
        });
        return;
      }

      if (selection.action.action.type === "open_path") {
        await router.push(selection.action.action.path);
        return;
      }

      if (selection.action.action.type === "open_pending_action") {
        await onOpenPendingAction?.(selection.action.action.ref);
        return;
      }

      await onSendChatMessage({
        channel: "chat",
        text: selection.action.action.message,
      });
    },
    [
      assistantChoiceActionsDisabled,
      logCareerEvent,
      onOpenPendingAction,
      onSendChatMessage,
      onStartCallMode,
      onStartConversationStarter,
      router,
    ]
  );

  if (!user) {
    return (
      <div
        data-career-timeline
        className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-0 pt-4 scrollbar-thin scrollbar-thumb-neutral-1000-a10 scrollbar-track-transparent", typography.className)}
        style={timelineStyle}
      >
        <div className={cn("mx-auto flex w-full max-w-[var(--career-chat-content-max-width)] flex-col gap-4 px-5 py-1", friendly && "md:px-8", dots && DOTS_CHAT.rows)}>
          <div className="mt-1 flex flex-col gap-2">
            <CareerMessageBubble
              message={{
                id: "login-greeting",
                role: "assistant",
                content: loginGreetingText,
                createdAt: "",
                messageType: "chat",
              }}
              isUser={false}
            />
          </div>

          <TimelinePanel>
            <SecondaryButton
              onClick={() => {
                setAuthPressed("google");
                void onGoogleLogin();
              }}
              disabled={authPending}
              className="w-full justify-center px-4"
            >
              {authPending
                ? t("career.chat.career_timeline_section.1xwvmgk", "처리 중...")
                : t(
                    "career.chat.career_timeline_section.1sop3l6",
                    "Google 로그인"
                  )}
            </SecondaryButton>

            <div className="mt-5 text-[14px] font-medium text-neutral-muted">
              {t("career.onboarding.onboarding.17sy1or", "이메일")}{" "}
              {authMode === "signup"
                ? t("career.chat.career_timeline_section.06wb0ci", "회원가입")
                : t("career.chat.career_timeline_section.074rfeb", "로그인")}
            </div>

            <form onSubmit={handleEmailAuthSubmit} className="mt-3 space-y-3">
              <Input
                value={authEmail}
                onChange={(event) => setAuthEmail(event.target.value)}
                type="email"
                placeholder={t(
                  "career.chat.career_timeline_section.1sv2rkn",
                  "ID (이메일)"
                )}
                disabled={authPending}
              />
              <Input
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
                type="password"
                placeholder="PW"
                disabled={authPending}
              />
              <PrimaryButton
                type="submit"
                disabled={authPending}
                pending={authPending && authPressed === "email"}
                className="w-full justify-center"
              >
                {authMode === "signup"
                  ? t("career.chat.career_timeline_section.06wb0ci", "회원가입")
                  : t("career.chat.career_timeline_section.074rfeb", "로그인")}
              </PrimaryButton>
            </form>

            <div className="mt-4 text-sm text-neutral-muted">
              {authMode === "signup"
                ? t(
                    "career.chat.career_timeline_section.0jstyw1",
                    "이미 계정이 있으신가요?"
                  )
                : t(
                    "career.chat.career_timeline_section.09zvq4w",
                    "첫 방문이신가요?"
                  )}{" "}
              <BareButton
                type="button"
                onClick={() =>
                  setAuthMode((prev) =>
                    prev === "signin" ? "signup" : "signin"
                  )
                }
                disabled={authPending}
                className="font-medium text-neutral-primary underline underline-offset-4"
              >
                {authMode === "signup"
                  ? t("career.chat.career_timeline_section.074rfeb", "로그인")
                  : t(
                      "career.chat.career_timeline_section.06wb0ci",
                      "회원가입"
                    )}
              </BareButton>
            </div>

            {authError && (
              <div className="mt-4 border border-critical/30 bg-critical-faded px-4 py-3 text-sm text-critical">
                {authError}
              </div>
            )}
            {authInfo && (
              <div className="mt-4 border border-neutral-1000-a05 bg-bg-floating px-4 py-3 text-sm text-neutral-soft">
                {authInfo}
              </div>
            )}
          </TimelinePanel>
        </div>
      </div>
    );
  }

  const timeline = (
    <div
      ref={scrollRef}
      data-career-timeline
      onScroll={handleTimelineScroll}
      className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-0 pt-4 scrollbar-thin scrollbar-thumb-neutral-1000-a10 scrollbar-track-transparent", typography.className)}
      style={timelineStyle}
    >
      {hasOlderMessages && (
        <div ref={historyStartRef} className="pointer-events-none relative h-px">
          {loadingOlderMessages && (
            <div
              role="status"
              className="absolute inset-x-0 bottom-0 flex justify-center text-neutral-muted"
            >
              <Loader2
                aria-hidden="true"
                className="size-4 motion-safe:animate-spin"
              />
              <span className="sr-only">
                {t("career.chat.career_timeline_section.0bh3gyc", "불러오는 중...")}
              </span>
            </div>
          )}
        </div>
      )}
      <div ref={timelineContentRef} className={cn("mx-auto flex w-full max-w-[var(--career-chat-content-max-width)] flex-col gap-2 px-5 py-1", dots && DOTS_CHAT.rows)}>
        {sessionPending && !hasTimelineMessages && (
          <div className="flex min-h-[52vh] items-center justify-center">
            <FaceLoading
              label={t(
                "career.chat.career_timeline_section.1qh8yei",
                "하퍼가 들어오고 있습니다..."
              )}
            />
          </div>
        )}

        {hasTimelineMessages ? (
          <TimelineMessageList
            messages={timelineMessages}
            assistantTyping={assistantTyping}
            thinkingLogsByMessageId={thinkingLogsByMessageId}
            assistantChoiceActionsDisabled={assistantChoiceActionsDisabled}
            onDeleteMessage={onDeleteMessage ? handleDeleteTimelineMessage : undefined}
            onReactToMessage={onReactToMessage}
            onSelectAssistantChoice={handleSelectAssistantChoice}
            onSelectReengagementAction={handleSelectReengagementAction}
            onRegenerateOnboardingWrapup={onRegenerateOnboardingWrapup}
            onCancelActiveRecommendationSearch={
              onCancelActiveRecommendationSearch
            }
            onboardingWrapupPending={onboardingWrapupPending}
            onStartCallMode={onStartCallMode}
            onStartConversationStarter={onStartConversationStarter}
            onUpdateCareerCoachingActivity={onUpdateCareerCoachingActivity}
            onSimulationAction={onSimulationAction}
            sessionReengagementActionMessageId={
              visibleSessionReengagementActionMessageId
            }
            isStartingCall={isStartingCall}
            onOpenOpportunity={handleOpenOpportunity}
          />
        ) : null}

        {(unlinkedOpportunityRuns ?? []).map((run) => (
          <RecommendationSearchStatusPanel
            key={`unlinked-opportunity-run-${run.id}`}
            active={run.active}
            relation="accepted"
            run={run}
          />
        ))}

        {showSessionReengagementPending &&
          (sessionReengagementRecommendationStatus ? (
            <RecommendationSearchStatusPanel
              active
              status={sessionReengagementRecommendationStatus}
            />
          ) : sessionReengagementThinkingLogs.length > 0 ? (
            <ThinkingLogPanel active logs={sessionReengagementThinkingLogs} />
          ) : (
            <TimelinePendingPanel
              label="Thinking..."
              detail={t(
                "career.common.career.1kdjvb7",
                "오랜만에 이어갈 대화를 준비하고 있어요."
              )}
            />
          ))}

        {callWrapUpPending && !sessionPending && stage !== "profile" && (
          <TimelinePendingPanel
            label="Call wrap-up..."
            detail={t(
              "career.common.career.1xci024",
              "통화 내용을 정리하고 다음 메시지를 준비하고 있어요."
            )}
          />
        )}

        {onboardingWrapupPending &&
          !callWrapUpPending &&
          !sessionPending &&
          stage !== "profile" && (
            <TimelinePendingPanel
              label="Thinking..."
              detail={t(
                "career.common.career.11j6jdx",
                "대화 내용을 정리하고 있어요."
              )}
            />
          )}

        {!sessionPending &&
          stage !== "profile" &&
          !onboardingWrapupPending &&
          !callWrapUpPending &&
          chatPending &&
          !timelineMessages.some(message => message.workPending) &&
          !assistantTyping && (
            <div className={timelineMessages.at(-1)?.role === "user" ? "mt-3" : undefined}>
              {activeRecommendationSearchStatus ? (
                <RecommendationSearchStatusPanel
                  active
                  onCancel={onCancelActiveRecommendationSearch}
                  status={activeRecommendationSearchStatus}
                />
              ) : activeThinkingLogs.length > 0 ? (
                <ThinkingLogPanel active logs={activeThinkingLogs} />
              ) : (
                <CareerWorkActivityStatus admitting />
              )}
            </div>
          )}

        {!sessionPending && stage !== "profile" && !onboardingWrapupPending &&
          !callWrapUpPending && !chatPending && !assistantTyping && (
            <CareerWorkActivity
              className={timelineMessages.at(-1)?.role === "user" ? "mt-3" : undefined}
              conversationId={conversationId}
              admitting={(chatAdmissionPending || awaitingFirstMessage) && !timelineMessages.some(message => message.workPending)}
              visibleReplyIds={timelineMessages.map(message => message.workReplyId ?? "")}
            />
          )}

        {profilePending && (
          <TimelinePanel className="max-w-[980px]">
            <div className="flex items-center gap-2 text-sm text-neutral-soft">
              <Loader2 className="h-4 w-4 animate-spin text-neutral-primary" />
              {t(
                "career.chat.career_timeline_section.0m1h5tz",
                "이력서와 링크 정보를 분석 중입니다..."
              )}
            </div>
            <div className="mt-5 grid gap-2 border-t border-neutral-1000-a05 pt-4">
              {loadingExamples.map((example) => (
                <div
                  key={example}
                  className="text-[14px] leading-7 text-neutral-muted"
                >
                  {example}
                </div>
              ))}
            </div>
          </TimelinePanel>
        )}

        {!profilePending && !sessionPending && stage === "profile" && (
          <TimelinePanel className="max-w-[980px]">
            <div className="grid gap-6">
              <section>
                <div className="text-[15px] font-medium text-neutral-primary">
                  {t(
                    "career.chat.career_timeline_section.0hahmkh",
                    "이력서 업로드"
                  )}
                </div>
                <div className="mt-1 text-[13px] leading-6 text-neutral-soft">
                  {t(
                    "career.chat.career_timeline_section.0ebbrm3",
                    "PDF, DOCX, TXT, MD · 최대 20MB"
                  )}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="career-resume-upload"
                    className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-neutral-1000-a10 bg-bg-floating px-4 text-sm text-neutral-primary transition-colors hover:border-neutral-400 hover:bg-bg-weak"
                  >
                    <Upload className="h-4 w-4" />
                    {t(
                      "career.chat.career_timeline_section.1gfaiqo",
                      "파일 선택"
                    )}
                  </label>
                  <UiInput
                    unstyled
                    id="career-resume-upload"
                    type="file"
                    accept=".pdf,.docx,.txt,.md"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      if (
                        file &&
                        file.size > MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES
                      ) {
                        showToast({
                          message: t(
                            "career.resume_dropzone.file_too_large",
                            "이력서 파일은 최대 20MB까지 업로드할 수 있습니다."
                          ),
                          variant: "white",
                        });
                        event.currentTarget.value = "";
                        return;
                      }
                      onResumeFileChange(file);
                    }}
                  />
                  <div className="text-sm text-neutral-muted">
                    {resumeFile?.name ||
                      t(
                        "career.chat.career_timeline_section.0cx2fkc",
                        "선택된 파일 없음"
                      )}
                  </div>
                </div>
              </section>

              <section className="border-t border-neutral-1000-a05 pt-6">
                <div className="text-[15px] font-medium text-neutral-primary">
                  {t(
                    "career.chat.career_timeline_section.1ovt2je",
                    "주요 링크"
                  )}
                </div>
                <div className="mt-4 space-y-3">
                  {profileLinks.map((link, index) => (
                    <div
                      key={`profile-link-${index}`}
                      className="grid gap-2 md:grid-cols-[140px_minmax(0,1fr)_40px]"
                    >
                      <div className="pt-2 text-[14px] font-medium text-neutral-soft">
                        {careerLinkLabels[index] ??
                          t(
                            "career.chat.career_timeline_section.0ong27a",
                            "추가 링크"
                          )}
                      </div>
                      <Input
                        value={link}
                        onChange={(event) =>
                          onProfileLinkChange(index, event.target.value)
                        }
                        placeholder="https://"
                      />
                      {index >= careerLinkLabels.length ? (
                        <BareButton
                          type="button"
                          onClick={() => onRemoveProfileLink(index)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-neutral-1000-a10 bg-bg-floating text-neutral-soft transition-colors hover:border-neutral-400 hover:bg-bg-weak hover:text-neutral-primary"
                        >
                          <X className="h-4 w-4" />
                        </BareButton>
                      ) : (
                        <div />
                      )}
                    </div>
                  ))}
                </div>
                <MuteButton type="button" onClick={onAddProfileLink} size="sm">
                  <Plus className="h-4 w-4" />
                  {t(
                    "career.chat.career_timeline_section.1gvzqes",
                    "링크 추가"
                  )}
                </MuteButton>
              </section>

              {profileError ? (
                <div className="border border-critical/30 bg-critical-faded px-4 py-3 text-sm text-critical">
                  {profileError}
                </div>
              ) : null}

              <div className="border-t border-neutral-1000-a05 pt-5">
                <div className="text-[13px] leading-6 text-neutral-soft">
                  {t(
                    "career.chat.career_timeline_section.0n6afuz",
                    "이력서나 링크 하나만 있어도 우선 시작할 수 있습니다. 정보는 언제든지 바꿀 수 있습니다."
                  )}
                </div>
                <PrimaryButton
                  onClick={() => void onProfileSubmit()}
                  disabled={profilePending}
                  className="mt-4 w-full justify-center"
                >
                  {profilePending
                    ? t(
                        "career.chat.career_timeline_section.0hzihgh",
                        "분석 준비 중..."
                      )
                    : t(
                        "career.chat.career_timeline_section.0hfdmut",
                        "제출하기"
                      )}
                </PrimaryButton>
              </div>
            </div>
          </TimelinePanel>
        )}

        {sessionError && (
          <div className="border border-critical/30 bg-critical-faded px-4 py-3 text-sm text-critical">
            {sessionError}
          </div>
        )}

        {chatError && (
          <div className="border border-critical/30 bg-critical-faded px-4 py-3 text-sm text-critical">
            {chatError}
          </div>
        )}

        {showVoiceStartPrompt && (
          <div className="max-w-[620px]">
            <div className="md:text-[14px] text-[15px]">
              {t(
                "career.chat.career_timeline_section.0ijd99q",
                "좋은 회사와 역할, 기회를 연결해드리기 위해 5분 커리어 인터뷰를 통해 몇가지 질문을 더 드리고 싶어요."
              )}
              <br />
              {t(
                "career.chat.career_timeline_section.0g10mif",
                "희망 역할과 피하고 싶은 조건만 짧게 확인할게요."
              )}
            </div>
            <div className="mt-5 flex flex-row gap-2">
              <PrimaryButton
                onClick={() => onStartCallMode?.()}
                disabled={isConversationActionLocked}
                className="w-fit justify-center"
              >
                {isStartingCall
                  ? t(
                      "career.common.career_chat_panel.1q1egw3",
                      "통화 연결 중..."
                    )
                  : callWrapUpPending
                    ? t(
                        "career.chat.career_timeline_section.0twh3v7",
                        "정리 중..."
                      )
                    : t(
                        "career.chat.career_timeline_section.0ai2d9e",
                        "전화로 시작"
                      )}
              </PrimaryButton>
              <SecondaryButton
                onClick={onUseChatOnly}
                disabled={isConversationActionLocked}
                className="w-fit justify-center"
              >
                {isConversationActionLocked
                  ? t(
                      "career.chat.career_timeline_section.0l0nx9g",
                      "준비 중..."
                    )
                  : t(
                      "career.chat.career_timeline_section.1xcwt3x",
                      "채팅으로 시작"
                    )}
              </SecondaryButton>
              <SecondaryButton
                onClick={() => void onPauseOnboarding()}
                disabled={onboardingPausePending}
                className="w-fit justify-center"
              >
                {onboardingPausePending
                  ? t(
                      "career.chat.career_timeline_section.0l0nx9g",
                      "준비 중..."
                    )
                  : t(
                      "career.chat.career_timeline_section.0v3ly8r",
                      "우선 종료하고 나중에 이어할게요."
                    )}
              </SecondaryButton>
            </div>
          </div>
        )}

        {showInterestSelector && (
          <div className="max-w-[900px]">
            <div className="text-[12px] font-medium text-neutral-soft">
              {t(
                "career.chat.career_timeline_section.0dm46ie",
                "복수 선택 가능"
              )}
            </div>

            <div className="mt-3 space-y-2 flex flex-col">
              {TALENT_ONBOARDING_INTEREST_OPTIONS.map((option) => {
                const selected = selectedInterestOptions.includes(option.id);
                const label = m.career?.[option.labelKey] ?? option.label;
                return (
                  <InterestChoiceButton
                    key={option.id}
                    selected={selected}
                    onClick={() => handleToggleInterestOption(option.id)}
                    disabled={onboardingPausePending}
                  >
                    {label}
                  </InterestChoiceButton>
                );
              })}
            </div>

            <PrimaryButton
              onClick={() => void handleSubmitInterestOptions()}
              disabled={
                onboardingPausePending || selectedInterestOptions.length === 0
              }
              className="mt-5 w-fit justify-center"
            >
              {onboardingPausePending
                ? t(
                    "career.profile.career_profile_settings_section.08zy6at",
                    "저장 중..."
                  )
                : t(
                    "career.chat.career_timeline_section.1r3zjih",
                    "선택 저장하기"
                  )}
            </PrimaryButton>
          </div>
        )}

        {showContinueConversation && (
          <TimelinePanel className="max-w-[620px] p-0">
            <div className="text-[14px] leading-7 text-neutral-primary">
              {t(
                "career.chat.career_timeline_section.171qysx",
                "5분 커리어 인터뷰가 아직 완료되지 않았어요."
              )}
              <br />
              {t(
                "career.chat.career_timeline_section.1go05rp",
                "이어서 답변하면 맞춤 기회 탐색을 시작할 수 있습니다."
              )}
            </div>
            <PrimaryButton
              onClick={() => void onContinueOnboardingConversation()}
              disabled={onboardingBeginPending}
              className="mt-4 justify-center"
            >
              {onboardingBeginPending
                ? t("career.chat.career_timeline_section.0l0nx9g", "준비 중...")
                : t(
                    "career.chat.career_timeline_section.079zqvv",
                    "대화 이어가기"
                  )}
            </PrimaryButton>
          </TimelinePanel>
        )}
      </div>
    </div>
  );

  return (
    <>
      {timeline}
      {!stickToBottom && (
        <MuteButton
          variant="glass"
          aria-label={t(
            "career.chat.career_timeline_section.jump_to_latest",
            "최신 메시지로 이동"
          )}
          // Right edge on the composer's: centered at --career-chat-width inside its 20px (md:px-5) side padding.
          className="absolute right-4 bottom-[calc(var(--career-composer-height,0px)+0.75rem)] z-10 size-9 md:right-[max(1.25rem,calc((100%-var(--career-chat-width))/2))]"
          onClick={handleJumpToLatest}
        >
          <ChevronDown aria-hidden="true" className="size-4.5" />
        </MuteButton>
      )}
    </>
  );
};

export default React.memo(CareerTimelineSection);
