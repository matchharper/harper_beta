import type { ReactNode } from "react";
import { FluentEmoji } from "@lobehub/fluent-emoji";
import { BareButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { DotsButton } from "../CareerDotsControls";

/*
 * The look of Harper's panel rows. The career-dots-harper-* names stay on the elements only so tests can find them;
 * no stylesheet reads them.
 */
/** A row: the tile, then the text, padded inside a rounded wash that shows on hover and press. */
const ROW = cn(
  "career-dots-harper-row flex w-full items-start gap-3.5 rounded-2xl px-3 py-2.5 text-left text-dots-ink",
  "transition-colors duration-(--career-dots-fast) ease-dots motion-reduce:transition-none"
);
/** A row that leads somewhere (a button or a link). `group/row` lets its tile grow on hover. */
const ROW_LINK = cn(
  "group/row hover:bg-dots-fill active:bg-dots-fill-hover",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-dots-focus"
);
/** A row with a control of its own (a switch): the wash covers the row's button and the control together. */
const ROW_WITH_TRAILING = cn(
  "group/row flex items-center gap-1 rounded-2xl transition-colors duration-(--career-dots-fast) ease-dots",
  "hover:bg-dots-fill has-[>.career-dots-harper-row:active]:bg-dots-fill-hover"
);
/** The 3D emoji's 44px tile; it brightens and grows a little while its row is hovered. */
const TILE = cn(
  "career-dots-harper-tile grid size-11 flex-none place-items-center rounded-[14px] bg-dots-wash",
  "transition-[background-color,scale] duration-(--career-dots-base) ease-dots motion-reduce:transition-none",
  "group-hover/row:bg-dots-raised group-hover/row:scale-106 motion-reduce:group-hover/row:scale-100"
);
const TEXT = "career-dots-harper-row-text flex min-h-11 min-w-0 flex-1 flex-col justify-center";
const TITLE =
  "career-dots-harper-row-title min-w-0 flex-1 truncate text-[15px] leading-[22px] font-dots-medium tracking-[-0.1px]";
const ASIDE =
  "career-dots-harper-row-aside flex-none text-[13px] leading-[22px] whitespace-nowrap text-dots-tertiary tabular-nums";
const DETAIL = "career-dots-harper-row-detail text-[13px] leading-[19px] [overflow-wrap:anywhere] text-dots-secondary";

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
      {/* Something that no longer runs (paused, ended) steps back: a grey, faded emoji and a quieter title. */}
      <span className={cn(TILE, muted && "[&>*]:opacity-50 [&>*]:grayscale")} aria-hidden>
        <FluentEmoji emoji={emoji} size={28} type="3d" />
      </span>
      <span className={TEXT}>
        <span className="flex min-w-0 items-baseline gap-3">
          <span className={cn(TITLE, muted && "text-dots-secondary")}>{title}</span>
          {aside ? (
            dateTime ? (
              <time className={ASIDE} dateTime={dateTime}>
                {aside}
              </time>
            ) : (
              <span className={ASIDE}>{aside}</span>
            )
          ) : null}
        </span>
        {detail || note ? (
          <span className={cn(DETAIL, detailLines === 2 ? "line-clamp-2" : "line-clamp-1")}>
            {note ? <span className="career-dots-harper-row-note text-dots-ink">{note}</span> : null}
            {note && detail ? " · " : null}
            {detail}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <li data-muted={muted || undefined} className={trailing ? ROW_WITH_TRAILING : undefined}>
      {onSelect ? (
        <BareButton
          type="button"
          className={cn(ROW, trailing ? "min-w-0 flex-1 bg-transparent" : ROW_LINK)}
          onClick={onSelect}
        >
          {body}
        </BareButton>
      ) : href ? (
        <a
          className={cn(ROW, ROW_LINK)}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onOpenLink}
        >
          {body}
        </a>
      ) : (
        <div className={ROW}>{body}</div>
      )}
      {trailing ? <span className="flex flex-none pr-2">{trailing}</span> : null}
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
    // Sections one under another are 28px apart.
    <section className={cn("[&+section]:mt-7", className)}>
      <h2 className="career-dots-harper-heading mb-1.5 flex items-baseline px-3 text-xl leading-7 font-semibold tracking-[-0.2px] text-dots-ink">
        {title}
      </h2>
      <ul className="career-dots-harper-list flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

/** Rows that are still loading, in the shape they will take. */
export function HarperRowsSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="career-dots-harper-list flex flex-col gap-0.5">
      {[0, 1, 2].map((row) => (
        <div key={row} className={ROW}>
          <Skeleton className="size-11 shrink-0 rounded-[14px]" />
          <div className={TEXT}>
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
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl bg-dots-wash py-2.5 pr-3 pl-4 text-sm leading-5 text-dots-ink"
    >
      <p>{message}</p>
      <DotsButton size="sm" onClick={onRetry}>
        {t("career.automation.retry", "다시 불러오기")}
      </DotsButton>
    </div>
  );
}

/** One plain line where a list has nothing to show. */
export function HarperEmpty({ children }: { children: ReactNode }) {
  return (
    <p className="career-dots-harper-empty px-3 py-7 text-center text-[15px] leading-[22px] text-dots-tertiary">
      {children}
    </p>
  );
}

/** The next page of a long list. */
export function HarperMoreButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  const t = useCareerT();
  return (
    <DotsButton
      // flex, not the button's inline-flex: the button is centered on its own line.
      className="career-dots-harper-more mx-auto mt-4 flex"
      size="sm"
      pending={loading}
      onClick={onClick}
    >
      {t("career.automation.more", "더 보기")}
    </DotsButton>
  );
}
