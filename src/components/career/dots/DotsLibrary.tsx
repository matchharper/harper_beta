import { motion } from "motion/react";
import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ArrowUpDown } from "@/components/animate-ui/icons/hugeicons/arrow-up-down";
import { LayoutDashboard } from "@/components/animate-ui/icons/hugeicons/layout-dashboard";
import { List } from "@/components/animate-ui/icons/hugeicons/list";
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import { ActionDropdown, ActionDropdownItem } from "@/components/ui/action-dropdown";
import { BareButton } from "@/components/ui/button";
import RichText from "@/components/ui/rich-text";
import { useCareerT } from "@/i18n/useCareerT";
import type { Locale } from "@/i18n/useMessage";
import { cn } from "@/lib/utils";
import { DotsSearchField } from "./CareerDotsControls";
import { CareerPanelActions, useCareerDotsPanelChrome } from "./CareerDotsPanelChrome";
import { DotsIcon, type DotsIconSource } from "./DotsIcon";
import { dotsIconButton } from "./dotsStyles";
import { dotsRise } from "./motion";

/**
 * 자료 as a screen, without whose it is: the page with its tools (sort, the grid/list switch, search and what adds an
 * item), and one item as a card or a row. The person's own library (CareerDotsLibrary) and a room's
 * (connections/ConnectionRoomFiles) are both made of these; they bring the items, what opens one and what its ⋯ does.
 */

export type LibraryView = "grid" | "list";
export type LibrarySort = "recent" | "name";

// The year only when it is not this year, so the date fits beside a badge on a card.
export const libraryDate = (time: number, locale: Locale) => {
  if (!Number.isFinite(time) || time <= 0) return null;
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    ...(sameYear ? {} : { year: "numeric" as const }),
    month: "short",
    day: "numeric",
  }).format(date);
};

/**
 * The look of 자료, all here. LIBRARY is the page (header, tools, tabs, grid, list, connected accounts); LIBRARY_CARD is one
 * item, in the grid (a card) and in the list (a row); LIBRARY_TONE colours a file by its kind. Change a value here and every
 * card and row follows.
 *
 * Corners follow the radius scale (design-tokens.css): lg 12px · xl 16px · 2xl 20px.
 * `@max-[560px]:` reads the library's own width (it is a container), so a narrow panel lays out as a phone does;
 * `max-md:` is a phone screen. The `data-library-*` attributes only name the parts for tests.
 */
export const LIBRARY = {
  page: "@container mx-auto max-w-[1040px] pb-24",
  head: "flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 max-md:justify-end",
  // On a phone the bar above names the page, so the title is left to screen readers.
  title: "mr-auto text-base font-dots-medium text-dots-ink max-md:sr-only",
  tools: "flex items-center gap-1",
  // In the page's own header: a narrow page puts the tools on a row of their own; a phone keeps them beside 추가.
  toolsInHead: "md:@max-[560px]:order-2 md:@max-[560px]:flex-[1_1_100%] max-md:min-w-0 max-md:flex-[1_1_0]",
  // In the panel bar beside the page's name: search gives way first when the bar is narrow.
  toolsInBar: "min-w-0 flex-[0_1_auto]",
  search: "ml-1 w-[200px] min-w-0 @max-[560px]:order-first @max-[560px]:mr-1 @max-[560px]:ml-0 @max-[560px]:w-auto @max-[560px]:flex-1",
  searchInBar: "w-auto flex-[0_1_200px]",
  kinds: "mt-4",
  request: "mt-4 grid gap-1 rounded-xl bg-dots-fill px-4 py-3.5 text-sm leading-5 text-dots-ink",
  requestTitle: "font-dots-medium",
  requestNote: "text-[13px] text-dots-secondary",
  requestButton: "mt-2 justify-self-start",
  // An item's 6px padding is the room its hover wash needs: the grid pulls it out so the cards line up with the page's
  // edges, and the cards still sit 16px apart (12px on a narrow page).
  grid: "-mx-1.5 mt-3.5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,184px),1fr))] gap-1 @max-[560px]:grid-cols-2 @max-[560px]:gap-0",
  list: "mt-3",
  empty: "mt-6 text-sm text-dots-secondary",
  services: "mt-5",
  servicesTitle: "mb-3 text-[13px] font-dots-medium text-dots-tertiary",
  servicesGrid: "grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3",
} as const;

