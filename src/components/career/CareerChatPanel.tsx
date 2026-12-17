import { InternalCallAnswersProvider } from "./chat/InternalCallAnswers";
import { ApplicationHistoryProvider } from "./chat/ApplicationPreparationContext";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useCareerChatPanelContext } from "./CareerChatPanelContext";
import CareerCallScreen from "./chat/CareerCallScreen";
import CareerCallEnvironmentNotice from "./chat/CareerCallEnvironmentNotice";
import CareerComposerSection, {
  type CareerComposerPendingActionHandler,
} from "./chat/CareerComposerSection";
import CareerTimelineSection from "./chat/CareerTimelineSection";
import CareerWelcomeScreen from "./chat/CareerWelcomeScreen";
import { cn } from "@/lib/utils";
import { useCareerAutoStart } from "@/hooks/career/useCareerAutoStart";
import React from "react";
import { CareerFormReferenceProvider } from "./chat/CareerFormReferenceProvider";
import { useCareerT } from "@/i18n/useCareerT";
import Face from "../common/Face";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { showToast } from "@/components/toast/toast";
import type {
  CareerComposerPendingAction,
  CareerPendingActionOpenTarget,
} from "@/lib/career/pendingActions";

const DEFAULT_COMPOSER_OVERLAY_HEIGHT_PX = 168;
// Extra empty space after the last timeline item, on top of the composer height.
// Increase this when the final chat should sit farther above the composer.
const TIMELINE_BOTTOM_VISIBLE_GAP_PX = 48;

const CareerCallLoadingScreen = () => {
  const t = useCareerT();

  return (
    <div className="animate-in fade-in zoom-in-95 absolute inset-0 z-10 flex flex-col items-center justify-center bg-bg-default/95 text-neutral-primary duration-500">
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center gap-5"
      >
        <Face status="closing" className="mt-4" aria-label="Harper" />

        <div className="h-px w-20 bg-neutral-1000-a05" />
        <p className="text-sm font-medium text-neutral-muted">
          {t("career.common.career_chat_panel.1q1egw3", "통화 연결 중...")}
        </p>
      </div>
    </div>
  );
};

