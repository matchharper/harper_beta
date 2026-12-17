import { useShallow } from "zustand/react/shallow";
import { InternalCallAnswersSlot } from "./InternalCallAnswers";
import { useCareerFormPanel } from "./CareerFormPanel";
import { CareerAnimatedRegion } from "../CareerAnimatedRegion";
import { CareerDailyExternalStatus } from "../CareerDailyExternalRecommendations";
import React, {
  KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUp,
  AudioLines,
  Building2,
  Check,
  Clock3,
  FileUp,
  Loader2,
  Plus,
  Square,
  X,
} from "lucide-react";
import { useRouter } from "next/router";
import {
  useCareerChatPanelContext,
  type CareerChatPanelCoreContextValue,
} from "@/components/career/CareerChatPanelContext";
import { useCareerComposerReply } from "@/components/career/CareerComposerReplyContext";
import { useCareerProfileContext } from "@/components/career/CareerSidebarContext";
import { isOnboardingPaused } from "@/hooks/career/careerHelpers";
import { cn } from "@/lib/utils";
import { ActionButton, BareButton, MuteButton } from "@/components/ui/button";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { ChatComposerFrame } from "@/components/chat/ChatComposer";
import {
  ChatComposerActionMenu,
  type ChatComposerActionMenuItem,
} from "@/components/chat/ChatComposerActionMenu";
import { ChatComposerTokenOverlay } from "@/components/chat/ChatComposerTokenOverlay";
import { Input } from "@/components/ui/input";
import {
  ChatComposerPicker,
  type ChatComposerPickerItem,
  useChatComposerPickerKeyboard,
} from "@/components/chat/ChatComposerPicker";
import {
  filterCareerOpportunityMentions,
  useCareerOpportunityMentions,
} from "@/hooks/career/useCareerOpportunityMentions";
import { getCareerOpportunityTypeShortLabel } from "@/components/career/opportunityTypeMeta";
import {
  applyChatComposerPickerSelection,
  getChatComposerTriggerSearch,
} from "@/lib/chat/composerPicker";
import { getDisplayableCompanyLogoUrl } from "@/lib/imageUrl";
import { useChatComposerTokens } from "@/hooks/chat/useChatComposerTokens";
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import type { ChatComposerToken } from "@/lib/chat/composerTokens";
import { CareerQueuedMessageList } from "./CareerQueuedMessageList";
import { CareerApplicationBrowserDock, CareerApplicationProgressPanel } from "./CareerApplicationProgressPanel";
import {
  toCareerPendingActionReference,
  type CareerComposerPendingAction,
  type CareerExploreReplyAction,
  type CareerPendingAction,
  type CareerPendingCompanyRequestAction,
  type CareerPendingFitQuestionAction,
  type CareerPendingInternalOpportunityAction,
} from "@/lib/career/pendingActions";
import {
  CareerPendingActionContextCard,
  CareerPendingActionQuote,
  CareerReplyTargetCard,
} from "./CareerPendingActionContextCard";
import { getCareerWorkspaceTabFromPath } from "../CareerWorkspaceNav";
import type { CareerComposerReplyTarget } from "@/components/career/types";
import ChatAttachmentDraftList from "@/components/chat/ChatAttachmentDraftList";
import {
  createDraftFileAttachment,
  dedupeDraftAttachments,
  type DraftChatAttachment,
} from "@/lib/chat/attachmentClient";
import { MAX_CAREER_MESSAGE_ATTACHMENTS } from "@/lib/career/messageAttachments";
import { showToast } from "@/components/toast/toast";
import { MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES } from "@/lib/talentOnboarding/documentUploadLimits";
import { OpportunityLearnMoreButton } from "@/components/career/history/OpportunityAskActions";
import { useCareerDotsSkin } from "@/components/career/dots/CareerDotsSkin";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";
import { shouldShowCareerComposerRoleActions } from "@/lib/career/composerRoleActions";
import { useMessages } from "@/i18n/useMessage";
import {
  useCareerDictation,
  useDictationSupported,
  type CareerDictationError,
} from "@/hooks/career/useCareerDictation";
import CareerDictationWaveform from "./CareerDictationWaveform";
import { flushDocumentEdits } from "../documents/documentEditing";

const RECENT_CHAT_HISTORY_WINDOW_MS = 60 * 60 * 1000;
const CAREER_COMPOSER_MAX_ROWS = 4;
const CAREER_CHAT_FILE_ACCEPT =
  ".pdf,.doc,.docx,.txt,.md,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg";
const CAREER_RESUME_FILE_ACCEPT = ".pdf,.doc,.docx,.txt,.md";

/**
 * Theme B's composer, over ChatComposerFrame's own layout (components/chat/ChatComposer.tsx). `max-md:` is a phone;
 * "collapsed" is the one-line pill a phone shows before it is tapped.
 *
 * The phone's text is 16px on purpose: iOS Safari zooms the page into any field whose text is under 16px when it is
 * tapped. The desktop writes at 15px, the size the chat reads in.
 */
const DOTS_COMPOSER = {
  // Its hairline darkens while it is being typed in. `!`: theme A's focus ring for the composer
  // (career-floating-sky.css) sits outside Tailwind's layer.
  frame: "focus-within:shadow-[0_0_0_1px_var(--career-dots-border-heavy),var(--career-dots-elevation-1)]!",
  // What is typed and the placeholder, at one size and weight. The token overlay draws the same text, so it takes
  // the same classes (`text`), or its highlighted opportunities would drift off the typed ones.
  text: "text-base leading-6 font-dots-medium md:text-[15px] lg:text-[15px]",
  placeholder: "placeholder:text-base placeholder:font-dots-medium md:placeholder:text-[15px]",
  // The collapsed pill is 48px: 12px above and below the 24px line.
  collapsed: "max-md:group-data-[expanded=false]/chat-composer:py-3",
  // What the next message answers (a reply, a 할 일) and any files sit 10px in from the composer's edge, 8px apart.
  context: "grid gap-2 px-2.5 pt-2.5",
} as const;
type CareerComposerOpportunityMention = CareerOpportunityMention & {
  isClickable?: boolean;
};

/** A message taken out of the composer, sent now or after the running turn. */
type CareerComposerSubmission = {
  id: string;
  conversationId: string | null | undefined;
  text: string;
  files: DraftChatAttachment[];
  link: string;
  tokens: ChatComposerToken<CareerComposerOpportunityMention>[];
  pendingAction:
    | CareerPendingCompanyRequestAction
    | CareerPendingFitQuestionAction
    | import("@/lib/career/actionItems").CareerHighlightedAction
    | CareerExploreReplyAction
    | null;
  viewedRoleId?: string;
  /** The form open beside the chat (CareerFormPanel) when it was written. */
  viewedFormId?: number;
  /** The document page open when it was written. */
  viewedDocumentId?: string;
  /** Written about their criteria, from 수정 on 원하는 조건. */
  aboutBrief?: boolean;
  /** The message or opportunity it was written about (theme B). */
  replyTarget: CareerComposerReplyTarget | null;
};

export type CareerComposerPendingActionHandler = (
  action: CareerComposerPendingAction
) => void;

type CareerComposerSectionProps = {
  showConversationActions?: boolean;
  onMessageSubmit?: () => void;
  onPendingActionHandlerChange?: (
    handler: CareerComposerPendingActionHandler | null
  ) => void;
};

