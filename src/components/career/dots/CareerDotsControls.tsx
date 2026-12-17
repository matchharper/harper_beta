import type { ComponentPropsWithoutRef, KeyboardEvent, ReactNode } from "react";
import { forwardRef } from "react";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { Search01 } from "@/components/animate-ui/icons/hugeicons/search-01";
import { DotsIcon } from "./DotsIcon";
import { dotsButton, type DotsButtonVariants } from "./dotsStyles";
import { dotsChip, dotsChipCount, dotsCount } from "./dotsStyles";

export type DotsSegmentItem<T extends string> = {
  value: T;
  label: ReactNode;
  /** Drawn alone when the segment is icon-only; the label then names the tab to screen readers and in a tooltip. */
  icon?: ReactNode;
  count?: number;
};

/**
 * Theme B's tabs, drawn here with Tailwind (no stylesheet): a light track with the selected tab in white, flat (no
 * shadow), its ink carrying the choice. Change the look in SEGMENT below; every segment in theme B follows.
 *
 *   size   md: 40px track, 14px words (a page's own tabs) · sm: 36px track, 13px words (the panel bar)
 *   fill   the track spans its container and the tabs share it equally (Harper's panel)
 *   iconOnly  each tab shows its icon alone (a DotsIcon), 88px wide unless `fill`; its name is in a tooltip
 *
 * `career-dots-segment` and `career-dots-segment-item` are names only, for tests and the few places that place the
 * track (ResumeReview's floating bar); they carry no style of their own.
 */
const SEGMENT = {
  track: "career-dots-segment inline-flex flex-none gap-0.5 rounded-full bg-dots-wash p-[3px]",
  trackSize: { md: "h-10", sm: "h-9" },
  trackFill: "flex w-full",
  item: cn(
    "career-dots-segment-item inline-flex items-center justify-center gap-1.5 rounded-full whitespace-nowrap",
    "font-semibold tracking-[-0.1px]",
    // `!`: theme A's shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
    "!transition-[background-color,color] !duration-(--career-dots-base) !ease-dots",
    "hover:text-dots-ink not-aria-selected:hover:bg-dots-fill",
    "aria-selected:bg-white aria-selected:text-dots-ink",
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-dots-focus"
  ),
  itemSize: { md: "h-[34px] px-3.5 text-sm", sm: "h-[30px] px-3 text-[14px]" },
  itemIconOnly: "w-22 px-0 text-dots-icon",
  itemFill: "w-auto min-w-0 flex-1",
} as const;

export function DotsSegment<T extends string>({
  items,
  value,
  onChange,
  label,
  className,
  size = "md",
  fill = false,
  iconOnly = false,
}: {
  items: readonly DotsSegmentItem<T>[];
  value: T | null;
  onChange: (value: T) => void;
  label: string;
  /** Where the track sits (margins, a marker class); its look is SEGMENT's. */
  className?: string;
  size?: "md" | "sm";
  /** Span the container, the tabs sharing it equally. */
  fill?: boolean;
  /** Each tab shows its icon alone. */
  iconOnly?: boolean;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const index = items.findIndex((item) => item.value === value);
    const next =
      (Math.max(index, 0) + (event.key === "ArrowRight" ? 1 : -1) + items.length) %
      items.length;
    event.preventDefault();
    onChange(items[next].value);
    event.currentTarget
      .querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(SEGMENT.track, SEGMENT.trackSize[size], fill && SEGMENT.trackFill, className)}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => {
        const selected = item.value === value;
        const name = typeof item.label === "string" ? item.label : undefined;
        const tab = (
          <BareButton
            key={item.value}
            type="button"
            role="tab"
            data-neutral-tab=""
            aria-selected={selected}
            aria-label={iconOnly ? name : undefined}
            tabIndex={selected || (value === null && item === items[0]) ? 0 : -1}
            className={cn(
              SEGMENT.item,
              SEGMENT.itemSize[size],
              iconOnly && SEGMENT.itemIconOnly,
              fill && SEGMENT.itemFill
            )}
            onClick={() => onChange(item.value)}
          >
            {iconOnly ? (
              item.icon
            ) : (
              <>
                {item.icon}
                {item.label}
              </>
            )}
            {item.count ? (
              <span className={dotsCount}>{item.count.toLocaleString()}</span>
            ) : null}
          </BareButton>
        );
        return iconOnly && name ? (
          <Tooltips key={item.value} text={name} side="bottom">
            {tab}
          </Tooltips>
        ) : (
          tab
        );
      })}
    </div>
  );
}

