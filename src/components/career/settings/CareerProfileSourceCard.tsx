import { type ReactNode } from "react";
import { CardButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type CareerProfileSourceCardProps = {
  action?: ReactNode;
  ariaLabel?: string;
  badge?: ReactNode;
  icon: ReactNode;
  meta?: ReactNode;
  muted?: boolean;
  onActivate?: () => void;
  title: ReactNode;
};

/**
 * A connected account on 자료 (CareerDotsLibrary): the icon in a tinted square, the name and its state on one line,
 * the menu at the right edge.
 */
const ROW = {
  card: cn(
    "relative h-16 min-w-0 rounded-xl border border-dots-border bg-white text-dots-ink",
    "transition-[border-color] duration-(--career-dots-base) ease-dots hover:border-dots-border-heavy"
  ),
  body: "flex h-full w-full min-w-0 flex-row items-center gap-3 rounded-xl px-3.5 text-left",
  // Room at the right for the ⋯ menu, when there is one.
  bodyWithAction: "pr-11",
  icon: "flex size-9 flex-none items-center justify-center rounded-[10px] bg-dots-fill",
  text: "flex min-w-0 flex-1 items-center justify-between gap-2",
  title: "min-w-0 truncate text-sm leading-5 font-dots-medium",
  meta: "truncate text-xs text-dots-tertiary",
  action: "absolute top-1/2 right-2.5 -translate-y-1/2",
  cta: "inline-flex h-6 flex-none items-center rounded-full whitespace-nowrap bg-dots-ink px-2.5 text-[11px] leading-none font-dots-medium text-white",
} as const;

/** The call to connect a source, shown where a card's state goes. */
export function CareerProfileSourceCardCta({ children }: { children: ReactNode }) {
  return (
    <span className={ROW.cta}>{children}</span>
  );
}

function CareerProfileSourceCard({
  action,
  ariaLabel,
  badge,
  icon,
  meta,
  muted = false,
  onActivate,
  title,
}: CareerProfileSourceCardProps) {
  const content = (
    <>
      <span className={cn(ROW.icon, muted && "grayscale opacity-45")}>{icon}</span>
      <span className={ROW.text}>
        <span className="grid min-w-0">
          <span className={ROW.title}>{title}</span>
          {meta ? <span className={ROW.meta}>{meta}</span> : null}
        </span>
        {badge}
      </span>
    </>
  );
  return (
    <article className={ROW.card}>
      {onActivate ? (
        <CardButton
          aria-label={ariaLabel}
          onClick={onActivate}
          // CardButton's own surface off first, then the row's padding and layout.
          className={cn(
            "border-0 bg-transparent bg-none p-0 shadow-none backdrop-blur-none hover:border-0 hover:bg-transparent focus-visible:ring-inset",
            ROW.body,
            action && ROW.bodyWithAction
          )}
        >
          {content}
        </CardButton>
      ) : (
        <div className={cn(ROW.body, action && ROW.bodyWithAction)}>{content}</div>
      )}
      {action ? <div className={ROW.action}>{action}</div> : null}
    </article>
  );
}

export default CareerProfileSourceCard;
