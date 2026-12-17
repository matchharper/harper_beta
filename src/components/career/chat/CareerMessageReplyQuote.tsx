import type { MouseEvent, ReactNode } from "react";
import { CornerDownRight } from "lucide-react";
import { BareButton } from "@/components/ui/button";
import type { CareerMessageReplyTo } from "@/lib/career/chatMessageContext";
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import { getHarperOwnedUrlRoute } from "@/lib/urlDisplay";
import { cn } from "@/lib/utils";
import { dotsText } from "../dots/DotsText";
import { useCareerReplyAuthorLabel } from "./CareerPendingActionContextCard";

const FLASH_ATTRIBUTE = "data-career-message-flash";
const FLASH_MS = 1400;

/**
 * Brings the quoted message into view and rings its bubbles for a moment (DOTS_CHAT.bubble); a message on a page not
 * loaded yet stays put.
 */
function showOriginalMessage(event: MouseEvent<HTMLElement>, messageId: number) {
  const timeline: ParentNode =
    event.currentTarget.closest("[data-career-timeline]") ?? document;
  const original = timeline.querySelector<HTMLElement>(
    `[data-career-message-id="${messageId}"]`
  );
  if (!original) return;
  const reducedMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)"
  ).matches;
  original.scrollIntoView({
    block: "center",
    behavior: reducedMotion ? "auto" : "smooth",
  });
  const bubbles = [
    ...original.querySelectorAll<HTMLElement>("[data-chat-message-bubble]"),
  ];
  // Set again from scratch so a second click replays the mark.
  for (const bubble of bubbles) {
    bubble.removeAttribute(FLASH_ATTRIBUTE);
    void bubble.offsetWidth;
    bubble.setAttribute(FLASH_ATTRIBUTE, "");
  }
  window.setTimeout(() => {
    for (const bubble of bubbles) bubble.removeAttribute(FLASH_ATTRIBUTE);
  }, FLASH_MS);
}

/** One quiet line above the words of the person's sent bubble: what the message is about. */
const QUOTE_LINE = dotsText(
  "meta",
  "mb-1 flex max-w-[min(260px,100%)] items-center gap-1.5 text-left"
);

function QuoteLine({
  kind,
  onClick,
  children,
}: {
  kind: "message" | "opportunity";
  /** Leads to what is quoted; without it the line only names it. */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  const content = (
    <>
      <CornerDownRight
        aria-hidden="true"
        className="size-3.5 flex-none text-dots-tertiary"
      />
      <span className="min-w-0 truncate">{children}</span>
    </>
  );
  return onClick ? (
    <BareButton
      type="button"
      className={cn(QUOTE_LINE, "cursor-pointer hover:text-dots-ink")}
      data-career-reply-quote={kind}
      onClick={onClick}
    >
      {content}
    </BareButton>
  ) : (
    <div className={QUOTE_LINE} data-career-reply-quote={kind}>
      {content}
    </div>
  );
}

/** Who or what is quoted, in the line's ink. */
const QUOTED = "font-dots-medium text-dots-ink";

/** Theme B, in the person's sent bubble: the message it replies to, as who wrote it and one line of it. */
export function CareerMessageReplyQuote({
  replyTo,
}: {
  replyTo: CareerMessageReplyTo;
}) {
  const authorLabel = useCareerReplyAuthorLabel();
  return (
    <QuoteLine
      kind="message"
      onClick={(event) => showOriginalMessage(event, replyTo.messageId)}
    >
      <span className={QUOTED}>{authorLabel(replyTo.role)}</span>
      {replyTo.excerpt ? ` ${replyTo.excerpt}` : null}
    </QuoteLine>
  );
}

/**
 * Theme B, in the person's sent bubble: the opportunity the message was written about (질문하기), which the text
 * itself does not name. A Role or company opens its page; a public /jobs posting has no page here.
 */
export function CareerMessageAboutOpportunity({
  mention,
  onOpen,
}: {
  mention: CareerOpportunityMention;
  onOpen: (href: string) => void;
}) {
  const opens =
    mention.targetKind !== "posting" && getHarperOwnedUrlRoute(mention.roleId);
  return (
    <QuoteLine
      kind="opportunity"
      onClick={opens ? () => onOpen(mention.roleId) : undefined}
    >
      <span className={QUOTED}>{mention.label}</span>
    </QuoteLine>
  );
}