export const LIBRARY_CARD = {
  // One item, in the grid or the list. A button laid over the whole item opens it; what sits over that button lets
  // the pointer through (pointer-events-none) except ⋯, so the item opens wherever it is clicked.
  open: cn(
    "absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--career-focus)]",
    // `!`: the shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
    "!transition-[background-color] !duration-(--career-dots-base) !ease-dots"
  ),
  // ⋯'s place is kept even where there is no ⋯, so names and dates line up across items.
  menuSlot: "pointer-events-auto relative min-w-8 flex-none",
  // The grid: a bordered card (the date and state on a line, a hairline, then the preview), the name and ⋯ under it.
  // Hover washes the whole item, the name included.
  item: "group/item relative min-w-0 rounded-2xl p-1.5",
  itemOpen: "rounded-2xl group-hover/item:bg-dots-wash/60",
  card: cn(
    "pointer-events-none relative overflow-hidden rounded-xl border border-dots-border bg-white",
    "transition-[border-color] duration-(--career-dots-base) ease-dots group-hover/item:border-dots-border-heavy"
  ),
  // A place to add something (a missing resume or link): a dashed outline.
  dashed: "border-dashed border-dots-border-heavy",
  top: "flex h-9 items-center justify-between gap-2 border-b border-dots-border px-3 text-xs whitespace-nowrap text-dots-tertiary",
  topDate: "min-w-0 truncate",
  body: "relative grid h-[136px] place-items-center px-3.5 py-3 @max-[560px]:h-28",
  // `relative`: over the open button and its wash.
  foot: "pointer-events-none relative mt-1 flex items-start pl-1.5",
  // Two lines at most. The top padding puts the first line's middle at ⋯'s (32px); none at the bottom, where a
  // padding would show the clipped third line.
  gridName: "line-clamp-2 min-w-0 flex-1 pt-1.5 text-sm font-dots-medium [word-break:keep-all] break-words text-dots-ink",
  // A body Harper keeps as text shows its own first lines: the document page drawn at half size.
  page: "pointer-events-none absolute inset-0 overflow-hidden px-3.5 pt-3 text-left",
  pageScale: "block w-[200%] origin-top-left scale-50",
  // The list: a 52px row with a hairline under it, washed on hover.
  row: "group/item relative border-b border-dots-border",
  rowOpen: "rounded-lg group-hover/item:bg-dots-fill",
  rowBody: "pointer-events-none relative flex min-h-[52px] items-center gap-2.5 pr-1 pl-2",
  name: "min-w-0 flex-1 truncate text-sm font-dots-medium text-dots-ink",
  icon: "size-4 flex-none",
  badge: "h-5 flex-none rounded-full bg-dots-fill px-2 text-xs leading-5 font-dots-medium text-dots-secondary",
  badgeHighlight: "bg-dots-ink text-white",
  rowKind: "w-24 flex-none text-[13px] whitespace-nowrap text-dots-tertiary @max-[560px]:hidden",
  rowMeta: cn(
    "flex w-[196px] flex-none items-center justify-end gap-2 overflow-hidden text-[13px] whitespace-nowrap text-dots-tertiary",
    "@max-[560px]:w-auto @max-[560px]:max-w-1/2"
  ),
  menu: cn(
    "grid size-8 place-items-center rounded-[10px] text-dots-secondary",
    "!transition-[background-color] !duration-(--career-dots-base) !ease-dots",
    "hover:bg-dots-fill data-[state=open]:bg-dots-fill [&>svg]:size-4"
  ),
  // The large mark in the preview: the kind's icon and its extension.
  glyph: "grid justify-items-center gap-0.5 [&>svg]:size-11",
  glyphLabel: "text-[13px] font-dots-medium tracking-[0.02em]",
  // A card that asks for something: an icon and one line.
  ask: "grid max-w-[180px] justify-items-center gap-2 text-center text-[13px] leading-[18px] [word-break:keep-all] text-dots-tertiary [&>svg]:size-6",
  link: "grid max-w-full min-w-0 justify-items-center gap-2 self-start text-center",
  linkLogo: "grid size-14 place-items-center rounded-lg bg-dots-fill text-dots-secondary [&>img]:size-7 [&>svg]:size-7",
  linkHost: "max-w-full truncate text-[13px] font-dots-medium text-dots-ink",
  linkPath: "-mt-1.5 max-w-full truncate text-xs text-dots-tertiary",
} as const;

