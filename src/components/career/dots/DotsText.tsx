import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";

/**
 * /career's text, by role (`variant`). A role is a size with its line height (career-dots-tailwind.css `--text-dots-*`), a
 * weight and an ink, so every page title, row name or meta line reads the same. Places add
 * only where the text sits (margins, truncation, alignment); a look no role has is a new role here, not a class at
 * the call site. `dotsText` is the class string, for an element that cannot be DotsText (a button, a link, a
 * Radix part).
 */
export const DOTS_TEXT = {
  /** A page's own large name, first on the page. */
  "page-title": "text-dots-display font-dots-medium tracking-[-0.6px] text-dots-ink",
  /** An opportunity's or a document's name at the top of its page. */
  heading: "text-dots-heading font-dots-medium tracking-[-0.3px] text-dots-ink",
  /** A section's name on a page. */
  section: "text-dots-title-lg font-dots-medium tracking-[-0.2px] text-dots-ink",
  /** An item's name where it is the item (a card's title). */
  title: "text-dots-title font-dots-medium tracking-[-0.1px] text-dots-ink",
  /** A smaller title: a group, a sheet, a dialog. */
  subtitle: "text-dots-subtitle font-dots-medium tracking-[-0.3px] text-dots-ink",
  /** The name of a list of items: smaller than the items' own titles, so heavier. */
  "list-heading": "text-dots-body font-semibold text-dots-ink",
  /** A row's name, a button-sized label. */
  item: "text-dots-body font-dots-medium text-dots-ink",
  /** Reading text: a message, a paragraph. */
  body: "text-dots-body-loose font-dots-body text-dots-ink",
  /** A line of text that is not read as a paragraph. */
  "body-line": "text-dots-body font-dots-body text-dots-ink",
  /** A small paragraph in full ink: a note, a log line, a reason under a progress item. */
  note: "text-dots-sm-loose font-dots-body text-dots-ink",
  /** A short label in a row or a control. */
  label: "text-dots-sm font-dots-medium text-dots-ink",
  /** What explains or describes, under a name. */
  description: "text-dots-sm-loose font-dots-body text-dots-secondary",
  /** One line of facts: a company, a place, a date. */
  meta: "text-dots-xs font-dots-body text-dots-secondary",
  /** A section's quiet label on a page, quieter than what is under it so the content leads (the detail page). */
  "section-label": "text-dots-subtitle font-dots-medium text-dots-secondary",
  /** A heading over a small group (stage names, section labels in a list). */
  overline: "text-dots-xs font-dots-medium text-dots-secondary",
  /** The quietest: a time, a hint, a count. */
  caption: "text-dots-2xs font-dots-body text-dots-tertiary",
} as const;

export type DotsTextVariant = keyof typeof DOTS_TEXT;

export const dotsText = (variant: DotsTextVariant, className?: string) => cn(DOTS_TEXT[variant], className);

type DotsTextTag = "p" | "span" | "div" | "li" | "label" | "h1" | "h2" | "h3" | "h4" | "dt" | "dd" | "time" | "strong";

export type DotsTextProps = React.HTMLAttributes<HTMLElement> & {
  variant: DotsTextVariant;
  /** The element; span by default. */
  as?: DotsTextTag;
  /** Style the one child instead of rendering an element. */
  asChild?: boolean;
};

/** Text by role. */
export const DotsText = React.forwardRef<HTMLElement, DotsTextProps>(
  ({ variant, as = "span", asChild = false, className, ...props }, ref) => {
    const Comp = (asChild ? Slot : as) as React.ElementType;
    return <Comp ref={ref} {...props} className={cn(DOTS_TEXT[variant], className)} />;
  }
);
DotsText.displayName = "DotsText";