const createComposerTokenId = (prefix: string) => {
  const randomId = globalThis.crypto?.randomUUID?.();
  return `${prefix}:${randomId ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
};

const selectComposerChat = (chat: CareerChatPanelCoreContextValue) => ({
  user: chat.user,
  conversationId: chat.conversationId,
  stage: chat.stage,
  isOnboardingDone: chat.isOnboardingDone,
  sessionPending: chat.sessionPending,
  profilePending: chat.profilePending,
  chatPending: chat.chatPending,
  onCancelChat: chat.onCancelChat,
  canStopChat: chat.canStopChat,
  stopPending: chat.stopPending,
  sessionReengagementPending: chat.sessionReengagementPending,
  assistantTyping: chat.assistantTyping,
  initialChatDraft: chat.initialChatDraft,
  initialChatDraftKey: chat.initialChatDraftKey,
  initialChatOpportunityMention: chat.initialChatOpportunityMention,
  initialChatDraftReplace: chat.initialChatDraftReplace,
  onboardingBeginPending: chat.onboardingBeginPending,
  onboardingWrapupPending: chat.onboardingWrapupPending,
  callStartPending: chat.callStartPending,
  callWrapUpPending: chat.callWrapUpPending,
  forceCompletePending: chat.forceCompletePending,
  interviewProgress: chat.interviewProgress,
  onboardingPausePending: chat.onboardingPausePending,
  showVoiceStartPrompt: chat.showVoiceStartPrompt,
  inputMode: chat.inputMode,
  onSendChatMessage: chat.onSendChatMessage,
  onRunSessionReengagement: chat.onRunSessionReengagement,
  onStartCallMode: chat.onStartCallMode,
  onStartConversationStarter: chat.onStartConversationStarter,
  onOpenHistoryOpportunity: chat.onOpenHistoryOpportunity,
  onForceCompleteOnboarding: chat.onForceCompleteOnboarding,
});

type CareerComposerContentProps = CareerComposerSectionProps & {
  chat: ReturnType<typeof selectComposerChat>;
  onboardingPaused: boolean;
  hasRecentChatHistory: boolean;
} & Pick<
    ReturnType<typeof useCareerProfileContext>,
    "onSaveTalentProfile" | "profileSavePending"
  >;

const CareerComposerSection = (props: CareerComposerSectionProps) => {
  const panel = useCareerChatPanelContext();
  const chat = useShallow(selectComposerChat)(panel);
  const [recentChatCutoffMs] = useState(
    () => Date.now() - RECENT_CHAT_HISTORY_WINDOW_MS
  );
  const { onSaveTalentProfile, profileSavePending } = useCareerProfileContext();
  const hasRecentChatHistory = panel.messages.some((message) => {
    if ((message.messageType ?? "chat") !== "chat") return false;
    const createdAtMs = Date.parse(message.createdAt);
    return Number.isFinite(createdAtMs) && createdAtMs > recentChatCutoffMs;
  });
  return (
    <CareerComposerContent
      {...props}
      chat={chat}
      onSaveTalentProfile={onSaveTalentProfile}
      profileSavePending={profileSavePending}
      onboardingPaused={isOnboardingPaused(panel.messages)}
      hasRecentChatHistory={hasRecentChatHistory}
    />
  );
};

const CareerComposerContent = React.memo(function CareerComposerContent({
  showConversationActions = true,
  onMessageSubmit,
  onPendingActionHandlerChange,
  chat,
  onSaveTalentProfile,
  profileSavePending,
  onboardingPaused,
  hasRecentChatHistory,
}: CareerComposerContentProps) {
  const {
    user,
    conversationId,
    stage,
    isOnboardingDone,
    sessionPending,
    profilePending,
    chatPending,
    onCancelChat,
    canStopChat,
    stopPending,
    sessionReengagementPending,
    assistantTyping,
    initialChatDraft,
    initialChatDraftKey,
    initialChatOpportunityMention,
    initialChatDraftReplace = false,
    onboardingBeginPending,
    onboardingWrapupPending,
    callStartPending = false,
    callWrapUpPending = false,
    forceCompletePending = false,
    interviewProgress,
    onboardingPausePending,
    showVoiceStartPrompt,
    inputMode,
    onSendChatMessage,
    onRunSessionReengagement,
    onStartCallMode,
    onStartConversationStarter,
    onOpenHistoryOpportunity,
    onForceCompleteOnboarding,
  } = chat;
  const t = useCareerT();
  const dotsSkin = useCareerDotsSkin();
  const router = useRouter();
  const formPanel = useCareerFormPanel();
  const opportunityMentionListId = useId();
  const companyJobsOpportunity = useCareerWorkspaceUiStore(
    (state) => state.companyJobsOpportunity
  );
  const currentRoleActionOpportunity = useCareerWorkspaceUiStore(
    (state) => state.desktopRoleActionOpportunity
  );
  const currentRoleActionScope = useCareerWorkspaceUiStore(
    (state) => state.desktopRoleActionScope
  );

  const desktopRoleActionOpportunity =
    companyJobsOpportunity ?? currentRoleActionOpportunity;
  // On a company's page the button asks about the company.
  const roleActionAboutCompany =
    Boolean(companyJobsOpportunity) || currentRoleActionScope === "company";

  const logCareerEvent = useCareerLogEvent();

  const initialDraftText = initialChatDraft?.trim() ?? "";
  const [draft, setDraft] = useState(() => initialDraftText);
  const [opportunityMentionSearch, setOpportunityMentionSearch] = useState<{
    query: string;
    start: number;
  } | null>(null);
  const [chatLinkDraft, setChatLinkDraft] = useState("");
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [fileUploadPending, setFileUploadPending] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<DraftChatAttachment[]>([]);
  const [queuedSubmissions, setQueuedSubmissions] = useState<
    CareerComposerSubmission[]
  >([]);
  const [queuedDispatchPending, setQueuedDispatchPending] = useState(false);
  const [mobileActionMenuOpen, setMobileActionMenuOpen] = useState(false);
  const [desktopActionMenuOpen, setDesktopActionMenuOpen] = useState(false);
  const [selectedPendingAction, setSelectedPendingAction] = useState<
    | CareerPendingCompanyRequestAction
    | CareerPendingFitQuestionAction
    | import("@/lib/career/actionItems").CareerHighlightedAction
    | CareerExploreReplyAction
    | null
  >(null);
  const [pendingQuestionExpanded, setPendingQuestionExpanded] = useState(false);
  const { replyTarget, setReplyTarget } = useCareerComposerReply();
  const [shownReplyTarget, setShownReplyTarget] = useState(replyTarget);
  if (shownReplyTarget !== replyTarget) {
    setShownReplyTarget(replyTarget);
    // One thing at a time is being answered: a newly chosen message or opportunity replaces a selected request.
    if (replyTarget) {
      setSelectedPendingAction(null);
      setPendingQuestionExpanded(false);
    }
  }
  const pendingActionHandlerRef =
    useRef<CareerComposerPendingActionHandler | null>(null);
  const [resumeInterviewRequest, setResumeInterviewRequest] = useState<{
    conversationId: string | null;
    requested: boolean;
  }>({
    conversationId: null,
    requested: false,
  });
  const [textareaResetVersion, setTextareaResetVersion] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const actionMenuFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingResumeRequestTokenRef = useRef<string | null>(null);
  const opportunityMentionHighlightRef = useRef<HTMLDivElement | null>(null);
  const handleMobileActionMenuOpenChange = useCallback(
    (open: boolean) => {
      setMobileActionMenuOpen(open);
      if (open) logCareerEvent("click_chat_composer_add");
    },
    [logCareerEvent]
  );
  const handleDesktopActionMenuOpenChange = useCallback(
    (open: boolean) => {
      setDesktopActionMenuOpen(open);
      if (open) logCareerEvent("click_chat_composer_add");
    },
    [logCareerEvent]
  );
  const handleComposerActionMenuItemSelect = useCallback(
    (item: ChatComposerActionMenuItem) => {
      logCareerEvent("click_chat_composer_action_menu_item", {
        actionId: item.id,
      });
    },
    [logCareerEvent]
  );
  const opportunityTokens =
    useChatComposerTokens<CareerComposerOpportunityMention>({
      onValueChange: setDraft,
      textareaRef,
      value: draft,
    });
  const isComposingRef = useRef(false);
  const { locale } = useMessages();
  const dictationSupported = useDictationSupported();
  const dictation = useCareerDictation({
    lang: locale === "ko" ? "ko-KR" : locale === "en" ? "en-US" : locale,
    onText: (value) => {
      opportunityTokens.updateValue(value);
      window.requestAnimationFrame(() => {
        const textarea = textareaRef.current;
        if (textarea) textarea.scrollTop = textarea.scrollHeight;
      });
    },
    onError: (error: CareerDictationError) => {
      showToast({
        message:
          error === "not-allowed"
            ? t(
                "career.chat.career_composer_section.dictation_not_allowed",
                "마이크 권한을 허용하면 말로 입력할 수 있어요."
              )
            : error === "unsupported"
              ? t(
                  "career.chat.career_composer_section.dictation_unsupported",
                  "이 브라우저에서는 음성 입력을 쓸 수 없어요."
                )
              : t(
                  "career.chat.career_composer_section.dictation_failed",
                  "음성을 받아 적지 못했어요. 다시 시도해 주세요."
                ),
        variant: "white",
      });
    },
  });
  const isDictating = dictation.state !== "idle";
  const initialDraftFocusKey =
    initialChatDraftKey?.trim() || initialDraftText || null;
  const focusedInitialDraftKeyRef = useRef<string | null>(null);
  const appliedInitialDraftKeyRef = useRef(
    initialChatDraftKey?.trim() || initialDraftText || null
  );
  const appliedInitialDraftTextRef = useRef(initialDraftText);
  const appliedInitialOpportunityMentionKeyRef = useRef<string | null>(null);
  const isStartingCall =
    (onboardingBeginPending && !callWrapUpPending) || callStartPending;
  const isWorkflowPending = isStartingCall || callWrapUpPending;

  const isTextInputLocked =
    !user ||
    !conversationId ||
    sessionPending ||
    stage === "profile" ||
    showVoiceStartPrompt ||
    profilePending ||
    isWorkflowPending ||
    onboardingPausePending;
  const isComposerActionLocked =
    isTextInputLocked || stopPending;
  const isComposerBusy =
    chatPending || assistantTyping;
  const opportunityMentions = useCareerOpportunityMentions({
    enabled: Boolean(opportunityMentionSearch) && !isTextInputLocked,
    userId: user?.id,
  });
  const mentionQuery = opportunityMentionSearch?.query ?? "";
  const mentionOpportunities = useMemo(
    () =>
      filterCareerOpportunityMentions(
        opportunityMentions.opportunities,
        mentionQuery
      ),
    [opportunityMentions.opportunities, mentionQuery]
  );
  const resumeInterviewRequested =
    resumeInterviewRequest.requested &&
    resumeInterviewRequest.conversationId === conversationId;

  const syncOpportunityMentionHighlight = useCallback(
    (textarea: HTMLTextAreaElement | null) => {
      const highlight = opportunityMentionHighlightRef.current;
      if (!textarea || !highlight) return;

      highlight.style.left = `${textarea.offsetLeft}px`;
      highlight.style.top = `${textarea.offsetTop}px`;
      highlight.style.width = `${textarea.clientWidth}px`;
      highlight.style.height = `${textarea.clientHeight}px`;
      highlight.scrollTop = textarea.scrollTop;
    },
    []
  );

  useLayoutEffect(() => {
    syncOpportunityMentionHighlight(textareaRef.current);
  }, [draft, syncOpportunityMentionHighlight]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || !window.ResizeObserver) return;
    const observer = new window.ResizeObserver(() =>
      syncOpportunityMentionHighlight(textarea)
    );
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [syncOpportunityMentionHighlight]);

  useEffect(() => {
    if (!initialDraftFocusKey) return;
    let animationFrameId: number | null = null;

    if (
      inputMode !== "text" ||
      isTextInputLocked ||
      focusedInitialDraftKeyRef.current === initialDraftFocusKey
    ) {
      return;
    }

    focusedInitialDraftKeyRef.current = initialDraftFocusKey;
    animationFrameId = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });

    return () => {
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }
    };
  }, [initialDraftFocusKey, inputMode, isTextInputLocked]);

  // Choosing what to reply to (on a message, on an opportunity) puts the cursor in the input.
  useEffect(() => {
    if (!replyTarget) return;
    const animationFrameId = window.requestAnimationFrame(() =>
      textareaRef.current?.focus()
    );
    return () => window.cancelAnimationFrame(animationFrameId);
  }, [replyTarget]);

  useEffect(() => {
    const nextInitialDraftKey =
      initialChatDraftKey?.trim() || initialDraftText || null;
    if (!nextInitialDraftKey) return;
    if (appliedInitialDraftKeyRef.current === nextInitialDraftKey) return;

    const previousInitialDraftText = appliedInitialDraftTextRef.current;
    appliedInitialDraftKeyRef.current = nextInitialDraftKey;
    appliedInitialDraftTextRef.current = initialDraftText;

    setDraft((currentDraft) => {
      if (initialChatDraftReplace) return initialDraftText;
      if (currentDraft && currentDraft !== previousInitialDraftText) {
        return currentDraft;
      }
      return initialDraftText;
    });
  }, [initialChatDraftKey, initialChatDraftReplace, initialDraftText]);

  useEffect(() => {
    const mentionLabel = initialChatOpportunityMention?.label.trim() ?? "";
    const mentionRoleId = initialChatOpportunityMention?.roleId.trim() ?? "";
    if (!initialDraftFocusKey || !mentionLabel || !mentionRoleId) return;
    if (draft !== initialDraftText) return;

    const mentionKey = `${initialDraftFocusKey}:${mentionRoleId}:${mentionLabel}`;
    if (appliedInitialOpportunityMentionKeyRef.current === mentionKey) return;

    const start = initialDraftText.indexOf(mentionLabel);
    if (start < 0) return;

    appliedInitialOpportunityMentionKeyRef.current = mentionKey;
    opportunityTokens.replaceTokens([
      {
        data: {
          isClickable: false,
          label: mentionLabel,
          roleId: mentionRoleId,
          ...(initialChatOpportunityMention?.targetKind
            ? { targetKind: initialChatOpportunityMention.targetKind }
            : {}),
        },
        end: start + mentionLabel.length,
        id: `official-job:${mentionRoleId}`,
        start,
        text: mentionLabel,
      },
    ]);
  }, [
    draft,
    initialChatOpportunityMention,
    initialDraftFocusKey,
    initialDraftText,
    opportunityTokens,
  ]);

  const composerPlaceholder = (() => {
    if (isDictating) {
      return t(
        "career.chat.career_composer_section.dictation_listening",
        "듣고 있어요. 편하게 말씀해 주세요."
      );
    }
    if (!user) {
      return t(
        "career.chat.career_composer_section.1g4p5ul",
        "로그인 후 대화를 시작할 수 있습니다."
      );
    }
    if (stage === "profile") {
      return t(
        "career.chat.career_composer_section.19raxy2",
        "기본 정보 제출 후 대화가 시작됩니다."
      );
    }
    if (showVoiceStartPrompt) {
      return t(
        "career.chat.career_composer_section.1i8zl29",
        "아래 시작 버튼으로 대화를 시작해 주세요."
      );
    }
    if (callWrapUpPending) {
      return t(
        "career.chat.career_composer_section.0bxwclq",
        "통화 내용을 정리하는 중입니다."
      );
    }
    if (onboardingWrapupPending) {
      return t(
        "career.chat.career_composer_section.0bxwclq",
        "통화 내용을 정리하는 중입니다."
      );
    }
    if (onboardingPaused) {
      return t(
        "career.chat.career_composer_section.1rqak4s",
        "바로 입력하면 대화가 이어집니다."
      );
    }
    if (profilePending) {
      return t(
        "career.chat.career_composer_section.041n9nc",
        "이력서와 링크를 분석 중입니다."
      );
    }
    if (selectedPendingAction) {
      return t(
        "career.chat.career_composer_section.selected_request_placeholder",
        "선택한 요청에 바로 답변해 주세요."
      );
    }
    return t(
      "career.chat.career_composer_section.017fk2m",
      "무엇이든 요청하세요"
    );
  })();

  const hasDraftText = draft.trim().length > 0;
  const hasSendableDraft = hasDraftText || pendingFiles.length > 0;

  const showInterviewComposerFrame =
    Boolean(user) &&
    stage === "chat" &&
    !isOnboardingDone &&
    !showVoiceStartPrompt &&
    inputMode === "text";
  const showManualCompletionAction =
    showInterviewComposerFrame &&
    interviewProgress.canForceComplete &&
    Boolean(onForceCompleteOnboarding);
  const showResumeInterviewAction =
    showInterviewComposerFrame &&
    !hasRecentChatHistory &&
    Boolean(onRunSessionReengagement);
  const resumeInterviewDisabled =
    resumeInterviewRequested ||
    sessionReengagementPending ||
    isComposerActionLocked ||
    onboardingWrapupPending ||
    onboardingPausePending;
  const manualCompletionDisabled =
    forceCompletePending ||
    onboardingWrapupPending ||
    chatPending ||
    assistantTyping;

  const closeOpportunityMentionPicker = useCallback(
    () => setOpportunityMentionSearch(null),
    []
  );
  const handleSelectOpportunityMention = useCallback(
    (opportunity: (typeof mentionOpportunities)[number]) => {
      if (!opportunityMentionSearch) return;
      const textarea = textareaRef.current;
      const currentDraft = textarea?.value ?? draft;
      const cursor = textarea?.selectionStart ?? currentDraft.length;
      const label = `${opportunity.companyName} · ${opportunity.title}`;
      const selection = applyChatComposerPickerSelection({
        cursor,
        search: opportunityMentionSearch,
        selectedText: label,
        value: currentDraft,
      });
      opportunityTokens.insertToken({
        cursor: selection.cursor,
        data: { label, roleId: opportunity.roleId },
        end: selection.selectedEnd,
        id: createComposerTokenId(opportunity.id),
        start: selection.selectedStart,
        text: label,
        value: selection.value,
      });
      closeOpportunityMentionPicker();
    },
    [
      closeOpportunityMentionPicker,
      draft,
      opportunityMentionSearch,
      opportunityTokens,
    ]
  );
  const opportunityPickerItems: ChatComposerPickerItem[] = [
    {
      id: "title",
      text: t(
        "career.chat.career_composer_section.opportunity_picker_title",
        "추천 기회"
      ),
      trailingText:
        mentionOpportunities.length > 0
          ? t(
              "career.chat.career_composer_section.opportunity_picker_count",
              "{count}개",
              { values: { count: mentionOpportunities.length } }
            )
          : undefined,
      type: "text",
    },
    ...(opportunityMentions.isPending && mentionOpportunities.length === 0
      ? [
          {
            announcement: "status" as const,
            icon: <Loader2 className="animate-spin" />,
            id: "loading",
            text: t(
              "career.chat.career_composer_section.opportunity_picker_loading",
              "추천 기회를 불러오는 중"
            ),
            type: "text" as const,
          },
        ]
      : opportunityMentions.error && mentionOpportunities.length === 0
        ? [
            {
              announcement: "alert" as const,
              id: "error",
              text: t(
                "career.chat.career_composer_section.opportunity_picker_error",
                "추천 기회를 불러오지 못했습니다."
              ),
              tone: "critical" as const,
              type: "text" as const,
            },
          ]
        : mentionOpportunities.length === 0
          ? [
              {
                id: "empty",
                text: t(
                  "career.chat.career_composer_section.opportunity_picker_empty",
                  "추천된 기회가 없습니다."
                ),
                type: "text" as const,
              },
            ]
          : mentionOpportunities.map((opportunity) => {
              const companyLogoUrl = getDisplayableCompanyLogoUrl(
                opportunity.companyLogoUrl
              );
              return {
                icon: <Building2 />,
                id: opportunity.id,
                imageAlt: "",
                imageSrc: companyLogoUrl,
                onSelect: () => handleSelectOpportunityMention(opportunity),
                subText: opportunity.companyName,
                text: opportunity.title,
                trailingText: getCareerOpportunityTypeShortLabel(
                  opportunity.opportunityType,
                  t
                ),
                type: "option" as const,
              };
            })),
    ...(opportunityMentions.hasNextPage
      ? [
          {
            disabled: opportunityMentions.isFetchingNextPage,
            icon: opportunityMentions.isFetchingNextPage ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Plus className="h-5 w-5" strokeWidth={1.6} />
            ),
            id: "load-more",
            onSelect: () => {
              void opportunityMentions.fetchNextPage();
            },
            text: t(
              "career.chat.career_composer_section.opportunity_picker_load_more",
              "더 불러오기"
            ),
            type: "action" as const,
          },
        ]
      : []),
  ];
  const {
    activeDescendantId: opportunityMentionActiveDescendantId,
    highlightedIndex: opportunityMentionHighlightedIndex,
    navigationDirection: opportunityMentionNavigationDirection,
    onKeyDown: handleOpportunityMentionKeyDown,
    resetHighlight: resetOpportunityMentionHighlight,
    setHighlightedIndex: setOpportunityMentionHighlightedIndex,
  } = useChatComposerPickerKeyboard({
    isOpen: Boolean(opportunityMentionSearch) && !isTextInputLocked,
    items: opportunityPickerItems,
    listId: opportunityMentionListId,
    onClose: closeOpportunityMentionPicker,
  });
  const updateOpportunityMentionSearch = useCallback(
    (value: string, cursor: number) => {
      setOpportunityMentionSearch(
        getChatComposerTriggerSearch({
          cursor,
          triggers: ["@"],
          value,
        })
      );
      resetOpportunityMentionHighlight();
    },
    [resetOpportunityMentionHighlight]
  );

  const resetDraftField = () => {
    setDraft("");
    opportunityTokens.resetTokens();
    closeOpportunityMentionPicker();
    setTextareaResetVersion((version) => version + 1);
  };

  const focusComposerAfterMenuSelection = useCallback(() => {
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const insertPendingOpportunityMention = useCallback(
    (action: CareerPendingInternalOpportunityAction) => {
      const existingToken = opportunityTokens.tokens.find(
        (token) => token.data.roleId === action.roleId
      );
      if (existingToken) {
        window.requestAnimationFrame(() => {
          textareaRef.current?.focus();
          textareaRef.current?.setSelectionRange(
            existingToken.end,
            existingToken.end
          );
        });
        return;
      }

      const textarea = textareaRef.current;
      const currentDraft = textarea?.value ?? draft;
      const cursor = textarea?.selectionStart ?? currentDraft.length;
      const before = currentDraft.slice(0, cursor);
      const after = currentDraft.slice(cursor);
      const leadingSpace = before && !/\s$/u.test(before) ? " " : "";
      const trailingSpace = after && /^\s/u.test(after) ? "" : " ";
      const label = `${action.companyName} · ${action.roleTitle}`;
      const selectedStart = before.length + leadingSpace.length;
      const selectedEnd = selectedStart + label.length;
      const value = `${before}${leadingSpace}${label}${trailingSpace}${after}`;

      opportunityTokens.insertToken({
        cursor: selectedEnd + trailingSpace.length,
        data: { label, roleId: action.roleId },
        end: selectedEnd,
        id: createComposerTokenId(action.id),
        start: selectedStart,
        text: label,
        value,
      });
      closeOpportunityMentionPicker();
    },
    [closeOpportunityMentionPicker, draft, opportunityTokens]
  );

  const handleOpenPendingOpportunity = (roleId: string) => {
    const normalizedRoleId = roleId.trim();
    if (!normalizedRoleId) return;
    if (onOpenHistoryOpportunity) {
      onOpenHistoryOpportunity(normalizedRoleId);
      return;
    }
    const query: Record<string, string> = {
      historyTab: "new",
      id: normalizedRoleId,
    };
    for (const key of ["invite", "mail", "email_onboarding"] as const) {
      const value = router.query[key];
      const singleValue = Array.isArray(value) ? value[0] : value;
      if (singleValue) query[key] = singleValue;
    }
    void router.push({ pathname: "/career/history", query }, undefined, {
      scroll: false,
      shallow: true,
    });
  };

  const handleSelectPendingAction = useCallback(
    (action: CareerPendingAction | CareerComposerPendingAction) => {
      if (
        action.kind === "action_item" &&
        action.action.type === "send_message"
      ) {
        void onSendChatMessage({
          text: action.action.text,
          actionItem: { id: action.id, revision: action.revision },
        });
        return;
      }
      if (action.kind === "career_check_in_call") {
        logCareerEvent("click_chat_composer_pending_call", {
          callId: action.callRequest.id,
          callKind: action.kind,
        });
        void onStartConversationStarter?.({
          mode: "call",
          starterId: "career_check_in",
        });
        return;
      }
      if (action.kind === "internal_opportunity_call") {
        logCareerEvent("click_chat_composer_pending_call", {
          callId: action.callRequest.id,
          roleId: action.callRequest.roleId,
        });
        void onStartCallMode?.({
          internalCallRequestId: action.callRequest.id,
        });
        return;
      }
      if (action.kind === "internal_opportunity") {
        logCareerEvent("click_chat_composer_pending_action", {
          actionId: action.id,
          actionKind: action.kind,
        });
        insertPendingOpportunityMention(action);
        return;
      }
      logCareerEvent("click_chat_composer_pending_action", {
        actionId: action.id,
        actionKind: action.kind,
      });
      setSelectedPendingAction(action);
      setPendingQuestionExpanded(false);
      setReplyTarget(null);
      focusComposerAfterMenuSelection();
    },
    [
      focusComposerAfterMenuSelection,
      insertPendingOpportunityMention,
      setReplyTarget,
      logCareerEvent,
      onStartConversationStarter,
      onStartCallMode,
      onSendChatMessage,
    ]
  );

  useLayoutEffect(() => {
    pendingActionHandlerRef.current = handleSelectPendingAction;
  }, [handleSelectPendingAction]);
  const handleExternalPendingAction = useCallback(
    (action: CareerComposerPendingAction) =>
      pendingActionHandlerRef.current?.(action),
    []
  );

  useEffect(() => {
    onPendingActionHandlerChange?.(handleExternalPendingAction);
    return () => onPendingActionHandlerChange?.(null);
  }, [handleExternalPendingAction, onPendingActionHandlerChange]);

  /** Moves the current input out of the composer, or returns null if nothing can be sent. */
  const takeComposerSubmission = (): CareerComposerSubmission | null => {
    const text = (textareaRef.current?.value ?? draft).trim();
    const files = pendingFiles;
    if (!text && !files.length) return null;
    if (files.length > MAX_CAREER_MESSAGE_ATTACHMENTS) {
      showToast({ message: t("career.chat.attachment_limit", "파일은 한 번에 5개까지 보낼 수 있어요."), variant: "white" });
      return null;
    }
    if (isComposerActionLocked) return null;

    const submission: CareerComposerSubmission = {
      id: crypto.randomUUID(),
      conversationId,
      text,
      files,
      link: chatLinkDraft.trim(),
      tokens: opportunityTokens.tokens,
      pendingAction: selectedPendingAction,
      viewedRoleId:
        router.query.tab?.[0] === "history" &&
        typeof router.query.id === "string"
          ? router.query.id
          : undefined,
      viewedFormId: formPanel?.opened?.formIds.length === 1 ? formPanel.opened.formIds[0] : undefined,
      // A document asked about (질문하기 on it) is the one the message is about, wherever the person is.
      viewedDocumentId:
        replyTarget?.kind === "document"
          ? replyTarget.documentId
          : typeof router.query.documentId === "string" &&
              router.query.documentId.trim() &&
              getCareerWorkspaceTabFromPath(router.asPath) === "documents"
            ? router.query.documentId.trim()
            : undefined,
      aboutBrief: replyTarget?.kind === "brief" || undefined,
      replyTarget,
    };
    resetDraftField();
    setChatLinkDraft("");
    setShowLinkInput(false);
    setReplyTarget(null);
    setSelectedPendingAction(null);
    setPendingQuestionExpanded(false);
    setPendingFiles([]);
    window.requestAnimationFrame(() => textareaRef.current?.focus());
    return submission;
  };

  const sendComposerSubmission = async (submission: CareerComposerSubmission) => {
    const {
      text,
      files: submittedFiles,
      link,
      tokens: submittedTokens,
      pendingAction: submittedPendingAction,
      viewedRoleId,
      viewedFormId,
      viewedDocumentId,
      aboutBrief,
      replyTarget: submittedReplyTarget,
    } = submission;
    const typedMentions = submittedTokens.map((token) => token.data);
    // The opportunity the message is about goes with it as a mention, as an @-mention typed into the text does.
    const submittedMentions: CareerOpportunityMention[] =
      submittedReplyTarget?.kind === "opportunity"
        ? [
            ...typedMentions.filter(
              (mention) => mention.roleId !== submittedReplyTarget.mention.roleId
            ),
            submittedReplyTarget.mention,
          ]
        : typedMentions;

    logCareerEvent(
      link ? "click_chat_send_message_with_link" : "click_chat_send_message"
    );
    // Edits typed into an open document save first, so Harper reads what the page shows. Nothing being edited:
    // nothing to wait for.
    await flushDocumentEdits();
    let sendFailed = false;
    await onSendChatMessage({
      text,
      files: submittedFiles.flatMap(attachment => attachment.kind === "file" ? [attachment.file] : []),
      link,
      opportunityMentions: submittedMentions,
      viewedRoleId,
      viewedFormId,
      viewedDocumentId,
      aboutBrief,
      replyTo:
        submittedReplyTarget?.kind === "message"
          ? {
              messageId: submittedReplyTarget.messageId,
              role: submittedReplyTarget.role,
              excerpt: submittedReplyTarget.excerpt,
            }
          : undefined,
      actionItem:
        submittedPendingAction?.kind === "action_item"
          ? {
              id: submittedPendingAction.id,
              revision: submittedPendingAction.revision,
            }
          : undefined,
      exploreCard:
        submittedPendingAction?.kind === "explore_card"
          ? {
              id: submittedPendingAction.id,
              surface: submittedPendingAction.surface,
              title: submittedPendingAction.title,
            }
          : undefined,
      pendingAction:
        submittedPendingAction &&
        submittedPendingAction.kind !== "action_item" &&
        submittedPendingAction.kind !== "explore_card"
          ? toCareerPendingActionReference(submittedPendingAction)
          : undefined,
      onError: () => {
        sendFailed = true;
        setDraft((current) => current || text);
        opportunityTokens.replaceTokens(submittedTokens);
        setChatLinkDraft((current) => current || link);
        if (link) setShowLinkInput(true);
        if (submittedPendingAction) {
          setSelectedPendingAction(
            (current) => current ?? submittedPendingAction
          );
        }
        if (submittedReplyTarget) {
          setReplyTarget((current) => current ?? submittedReplyTarget);
        }
        if (submittedFiles.length) {
          setPendingFiles(current => current.reduce(dedupeDraftAttachments, submittedFiles));
        }
      },
    });
  };

  const handleSend = async () => {
    const submission = takeComposerSubmission();
    if (!submission) return;
    onMessageSubmit?.();
    await sendComposerSubmission(submission);
  };

  // Cmd/Ctrl+Enter waits for the running turn instead of joining it.
  const handleQueueSend = () => {
    if (!canStopChat) {
      void handleSend();
      return;
    }
    const submission = takeComposerSubmission();
    if (!submission) return;
    onMessageSubmit?.();
    logCareerEvent("click_chat_queue_message");
    setQueuedSubmissions((current) => [...current, submission]);
  };

  const sendComposerSubmissionRef = useRef(sendComposerSubmission);
  useLayoutEffect(() => {
    sendComposerSubmissionRef.current = sendComposerSubmission;
  });
  // A queue belongs to the conversation it was written in.
  const conversationQueuedSubmissions = useMemo(
    () =>
      queuedSubmissions.filter(
        (submission) => submission.conversationId === conversationId
      ),
    [conversationId, queuedSubmissions]
  );
  const nextQueuedSubmission = conversationQueuedSubmissions[0];
  useEffect(() => {
    if (!nextQueuedSubmission || queuedDispatchPending) return;
    if (canStopChat || isComposerActionLocked) return;
    setQueuedSubmissions((current) =>
      current.filter((item) => item.id !== nextQueuedSubmission.id)
    );
    setQueuedDispatchPending(true);
    void sendComposerSubmissionRef.current(nextQueuedSubmission).finally(() =>
      setQueuedDispatchPending(false)
    );
  }, [
    canStopChat,
    isComposerActionLocked,
    nextQueuedSubmission,
    queuedDispatchPending,
  ]);

  const handleStopChat = () => {
    setQueuedSubmissions([]);
    onCancelChat?.();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const isComposing = event.nativeEvent.isComposing || isComposingRef.current;
    if (isDictating) {
      // While listening, Enter waits for the last words and Escape stops at once;
      // either way what was written stays.
      if (event.key === "Enter" && !isComposing) {
        event.preventDefault();
        dictation.finish();
      } else if (event.key === "Escape") {
        event.preventDefault();
        dictation.stop();
      }
      return;
    }
    if (
      opportunityMentionSearch &&
      !(event.key === "Enter" && isComposing) &&
      handleOpportunityMentionKeyDown(event)
    ) {
      return;
    }
    if (opportunityTokens.handleKeyDown(event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      if (isComposing) return;
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) handleQueueSend();
      else void handleSend();
    }
  };

  const handleForceComplete = () => {
    if (!onForceCompleteOnboarding || manualCompletionDisabled) return;
    logCareerEvent("click_chat_force_complete");
    void onForceCompleteOnboarding();
  };

  const handleResumeInterview = () => {
    if (
      !onRunSessionReengagement ||
      resumeInterviewDisabled ||
      resumeInterviewRequested
    ) {
      return;
    }
    setResumeInterviewRequest({
      conversationId,
      requested: true,
    });
    logCareerEvent("click_chat_resume_interview_reengagement");
    void onRunSessionReengagement();
  };

  const handleActionMenuFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length || fileUploadPending || profileSavePending) return;
    if (files.some(file => file.size > MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES)) {
      showToast({
        message: t(
          "career.resume_dropzone.file_too_large_generic",
          "파일은 최대 20MB까지 업로드할 수 있습니다."
        ),
        variant: "white",
      });
      pendingResumeRequestTokenRef.current = null;
      return;
    }

    logCareerEvent("click_chat_composer_upload_file");
    const resumeRequestToken = pendingResumeRequestTokenRef.current;
    pendingResumeRequestTokenRef.current = null;
    setFileUploadPending(true);
    try {
      if (resumeRequestToken) {
        const saved = await onSaveTalentProfile({
          persistError: true,
          resumeFile: files[0],
          resumeRequestToken,
        });
        if (saved) {
          setSelectedPendingAction(null);
          setPendingQuestionExpanded(false);
        }
      } else {
        const additions = files.map(createDraftFileAttachment);
        setPendingFiles(current => additions.reduce(dedupeDraftAttachments, current));
        focusComposerAfterMenuSelection();
      }
    } finally {
      setFileUploadPending(false);
    }
  };

  const openGenericFilePicker = () => {
    pendingResumeRequestTokenRef.current = null;
    const input = actionMenuFileInputRef.current;
    if (!input) return;
    input.multiple = true;
    input.accept = CAREER_CHAT_FILE_ACCEPT;
    input.click();
  };

  const openPendingResumePicker = (
    action: CareerPendingCompanyRequestAction
  ) => {
    if (!action.resumeRequestToken) return;
    pendingResumeRequestTokenRef.current = action.resumeRequestToken;
    const input = actionMenuFileInputRef.current;
    if (!input) return;
    input.multiple = false;
    input.accept = CAREER_RESUME_FILE_ACCEPT;
    input.click();
  };

  const handleStartDictation = () => {
    if (isComposerActionLocked || isDictating) return;
    logCareerEvent("click_chat_composer_dictation");
    closeOpportunityMentionPicker();
    dictation.start(textareaRef.current?.value ?? draft);
  };

  const fileUploadDisabled =
    !user || fileUploadPending || profileSavePending || isComposerActionLocked;
  const composerActionMenuItems: ChatComposerActionMenuItem[] = [
    {
      disabled: fileUploadDisabled,
      icon: <FileUp />,
      id: "upload-file",
      label: t(
        "career.chat.career_composer_section.action_menu_upload_file",
        "파일 업로드"
      ),
      loading: fileUploadPending || profileSavePending,
      onSelect: openGenericFilePicker,
      trailingText: t(
        "career.chat.career_composer_section.action_menu_upload_file_hint",
        "문서, 이미지 · 최대 20MB"
      ),
      // trailingText: "PDF, DOCX, TXT",
    },
  ];

  const composerActionsHidden = !shouldShowCareerComposerRoleActions(draft);
  // An opportunity open on desktop: asking about it is the button above the composer.
  const roleActionOpportunity = showConversationActions
    ? desktopRoleActionOpportunity
    : null;
  // Theme B has no canned question: asking about what is open is 질문하기 on the page, a reply in this composer.
  const composerButton = roleActionOpportunity && !dotsSkin ? (
    <OpportunityLearnMoreButton
      key={roleActionOpportunity.id}
      aboutCompany={roleActionAboutCompany}
      item={roleActionOpportunity}
      onSent={onMessageSubmit}
    />
  ) : null;

  const dismissReplyTarget = () => {
    setReplyTarget(null);
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };
  const dismissPendingAction = () => {
    setSelectedPendingAction(null);
    setPendingQuestionExpanded(false);
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };
  const pendingResumeUpload =
    selectedPendingAction?.kind === "company_request" &&
    selectedPendingAction.requestMode === "resume" &&
    selectedPendingAction.resumeRequestToken
      ? () => openPendingResumePicker(selectedPendingAction)
      : undefined;
  // Theme B quotes what the next message answers inside the composer, above where it is typed (muse.ai's reply).
  const composerQuote = !dotsSkin ? null : replyTarget ? (
    <CareerReplyTargetCard
      key={
        replyTarget.kind === "message"
          ? `message:${replyTarget.messageId}`
          : replyTarget.kind === "document"
            ? `document:${replyTarget.documentId}`
            : replyTarget.kind === "brief"
              ? "brief"
              : `opportunity:${replyTarget.mention.roleId}`
      }
      target={replyTarget}
      onDismiss={dismissReplyTarget}
    />
  ) : selectedPendingAction ? (
    <CareerPendingActionQuote
      key={selectedPendingAction.id}
      action={selectedPendingAction}
      onDismiss={dismissPendingAction}
      onUploadResume={pendingResumeUpload}
      resumeUploadPending={fileUploadPending || profileSavePending}
    />
  ) : null;
  // Theme A lays a card being answered over the row of buttons above the composer instead.
  const coverActionRow =
    !dotsSkin && Boolean(selectedPendingAction || replyTarget);

  return (
    <div
      data-vaul-no-drag=""
      className="career-composer-section shrink-0 px-4 pb-3 pt-2 md:px-5 md:pb-7 md:pt-0"
    >
      <div className="career-composer-width relative mx-auto w-full">
        <CareerApplicationBrowserDock conversationId={conversationId} />
        <CareerDailyExternalStatus />
        <InternalCallAnswersSlot>
          <React.Fragment>
            {/* A card being answered covers the row of buttons above the input, in its place, instead of lifting it. */}
            <div className="grid [&>*]:[grid-area:1/1]">
              {/* A button and the application progress share one row; the progress keeps small at its right end.
                  Covered, the row is not measured as the composer's row, so the chat fades out before the card. */}
              <div
                data-career-composer-actions={coverActionRow ? undefined : ""}
                className={cn(
                  "relative flex flex-wrap items-center gap-x-2",
                  coverActionRow && "invisible"
                )}
              >
                {composerButton ? (
                  // Hidden, not only invisible, while the person types: an empty row would leave a gap above the input.
                  <div
                    className={cn(
                      "mb-2 shrink-0",
                      roleActionOpportunity && "hidden md:block",
                      composerActionsHidden && "!hidden"
                    )}
                  >
                    {composerButton}
                  </div>
                ) : null}
                {/* Opened, the progress lifts out of the row; the row keeps its closed height so nothing below moves. */}
                <div className="@container mb-2 min-w-0 flex-1 empty:hidden has-[[data-progress-expanded]]:min-h-7 md:has-[[data-progress-expanded]]:min-h-9">
                  <CareerApplicationProgressPanel
                    compact={Boolean(composerButton)}
                    conversationId={conversationId}
                  />
                </div>
              </div>
              {/* Appears and goes at once, with no height or fade transition. */}
              <div className="self-end">
                {dotsSkin ? null : replyTarget ? (
                  <div className="career-reply-slot">
                    <CareerReplyTargetCard
                      target={replyTarget}
                      onDismiss={dismissReplyTarget}
                    />
                  </div>
                ) : selectedPendingAction ? (
                  <div className="career-reply-slot">
                    <CareerPendingActionContextCard
                      key={selectedPendingAction.id}
                      action={selectedPendingAction}
                      expanded={pendingQuestionExpanded}
                      onDismiss={dismissPendingAction}
                      onUploadResume={pendingResumeUpload}
                      onToggleExpanded={() =>
                        setPendingQuestionExpanded((current) => !current)
                      }
                      resumeUploadPending={
                        fileUploadPending || profileSavePending
                      }
                    />
                  </div>
                ) : null}
              </div>
            </div>
            <CareerAnimatedRegion
              open={conversationQueuedSubmissions.length > 0}
            >
              {conversationQueuedSubmissions.length > 0 ? (
                <div className="career-reply-slot">
                  <CareerQueuedMessageList
                    items={conversationQueuedSubmissions.map((submission) => ({
                      id: submission.id,
                      text: submission.text,
                      fileNames: submission.files.map((file) => file.name),
                    }))}
                    onRemove={(id) =>
                      setQueuedSubmissions((current) =>
                        current.filter((item) => item.id !== id)
                      )
                    }
                  />
                </div>
              ) : null}
            </CareerAnimatedRegion>
            <div
              className={cn(
                showInterviewComposerFrame
                  ? "career-glass career-work-surface p-2"
                  : undefined
              )}
            >
              <Input
                unstyled
                ref={actionMenuFileInputRef}
                accept={CAREER_CHAT_FILE_ACCEPT}
                className="hidden"
                onChange={(event) => void handleActionMenuFileChange(event)}
                type="file"
              />
              <ChatComposerFrame
                ref={textareaRef}
                actionLayout="footer"
                aria-activedescendant={opportunityMentionActiveDescendantId}
                aria-autocomplete="list"
                aria-controls={
                  opportunityMentionSearch && !isTextInputLocked
                    ? opportunityMentionListId
                    : undefined
                }
                aria-expanded={
                  Boolean(opportunityMentionSearch) && !isTextInputLocked
                }
                className={cn(
                  "overflow-visible [--radius-composer-collapsed:var(--radius-pill)]",
                  dotsSkin && DOTS_COMPOSER.frame
                )}
                contextClassName={dotsSkin ? DOTS_COMPOSER.context : undefined}
                context={
                  composerQuote || pendingFiles.length > 0 ? (
                    <>
                      {composerQuote}
                      {pendingFiles.length > 0 ? (
                        <ChatAttachmentDraftList
                          attachments={pendingFiles}
                          onRemove={id => setPendingFiles(current => current.filter(file => file.id !== id))}
                          tone="light"
                        />
                      ) : null}
                    </>
                  ) : null
                }
                textareaKey={textareaResetVersion}
                id="career-chat-composer"
                value={draft}
                onChange={(event) => {
                  const value = event.target.value;
                  opportunityTokens.updateValue(value);
                  updateOpportunityMentionSearch(
                    value,
                    event.currentTarget.selectionStart ?? value.length
                  );
                }}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={(event) => {
                  isComposingRef.current = false;
                  const value = event.currentTarget.value;
                  opportunityTokens.updateValue(value);
                  updateOpportunityMentionSearch(
                    value,
                    event.currentTarget.selectionStart ?? value.length
                  );
                }}
                onBeforeInput={opportunityTokens.handleBeforeInput}
                onKeyDown={handleComposerKeyDown}
                onScroll={(event) =>
                  syncOpportunityMentionHighlight(event.currentTarget)
                }
                onSelect={(event) => {
                  opportunityTokens.handleSelect(event);
                }}
                enterKeyHint="send"
                placeholder={composerPlaceholder}
                rows={1}
                maxRows={CAREER_COMPOSER_MAX_ROWS}
                mobileMinRows={2}
                disabled={isComposerActionLocked}
                aria-busy={isComposerBusy || undefined}
                readOnly={isDictating}
                mobileLeadingAction={
                  isDictating ? undefined : <ChatComposerActionMenu
                    // The + sits 8px (ml-2) inside the composer; this lines the menu up with the composer's left edge.
                    alignOffset={-8}
                    size="lg"
                    animated={false}
                    className="border-transparent! bg-transparent! backdrop-blur-none! hover:bg-transparent! active:bg-transparent! data-[state=open]:bg-transparent!"
                    triggerIcon={
                      <Plus
                        className="size-5 text-neutral-primary"
                        strokeWidth={1.6}
                      />
                    }
                    contentClassName="max-h-[min(32rem,70dvh)] overflow-y-auto overscroll-contain"
                    disabled={!user}
                    items={composerActionMenuItems}
                    onItemSelect={handleComposerActionMenuItemSelect}
                    onOpenChange={handleMobileActionMenuOpenChange}
                    open={mobileActionMenuOpen}
                  />
                }
                textareaClassName={cn(
                  "min-h-12 py-3 max-md:group-data-[expanded=false]/chat-composer:placeholder:text-neutral-soft",
                  dotsSkin
                    ? cn(DOTS_COMPOSER.text, DOTS_COMPOSER.placeholder, DOTS_COMPOSER.collapsed)
                    : "max-md:group-data-[expanded=false]/chat-composer:py-3.5 max-md:group-data-[expanded=false]/chat-composer:font-normal",
                  // Theme B's caret blinks in the action blue.
                  dotsSkin && "caret-action",
                  opportunityTokens.tokens.length > 0 &&
                    cn("relative z-10 text-transparent", dotsSkin ? "caret-action" : "caret-neutral-primary")
                )}
                overlay={
                  <>
                    {opportunityTokens.tokens.length > 0 ? (
                      <ChatComposerTokenOverlay
                        ref={opportunityMentionHighlightRef}
                        className={cn("z-20 min-h-12 py-3", dotsSkin && DOTS_COMPOSER.text)}
                        getTokenAriaLabel={(token) =>
                          t(
                            "career.chat.career_composer_section.opportunity_token_aria_label",
                            "기회 상세 열기: {opportunity}",
                            { values: { opportunity: token.text } }
                          )
                        }
                        isTokenClickable={(token) =>
                          (token.data as CareerComposerOpportunityMention)
                            .isClickable !== false
                        }
                        onTokenClick={(token) => {
                          const data =
                            token.data as Partial<CareerOpportunityMention>;
                          const roleId = String(data.roleId ?? "").trim();
                          if (roleId) handleOpenPendingOpportunity(roleId);
                        }}
                        segments={opportunityTokens.segments}
                      />
                    ) : null}
                    {opportunityMentionSearch && !isTextInputLocked ? (
                      <ChatComposerPicker
                        className="[--background-image-menu-image:none] [--color-menu:rgb(255_255_255/0.9)]"
                        highlightedIndex={opportunityMentionHighlightedIndex}
                        items={opportunityPickerItems}
                        listId={opportunityMentionListId}
                        navigationDirection={
                          opportunityMentionNavigationDirection
                        }
                        onClose={closeOpportunityMentionPicker}
                        onHighlight={setOpportunityMentionHighlightedIndex}
                      />
                    ) : null}
                  </>
                }
                action={
                  isDictating ? (
                    <div className="flex w-full min-w-0 items-center gap-2 md:pl-1">
                      <CareerDictationWaveform className="w-24 flex-1 md:w-auto" />
                      <MuteButton
                        type="button"
                        variant="transparent"
                        onClick={dictation.stop}
                        aria-label={t(
                          "career.chat.career_composer_section.dictation_stop",
                          "듣기 멈추기"
                        )}
                      >
                        <X className="size-4" />
                      </MuteButton>
                      <MuteButton
                        type="button"
                        variant="dark"
                        onClick={dictation.finish}
                        disabled={dictation.state === "finishing"}
                        aria-label={t(
                          "career.chat.career_composer_section.dictation_done",
                          "음성 입력 완료"
                        )}
                      >
                        {dictation.state === "finishing" ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Check className="size-4" />
                        )}
                      </MuteButton>
                    </div>
                  ) : (
                  <div className="flex w-full items-end justify-between gap-2">
                    <ChatComposerActionMenu
                      align="start"
                      animated={false}
                      className="hidden md:inline-flex"
                      contentClassName="max-h-[min(32rem,70dvh)] overflow-y-auto overscroll-contain"
                      disabled={!user}
                      items={composerActionMenuItems}
                      onItemSelect={handleComposerActionMenuItemSelect}
                      onOpenChange={handleDesktopActionMenuOpenChange}
                      open={desktopActionMenuOpen}
                    />
                    <div className="ml-auto flex items-center gap-2">
                      {canStopChat && onCancelChat && !hasSendableDraft ? (
                        <MuteButton
                          onClick={handleStopChat}
                          disabled={stopPending}
                          variant="dark"
                          aria-label={t("career.chat.stop", "중단")}
                          aria-busy={stopPending}
                        >
                          {stopPending ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Square className="size-4" fill="currentColor" />
                          )}
                        </MuteButton>
                      ) : null}
                      {!hasSendableDraft && !canStopChat && dictationSupported ? (
                        <MuteButton
                          onClick={handleStartDictation}
                          disabled={stopPending || isComposerActionLocked}
                          variant="dark"
                          aria-label={t(
                            "career.chat.career_composer_section.dictation_start",
                            "말로 입력하기"
                          )}
                        >
                          <AudioLines className="size-4" />
                        </MuteButton>
                      ) : hasSendableDraft || !canStopChat ? (
                        <MuteButton
                          onClick={() => void handleSend()}
                          disabled={
                            stopPending ||
                            !hasSendableDraft ||
                            isComposerActionLocked
                          }
                          variant="dark"
                          aria-label={t(
                            "career.chat.career_composer_section.send_message_aria_label",
                            "메시지 보내기"
                          )}
                        >
                          <ArrowUp className="size-4" />
                        </MuteButton>
                      ) : null}
                    </div>
                  </div>
                  )
                }
              />
              {showInterviewComposerFrame ? (
                <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-1 text-neutral-muted md:justify-between">
                  {showResumeInterviewAction ? (
                    <ActionButton
                      type="button"
                      onClick={handleResumeInterview}
                      disabled={resumeInterviewDisabled}
                      actionVariant="primary"
                      buttonRadius="pill"
                      className="hidden h-8 items-center gap-1.5 rounded-lg border border-neutral-1000 bg-neutral-1000 px-3 text-[12px] font-normal text-neutral-00 shadow-(--shadow-xs) hover:bg-neutral-800 disabled:cursor-wait disabled:opacity-70 md:inline-flex"
                    >
                      {sessionReengagementPending ||
                      resumeInterviewRequested ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <></>
                      )}
                      {t(
                        "career.chat.career_composer_section.resume_interview_cta",
                        "5분 커리어 인터뷰 이어가기"
                      )}
                    </ActionButton>
                  ) : (
                    <div className="hidden md:block" />
                  )}
                  <div className="inline-flex min-w-0 items-center gap-2">
                    <div className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium">
                      <span>
                        {t(
                          "career.home.career_home_panel.1ol18h9",
                          "커리어 인터뷰 진행 중"
                        )}
                      </span>
                    </div>
                    {showManualCompletionAction ? (
                      <BareButton
                        type="button"
                        onClick={handleForceComplete}
                        disabled={manualCompletionDisabled}
                        className="inline-flex h-5 items-center gap-1 text-[12px] font-semibold text-critical transition-all duration-300 ease-out hover:text-neutral-primary disabled:cursor-wait disabled:opacity-70"
                      >
                        {forceCompletePending || onboardingWrapupPending ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : null}
                        {t(
                          "career.chat.career_call_screen.0yqbta2",
                          "임의 종료"
                        )}
                      </BareButton>
                    ) : (
                      <div className="inline-flex h-5 items-center gap-1.5 text-[12px] text-neutral-soft transition-all duration-300 ease-out">
                        <Clock3 className="h-3.5 w-3.5" />
                        {t(
                          "career.chat.career_composer_section.02tj0kp",
                          "약 5분"
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </React.Fragment>
        </InternalCallAnswersSlot>
      </div>
    </div>
  );
});

export default React.memo(CareerComposerSection);