/** A file's colour by its kind: a PDF reads red and a document blue, as in Dots; a call note is ink. */
export const LIBRARY_TONE = {
  pdf: "text-critical",
  document: "text-action",
  spreadsheet: "text-positive-strong",
  presentation: "text-info-strong",
  image: "text-dots-secondary",
  unknown: "text-dots-secondary",
  ink: "text-dots-ink",
} as const;
export type LibraryTone = keyof typeof LIBRARY_TONE;

/** How the page is being looked at: what its tools change and what the items follow. */
export function useLibraryControls() {
  const [view, setView] = useState<LibraryView>("grid");
  const [sort, setSort] = useState<LibrarySort>("recent");
  const [search, setSearch] = useState("");
  return { view, setView, sort, setSort, search, setSearch, query: search.trim().toLowerCase() };
}
export type LibraryControls = ReturnType<typeof useLibraryControls>;

/**
 * The page: its tools, then what is in it. In the desktop panel the tools join the page's name in the panel bar;
 * elsewhere they are the page's own first row. `add` is the button that adds an item, at the far right.
 */
export function LibraryPage({ title, controls, add, children }: {
  title: string;
  controls: LibraryControls;
  add?: ReactNode;
  children: ReactNode;
}) {
  const t = useCareerT();
  const inPanel = useCareerDotsPanelChrome();
  const { view, setView, sort, setSort, search, setSearch } = controls;
  const tools = (
    <>
      <div
        className={cn(LIBRARY.tools, inPanel ? LIBRARY.toolsInBar : LIBRARY.toolsInHead)}
        data-library-tools=""
        data-panel-actions-grow={inPanel ? "" : undefined}
      >
      <ActionDropdown
          align="end"
          trigger={
            <BareButton
              type="button"
              aria-label={t("career.dots.library.sort", "정렬")}
              className={dotsIconButton()}
            >
              <DotsIcon icon={ArrowUpDown} variant="control" animateOnHover />
            </BareButton>
          }
        >
          <ActionDropdownItem
            selected={sort === "recent"}
            onSelect={() => setSort("recent")}
          >
            {t("career.dots.library.sort_recent", "최근 순")}
          </ActionDropdownItem>
          <ActionDropdownItem
            selected={sort === "name"}
            onSelect={() => setSort("name")}
          >
            {t("career.dots.library.sort_name", "이름 순")}
          </ActionDropdownItem>
        </ActionDropdown>
        <ActionDropdown
          align="end"
          trigger={
            <BareButton
              type="button"
              aria-label={t("career.dots.library.view", "보기")}
              className={dotsIconButton()}
            >
              {view === "grid" ? (
                <DotsIcon icon={LayoutDashboard} variant="control" />
              ) : (
                <DotsIcon icon={List} variant="control" />
              )}
            </BareButton>
          }
        >
          <ActionDropdownItem
            selected={view === "grid"}
            onSelect={() => setView("grid")}
          >
            <DotsIcon icon={LayoutDashboard} variant="inline" />
            {t("career.dots.library.view_grid", "카드로 보기")}
          </ActionDropdownItem>
          <ActionDropdownItem
            selected={view === "list"}
            onSelect={() => setView("list")}
          >
            <DotsIcon icon={List} variant="inline" />
            {t("career.dots.library.view_list", "목록으로 보기")}
          </ActionDropdownItem>
        </ActionDropdown>
        <DotsSearchField
          compact
          className={cn(LIBRARY.search, inPanel && LIBRARY.searchInBar)}
          value={search}
          onChange={setSearch}
          placeholder={t("career.dots.library.search", "자료 검색")}
          label={t("career.dots.library.search", "자료 검색")}
          clearLabel={t("career.dots.library.search_clear", "검색어 지우기")}
        />
      </div>
      {add}
    </>
  );
  return (
    <div className={LIBRARY.page} data-career-library="">
      {inPanel ? (
        <CareerPanelActions>{tools}</CareerPanelActions>
      ) : (
        <header className={LIBRARY.head} data-library-head="">
          <h1 className={LIBRARY.title}>{title}</h1>
          {tools}
        </header>
      )}
      {children}
    </div>
  );
}

