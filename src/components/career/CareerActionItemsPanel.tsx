"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowUp, ArrowUpRight, RefreshCw, Reply, Trash2, X } from "lucide-react";
import { Button, CardButton, MuteButton } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Typography } from "@/components/ui/typography";
import { Skeleton } from "@/components/ui/skeleton";
import { ChatComposerSurface } from "@/components/chat/ChatComposer";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerActionItems } from "@/hooks/career/useCareerActionItems";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { cn } from "@/lib/utils";
import { CareerSwipeRow } from "./CareerSwipeRow";
import { useCareerWorkspaceNavigation } from "./CareerWorkspaceNavigationContext";
import { useCareerFormPanel } from "./chat/CareerFormPanel";
import {
  useCareerChatActivityContext,
  useCareerChatPanelContext,
} from "./CareerChatPanelContext";
import {
  sortCareerActionItems,
  type CareerActionItem,
  type CareerHighlightedAction,
} from "@/lib/career/actionItems";

/** What the card shows: its title and detail. The same body is lifted above the menu. */
function CareerActionItemBody({ item }: { item: CareerActionItem }) {
  const t = useCareerT();
  return (
    <>
      {item.urgency === "urgent" && (
        <Badge
          tone="critical"
          variant="faded"
          size="xs"
          className="absolute right-3 top-3"
        >
          {t("career.actions.urgent", "긴급")}
        </Badge>
      )}
      <Typography as="span" variant="body-sm" className="career-followup-title">
        {item.title}
      </Typography>
      {item.description && (
        <Typography
          as="span"
          variant="description"
          className="career-followup-description"
        >
          {item.description}
        </Typography>
      )}
    </>
  );
}

const sendAction = (item: CareerActionItem): CareerHighlightedAction => ({
  ...item,
  kind: "action_item",
  action: { type: "send_message", text: item.action.text },
});
/** The card's button: its saved step at once (or what it opens), or a reply when the card has neither a label nor a target. */
const mainAction = (item: CareerActionItem): CareerHighlightedAction =>
  item.buttonText.trim() || item.action.open ? { ...item, kind: "action_item" } : replyAction(item);
/** What the card's button does, so its icon can say it: open a form or page, send its request, or open a reply. */
const ButtonIcon = ({ item, className }: { item: CareerActionItem; className?: string }) => {
  const Icon = item.action.open
    ? ArrowUpRight
    : item.buttonText.trim() && item.action.type === "send_message"
      ? ArrowUp
      : Reply;
  return <Icon aria-hidden="true" className={className} />;
};
/** Reply always attaches the card above the composer; nothing is sent until they write. */
const replyAction = (item: CareerActionItem): CareerHighlightedAction => ({
  ...item,
  kind: "action_item",
  action: {
    type: "compose_reply",
    text: item.action.type === "compose_reply" ? item.action.text : "",
  },
});

const MENU_ITEM_CLASS_NAME =
  "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm text-neutral-primary transition-colors hover:bg-bg-floating/20 active:bg-neutral-1000-a05 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-1000-a10";
const VIEWPORT_MARGIN = 16;

/**
 * Tapping a card lifts it above a blurred home and opens its choices below: the card's own button first,
 * then whichever of send and reply it isn't, then close. Nothing is sent by the tap itself.
 */
