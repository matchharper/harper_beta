import type { ReactNode } from "react";
import { FluentEmoji } from "@lobehub/fluent-emoji";
import { BareButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";

/**
 * The rows every tab of Harper's panel is made of (theme B): a 3D emoji on a tile, then what happened with its time
 * at the right end of the same line, and under them one quiet line that runs the full width (a schedule's cadence
 * leads it). A row that leads somewhere is a button or a link; one that does not is plain text. A control of its
 * own (a schedule's on/off switch) sits outside the row's button, at its right edge.
 */
export function HarperRow({
  emoji,
  title,
  detail,
  detailLines = 1,
  aside,
  note,
  dateTime,
  muted = false,
  onSelect,
  href,
  onOpenLink,
  trailing,
}: {
  emoji: string;
  title: string;
  detail?: string | null;
  /** How many lines the detail may take before it is cut. */
  detailLines?: 1 | 2;
  /** On the title's line, at its right end: a time or a state. */
  aside?: string | null;
  /** Leads the detail line in quieter ink (how often a schedule repeats). */
  note?: string | null;
  /** The moment `aside` shows, when it is one. */
  dateTime?: string | null;
  /** Something that no longer runs: paused or ended. */
  muted?: boolean;
  onSelect?: () => void;
  /** A page outside Harper, opened in a new tab. */
  href?: string;
  onOpenLink?: () => void;
  trailing?: ReactNode;
}) {
  const body = (
    <>
      <span className="career-dots-harper-tile" aria-hidden>
        <FluentEmoji emoji={emoji} size={28} type="3d" />
      </span>
      <span className="career-dots-harper-row-text">
        <span className="career-dots-harper-row-line">
          <span className="career-dots-harper-row-title">{title}</span>
          {aside ? (
            dateTime ? (
              <time className="career-dots-harper-row-aside" dateTime={dateTime}>
                {aside}
              </time>
            ) : (
              <span className="career-dots-harper-row-aside">{aside}</span>
            )
          ) : null}
        </span>
        {detail || note ? (
          <span className="career-dots-harper-row-detail" data-lines={detailLines}>
            {note ? <span className="career-dots-harper-row-note">{note}</span> : null}
            {note && detail ? " · " : null}
            {detail}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <li data-muted={muted || undefined} data-trailing={trailing ? "" : undefined}>
      {onSelect ? (
        <BareButton type="button" className="career-dots-harper-row" onClick={onSelect}>
          {body}
        </BareButton>
      ) : href ? (
        <a
          className="career-dots-harper-row"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onOpenLink}
        >
          {body}
        </a>
      ) : (
        <div className="career-dots-harper-row">{body}</div>
      )}
      {trailing ? <span className="career-dots-harper-row-trailing">{trailing}</span> : null}
    </li>
  );
}

/** A small heading and the rows under it ("예약된 작업 1개", "오늘"). */
export function HarperSection({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("career-dots-harper-section", className)}>
      <h2 className="career-dots-harper-heading">{title}</h2>
      <ul className="career-dots-harper-list">{children}</ul>
    </section>
  );
}

/** Rows that are still loading, in the shape they will take. */
export function HarperRowsSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="career-dots-harper-list">
      {[0, 1, 2].map((row) => (
        <div key={row} className="career-dots-harper-row">
          <Skeleton className="size-11 shrink-0 rounded-[14px]" />
          <div className="career-dots-harper-row-text">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="mt-2 h-3.5 w-3/5" />
          </div>
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** A list that did not load, with the way to try again. */
export function HarperLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useCareerT();
  return (
    <div role="alert" className="career-dots-harper-error">
      <p>{message}</p>
      <BareButton type="button" className="career-dots-button" data-size="sm" onClick={onRetry}>
        {t("career.automation.retry", "다시 불러오기")}
      </BareButton>
    </div>
  );
}

/** One plain line where a list has nothing to show. */
export function HarperEmpty({ children }: { children: ReactNode }) {
  return <p className="career-dots-harper-empty">{children}</p>;
}

/** The next page of a long list. */
export function HarperMoreButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  const t = useCareerT();
  return (
    <BareButton
      type="button"
      className="career-dots-button career-dots-harper-more"
      data-size="sm"
      disabled={loading}
      onClick={onClick}
    >
      {t("career.automation.more", "더 보기")}
    </BareButton>
  );
}
