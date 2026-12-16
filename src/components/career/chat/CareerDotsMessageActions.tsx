import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { SmilePlus } from "lucide-react";
import { Check } from "@/components/animate-ui/icons/hugeicons/check";
import { Copy01 } from "@/components/animate-ui/icons/hugeicons/copy-01";
import { Delete02 } from "@/components/animate-ui/icons/hugeicons/delete-02";
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import { Reply } from "@/components/animate-ui/icons/hugeicons/reply";
import { useCareerComposerReply } from "@/components/career/CareerComposerReplyContext";
import type { CareerMessage } from "@/components/career/types";
import { showToast } from "@/components/toast/toast";
import { BareButton } from "@/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { careerMessageExcerpt } from "@/lib/career/messageExcerpt";
import { cn } from "@/lib/utils";
import { dotsMenu } from "../dots/motion";
import {
  CAREER_QUICK_REACTIONS,
  CAREER_REACTION_EMOJI_GROUPS,
  type CareerReactionEmojiGroupId,
} from "./careerReactionEmoji";

/** The day is already named by the timeline's date dividers: the menu gives the time alone (오후 6:58). */
const clock = {
  ko: new Intl.DateTimeFormat("ko-KR", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }),
  en: new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }),
};

/** What is open: the whole menu, the emoji row alone (from the react button), or the emoji grid behind "+". */
type MenuState = {
  view: "menu" | "reactions" | "picker";
  from: "cursor" | "react" | "more";
};

/**
 * Theme B, desktop: what a person can do with one message. Three quiet buttons beside its last bubble on hover
 * (react, reply, more), and the same menu on right-click at the cursor: the time, six emoji and "+", then 답장하기,
 * 복사, 삭제. One emoji per message: the same one again takes it off, another replaces it.
 */
