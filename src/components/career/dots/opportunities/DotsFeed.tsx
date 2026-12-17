import { cva } from "class-variance-authority";
import { AnimatePresence } from "motion/react";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Loading03 } from "@/components/animate-ui/icons/hugeicons/loading-03";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { DotsButton } from "../CareerDotsControls";
import { DotsIcon } from "../DotsIcon";
import { DOTS_TEXT, dotsText } from "../DotsText";
import { dotsCount } from "../dotsStyles";
import type { ProgressTone } from "./progressStatus";

/**
 * Theme B's opportunity lists, drawn like an item of muse.ai's feed: no card around an item, the logo at the left and
 * beside it the title with when it came, one line of facts, the text, then a row of answers. 추천
 * (CareerDotsOpportunityCard), 진행 상황 (DotsProgressItem) and 피드 (feed/CareerFeedPage) are all DotsFeedItem;
 * 넘긴 기회's shorter row (DotsOpportunityRow) takes its title's way of opening the item.
 *
 * An item lays itself out by the width of the list it is in, not the window's: the page (DOTS_LIST_PAGE) is a
 * container, and below 440px (`@max-[440px]:`) an item narrows to the density of theme A's list on a phone.
 *
 * `data-dots-part` names an item's parts for tests and for the list that puts focus back on an item when its page
 * closes (CareerHistoryPanel); it carries no style.
 */

/** A list page: the container its items measure, in ink. */
export const DOTS_LIST_PAGE = "@container min-w-0 pb-6 text-dots-ink";

/**
 * 추천 and the feed in a panel with room beside the page: the words start at the page's left edge, under its large
 * name, and the logo hangs in the margin by its width and gap (42px + 14px). In a narrower panel (the chat open beside
 * it, a phone) the logo stays inside. The panel is the `career-dots-panel` container (career-dots-opportunities.css).
 */
export const DOTS_RECOMMENDED_PAGE = cn(
  // `career-dots-recommended` is a name only: the panel becomes that container while it holds such a page.
  "career-dots-recommended",
  DOTS_LIST_PAGE,
  "@min-[880px]/career-dots-panel:-ml-14"
);
/** What is not an item of 추천's list keeps to the page's own edge when the logos hang outside it. */
export const DOTS_RECOMMENDED_UNHUNG = "@min-[880px]/career-dots-panel:ml-14";

/** 진행 상황 and the lists opened from it: the parts of the page stacked with room between them. */
export const DOTS_PROGRESS_PAGE = cn(DOTS_LIST_PAGE, "flex flex-col gap-6");

/** A list of items; an item's spacing lives inside it (DotsListItem). */
export const DOTS_LIST = "m-0 list-none p-0";

/** One line saying a list is empty or what is going on. */
export const DOTS_QUIET_LINE = dotsText("description", "py-5 break-keep");

/** An item of the feed: the logo, then everything else in one column. */
export const DOTS_FEED_ITEM = cn(
  "relative flex items-start gap-3.5 pt-[17px] pb-[25px]",
  "@max-[440px]:gap-3 @max-[440px]:pt-[15px] @max-[440px]:pb-[19px]"
);

/**
 * The title opens the item. As a button its hit area is the whole item (`after:` covers it; what else can be pressed
 * sits above). The press nudge every Career button gets (career-floating-sky.css, outside Tailwind's layer, hence `!`)
 * would make the button the box its hit area is measured from, shrinking it to the title between press and release:
 * this one stays put.
 */
export const DOTS_ITEM_OPEN = "group/open block min-w-0 text-left";
export const DOTS_ITEM_OPEN_COVER = "after:absolute after:inset-0 after:content-[''] active:!translate-none";
/** A title that opens something answers the pointer and the keyboard with an underline. */
export const DOTS_ITEM_OPEN_TITLE =
  "underline-offset-3 group-hover/open:underline group-hover/open:decoration-1 group-focus-visible/open:underline";

const FEED_TITLE = cn(DOTS_TEXT.title, "line-clamp-2 break-keep wrap-anywhere @max-[440px]:text-dots-body");

/** Not opened yet: a blue dot right after the title. */
const UNREAD_DOT = "ml-2 inline-block size-2 rounded-full bg-dots-blue align-[0.1em]";

type ItemOpen =
  /** A button: the whole item opens it. */
  | { onClick: () => void; href?: undefined }
  /** A link to another site, in a new tab: only the title is the link. */
  | { href: string; onClick?: () => void };

