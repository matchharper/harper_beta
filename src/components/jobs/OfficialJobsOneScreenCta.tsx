"use client";

import { MuteButton, type MuteButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import type { MouseEventHandler, ReactNode } from "react";
import {
  OFFICIAL_JOBS_ONESCREEN_ANCHOR_ID,
  OFFICIAL_JOBS_ONESCREEN_OPEN_EVENT,
} from "./oneScreenLinks";

/**
 * Scrolls to the PC card, opens its sign-up box and focuses it. False when the card is not on screen
 * (below lg its wrapper is display: none), so the caller follows its link.
 */
function focusOfficialJobsOneScreenCard() {
  const card = document.getElementById(OFFICIAL_JOBS_ONESCREEN_ANCHOR_ID);
  if (!card || card.getClientRects().length === 0) return false;
  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;
  card.scrollIntoView({
    behavior: reduceMotion ? "auto" : "smooth",
    block: "start",
  });
  card.focus({ preventScroll: true });
  window.dispatchEvent(new Event(OFFICIAL_JOBS_ONESCREEN_OPEN_EVENT));
  return true;
}

type OfficialJobsOneScreenCtaLinkProps = Pick<
  MuteButtonProps,
  "size" | "variant"
> & {
  /** Where the button goes when the PC card is not on screen. */
  href: string;
  children: ReactNode;
  className?: string;
  fullWidth?: boolean;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
};

/**
 * A button on a posting that shows the one screen. Where the PC card is on
 * screen (lg) it scrolls to the card and focuses it; elsewhere it opens `href`
 * in place (a shallow route change: same page, no new server load).
 */
export default function OfficialJobsOneScreenCtaLink({
  href,
  children,
  className,
  fullWidth,
  onClick,
  size,
  variant = "dark",
}: OfficialJobsOneScreenCtaLinkProps) {
  const handleClick: MouseEventHandler<HTMLAnchorElement> = (event) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (focusOfficialJobsOneScreenCard()) event.preventDefault();
  };

  return (
    <MuteButton
      asChild
      className={cn(fullWidth && "w-full", className)}
      size={size}
      variant={variant}
    >
      <Link href={href} shallow onClick={handleClick}>
        {children}
      </Link>
    </MuteButton>
  );
}

/** A posting page button that stands for the card: what it says and where it goes. */
export type OfficialJobsOneScreenButtonState = {
  /** The card's main button's words (oneScreenMainButtonLabel). */
  label: string;
  /** The member check has not answered yet: only the spinner, as on the card, so no words show that may change. */
  checking: boolean;
  /** The card: ?onescreen=1 below lg; on lg the button scrolls to the PC card. */
  cardHref: string;
  /** A member who already applied: their progress, where the card's "진행 상황 보기" goes, instead of the card. */
  progressHref: string | null;
};

/**
 * A posting page button on a posting with the card (12/10 "통일성이 중요"): it says what the card's main button says
 * and opens the card, or for a member who already applied it opens their progress, as the card's own button does.
 */
export function OfficialJobsOneScreenButton({
  button,
  className,
  fullWidth,
  onClick,
  size,
  variant = "dark",
}: Omit<OfficialJobsOneScreenCtaLinkProps, "href" | "children"> & {
  button: OfficialJobsOneScreenButtonState;
}) {
  const content = button.checking ? (
    <>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      <span className="sr-only">{button.label}</span>
    </>
  ) : (
    button.label
  );
  if (button.progressHref) {
    return (
      <MuteButton
        asChild
        className={cn(fullWidth && "w-full", className)}
        size={size}
        variant={variant}
      >
        <Link href={button.progressHref} onClick={onClick}>
          {content}
        </Link>
      </MuteButton>
    );
  }
  return (
    <OfficialJobsOneScreenCtaLink
      href={button.cardHref}
      className={className}
      fullWidth={fullWidth}
      onClick={onClick}
      size={size}
      variant={variant}
    >
      {content}
    </OfficialJobsOneScreenCtaLink>
  );
}