const CallSessionView = ({
  inputMode,
  callStartPending,
}: {
  inputMode: string;
  callStartPending: boolean;
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => setCollapsed((prev) => !prev), []);

  return (
    <>
      <div
        aria-hidden={!callStartPending}
        inert={!callStartPending ? true : undefined}
        className={cn(
          "absolute inset-x-4 top-4 z-30 grid transition-[grid-template-rows,opacity,translate] duration-300 ease-out motion-reduce:transition-none",
          callStartPending
            ? "grid-rows-[1fr] translate-y-0 opacity-100"
            : "pointer-events-none grid-rows-[0fr] -translate-y-2 opacity-0"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <CareerCallEnvironmentNotice
            collapsed={collapsed}
            onToggle={toggle}
          />
        </div>
      </div>
      {inputMode === "call" ? (
        <CareerCallScreen />
      ) : callStartPending ? (
        <CareerCallLoadingScreen />
      ) : null}
    </>
  );
};

const CareerChatPanelContent = ({
  pendingAction,
  onPendingActionHandled,
  homeContent,
  mobilePage,
  showMobileChat = false,
  docked = false,
  onMessageSubmit,
}: {
  pendingAction?: CareerComposerPendingAction | null;
  onPendingActionHandled?: () => void;
  homeContent?: React.ReactNode;
  mobilePage?: "home" | "chat" | "history" | null;
  showMobileChat?: boolean;
  /** Under another page (theme B on a phone): the composer alone, the conversation out of view. */
  docked?: boolean;
  onMessageSubmit?: () => void;
} = {}) => {
  const t = useCareerT();
  const router = useRouter();
  const { fetchWithAuth } = useCareerApi();
  const composerOverlayRef = useRef<HTMLDivElement | null>(null);
  const composerPendingActionHandlerRef =
    useRef<CareerComposerPendingActionHandler | null>(null);
  const pendingActionActivationPendingRef = useRef(false);
  const [composerOverlayHeight, setComposerOverlayHeight] = useState(
    DEFAULT_COMPOSER_OVERLAY_HEIGHT_PX
  );
  // The row of buttons and application progress over the input: the chat shows through it, fading out.
  const [composerActionsHeight, setComposerActionsHeight] = useState(0);
  const [pendingActionActivationPending, setPendingActionActivationPending] =
    useState(false);
  const {
    user,
    conversationId,
    inputMode,
    messages,
    sessionPending,
    isOnboardingDone,
    showVoiceStartPrompt,
    emailOnboardingToken,
    onboardingBeginPending,
    callStartPending = false,
    onStartCallMode,
    onUseChatOnly,
    onContinueOnboardingConversation,
  } = useCareerChatPanelContext();

  const autoStartReady = !sessionPending && !isOnboardingDone;

  const handleOpenPendingAction = useCallback(
    async (ref: string) => {
      if (pendingActionActivationPendingRef.current) return;
      pendingActionActivationPendingRef.current = true;
      setPendingActionActivationPending(true);
      try {
        const response = await fetchWithAuth(
          "/api/talent/pending-actions/resolve",
          {
            method: "POST",
            body: JSON.stringify({ ref }),
          }
        );
        const payload = (await response.json().catch(() => ({}))) as {
          target?: CareerPendingActionOpenTarget;
        };
        if (!response.ok || !payload.target) {
          showToast({
            message: t(
              "career.chat.career_composer_section.pending_actions_error_subtext",
              "목록을 불러오지 못했어요. 눌러서 다시 시도해 주세요."
            ),
            variant: "white",
          });
          return;
        }
        if (payload.target.type === "open_path") {
          await router.push(payload.target.path);
          return;
        }
        const pendingActionHandler = composerPendingActionHandlerRef.current;
        if (!pendingActionHandler) {
          throw new Error("Career pending action handler is unavailable");
        }
        pendingActionHandler(payload.target.action);
      } catch {
        showToast({
          message: t(
            "career.chat.career_composer_section.pending_actions_error_subtext",
            "목록을 불러오지 못했어요. 눌러서 다시 시도해 주세요."
          ),
          variant: "white",
        });
      } finally {
        pendingActionActivationPendingRef.current = false;
        setPendingActionActivationPending(false);
      }
    },
    [fetchWithAuth, router, t]
  );

  const handlePendingActionHandlerChange = useCallback(
    (handler: CareerComposerPendingActionHandler | null) => {
      composerPendingActionHandlerRef.current = handler;
      if (handler && pendingAction) {
        handler(pendingAction);
        onPendingActionHandled?.();
      }
    },
    [pendingAction, onPendingActionHandled]
  );

  useCareerAutoStart({
    user: autoStartReady ? user : null,
    forceOnboardingStart: autoStartReady && Boolean(emailOnboardingToken),
    onboardingBeginPending,
    showVoiceStartPrompt: autoStartReady && showVoiceStartPrompt,
    onStartCallMode,
    onUseChatOnly,
    onContinueOnboardingConversation,
  });

  const hasConversationActivity = useMemo(
    () =>
      messages.some((message) => {
        const messageType = message.messageType ?? "chat";
        return messageType !== "profile_submit";
      }),
    [messages]
  );
  const showInitialWelcome =
    Boolean(user) &&
    inputMode !== "call" &&
    !sessionPending &&
    !isOnboardingDone &&
    !hasConversationActivity &&
    showVoiceStartPrompt;

  useEffect(() => {
    const element = composerOverlayRef.current;
    if (!element) return;

    let frameId: number | null = null;
    const updateComposerHeight = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        const nextHeight = Math.ceil(element.getBoundingClientRect().height);
        if (nextHeight <= 0) return;
        setComposerOverlayHeight((currentHeight) =>
          Math.abs(currentHeight - nextHeight) <= 1 ? currentHeight : nextHeight
        );
        const actions = element.querySelector<HTMLElement>("[data-career-composer-actions]");
        const nextActionsHeight = actions ? Math.ceil(actions.getBoundingClientRect().height) : 0;
        setComposerActionsHeight((currentHeight) =>
          Math.abs(currentHeight - nextActionsHeight) <= 1 ? currentHeight : nextActionsHeight
        );
      });
    };

    updateComposerHeight();

    const Observer = window.ResizeObserver;
    const observer = Observer ? new Observer(updateComposerHeight) : null;
    observer?.observe(element);
    window.addEventListener("resize", updateComposerHeight);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateComposerHeight);
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [inputMode, showInitialWelcome]);

  const chatLayoutStyle = useMemo(
    () =>
      ({
        "--career-chat-content-max-width":
          "calc(var(--career-chat-width, 560px) + 40px)",
        "--career-composer-height": `${composerOverlayHeight}px`,
        "--career-composer-actions-height": `${composerActionsHeight}px`,
        "--career-timeline-bottom-padding": `${
          composerOverlayHeight + TIMELINE_BOTTOM_VISIBLE_GAP_PX
        }px`,
      }) as React.CSSProperties,
    [composerActionsHeight, composerOverlayHeight]
  );
  const homeActive = mobilePage ? mobilePage === "home" : Boolean(homeContent);
  const chatActive = mobilePage ? mobilePage === "chat" : !homeContent;

  const chatContent = showInitialWelcome ? (
    <CareerWelcomeScreen />
  ) : (
    <div
      data-career-chat-layout
      className="relative isolate flex min-h-0 flex-1 flex-col overflow-clip [transform:translate(0)]"
      style={chatLayoutStyle}
    >
      {homeContent && (
        <div
          className="career-mobile-home"
          data-career-mobile-page-surface="home"
          inert={!homeActive}
        >
          {homeContent}
        </div>
      )}
      <div
        className="career-chat-timeline"
        data-career-mobile-page-surface="chat"
        hidden={!chatActive && !showMobileChat}
        inert={!chatActive}
      >
        <CareerTimelineSection
          active={chatActive}
          onOpenPendingAction={handleOpenPendingAction}
          pendingActionActivationPending={pendingActionActivationPending}
        />
      </div>
      <div
        ref={composerOverlayRef}
        data-career-mobile-composer
        data-career-workspace-swipe-ignore
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-composer-fade"
      >
        <div className="pointer-events-auto">
          <CareerComposerSection
            showConversationActions={!homeActive}
            onMessageSubmit={onMessageSubmit}
            onPendingActionHandlerChange={handlePendingActionHandlerChange}
          />
        </div>
      </div>
    </div>
  );

  const callSessionActive = callStartPending || inputMode === "call";

  // The chat's composer with the conversation out of view: it stays mounted while the person moves between pages,
  // takes 질문하기's context in place, and a message sent from here brings the chat forward (onMessageSubmit).
  if (docked && !callSessionActive)
    return (
      <section className="career-chat-dock" data-career-mobile-composer data-career-workspace-swipe-ignore>
        <CareerComposerSection
          showConversationActions={false}
          onMessageSubmit={onMessageSubmit}
          onPendingActionHandlerChange={handlePendingActionHandlerChange}
        />
      </section>
    );

  return (
    <section className="career-chat-surface relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-chat">
      {inputMode !== "call" && (
        // The blur is there only while a call starts: blur(0) at rest would still filter the whole chat as one
        // layer, redrawn with every streamed word and scroll. Only what changes is transitioned.
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col transition-[opacity,translate,scale,filter] duration-500 ease-out",
            callStartPending
              ? "pointer-events-none translate-y-2 scale-[0.985] opacity-0 blur-[2px]"
              : "translate-y-0 scale-100 opacity-100"
          )}
        >
          {chatContent}
        </div>
      )}
      {callSessionActive && (
        <CallSessionView
          inputMode={inputMode}
          callStartPending={callStartPending}
        />
      )}
    </section>
  );
};

function CareerChatPanel(
  props: React.ComponentProps<typeof CareerChatPanelContent>
) {
  return (
    <ApplicationHistoryProvider>
      <InternalCallAnswersProvider>
        <CareerFormReferenceProvider>
          <CareerChatPanelContent {...props} />
        </CareerFormReferenceProvider>
      </InternalCallAnswersProvider>
    </ApplicationHistoryProvider>
  );
}
export default React.memo(CareerChatPanel);
