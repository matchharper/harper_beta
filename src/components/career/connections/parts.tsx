"use client";

import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import RichText from "@/components/ui/rich-text";
import { cn } from "@/lib/utils";
import { DotsButton } from "../dots/CareerDotsControls";
import { DOTS_TEXT, dotsText } from "../dots/DotsText";
import {
  DOTS_FEED_TEXT, DOTS_LIST, DOTS_LIST_PAGE, DOTS_QUIET_LINE, DotsFacts, DotsFeedActions, DotsFeedItem, PROGRESS_TONE,
} from "../dots/opportunities/DotsFeed";

/**
 * The few parts the connections screens (기회's sections, 요청, 방) are made of. They come from the opportunity
 * lists (dots/opportunities/DotsFeed.tsx), so a request reads like a recommendation beside it. A screen picks parts
 * and does not style text or lists itself.
 */

/** A page of these screens: its sections stacked. */
export function ConnPage({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn(DOTS_LIST_PAGE, "flex flex-col gap-8", className)}>
      {children}
    </div>
  );
}

/** Items under the name of their list. */
export function ConnSection({ title, aside, children }: { title?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      {title || aside ? (
        <div className="mb-0.5 flex min-h-8 items-center justify-between gap-3">
          {title ? (
            <h2 className={dotsText("list-heading")}>{title}</h2>
          ) : <span />}
          {aside}
        </div>
      ) : null}
      <ul className={DOTS_LIST}>{children}</ul>
    </section>
  );
}

/** One request, ask, person or room: a name, a line of facts, text and answers. */
export function ConnItem({
  title, time, facts, onOpen, children, actions,
}: {
  title: ReactNode;
  time?: ReactNode;
  /** Short facts on one line, set apart by " · ". */
  facts?: ReactNode[];
  /** The whole item opens something. */
  onOpen?: () => void;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const shown = (facts ?? []).filter(fact => fact !== null && fact !== undefined && fact !== false && fact !== "");
  return (
    <li>
      <DotsFeedItem logo={null} title={title} time={time} open={onOpen ? { onClick: onOpen } : null}>
        {shown.length ? <DotsFacts>{shown.map((fact, index) => <span key={index}>{fact}</span>)}</DotsFacts> : null}
        {children}
        {actions ? <DotsFeedActions>{actions}</DotsFeedActions> : null}
      </DotsFeedItem>
    </li>
  );
}

/** The other person's address once the two are connected, whole: it is what they came for. */
export function ConnContact({ email }: { email: string | null | undefined }) {
  if (!email) return null;
  return (
    <p className={cn(DOTS_FEED_TEXT, "wrap-anywhere")}>
      <a href={`mailto:${email}`} className="underline decoration-dots-border underline-offset-4">{email}</a>
    </p>
  );
}

/** Items that belong to the item above them (the people of a request), set in from it. */
export function ConnNested({ children }: { children: ReactNode }) {
  return <ul className={"m-0 mt-3 list-none border-l border-dots-border p-0 pl-4"}>{children}</ul>;
}

/** Text someone wrote for another person to read (SHARE.md, a note): Markdown, at reading size. */
export function ConnText({ children, quiet = false }: { children: string; quiet?: boolean }) {
  if (!children.trim()) return null;
  return (
    <RichText
      content={children}
      className={cn(
        DOTS_FEED_TEXT,
        quiet && "text-dots-secondary",
        // The words inside take the item's own size and rhythm.
        "[&_:is(p,ul,ol)]:text-[length:inherit] [&_:is(p,ul,ol)]:leading-[inherit]",
        "[&_p]:my-0 [&_p+p]:mt-2 [&_ul]:my-1 [&_ol]:my-1"
      )}
    />
  );
}

/** What a person typed, as they typed it. */
export function ConnPlain({ children }: { children: string }) {
  return <p className={cn(DOTS_FEED_TEXT, "mt-1 whitespace-pre-wrap")}>{children}</p>;
}

/** One quiet line: what a button will do, or that a list is empty. */
export function ConnNote({ className, children }: { className?: string; children: ReactNode }) {
  return <p className={cn(dotsText("description", "mt-2 break-keep"), className)}>{children}</p>;
}

/** Nothing to list. */
export function ConnEmpty({ children }: { children: ReactNode }) {
  return <p className={DOTS_QUIET_LINE}>{children}</p>;
}

type ButtonProps = Omit<ComponentPropsWithoutRef<"button">, "ref"> & {
  /** primary: the one answer that moves it forward. quiet: the rest. */
  tone?: "default" | "primary" | "quiet";
  pending?: boolean;
};

export function ConnButton({ tone = "default", pending = false, disabled, children, className, ...props }: ButtonProps) {
  // Beside a text field a button keeps its width and its label stays on one line.
  const fixed = cn("shrink-0 whitespace-nowrap", className);
  return (
    <DotsButton {...props} className={fixed} size="sm" variant={tone === "primary" ? "primary" : tone === "quiet" ? "ghost" : "default"} disabled={disabled || pending}>
      {children}
    </DotsButton>
  );
}

/**
 * The colors a state is said in, as on 진행 상황 (PROGRESS_TONE): attention is the reader's turn, working is Harper
 * or the other side at it, positive is done well, plain is at rest or over.
 */
/** A window's body between its title and its buttons, and one with nothing below it. The shell gives a body no padding of its own. */
export const CONN_MODAL_BODY = "px-4 pb-1 sm:px-5";
export const CONN_MODAL_BODY_LAST = "px-4 pb-5 sm:px-5";

export type ConnTone = "attention" | "working" | "positive" | "plain";

/**
 * Where a thing stands, as a tag: a word on a tint of its color, with a dot (DotsStatusTag's look). Without `dot` it
 * is a quiet label of what kind a thing is (a member's role, who a request is shown to).
 */
export function ConnTag({ tone = "plain", live = false, dot = true, className, children }: {
  tone?: ConnTone;
  /** The dot breathes: it is going on now. */
  live?: boolean;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex w-fit flex-none items-center gap-[7px] rounded-full py-[3px] text-dots-xs font-dots-medium whitespace-nowrap",
        dot ? "pr-3 pl-2.5" : "px-2.5",
        "bg-(--tone)/10 text-[color-mix(in_srgb,var(--tone)_85%,var(--career-dots-ink))]",
        tone === "plain" ? "[--tone:var(--career-dots-secondary)]" : PROGRESS_TONE[tone],
        className
      )}
    >
      {dot ? <span aria-hidden className={cn("size-[7px] flex-none rounded-full bg-(--tone)", live && "animate-dots-live motion-reduce:animate-none")} /> : null}
      {children}
    </span>
  );
}