/** The items, as a grid of cards or a list of rows. */
export function LibraryItems({ view, children }: { view: LibraryView; children: ReactNode }) {
  return <div className={view === "grid" ? LIBRARY.grid : LIBRARY.list}>{children}</div>;
}

export function LibraryGlyph({
  Icon,
  tone,
  label,
}: {
  Icon: DotsIconSource;
  tone: LibraryTone;
  label: string | null;
}) {
  return (
    <span className={cn(LIBRARY_CARD.glyph, LIBRARY_TONE[tone])}>
      <DotsIcon icon={Icon} variant="display" />
      {label ? <span className={LIBRARY_CARD.glyphLabel}>{label}</span> : null}
    </span>
  );
}

/** The first lines of a document as the document page draws them, small; links are plain words inside the card. */
export function LibraryTextPreview({ text }: { text: string }) {
  return (
    <span className={LIBRARY_CARD.page} aria-hidden="true" data-library-page="">
      <span className={LIBRARY_CARD.pageScale}>
        <RichText
          variant="career"
          content={text}
          renderLink={({ children }) => <span>{children}</span>}
        />
      </span>
    </span>
  );
}

/** The ⋯ button on a card; a dropdown trigger, so it takes the trigger's ref and props. */
export const LibraryMenuTrigger = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function LibraryMenuTrigger({ label, ...props }, ref) {
  return (
    <BareButton
      ref={ref}
      type="button"
      aria-label={label}
      className={LIBRARY_CARD.menu}
      {...props}
    >
      <DotsIcon icon={MoreHorizontal} variant="control" />
    </BareButton>
  );
});

/**
 * One item of the library. In the grid: a card with the date and state over a large preview, the name and ⋯ under
 * the card (the icon is the list's; the grid's preview already shows the kind). In the list: one row. The whole item
 * opens it; the menu sits on top. `ariaLabel` names the open button when it does something other than open the item.
 */
export function LibraryCard({
  view,
  icon,
  name,
  kindLabel,
  meta,
  badge,
  preview,
  menu,
  onOpen,
  ariaLabel,
  dashed = false,
  highlight = false,
}: {
  view: LibraryView;
  icon: ReactNode;
  name: string;
  kindLabel?: string;
  meta?: string | null;
  badge?: string | null;
  preview: ReactNode;
  menu?: ReactNode;
  onOpen?: () => void;
  ariaLabel?: string;
  dashed?: boolean;
  highlight?: boolean;
}) {
  const badgeTag = badge ? (
    <span className={cn(LIBRARY_CARD.badge, highlight && LIBRARY_CARD.badgeHighlight)}>{badge}</span>
  ) : null;
  const menuSlot = <div className={LIBRARY_CARD.menuSlot}>{menu}</div>;
  const grid = view === "grid";
  return (
    <motion.article
      className={grid ? LIBRARY_CARD.item : LIBRARY_CARD.row}
      data-library-item={view}
      variants={dotsRise}
      initial="initial"
      animate="animate"
    >
      {onOpen ? (
        <BareButton
          type="button"
          aria-label={ariaLabel ?? name}
          className={cn(LIBRARY_CARD.open, grid ? LIBRARY_CARD.itemOpen : LIBRARY_CARD.rowOpen)}
          onClick={onOpen}
        />
      ) : null}
      {grid ? (
        <>
          <div className={cn(LIBRARY_CARD.card, dashed && LIBRARY_CARD.dashed)}>
            <div className={cn(LIBRARY_CARD.top, dashed && LIBRARY_CARD.dashed)}>
              <span className={LIBRARY_CARD.topDate}>{meta ?? kindLabel}</span>
              {badgeTag}
            </div>
            <div className={LIBRARY_CARD.body}>{preview}</div>
          </div>
          <div className={LIBRARY_CARD.foot}>
            <span className={LIBRARY_CARD.gridName} data-library-name="">
              {name}
            </span>
            {menuSlot}
          </div>
        </>
      ) : (
        <div className={LIBRARY_CARD.rowBody}>
          {icon}
          <span className={LIBRARY_CARD.name} data-library-name="">
            {name}
          </span>
          <span className={LIBRARY_CARD.rowKind}>{kindLabel}</span>
          <span className={LIBRARY_CARD.rowMeta}>
            {badgeTag}
            {meta}
          </span>
          {menuSlot}
        </div>
      )}
    </motion.article>
  );
}