export function CareerDotsMessageActions({
  message,
  actionsRef,
  timeAdornment,
  deleteArmed,
  deleting,
  onCopy,
  onDelete,
  onDisarmDelete,
  onReactToMessage,
}: {
  message: CareerMessage;
  /** The row's actions element: the mobile long-press and the right-click both find the message through it. */
  actionsRef: RefObject<HTMLDivElement | null>;
  /** Shown after the time, e.g. the mark of a message that arrived by mail. */
  timeAdornment?: ReactNode;
  deleteArmed: boolean;
  deleting: boolean;
  onCopy: () => Promise<boolean>;
  /** Two steps, kept by the caller: the first press arms, the second deletes. */
  onDelete?: () => void | Promise<void>;
  onDisarmDelete: () => void;
  onReactToMessage?: (
    messageId: string | number,
    emoji: string | null
  ) => void | Promise<void>;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const logCareerEvent = useCareerLogEvent();
  const { setReplyTarget } = useCareerComposerReply();
  const sentAt = new Date(message.createdAt);
  const timeLabel = Number.isNaN(sentAt.getTime())
    ? ""
    : clock[locale === "en" ? "en" : "ko"].format(sentAt);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reactButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterClose = useRef<HTMLElement | null>(null);
  const isUser = message.role === "user";
  const messageId = Number(message.id);
  const reaction = message.reaction ?? null;
  // Where it opened: the cursor, or the button that opened it. It closes on scroll and resize, so this stays
  // true, and it outlives `menu` because the menu fades out after it closes.
  const [rect, setRect] = useState<DOMRect | null>(null);
  const anchor = useMemo(
    () => ({ current: { getBoundingClientRect: () => rect ?? new DOMRect() } }),
    [rect]
  );

  const close = useCallback(() => {
    setMenu(null);
    onDisarmDelete();
  }, [onDisarmDelete]);

  useEffect(() => {
    const container = actionsRef.current?.closest<HTMLElement>(
      "[data-career-message-container]"
    );
    if (!container) return;
    const mobile = window.matchMedia?.("(max-width: 767px)");
    const context = (event: MouseEvent) => {
      if (mobile?.matches || !(event.target instanceof Element)) return;
      if (!event.target.closest("[data-chat-message-bubble]")) return;
      if (
        event.target.closest(
          "a, button, input, textarea, select, [contenteditable=true]"
        )
      )
        return;
      event.preventDefault();
      onDisarmDelete();
      const at = new DOMRect(event.clientX, event.clientY, 0, 0);
      setRect(at);
      setMenu({ view: "menu", from: "cursor" });
    };
    container.addEventListener("contextmenu", context);
    mobile?.addEventListener("change", close);
    return () => {
      container.removeEventListener("contextmenu", context);
      mobile?.removeEventListener("change", close);
    };
  }, [actionsRef, close, onDisarmDelete]);

  const open = Boolean(menu);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      // The emoji grid scrolls inside the menu.
      if (
        event.target instanceof Node &&
        contentRef.current?.contains(event.target)
      )
        return;
      close();
    };
    window.addEventListener("resize", dismiss);
    document.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [close, open]);

  const toggle =
    (from: "react" | "more") => (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (menu?.from === from) {
        close();
        return;
      }
      onDisarmDelete();
      const at = event.currentTarget.getBoundingClientRect();
      setRect(at);
      setMenu({ view: from === "react" ? "reactions" : "menu", from });
    };

  const react = (emoji: string) => {
    const next = reaction === emoji ? null : emoji;
    logCareerEvent("click_chat_message_reaction", {
      messageId,
      messageRole: message.role,
      cleared: next === null,
    });
    void onReactToMessage?.(message.id, next);
    close();
  };

  const reply = () => {
    logCareerEvent("click_chat_message_reply", {
      messageId,
      messageRole: message.role,
    });
    setReplyTarget({
      kind: "message",
      messageId,
      role: message.role,
      excerpt: careerMessageExcerpt(message),
    });
    close();
  };

  const copy = async () => {
    close();
    if (await onCopy()) {
      showToast({
        message: t(
          "career.chat.message.copy_success",
          "메시지를 복사했습니다."
        ),
        variant: "white",
      });
    }
  };

  const moveThroughMenu = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not(:disabled)'
      ),
    ];
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next =
      current < 0
        ? step > 0
          ? 0
          : items.length - 1
        : (current + step + items.length) % items.length;
    items[next].focus();
  };

  // Opening the grid takes the "+" away from under the keyboard: carry on at its first emoji.
  const focusFirstEmoji = useCallback((node: HTMLDivElement | null) => {
    node?.querySelector<HTMLElement>("button")?.focus();
  }, []);

  const groupLabel: Record<CareerReactionEmojiGroupId, string> = {
    faces: t("career.dots.chat.emoji_group_faces", "표정"),
    hands: t("career.dots.chat.emoji_group_hands", "손짓"),
    symbols: t("career.dots.chat.emoji_group_symbols", "마음과 기호"),
    things: t("career.dots.chat.emoji_group_things", "축하와 일"),
  };
  const reactLabel = t("career.dots.chat.react", "반응 남기기");
  const replyLabel = t("career.dots.chat.reply", "답장하기");
  const moreLabel = t("career.dots.chat.more", "더 보기");

  const emojiButton = (emoji: string) => (
    <BareButton
      key={emoji}
      type="button"
      className="career-dots-emoji-button"
      aria-pressed={reaction === emoji}
      onClick={() => react(emoji)}
    >
      {emoji}
    </BareButton>
  );

  return (
    <>
      <div
        ref={actionsRef}
        data-career-message-actions="true"
        data-career-message-actions-open={open ? "true" : undefined}
        className={cn(
          "career-dots-message-actions hidden md:flex",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
        )}
      >
        {onReactToMessage ? (
          <BareButton
            ref={reactButtonRef}
            type="button"
            className="career-dots-icon-button career-dots-message-action"
            aria-label={reactLabel}
            aria-haspopup="dialog"
            aria-expanded={menu?.from === "react"}
            data-state={menu?.from === "react" ? "open" : "closed"}
            title={reactLabel}
            onClick={toggle("react")}
          >
            <SmilePlus size={18} aria-hidden="true" />
          </BareButton>
        ) : null}
        <BareButton
          type="button"
          className="career-dots-icon-button career-dots-message-action"
          aria-label={replyLabel}
          title={replyLabel}
          onClick={reply}
        >
          <Reply size={18} />
        </BareButton>
        <BareButton
          ref={moreButtonRef}
          type="button"
          className="career-dots-icon-button career-dots-message-action"
          aria-label={moreLabel}
          aria-haspopup="dialog"
          aria-expanded={menu?.from === "more"}
          data-state={menu?.from === "more" ? "open" : "closed"}
          title={moreLabel}
          onClick={toggle("more")}
        >
          <MoreHorizontal size={18} />
        </BareButton>
      </div>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <PopoverAnchor virtualRef={anchor} />
        <AnimatePresence>
          {menu ? (
            <PopoverContent
              key="menu"
              ref={contentRef}
              asChild
              forceMount
              surface={false}
              side={menu.from === "react" ? "top" : "bottom"}
              align={
                menu.from === "react"
                  ? "center"
                  : menu.from === "more" && isUser
                    ? "end"
                    : "start"
              }
              sideOffset={6}
              collisionPadding={8}
              aria-label={t("career.dots.chat.message_menu", "메시지 메뉴")}
              className="career-dots-message-menu"
              data-view={menu.view}
              // A right-click leaves the keyboard where it was; a button hands it to the menu.
              onOpenAutoFocus={(event) => {
                if (menu.from === "cursor") event.preventDefault();
              }}
              onEscapeKeyDown={() => {
                focusAfterClose.current =
                  menu.from === "react"
                    ? reactButtonRef.current
                    : menu.from === "more"
                      ? moreButtonRef.current
                      : null;
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                focusAfterClose.current?.focus();
                focusAfterClose.current = null;
              }}
              // The buttons beside the bubble toggle their own menu.
              onInteractOutside={(event) => {
                if (
                  event.target instanceof Node &&
                  actionsRef.current?.contains(event.target)
                )
                  event.preventDefault();
              }}
            >
              <motion.div
                variants={dotsMenu}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                {menu.view === "picker" ? (
                  <div
                    ref={focusFirstEmoji}
                    role="group"
                    aria-label={t(
                      "career.dots.chat.emoji_picker",
                      "이모지 고르기"
                    )}
                    className="career-dots-emoji-picker"
                  >
                    {CAREER_REACTION_EMOJI_GROUPS.map((group) => (
                      <section key={group.id}>
                        <h3 className="career-dots-emoji-picker-label">
                          {groupLabel[group.id]}
                        </h3>
                        <div className="career-dots-emoji-grid">
                          {group.emoji.map(emojiButton)}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <>
                    {menu.view === "menu" ? (
                      <div className="career-dots-message-menu-time">
                        <time dateTime={message.createdAt || undefined}>
                          {timeLabel}
                        </time>
                        {timeAdornment}
                      </div>
                    ) : null}
                    {onReactToMessage ? (
                      <div
                        role="group"
                        aria-label={reactLabel}
                        className="career-dots-emoji-row"
                      >
                        {CAREER_QUICK_REACTIONS.map(emojiButton)}
                        <BareButton
                          type="button"
                          className="career-dots-emoji-button"
                          aria-label={t(
                            "career.dots.chat.emoji_more",
                            "다른 이모지 고르기"
                          )}
                          onClick={() => setMenu({ ...menu, view: "picker" })}
                        >
                          <PlusSign size={18} />
                        </BareButton>
                      </div>
                    ) : null}
                    {menu.view === "menu" ? (
                      <div
                        role="menu"
                        className="career-dots-message-menu-items"
                        onKeyDown={moveThroughMenu}
                      >
                        <BareButton
                          type="button"
                          role="menuitem"
                          className="career-dots-message-menu-item"
                          onClick={reply}
                        >
                          <Reply size={18} />
                          {replyLabel}
                        </BareButton>
                        <BareButton
                          type="button"
                          role="menuitem"
                          className="career-dots-message-menu-item"
                          onClick={() => void copy()}
                        >
                          <Copy01 size={18} />
                          {t("career.profile.documents.copy_content", "복사")}
                        </BareButton>
                        {onDelete ? (
                          <BareButton
                            type="button"
                            role="menuitem"
                            className="career-dots-message-menu-item"
                            data-tone="critical"
                            data-armed={deleteArmed ? "true" : undefined}
                            aria-label={
                              deleteArmed
                                ? t(
                                    "career.chat.message.delete_confirm",
                                    "메시지 삭제를 확정하려면 다시 누르세요."
                                  )
                                : t("career.chat.message.delete", "메시지 삭제")
                            }
                            pending={deleting}
                            onClick={() => void onDelete()}
                          >
                            {deleting ? null : deleteArmed ? (
                              <Check size={18} />
                            ) : (
                              <Delete02 size={18} />
                            )}
                            {deleteArmed
                              ? t(
                                  "career.dots.chat.delete_confirm",
                                  "한 번 더 눌러 삭제"
                                )
                              : t("career.profile.context.delete", "삭제")}
                          </BareButton>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )}
              </motion.div>
            </PopoverContent>
          ) : null}
        </AnimatePresence>
      </Popover>
    </>
  );
}
