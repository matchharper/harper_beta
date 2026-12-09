import { Search, X } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type DotsSegmentItem<T extends string> = {
  value: T;
  label: ReactNode;
  count?: number;
};

/** Theme B's tabs: a gray track with the selected tab raised in white, as in ChatGPT and Dots. */
export function DotsSegment<T extends string>({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: readonly DotsSegmentItem<T>[];
  value: T | null;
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
      className={cn("career-dots-segment", className)}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <BareButton
            key={item.value}
            type="button"
            role="tab"
            data-neutral-tab=""
            aria-selected={selected}
            tabIndex={selected || (value === null && item === items[0]) ? 0 : -1}
            className="career-dots-segment-item"
            onClick={() => onChange(item.value)}
          >
            {item.label}
            {item.count ? (
              <span className="career-dots-count">{item.count.toLocaleString()}</span>
            ) : null}
          </BareButton>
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
      className="career-dots-chip"
      onClick={onClick}
    >
      {children}
      {count !== undefined ? (
        <span className="career-dots-chip-count">{count.toLocaleString()}</span>
      ) : null}
    </BareButton>
  );
}

/**
 * Dots' library tabs: plain text, the selected one on a 5% gray pill. They pick what a list shows, where the
 * segmented control switches between pages.
 */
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
      className={cn("career-dots-pill-tabs", className)}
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
            className="career-dots-pill-tab"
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
 * The search field Dots puts at the top of a list: a wide pill with the icon inside. `compact` is the 32px field Dots
 * keeps in a page header next to its icon buttons.
 */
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
    <label
      className={cn("career-dots-search", className)}
      data-compact={compact || undefined}
    >
      <Search aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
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
          className="career-dots-search-clear"
          onClick={() => onChange("")}
        >
          <X aria-hidden />
        </BareButton>
      ) : null}
    </label>
  );
}
