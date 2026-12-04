import ChatAttachmentActionMenu from "@/components/chat/ChatAttachmentActionMenu";
import ChatAttachmentDraftList from "@/components/chat/ChatAttachmentDraftList";
import {
  createDraftFileAttachment,
  createDraftLinkAttachment,
  type DraftChatAttachment,
} from "@/lib/chat/attachmentClient";
import { useMessages } from "@/i18n/useMessage";
import {
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type FocusEvent,
  forwardRef,
  type Key,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowUp, Square } from "lucide-react";

import { Textarea } from "@/components/ui/textarea";
import { BareButton, MuteButton } from "@/components/ui/button";
import { COMPOSER_SURFACE_CLASS_NAME } from "@/components/ui/composer-surface";
import { cn } from "@/lib/utils";

export const CHAT_COMPOSER_GLASS_SURFACE_CLASS_NAME =
  `${COMPOSER_SURFACE_CLASS_NAME} text-composer-foreground font-composer`;

export function ChatComposerSurface({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cn(
        "group/chat-composer origin-bottom overflow-hidden rounded-composer transition-[background-color,border-color,box-shadow,opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        CHAT_COMPOSER_GLASS_SURFACE_CLASS_NAME,
        className
      )}
    />
  );
}

const DEFAULT_MAX_ROWS = 4;
const MOBILE_COMPOSER_MEDIA_QUERY = "(max-width: 767px)";
const readCssPixelValue = (value: string) => Number.parseFloat(value) || 0;

type ChatComposerCollapsedFrameProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children"
> & {
  action: ReactNode;
  children: ReactNode;
  leadingAction: ReactNode;
  textClassName?: string;
};

export const ChatComposerCollapsedFrame = forwardRef<
  HTMLButtonElement,
  ChatComposerCollapsedFrameProps
>(function ChatComposerCollapsedFrame(
  { action, children, className, leadingAction, textClassName, ...props },
  ref
) {
  return (
    <MuteButton
      ref={ref}
      className={cn(
        "grid h-12 w-full gap-0.5 grid-cols-[auto_minmax(0,1fr)_auto] items-center rounded-composer-collapsed px-2 py-0 text-left transition-[background-color,border-color,box-shadow,opacity,transform] duration-200 ease-out active:scale-[0.99] motion-reduce:transition-none",
        CHAT_COMPOSER_GLASS_SURFACE_CLASS_NAME,
        className
      )}
      size="lg"
      variant="default"
      {...props}
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-primary">
        {leadingAction}
      </span>
      <span
        className={cn(
          "min-w-0 truncate pr-2 text-sm font-normal text-neutral-soft",
          textClassName
        )}
      >
        {children}
      </span>
      <span className="relative flex h-9 w-9 items-center justify-center rounded-full">
        {action}
      </span>
    </MuteButton>
  );
});

ChatComposerCollapsedFrame.displayName = "ChatComposerCollapsedFrame";

export type ChatComposerFrameProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "className"
> & {
  action: ReactNode;
  actionLayout?: "footer" | "overlay";
  className?: string;
  context?: ReactNode;
  maxRows?: number;
  mobileLeadingAction?: ReactNode;
  mobileMinRows?: number;
  overlay?: ReactNode;
  textareaKey?: Key;
  textareaClassName?: string;
};

export const ChatComposerFrame = forwardRef<
  HTMLTextAreaElement,
  ChatComposerFrameProps
