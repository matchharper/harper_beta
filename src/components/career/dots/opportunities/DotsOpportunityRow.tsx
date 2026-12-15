import { AnimatePresence } from "motion/react";
import type { ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { DotsListItem } from "./DotsListItem";
import { DotsLogo } from "./DotsLogo";
import type { ProgressTone } from "./progressStatus";

/**
 * The one row of theme B's opportunity lists (진행 상황, 끝난 기회, 넘긴 추천): who and what on one line, then where
 * it stands, said with a colored dot, the status in words and one fact beside it. At most one button and the ⋯ menu
 * sit on the right; the rest of the row opens the opportunity. Rows live in a DotsRowSection, whose list animates
 * a row that joins or leaves it.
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
  return (
    <DotsListItem enter="open" opportunityId={opportunityId}>
      <div className="career-dots-row">
        <DotsLogo url={logoUrl} size="row" />
        <div className="career-dots-row-text">
          {onOpen ? (
            // The name opens the opportunity; its hit area covers the row (the button and the menu sit above it).
            <BareButton type="button" className="career-dots-row-open" onClick={onOpen}>
              <span className="career-dots-row-name">{name}</span>
            </BareButton>
          ) : (
            <span className="career-dots-row-name">{name}</span>
          )}
          <p className="career-dots-row-status">
            <span className="career-dots-row-dot" data-tone={tone} data-live={live || undefined} aria-hidden />
            <span className="career-dots-row-status-text" data-critical={critical || undefined}>
              {status}
            </span>
            {fact ? (
              <span className="career-dots-row-fact" data-tone={factTone ?? undefined}>
                {fact}
              </span>
            ) : null}
          </p>
        </div>
        {action || menu ? (
          <div className="career-dots-row-side">
            {action}
            {menu}
          </div>
        ) : null}
      </div>
    </DotsListItem>
  );
}

/** A list of rows under one heading with its count. The heading is left out when the page holds this list alone. */
export function DotsRowSection({
  id,
  title,
  count,
  children,
  footer,
}: {
  id: string;
  title?: string;
  count?: number;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="career-dots-row-section" aria-labelledby={title ? id : undefined}>
      {title ? (
        <h2 id={id} className="career-dots-row-heading">
          {title}
          {count !== undefined ? <span className="career-dots-count">{count.toLocaleString()}</span> : null}
        </h2>
      ) : null}
      <ul className="career-dots-rows">
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>
      {footer}
    </section>
  );
}
