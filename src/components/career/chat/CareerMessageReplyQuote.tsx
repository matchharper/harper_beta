import type { MouseEvent } from "react";
import { CornerDownRight } from "lucide-react";
import { BareButton } from "@/components/ui/button";
import type { CareerMessageReplyTo } from "@/lib/career/chatMessageContext";
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import { getHarperOwnedUrlRoute } from "@/lib/urlDisplay";
import { useCareerReplyAuthorLabel } from "./CareerPendingActionContextCard";

const FLASH_ATTRIBUTE = "data-career-message-flash";
const FLASH_MS = 1400;

/** Brings the quoted message into view and marks it for a moment; a message on a page not loaded yet stays put. */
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
  // Set again from scratch so a second click replays the mark.
  original.removeAttribute(FLASH_ATTRIBUTE);
  void original.offsetWidth;
  original.setAttribute(FLASH_ATTRIBUTE, "");
  window.setTimeout(() => original.removeAttribute(FLASH_ATTRIBUTE), FLASH_MS);
}

/** Theme B, in the person's sent bubble: the message it replies to, as who wrote it and one line of it. */
export function CareerMessageReplyQuote({
  replyTo,
}: {
  replyTo: CareerMessageReplyTo;
}) {
  const authorLabel = useCareerReplyAuthorLabel();
  return (
    <BareButton
      type="button"
      className="career-dots-reply-quote"
      data-career-reply-quote="message"
      onClick={(event) => showOriginalMessage(event, replyTo.messageId)}
    >
      <CornerDownRight aria-hidden="true" />
      <span className="career-dots-reply-quote-text">
        <span className="career-dots-reply-quote-author">
          {authorLabel(replyTo.role)}
        </span>
        {replyTo.excerpt ? ` ${replyTo.excerpt}` : null}
      </span>
    </BareButton>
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
  const content = (
    <>
      <CornerDownRight aria-hidden="true" />
      <span className="career-dots-reply-quote-text">
        <span className="career-dots-reply-quote-author">{mention.label}</span>
      </span>
    </>
  );
  return mention.targetKind !== "posting" &&
    getHarperOwnedUrlRoute(mention.roleId) ? (
    <BareButton
      type="button"
      className="career-dots-reply-quote"
      data-career-reply-quote="opportunity"
      onClick={() => onOpen(mention.roleId)}
    >
      {content}
    </BareButton>
  ) : (
    <div className="career-dots-reply-quote" data-career-reply-quote="opportunity">
      {content}
    </div>
  );
}
