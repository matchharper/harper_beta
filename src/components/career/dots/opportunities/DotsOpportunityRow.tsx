import type { ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { DotsListItem } from "./DotsListItem";
import { DotsLogo } from "./DotsLogo";
import type { ProgressTone } from "./progressStatus";
import { cn } from "@/lib/utils";
import { dotsText } from "../DotsText";
import { DOTS_ITEM_OPEN, DOTS_ITEM_OPEN_COVER, DOTS_ITEM_OPEN_TITLE, PROGRESS_TONE } from "./DotsFeed";

/**
 * The one row of theme B's opportunity lists (진행 상황, 넘긴 기회): who and what on one line, then where
 * it stands, said with a colored dot, the status in words and one fact beside it. At most one button and the ⋯ menu
 * sit on the right; the rest of the row opens the opportunity. Rows live in a DotsListSection (DotsFeed), whose list
 * animates a row that joins or leaves it.
 */
export function DotsOpportunityRow({
  opportunityId,
  logoUrl,
  name,
  tone,
  live = false,
  status,
  fact,
  factTone,
  critical = false,
  onOpen,
  action,
  menu,
}: {
  /** Lets the list scroll back to this row after its page closes. */
  opportunityId?: string;
  logoUrl: string | null;
  /** "회사 · 역할" on one line. */
  name: string;
  tone: ProgressTone;
  /** Harper is working on it right now: the dot breathes. */
  live?: boolean;
  status: string;
  /** One more thing known about the status: a date, a step, a reason. */
  fact?: ReactNode;
  /** A fact that is itself a warning: a posting that closed, or closes this week. */
  factTone?: "critical" | "attention" | null;
  /** The status is a problem to look at (a failed submission, a browser about to close). */
  critical?: boolean;
  onOpen?: () => void;
  action?: ReactNode;
  menu?: ReactNode;
}) {
  const nameText = (
    <span data-dots-part="title" className={cn(ROW_NAME, onOpen && DOTS_ITEM_OPEN_TITLE)}>
      {name}
    </span>
  );
  return (
    <DotsListItem enter="open" opportunityId={opportunityId}>
      <div data-dots-part="item" className="relative flex items-center gap-3.5 py-[13px]">
        <DotsLogo url={logoUrl} size="row" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          {onOpen ? (
            // The name opens the opportunity; its hit area covers the row (the button and the menu sit above it).
            <BareButton
              type="button"
              data-dots-part="open"
              className={cn(DOTS_ITEM_OPEN, DOTS_ITEM_OPEN_COVER)}
              onClick={onOpen}
            >
              {nameText}
            </BareButton>
          ) : (
            nameText
          )}
          <p data-dots-part="status" className={dotsText("description", "flex min-w-0 items-center gap-1.5")}>
            <span
              aria-hidden
              className={cn(
                "size-2 flex-none rounded-full",
                tone === "ended"
                  ? "shadow-[inset_0_0_0_1.5px_var(--career-dots-tertiary)]"
                  : cn("bg-(--tone)", PROGRESS_TONE[tone] ?? "[--tone:var(--career-dots-tertiary)]"),
                live && "animate-dots-live motion-reduce:animate-none"
              )}
            />
            <span
              className={cn(
                ROW_LINE_PART,
                "max-w-full flex-none font-dots-medium",
                critical ? "text-critical" : "text-dots-ink"
              )}
            >
              {status}
            </span>
            {fact ? (
              <span
                data-tone={factTone ?? undefined}
                className={cn(
                  ROW_LINE_PART,
                  "before:mr-1.5 before:text-dots-tertiary before:content-['·']",
                  factTone && FACT_TONE[factTone]
                )}
              >
                {fact}
              </span>
            ) : null}
          </p>
        </div>
        {action || menu ? (
          <div className="relative z-1 flex flex-none items-center gap-1">
            {action}
            {menu}
          </div>
        ) : null}
      </div>
    </DotsListItem>
  );
}

/** "회사 · 역할" on one line. */
const ROW_NAME = dotsText("subtitle", "block truncate");
/** The status and its fact share one line; each gives way with an ellipsis. */
const ROW_LINE_PART = "min-w-0 truncate";
/** A fact that is itself a warning. */
const FACT_TONE = { critical: "text-critical", attention: "text-dots-attention-text" } as const;
