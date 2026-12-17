import { createContext, useContext, type ReactNode } from "react";
import { CardButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CAREER_PROFILE_SOURCE_CARD_CLASS } from "./careerProfileSourceCardStyles";

type CareerProfileSourceCardProps = {
  action?: ReactNode;
  ariaLabel?: string;
  badge?: ReactNode;
  className?: string;
  icon: ReactNode;
  meta?: ReactNode;
  muted?: boolean;
  onActivate?: () => void;
  title: ReactNode;
};

/**
 * Theme B's 자료 lays the connected accounts out as rows (CareerDotsLibrary): the icon in a tinted square, the name
 * and its state on one line, the menu at the right edge. Change that look in ROW; theme A's tile is the default.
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

const RowsContext = createContext(false);

/** Cards inside take theme B's row layout. */
export function CareerProfileSourceCardRows({ children }: { children: ReactNode }) {
  return <RowsContext.Provider value>{children}</RowsContext.Provider>;
}

/** The call to connect a source, shown where a card's state goes. */
export function CareerProfileSourceCardCta({ children }: { children: ReactNode }) {
  const rows = useContext(RowsContext);
  return (
    <span
      className={
        rows
          ? ROW.cta
          : "inline-flex rounded-md bg-primary px-2 py-1 text-[11px] font-medium leading-none text-neutral-00"
      }
    >
      {children}
    </span>
  );
}

const CareerProfileSourceCard = (props: CareerProfileSourceCardProps) =>
  useContext(RowsContext) ? <SourceRow {...props} /> : <SourceTile {...props} />;

function SourceTile({
  action,
  ariaLabel,
  badge,
  className,
  icon,
  meta,
  muted = false,
  onActivate,
  title,
}: CareerProfileSourceCardProps) {
  const content = (
    <>
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-bg-weak",
          muted && "grayscale opacity-45"
        )}
      >
        {icon}
      </span>
      <span className="mt-auto block w-full min-w-0">
        <span className="line-clamp-2 text-[13px] font-medium leading-[17px] [overflow-wrap:anywhere]">
          {title}
        </span>
        {meta ? (
          <span className="mt-1 line-clamp-1 text-[11px] font-normal leading-4 text-neutral-muted">
            {meta}
          </span>
        ) : null}
        {badge ? <span className="mt-1.5 block">{badge}</span> : null}
      </span>
    </>
  );

  return (
    <article className={cn(CAREER_PROFILE_SOURCE_CARD_CLASS, className)}>
      {onActivate ? (
        <CardButton
          aria-label={ariaLabel}
          onClick={onActivate}
          className="h-full w-full min-w-0 flex-col items-start rounded-card border-0 bg-transparent bg-none p-3 shadow-none backdrop-blur-none hover:border-0 hover:bg-transparent focus-visible:ring-inset"
        >
          {content}
        </CardButton>
      ) : (
        <div className="flex h-full w-full min-w-0 flex-col items-start p-3 text-left">
          {content}
        </div>
      )}
      {action ? (
        <div className="absolute right-1.5 top-1.5">{action}</div>
      ) : null}
    </article>
  );
}

/** The row: the tile's own tints and widths (className) belong to theme A's grid and are not used here. */
function SourceRow({ action, ariaLabel, badge, icon, meta, muted = false, onActivate, title }: CareerProfileSourceCardProps) {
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