const AVATAR_SIZE = { sm: "size-6 text-[11px]", md: "size-9 text-[14px]", lg: "size-14 text-[22px]" } as const;

/** A person: the first letter of their name on a circle. */
export function ConnAvatar({ name, size = "md", className }: { name: string | null | undefined; size?: keyof typeof AVATAR_SIZE; className?: string }) {
  return (
    <span aria-hidden className={cn("grid flex-none place-items-center rounded-full bg-dots-fill leading-none font-dots-medium text-dots-ink", AVATAR_SIZE[size], className)}>
      {[...(name ?? "").trim()][0]?.toUpperCase() ?? ""}
    </span>
  );
}

/** A few people at a glance: their circles overlapping, and how many more there are. */
export function ConnAvatars({ names, most = 4, label }: { names: readonly (string | null)[]; most?: number; label?: string }) {
  if (!names.length) return null;
  const shown = names.slice(0, most);
  return (
    <span className="inline-flex flex-none items-center" role={label ? "img" : undefined} aria-label={label}>
      {shown.map((name, index) => <ConnAvatar key={index} name={name} size="sm" className={cn("ring-2 ring-white", index && "-ml-1.5")} />)}
      {names.length > shown.length ? <span className={dotsText("caption", "ml-1.5 text-dots-xs font-dots-medium")}>+{names.length - shown.length}</span> : null}
    </span>
  );
}

/** A white card on the page: one person, one text, one group of settings. */
export function ConnCard({ className, children, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cn("min-w-0 rounded-dots-card border border-dots-border bg-white", className)}>{children}</div>;
}

/** A part of a page under its name, with what acts on the whole part at the right. */
export function ConnBlock({ title, count, aside, children, className }: { title: string; count?: number; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0", className)}>
      <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3">
        <h2 className={dotsText("section-label", "flex items-baseline gap-1.5")}>
          {title}
          {count !== undefined ? <span className="text-dots-sm font-dots-body text-dots-tertiary tabular-nums">{count}</span> : null}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * How many things stand where, as tiles that filter the list under them (the stage tiles of 진행 상황, without the
 * pipeline's arrows). Pressing the chosen tile again shows everything.
 */
export function ConnTiles<T extends string>({ items, value, onChange, label }: {
  items: readonly { value: T; label: string; count: number; tone?: ConnTone }[];
  value: T | null;
  onChange: (value: T | null) => void;
  label: string;
}) {
  return (
    <nav aria-label={label}>
      <ul className="m-0 grid list-none auto-cols-fr grid-flow-col gap-3 p-0 @max-[440px]:gap-1.5">
        {items.map(item => (
          <li key={item.value} className="flex min-w-0">
            <BareButton
              type="button"
              aria-pressed={value === item.value}
              className={cn(
                "group/tile flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-dots-card bg-dots-wash px-4 py-3.5 text-left",
                // `!`: the shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
                "!transition-[background-color,box-shadow] !duration-(--career-dots-fast) !ease-dots motion-reduce:!transition-none",
                "not-aria-pressed:hover:bg-dots-fill-strong",
                "aria-pressed:bg-white aria-pressed:shadow-[inset_0_0_0_1.5px_var(--career-dots-ink)]",
                "@max-[440px]:rounded-dots-item @max-[440px]:p-2.5"
              )}
              onClick={() => onChange(value === item.value ? null : item.value)}
            >
              <span
                className={cn(
                  "text-dots-heading font-dots-medium tracking-[-0.5px] tabular-nums @max-[440px]:text-dots-title-lg",
                  item.count && item.tone && item.tone !== "plain" ? cn(PROGRESS_TONE[item.tone], "text-[color-mix(in_srgb,var(--tone)_85%,var(--career-dots-ink))]") : "text-dots-ink"
                )}
              >
                {item.count.toLocaleString()}
              </span>
              <span className={cn(DOTS_TEXT.overline, "max-w-full truncate group-aria-pressed/tile:text-dots-ink @max-[440px]:text-dots-2xs")}>{item.label}</span>
            </BareButton>
          </li>
        ))}
      </ul>
    </nav>
  );
}
