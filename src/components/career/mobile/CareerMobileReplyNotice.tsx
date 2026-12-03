"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/router";
import { AnimatePresence, motion } from "motion/react";
import { useCareerChatPanelContext } from "@/components/career/CareerChatPanelContext";
import { useCareerMobileChatNotice } from "@/hooks/career/useCareerMobileChatNotice";
import { useCareerT } from "@/i18n/useCareerT";
import { parseCareerInlineUi } from "@/lib/career/inlineUi";
import { canUseCareerDevControls } from "@/lib/internalAccess";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";
import type { CareerMessage } from "@/components/career/types";

const DISMISS_DRAG_PX = 36;

/** Text of Harper's latest finished message, without UI references or markdown marks. */
const latestReplyText = (messages: CareerMessage[]) => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant" || message.typing) continue;
    if (!message.content.trim()) continue;
    return parseCareerInlineUi(message.content)
      .flatMap((part) => (part.kind === "text" ? [part.content] : []))
      .join("\n")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
      .replace(/\*\*|__|`/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  return "";
};

/**
 * On a phone the chat is a page of its own. When Harper finishes a reply while
 * the person is on another page, a message-style notice rises from the bottom;
 * tapping it opens the chat, dragging it down puts it away.
 */
export default function CareerMobileReplyNotice({
  chatOpen,
  aboveComposer,
  onOpenChat,
}: {
  /** The chat page is what the person is looking at. */
  chatOpen: boolean;
  /** The home page keeps the composer at the bottom; sit right above it. */
  aboveComposer: boolean;
  onOpenChat: () => void;
}) {
  const t = useCareerT();
  const router = useRouter();
  const {
    user,
    conversationId,
    messages,
    sessionPending,
    isOnboardingDone,
    inputMode,
    chatPending,
    assistantTyping,
    activeThinkingLogs,
    sessionReengagementPending,
    onboardingWrapupPending,
    callWrapUpPending,
  } = useCareerChatPanelContext();
  const previewOn = useCareerWorkspaceUiStore(
    (state) => state.replyNoticePreview
  );
  const preview = previewOn && canUseCareerDevControls(user?.email);
  const pending = Boolean(
    chatPending ||
      assistantTyping ||
      activeThinkingLogs.length > 0 ||
      sessionReengagementPending ||
      onboardingWrapupPending ||
      callWrapUpPending
  );
  const notice = useCareerMobileChatNotice({
    conversationId,
    messages,
    open: chatOpen,
    pending,
    ready: !sessionPending && Boolean(conversationId),
  });
  const replyText = useMemo(() => latestReplyText(messages), [messages]);
  // A preview put away comes back on the next page, so every page can be checked.
  const [previewDismissedPath, setPreviewDismissedPath] = useState<
    string | null
  >(null);
  const visible =
    !chatOpen &&
    inputMode !== "call" &&
    (preview
      ? previewDismissedPath !== router.asPath
      : isOnboardingDone && notice.hasUnread);

  const composerHeight = useComposerHeight(visible && aboveComposer);
  const dragged = useRef(false);
  const fallback = t(
    "career.common.career_mobile_chat_launcher.0q9yygi",
    "Harper가 답했어요"
  );

  const dismiss = () => {
    if (preview) setPreviewDismissedPath(router.asPath);
    else notice.markRead();
  };
  const open = () => {
    notice.markRead();
    onOpenChat();
  };

  return (
    <AnimatePresence initial={false}>
      {visible ? (
        <motion.div
          key="career-mobile-reply-notice"
          data-career-reply-notice
          data-career-workspace-swipe-ignore
          className="fixed inset-x-3 z-50"
          style={
            {
              "--career-reply-notice-base": aboveComposer
                ? `${composerHeight}px`
                : "max(0.75rem, env(safe-area-inset-bottom))",
            } as React.CSSProperties
          }
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.05, bottom: 0.6 }}
          onDragStart={() => {
            dragged.current = true;
          }}
          onDragEnd={(_, info) => {
            if (info.offset.y > DISMISS_DRAG_PX) dismiss();
            requestAnimationFrame(() => {
              dragged.current = false;
            });
          }}
        >
          <ReplyNoticeCard
            label={fallback}
            text={replyText || fallback}
            canOpen={() => !dragged.current}
            onOpen={open}
          />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

const PRESS_TRANSITION = { duration: 0.16, ease: "easeOut" } as const;

/** Grows and turns white while pressed, and stays that way as it opens the chat. */
function ReplyNoticeCard({
  label,
  text,
  canOpen,
  onOpen,
}: {
  label: string;
  text: string;
  /** False right after a drag, which must not count as a tap. */
  canOpen: () => boolean;
  onOpen: () => void;
}) {
  const [opening, setOpening] = useState(false);
  return (
    <motion.button
      type="button"
      aria-label={label}
      initial={false}
      animate={opening ? "pressed" : "rest"}
      whileTap="pressed"
      variants={{ rest: { scale: 1 }, pressed: { scale: 1.03 } }}
      transition={PRESS_TRANSITION}
      onClick={() => {
        if (opening || !canOpen()) return;
        setOpening(true);
        window.setTimeout(onOpen, 140);
      }}
      className="career-glass relative isolate flex w-full items-center gap-3 overflow-hidden px-3.5 py-3 text-left text-neutral-primary [--career-radius-card:26px]"
    >
      <motion.span
        aria-hidden
        className="absolute inset-0 -z-10 bg-white"
        variants={{ rest: { opacity: 0 }, pressed: { opacity: 1 } }}
        transition={PRESS_TRANSITION}
      />
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-white/70">
        <Image
          alt=""
          src="/svgs/face.svg"
          width={24}
          height={25}
          className="h-[25px] w-6"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium leading-5">Harper</span>
        <span className="line-clamp-2 text-[13px] leading-[18px] text-neutral-muted">
          {text}
        </span>
      </span>
    </motion.button>
  );
}

/** Height of the mobile composer overlay, which stays at the bottom of home. */
function useComposerHeight(active: boolean) {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!active) return;
    const composer = document.querySelector<HTMLElement>(
      "[data-career-mobile-composer]"
    );
    if (!composer) return;
    const update = () => setHeight(composer.offsetHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(composer);
    return () => observer.disconnect();
  }, [active]);
  return height;
}