export type DotsFeedItemProps = Omit<ComponentPropsWithoutRef<"article">, "title"> & {
  logo: ReactNode;
  title: ReactNode;
  /** Names the open button for screen readers. */
  label?: string;
  /** How the title opens the item; without it the title is text. */
  open?: ItemOpen | null;
  /** Names the blue dot of an item not opened yet; no dot without it. */
  unread?: string | null;
  /** When it came or last moved, or what kind it is. */
  time?: ReactNode;
  /** ⋯ at the far right of the title. */
  menu?: ReactNode;
  /**
   * Who it is from, on a line of its own above the title, beside a small logo (a phone's list): the title then takes
   * the item's whole width, and the time and ⋯ sit at the end of this line.
   */
  byline?: ReactNode;
  /** What goes under the title: DotsFacts, DotsFeedText, DotsFeedActions and the like. */
  children?: ReactNode;
};

/** One item of an opportunity feed. */
export const DotsFeedItem = forwardRef<HTMLElement, DotsFeedItemProps>(function DotsFeedItem(
  { logo, title, label, open, unread, time, menu, byline, children, className, ...props },
  ref
) {
  /* `*:relative *:z-1`: what can be pressed here sits above the title's cover. */
  const end =
    time || menu ? (
      <div className="-mr-2 flex h-6 flex-none items-center gap-0.5 *:relative *:z-1">
        {time ? (
          <span className={dotsText("caption", "text-dots-xs font-dots-medium whitespace-nowrap")}>{time}</span>
        ) : null}
        {menu}
      </div>
    ) : null;
  const text = (
    <span data-dots-part="title" className={cn(FEED_TITLE, open && DOTS_ITEM_OPEN_TITLE)}>
      {title}
      {unread ? <span role="img" aria-label={unread} className={UNREAD_DOT} /> : null}
    </span>
  );
  return (
    <article ref={ref} data-dots-part="item" className={cn(DOTS_FEED_ITEM, className)} {...props}>
      {byline ? null : logo}
      <div className="flex min-w-0 flex-1 flex-col">
        {byline ? (
          <div data-dots-part="byline" className="mb-1.5 flex min-w-0 items-center gap-2">
            {logo}
            <span className="min-w-0 flex-1 truncate text-dots-sm">{byline}</span>
            {end}
          </div>
        ) : null}
        <header className="flex items-start gap-3">
          {open && open.href !== undefined ? (
            <a
              data-dots-part="open"
              className={cn(DOTS_ITEM_OPEN, "flex-1")}
              href={open.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={open.onClick}
            >
              {text}
            </a>
          ) : open ? (
            <BareButton
              type="button"
              data-dots-part="open"
              className={cn(DOTS_ITEM_OPEN, DOTS_ITEM_OPEN_COVER, "flex-1")}
              aria-label={label}
              onClick={open.onClick}
            >
              {text}
            </BareButton>
          ) : (
            <span className="block min-w-0 flex-1">{text}</span>
          )}
          {byline ? null : end}
        </header>
        {children}
      </div>
    </article>
  );
});

/** Who, then what rules it in or out, on one line (two at most); the facts are DotsFact, set apart by " · ". */
export function DotsFacts({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p
      data-dots-part="facts"
      className={cn(
        DOTS_TEXT.description,
        // A step above the description's weight, so the facts read apart from the text under them.
        "font-dots-medium",
        "mt-0.5 line-clamp-2 break-keep wrap-anywhere @max-[440px]:text-dots-xs",
        "[&>*+*]:before:font-dots-body [&>*+*]:before:whitespace-pre-wrap [&>*+*]:before:text-dots-tertiary",
        "[&>*+*]:before:content-['_·_']",
        className
      )}
    >
      {children}
    </p>
  );
}

const FACT_TONE = {
  /** A deadline far enough away to be only a fact. */
  plain: "",
  /** It needs looking at now: a posting that closed, or closes in a day. */
  critical: "font-dots-medium text-critical",
  /** Soon: a deadline this week. */
  attention: "font-dots-medium text-dots-attention-text",
  /** It comes through Harper (a company asked, or Harper introduces), apart from a posting anyone can open. */
  harper: "font-dots-medium text-dots-focus",
} as const;

/** One fact on the facts line; a tone only when it matters. */
export function DotsFact({ tone, children }: { tone?: keyof typeof FACT_TONE | null; children: ReactNode }) {
  return (
    <span data-tone={tone ?? undefined} className={(tone && FACT_TONE[tone]) || undefined}>
      {children}
    </span>
  );
}

/** The company's name, first on the facts line; it opens the company when it can. */
export function DotsCompanyName({ onOpen, children }: { onOpen?: () => void; children: ReactNode }) {
  const look = "inline text-left font-dots-medium text-dots-ink";
  return onOpen ? (
    <BareButton
      type="button"
      data-dots-part="company"
      // Above the title's cover, so the name opens the company and not the item.
      className={cn(look, "relative z-1 underline-offset-3 hover:underline")}
      onClick={onOpen}
    >
      {children}
    </BareButton>
  ) : (
    <span data-dots-part="company" className={look}>
      {children}
    </span>
  );
}

/** The body of an item, as plain text: Harper's reason, what is happening, a feed item's text. */
export const DOTS_FEED_TEXT = cn(DOTS_TEXT["body-line"], "mt-2 break-keep wrap-anywhere @max-[440px]:text-dots-sm");

/**
 * A smaller line of reading text in ink (진행 상황's reason and memo). DotsText has no 14px role in ink: description is
 * the size, in ink here.
 */
export const DOTS_FEED_NOTE = cn(DOTS_TEXT.note, "mt-2 line-clamp-2 break-keep wrap-anywhere");

/** The answers, in one row from the left: the one that moves it forward, then the quiet ones. */
export function DotsFeedActions({ children }: { children: ReactNode }) {
  return (
    <div
      data-dots-part="actions"
      // `*:relative *:z-1`: the answers sit above the title's cover.
      className={cn(
        "mt-4 flex flex-wrap items-center gap-x-[18px] gap-y-1 *:relative *:z-1",
        "@max-[440px]:mt-3 @max-[440px]:gap-x-3 @max-[440px]:gap-y-0.5"
      )}
    >
      {children}
    </div>
  );
}

/**
 * A quiet answer on an item: an icon and a word in the secondary ink, full ink on hover. `iconOnly` is a 32px square
 * named by its aria-label and a tooltip (저장 and 넘기기 on 추천). `!` on the transition: theme A's rule for every
 * button (career-floating-sky.css) sets transition outside Tailwind's layer.
 */
export const dotsFeedAction = cva(
  cn(
    "inline-flex h-8 items-center gap-1.5 rounded-lg whitespace-nowrap",
    "text-dots-sm font-dots-medium text-dots-secondary not-disabled:hover:text-dots-ink disabled:opacity-40",
    "!transition-colors !duration-(--career-dots-fast) !ease-dots",
    "[&>svg]:flex-none @max-[440px]:gap-1 @max-[440px]:text-dots-xs @max-[440px]:[&>svg]:size-4"
  ),
  { variants: { iconOnly: { true: "w-8 justify-center", false: "" } }, defaultVariants: { iconOnly: false } }
);

/** A list of items under an optional small heading with its count. */
export function DotsListSection({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title?: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section data-dots-part="section" className="min-w-0" aria-labelledby={title ? id : undefined}>
      {title ? (
        <h2 id={id} className={dotsText("overline", "mb-0.5 flex items-baseline")}>
          {title}
          {count !== undefined ? <span className={cn(dotsCount, "ml-1.5")}>{count.toLocaleString()}</span> : null}
        </h2>
      ) : null}
      <ul className={DOTS_LIST}>
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>
    </section>
  );
}

/** 더 보기 under a list; `ref` is for a sentinel that loads the next page as it scrolls near. */
export const DotsLoadMore = forwardRef<HTMLDivElement, { loading: boolean; onLoadMore: () => void }>(
  function DotsLoadMore({ loading, onLoadMore }, ref) {
    const t = useCareerT();
    return (
      <div ref={ref} className="flex justify-center pt-1 pb-2">
        <DotsButton variant="ghost" disabled={loading} onClick={onLoadMore}>
          {loading ? <DotsIcon icon={Loading03} variant="inline" spin /> : null}
          {t("career.dots.opportunities.more", "더 보기")}
        </DotsButton>
      </div>
    );
  }
);

/**
 * Nothing to show: Harper's face, one line, and what to do next. `career-dots-opp-empty` is a name only; the one rule
 * that reads it places a button put directly inside (career-dots-opportunities.css).
 */
export function DotsEmpty({
  face,
  title,
  body,
  children,
}: {
  face: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      className={cn(
        "career-dots-opp-empty flex flex-col items-center gap-2 px-6 pt-[72px] pb-10 text-center",
        "animate-dots-rise motion-reduce:animate-none"
      )}
    >
      {face}
      <h2 className={dotsText("title", "mt-3 break-keep")}>{title}</h2>
      {body ? <p className={dotsText("description", "max-w-[360px] break-keep")}>{body}</p> : null}
      {children}
    </section>
  );
}

/**
 * The color a status of 진행 상황 stands in, as `--tone` (a tag's tint and dot, a row's dot); idle and ended have
 * none, and each place says what it shows then.
 */
export const PROGRESS_TONE: Partial<Record<ProgressTone, string>> = {
  attention: "[--tone:var(--career-dots-attention)]",
  working: "[--tone:var(--career-dots-blue)]",
  positive: "[--tone:var(--career-dots-positive)]",
};