>(function ChatComposerFrame(
  {
    action,
    actionLayout = "overlay",
    className,
    context,
    maxRows = DEFAULT_MAX_ROWS,
    mobileLeadingAction,
    mobileMinRows = 1,
    onBlur,
    onChange,
    onFocus,
    overlay,
    rows = 3,
    textareaClassName,
    textareaKey,
    value,
    ...textareaProps
  },
  ref
) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [uncontrolledDraft, setUncontrolledDraft] = useState("");
  const expanded = focused || String(value ?? uncontrolledDraft).length > 0;
  const [pointerActive, setPointerActive] = useState(false);

  const setTextareaRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      textareaRef.current = node;
      if (typeof ref === "function") {
        ref(node);
        return;
      }
      if (ref) ref.current = node;
    },
    [ref]
  );

  const resizeTextarea = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea || typeof window === "undefined") return;

    const isMobile = window.matchMedia(MOBILE_COMPOSER_MEDIA_QUERY).matches;
    textarea.rows = isMobile ? 1 : Number(rows) || 1;

    if (isMobile && !expanded) {
      textarea.style.height = "";
      textarea.style.overflowY = "hidden";
      return;
    }

    textarea.style.height = "auto";
    const styles = window.getComputedStyle(textarea);
    const lineHeight = readCssPixelValue(styles.lineHeight) || 20;
    const paddingHeight =
      readCssPixelValue(styles.paddingTop) +
      readCssPixelValue(styles.paddingBottom);
    const borderHeight =
      readCssPixelValue(styles.borderTopWidth) +
      readCssPixelValue(styles.borderBottomWidth);
    const maximumHeight =
      lineHeight * Math.max(maxRows, 1) + paddingHeight + borderHeight;
    const minimumHeight = isMobile
      ? lineHeight * Math.max(mobileMinRows, 1) + paddingHeight + borderHeight
      : 0;
    const contentHeight = Math.max(
      textarea.scrollHeight + borderHeight,
      minimumHeight
    );

    textarea.style.height = `${Math.min(contentHeight, maximumHeight)}px`;
    textarea.style.overflowY =
      contentHeight > maximumHeight ? "auto" : "hidden";
  }, [expanded, maxRows, mobileMinRows, rows]);

  useLayoutEffect(() => {
    resizeTextarea();
  }, [resizeTextarea, textareaKey, value]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    // 접힘·펼침 전환 중 padding이 바뀌면 그 사이에 잰 높이가 남으므로 끝난 뒤 다시 잰다.
    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.target === textarea && event.propertyName.startsWith("padding")) {
        resizeTextarea();
      }
    };
    textarea.addEventListener("transitionend", handleTransitionEnd);
    return () =>
      textarea.removeEventListener("transitionend", handleTransitionEnd);
  }, [resizeTextarea, textareaKey]);

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      onChange?.(event);
      if (value === undefined) {
        setUncontrolledDraft(event.target.value);
        window.requestAnimationFrame(resizeTextarea);
      }
    },
    [onChange, resizeTextarea, value]
  );

  const handleFocus = useCallback(
    (event: FocusEvent<HTMLTextAreaElement>) => {
      setFocused(true);
      onFocus?.(event);
    },
    [onFocus]
  );

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLTextAreaElement>) => {
      setFocused(false);
      onBlur?.(event);
    },
    [onBlur]
  );

  const finishPointerInteraction = useCallback(() => {
    setPointerActive(false);
    if (document.activeElement === textareaRef.current) {
      setFocused(true);
    }
  }, []);

  const handleCollapsedTokenClickCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (
        expanded ||
        typeof window === "undefined" ||
        !window.matchMedia(MOBILE_COMPOSER_MEDIA_QUERY).matches
      ) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (!target?.closest?.("[data-chat-composer-token]")) return;

      event.preventDefault();
      event.stopPropagation();
      textareaRef.current?.focus();
    },
    [expanded]
  );

  return (
    <ChatComposerSurface
      data-expanded={expanded}
      data-has-context={Boolean(context)}
      onClickCapture={handleCollapsedTokenClickCapture}
      onPointerCancel={finishPointerInteraction}
      onPointerDown={(event) => {
        // The leading action is a button of its own, and its menu is portaled out of the surface:
        // pressing either is not pressing the composer.
        const target = event.target as Element;
        if (
          !event.currentTarget.contains(target) ||
          target.closest("[data-chat-composer-leading-action]")
        ) {
          return;
        }
        setPointerActive(true);
      }}
      onPointerUp={finishPointerInteraction}
      className={cn(
        "max-md:data-[expanded=false]:data-[has-context=false]:rounded-composer-collapsed",
        pointerActive &&
          "max-md:scale-[1.01] max-md:opacity-85 max-md:duration-[180ms]",
        className
      )}
    >
      {context ? (
        <div className="relative z-30 px-2 pt-2">{context}</div>
      ) : null}
      <div
        className={cn(
          "relative grid items-center transition-[grid-template-columns,grid-template-rows,gap] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          expanded
            ? "max-md:grid-cols-[minmax(0,1fr)_auto] max-md:grid-rows-[auto_auto]"
            : mobileLeadingAction
              ? "max-md:grid-cols-[auto_minmax(0,1fr)_auto] max-md:grid-rows-[auto]"
              : "max-md:grid-cols-[minmax(0,1fr)_auto] max-md:grid-rows-[auto]",
          actionLayout === "footer"
            ? "md:flex md:flex-col"
            : "md:flex md:items-end md:gap-2"
        )}
      >
        {overlay}
        {mobileLeadingAction ? (
          <div
            data-chat-composer-leading-action
            className={cn(
              "relative z-20 flex items-center transition-[margin,opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:hidden motion-reduce:transition-none",
              expanded
                ? "col-start-1 row-start-2 mb-1.5 ml-2"
                : "col-start-1 row-start-1 ml-2"
            )}
          >
            {mobileLeadingAction}
          </div>
        ) : null}
        <Textarea
          key={textareaKey}
          unstyled
          ref={setTextareaRef}
          rows={rows}
          value={value}
          onBlur={handleBlur}
          onChange={handleChange}
          onFocus={handleFocus}
          className={cn(
            "min-h-[72px] min-w-0 resize-none border-none px-3.5 py-4 text-[16px] leading-5 text-composer-foreground outline-none transition-[min-height,padding,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] placeholder:text-sm placeholder:text-neutral-placeholder disabled:cursor-not-allowed md:text-sm motion-reduce:transition-none",
            expanded
              ? "max-md:col-span-2 max-md:col-start-1 max-md:row-start-1 max-md:min-h-12 max-md:w-full max-md:px-3.5 max-md:py-3"
              : cn(
                  "flex items-center max-md:row-start-1 max-md:mr-2 max-md:h-12 max-md:truncate max-md:[mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)]",
                  mobileLeadingAction
                    ? "max-md:col-start-2 max-md:pr-2 max-md:pl-1.5"
                    : "max-md:col-start-1 max-md:pl-3.5 max-md:pr-2"
                ),
            actionLayout === "footer" ? "md:w-full md:flex-none" : "md:flex-1",
            textareaClassName
          )}
          {...textareaProps}
        />
        <div
          className={cn(
            "relative z-20 flex items-center transition-[margin,opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            expanded
              ? "max-md:col-start-2 max-md:row-start-2 max-md:mb-1.5 max-md:mr-2 max-md:justify-self-end"
              : cn(
                  "max-md:row-start-1 max-md:mr-2 max-md:justify-self-end",
                  mobileLeadingAction
                    ? "max-md:col-start-3"
                    : "max-md:col-start-2"
                ),
            actionLayout === "footer"
              ? "md:w-full md:justify-between md:px-2 md:pb-2"
              : "md:absolute md:bottom-3 md:right-3 md:gap-2"
          )}
        >
          {action}
        </div>
      </div>
    </ChatComposerSurface>
  );
});