function CareerActionItemMenu({
  open,
  onClose,
  onSelect,
  onDismiss,
  disabled,
}: {
  open: { item: CareerActionItem; rect: DOMRect } | null;
  onClose: () => void;
  onSelect: (item: CareerHighlightedAction) => void;
  onDismiss?: (item: CareerActionItem) => void;
  disabled: boolean;
}) {
  const t = useCareerT();
  const item = open?.item;
  const rect = open?.rect;

  // Keep the lifted card in its place, and move it up only when the menu would run off the screen.
  // The dialog mounts its portal a render later, so the position is set when the node attaches.
  const place = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !rect) return;
      const limit = window.innerHeight - VIEWPORT_MARGIN - node.offsetHeight;
      node.style.marginTop = `${Math.max(VIEWPORT_MARGIN, Math.min(rect.top, limit))}px`;
      node.style.visibility = "visible";
    },
    [rect]
  );

  const choose = (action: () => void) => {
    onClose();
    action();
  };
  // The lifted card is placed where the card was; a new window size moves the card, so the menu closes.
  useEffect(() => {
    if (!item) return;
    window.addEventListener("resize", onClose);
    return () => window.removeEventListener("resize", onClose);
  }, [item, onClose]);

  const buttonText = item?.buttonText.trim() || (item?.action.open ? t("career.followup.open", "열기") : "");
  // The card's button already sends when it has a label, and is itself the reply when it has none.
  const sendText =
    !buttonText && item?.action.type === "send_message" ? item.action.text.trim() : "";

  return (
    <TalentCareerModal
      open={Boolean(item)}
      onClose={onClose}
      ariaLabel={item?.title ?? t("career.tasks.title", "할 일")}
      showCloseButton={false}
      overlayClassName="items-start justify-start p-0 sm:p-0"
      backdropClassName="bg-surface/30 backdrop-blur-md"
      panelClassName="chat-message-focus-panel pointer-events-none! w-full max-w-none max-h-none border-0 bg-transparent bg-none shadow-none backdrop-blur-none overflow-visible rounded-none"
      bodyClassName="overflow-visible p-0"
    >
      {item && rect && (
        <div
          ref={place}
          className="flex flex-col items-start gap-3"
          style={{ marginLeft: rect.left, marginTop: rect.top, width: rect.width, visibility: "hidden" }}
        >
          <div
            className="career-followup-card career-glass relative pointer-events-none shadow-(--shadow-menu)"
            data-urgency={item.urgency}
          >
            <CareerActionItemBody item={item} />
          </div>
          <ChatComposerSurface className="chat-message-focus-menu pointer-events-auto w-60 max-w-full select-none rounded-2xl">
            <button
              type="button"
              className={MENU_ITEM_CLASS_NAME}
              disabled={disabled}
              onClick={() => choose(() => onSelect(mainAction(item)))}
            >
              <ButtonIcon item={item} className="size-5 shrink-0" />
              <span className="line-clamp-2 break-words">
                {buttonText || t("career.followup.reply", "답장")}
              </span>
            </button>
            {sendText && (
              <button
                type="button"
                className={cn(MENU_ITEM_CLASS_NAME, "border-t border-neutral-1000-a05")}
                disabled={disabled}
                onClick={() => choose(() => onSelect(sendAction(item)))}
              >
                <ArrowUp aria-hidden="true" className="size-5 shrink-0" />
                <span className="line-clamp-2 break-words">
                  {t("career.followup.send", "‘{text}’ 전송", {
                    values: { text: sendText },
                  })}
                </span>
              </button>
            )}
            {buttonText && (
              <button
                type="button"
                className={cn(MENU_ITEM_CLASS_NAME, "border-t border-neutral-1000-a05")}
                disabled={disabled}
                onClick={() => choose(() => onSelect(replyAction(item)))}
              >
                <Reply aria-hidden="true" className="size-5 shrink-0" />
                {t("career.followup.reply", "답장")}
              </button>
            )}
            {onDismiss && (
              <button
                type="button"
                className={cn(MENU_ITEM_CLASS_NAME, "border-t border-neutral-1000-a05")}
                onClick={() => choose(() => onDismiss(item))}
              >
                <Trash2 aria-hidden="true" className="size-5 shrink-0" />
                {t("career.followup.close", "닫기")}
              </button>
            )}
          </ChatComposerSurface>
        </div>
      )}
    </TalentCareerModal>
  );
}