/** A filter that is on or off; on is drawn in the one action color, black. */
export function DotsChip({
  selected,
  onClick,
  children,
  count,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: number;
}) {
  return (
    <BareButton
      type="button"
      aria-pressed={selected}
      className={dotsChip}
      onClick={onClick}
    >
      {children}
      {count !== undefined ? (
        <span className={dotsChipCount}>{count.toLocaleString()}</span>
      ) : null}
    </BareButton>
  );
}

/**
 * Dots' library tabs: plain text, the selected one on a 5% gray pill. They pick what a list shows, where the
 * segmented control switches between pages. Change the look in PILL_TABS; 자료 and the feed follow.
 */
const PILL_TABS = {
  list: "flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
  tab: cn(
    "h-9 flex-none rounded-full px-3.5 text-sm font-dots-medium text-dots-secondary",
    // `!`: theme A's shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
    "!transition-[background-color,color] !duration-(--career-dots-base) !ease-dots",
    "aria-selected:bg-dots-fill aria-selected:text-dots-ink",
    "not-aria-selected:hover:bg-dots-fill not-aria-selected:hover:text-dots-ink",
    // In a narrow container (자료 on a phone or in a narrow panel) the tabs close up.
    "@max-[560px]:px-3"
  ),
} as const;

export function DotsPillTabs<T extends string>({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const index = items.findIndex((item) => item.value === value);
    const next =
      (Math.max(index, 0) + (event.key === "ArrowRight" ? 1 : -1) + items.length) %
      items.length;
    event.preventDefault();
    onChange(items[next].value);
    event.currentTarget
      .querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(PILL_TABS.list, className)}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <BareButton
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={PILL_TABS.tab}
            data-neutral-tab=""
            onClick={() => onChange(item.value)}
          >
            {item.label}
          </BareButton>
        );
      })}
    </div>
  );
}

/**
 * The search field Dots puts at the top of a list: a wide pill with the icon inside. `compact` is the field Dots
 * keeps in a page header: as tall as the icon buttons and the md button beside it (36px), its words as large as
 * theirs (14px). The words are written in the composer's weight. Change the look in SEARCH.
 */
const SEARCH = {
  field: cn(
    "flex h-12 items-center gap-2 rounded-full border border-dots-border bg-white pl-4 pr-3.5",
    "transition-[border-color] duration-(--career-dots-base) ease-dots focus-within:border-dots-border-heavy"
  ),
  fieldCompact: "h-9 gap-2 pl-3.5 pr-2",
  icon: "size-[18px] text-dots-icon",
  iconCompact: "",
  input: cn(
    "min-w-0 flex-1 border-0 bg-transparent text-[15px] font-dots-medium text-dots-ink outline-none",
    "placeholder:font-normal placeholder:text-dots-tertiary [&::-webkit-search-cancel-button]:hidden"
  ),
  inputCompact: "text-sm",
  clear: "grid size-6 flex-none place-items-center rounded-full bg-dots-fill text-dots-secondary",
  clearCompact: "size-6",
} as const;

export function DotsSearchField({
  value,
  onChange,
  placeholder,
  label,
  clearLabel,
  compact = false,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  clearLabel: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <label className={cn(SEARCH.field, compact && SEARCH.fieldCompact, className)}>
      <DotsIcon
        icon={Search01}
        variant="control"
        className={cn(SEARCH.icon, compact && SEARCH.iconCompact)}
      />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        className={cn(SEARCH.input, compact && SEARCH.inputCompact)}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }}
      />
      {value ? (
        <BareButton
          type="button"
          aria-label={clearLabel}
          className={cn(SEARCH.clear, compact && SEARCH.clearCompact)}
          onClick={() => onChange("")}
        >
          <DotsIcon icon={Cancel01} variant="control" className="size-3.5" />
        </BareButton>
      ) : null}
    </label>
  );
}

/**
 * Theme B's text button. Its look is dotsButton (dotsStyles.ts): variant default · primary · ghost · white, size xs · sm · md · lg.
 * `data-dots-button` names the variant for the few places that place buttons by kind (career-dots-opportunities.css);
 * it carries no style.
 */
export const DotsButton = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof BareButton> & {
    variant?: NonNullable<DotsButtonVariants["variant"]>;
    size?: NonNullable<DotsButtonVariants["size"]>;
  }
>(function DotsButton({ variant = "default", size = "md", className, type = "button", ...props }, ref) {
  return (
    <BareButton
      ref={ref}
      type={type}
      data-dots-button={variant}
      className={cn(dotsButton({ variant, size }), className)}
      {...props}
    />
  );
});