ChatComposerFrame.displayName = "ChatComposerFrame";

type LegacyChatComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  onRetry: () => void;
  disabledSend: boolean;
  isStreaming: boolean;
  allowAttachments?: boolean;
  attachments?: DraftChatAttachment[];
  onAddAttachment?: (attachment: DraftChatAttachment) => void;
  onRemoveAttachment?: (attachmentId: string) => void;
  isPreparing?: boolean;
};

export default function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  disabledSend,
  isStreaming,
  allowAttachments = false,
  attachments = [],
  onAddAttachment,
  onRemoveAttachment,
  isPreparing = false,
}: LegacyChatComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const { m } = useMessages();

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (!disabledSend) {
          onSend();
          requestAnimationFrame(() => inputRef.current?.focus());
        }
      }
    },
    [disabledSend, onSend]
  );

  const handleSendClick = useCallback(() => {
    if (isStreaming) {
      onStop();
      return;
    }

    if (disabledSend) return;
    onSend();
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [disabledSend, isStreaming, onSend, onStop]);

  return (
    <div className="flex flex-col gap-2 px-2 pb-2">
      {allowAttachments ? (
        <ChatAttachmentDraftList
          attachments={attachments}
          className="mx-2"
          isPreparing={isPreparing}
          onRemove={(attachmentId) => onRemoveAttachment?.(attachmentId)}
        />
      ) : null}

      <div className="relative flex items-end">
        <Textarea
          unstyled
          ref={inputRef}
          autoFocus
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={m.chat.composerPlaceholder}
          className={cn(CHAT_COMPOSER_GLASS_SURFACE_CLASS_NAME, "w-full min-h-[94px] max-h-[140px] resize-none rounded-composer px-4 py-2.5 text-[13px] outline-none transition focus:border-stroke-focus")}
        />

        <div className="absolute bottom-2 right-2 flex items-center gap-2">
          {allowAttachments ? (
            <ChatAttachmentActionMenu
              disabled={isPreparing || isStreaming}
              onAddFile={(file) =>
                onAddAttachment?.(createDraftFileAttachment(file))
              }
              onAddLink={(url) =>
                onAddAttachment?.(createDraftLinkAttachment(url))
              }
            />
          ) : null}

          <BareButton
            type="button"
            onClick={handleSendClick}
            className={`flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer hover:opacity-90 ${
              isStreaming
                ? "bg-surface-inverse/70 text-neutral-00"
                : "bg-surface-inverse text-neutral-00 disabled:opacity-50"
            }`}
            disabled={!isStreaming && disabledSend}
            aria-label="Send"
          >
            {isStreaming ? (
              <Square size={16} fill="currentColor" />
            ) : (
              <ArrowUp size={18} />
            )}
          </BareButton>
        </div>
      </div>
    </div>
  );
}