export function CareerActionItemList({
  items,
  onSelect,
  onClose,
  disabled = false,
}: {
  items: CareerActionItem[];
  onSelect: (item: CareerHighlightedAction) => void;
  onClose?: (item: CareerActionItem) => void;
  disabled?: boolean;
}) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const [menu, setMenu] = useState<{ item: CareerActionItem; rect: DOMRect } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Counted on /ops/update-metrics as people who clicked a 할 일; what they sent is on the chat message itself.
  const logClick = (item: CareerActionItem) =>
    logCareerEvent("click_action_item", { actionItemId: item.id });
  return (
    <div className="flex flex-col gap-3" data-career-action-items>
      {sortCareerActionItems(items).map((item) => (
        <CareerSwipeRow
          key={item.id}
          className="my-0 rounded-card py-0"
          disabled={disabled || !onClose}
          positive={{
            label: item.buttonText.trim()
              || (item.action.open ? t("career.followup.open", "열기") : t("career.followup.reply", "답장")),
            icon: <ButtonIcon item={item} />,
            onSelect: () => {
              logClick(item);
              onSelect(mainAction(item));
            },
          }}
          negative={{
            label: t("career.followup.close", "닫기"),
            icon: <X aria-hidden />,
            onSelect: () => onClose?.(item),
          }}
        >
          <div className="career-followup-item">
            <CardButton
              data-swipe-surface
              data-urgency={item.urgency}
              aria-haspopup="dialog"
              onClick={(event) => {
                logClick(item);
                // The card's button runs its step at once; anywhere else, the rest of its row included, opens the menu.
                const onButtonRow = (event.target as HTMLElement).closest("[data-career-followup-run]");
                if (onButtonRow && !disabled) return onSelect(mainAction(item));
                setMenu({ item, rect: event.currentTarget.getBoundingClientRect() });
              }}
              className="career-followup-card career-glass relative"
            >
              <CareerActionItemBody item={item} />
              <span className="career-followup-action">
                <Button
                  asChild
                  variant="black"
                  size="sm"
                  className="h-auto min-h-8 max-w-full shrink whitespace-normal wrap-anywhere py-1.5"
                >
                  <span data-career-followup-run>
                    <ButtonIcon item={item} />
                    {item.buttonText.trim() || t("career.followup.reply", "답장")}
                  </span>
                </Button>
              </span>
            </CardButton>
            {onClose && (
              <button
                type="button"
                className="career-card-close career-followup-close"
                aria-label={`${item.title}: ${t("career.followup.close", "닫기")}`}
                onClick={() => onClose(item)}
              >
                {t("career.followup.close", "닫기")}
              </button>
            )}
          </div>
        </CareerSwipeRow>
      ))}
      <CareerActionItemMenu
        open={menu}
        onClose={closeMenu}
        onSelect={onSelect}
        onDismiss={onClose}
        disabled={disabled}
      />
    </div>
  );
}

export function CareerActionItemsPanel({
  onOpenChatAction,
}: {
  onOpenChatAction: (item: CareerHighlightedAction) => void;
}) {
  const t = useCareerT();
  const items = useCareerActionItems();
  const navigation = useCareerWorkspaceNavigation();
  const formPanel = useCareerFormPanel();
  // A card whose button opens something (a form, an opportunity) goes there; the reply and send choices still write.
  const select = (item: CareerHighlightedAction) => {
    const target = item.action.open;
    const formId = target?.kind === "form" ? Number(target.id) : NaN;
    if (formPanel && Number.isSafeInteger(formId) && formId > 0) {
      formPanel.open({ formIds: [formId], grouped: false, openedFor: [] });
      return;
    }
    if (target?.kind === "role" && navigation) {
      navigation.navigate("history", { historyTarget: { historyTab: "saved", roleId: target.id } });
      return;
    }
    onOpenChatAction(item);
  };
  const { sessionPending, chatAdmissionPending, inputMode } =
    useCareerChatActivityContext();
  const { conversationId } = useCareerChatPanelContext();
  return (
    <section aria-label={t("career.tasks.title", "할 일")}>
      {items.isError && (
        <div role="status" className="mb-4 flex items-center gap-3">
          <Typography variant="description">
            {t("career.actions.load_error", "할 일을 불러오지 못했어요.")}
          </Typography>
          <MuteButton size="sm" onClick={() => void items.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            {t("career.tasks.retry", "다시 불러오기")}
          </MuteButton>
        </div>
      )}
      {items.isPending ? (
        <div role="status" className="space-y-3">
          <Skeleton className="h-36 w-full rounded-lg" />
          <Skeleton className="h-36 w-full rounded-lg" />
          <span className="sr-only">
            {t("career.tasks.loading", "할 일을 불러오고 있어요")}
          </span>
        </div>
      ) : items.data?.length ? (
        <CareerActionItemList
          items={items.data}
          onSelect={select}
          onClose={
            conversationId
              ? (item) => items.close(item, conversationId)
              : undefined
          }
          disabled={
            sessionPending || chatAdmissionPending || inputMode === "call"
          }
        />
      ) : (
        !items.isError && (
          <Typography variant="description" className=""></Typography>
        )
      )}
    </section>
  );
}
