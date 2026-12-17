import {
  BadgeCheck,
  Banknote,
  Briefcase,
  Check,
  MapPin,
  OctagonX,
  ShieldCheck,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import type {
  CareerPreferenceFitItem,
  CareerPreferenceFitKey,
  CareerPreferenceFitStatus,
} from "../types";
import { cn } from "@/lib/utils";
import { Tooltips } from "@/components/ui/tooltip";
import { dotsText } from "../dots/DotsText";

const PREFERENCE_FIT_ICON: Record<CareerPreferenceFitKey, LucideIcon> = {
  next_scope: Briefcase,
  location: MapPin,
  compensation: Banknote,
  deal_breakers: OctagonX,
  must_haves: ShieldCheck,
};

const PREFERENCE_FIT_STATUS_META: Record<
  CareerPreferenceFitStatus,
  {
    iconClassName: string;
    label: React.ReactNode;
    statusClassName: string;
  }
> = {
  Satisfied: {
    iconClassName: "bg-positive-faded text-positive",
    label: <Check className="h-4 w-4" />,
    statusClassName: "text-positive",
  },
  Neutral: {
    iconClassName: "bg-info-faded text-info",
    label: <TriangleAlert className="h-3.5 w-3.5" />,
    statusClassName: "text-info",
  },
  Dissatisfied: {
    iconClassName: "bg-critical-faded text-critical",
    label: <X className="h-3.5 w-3.5" />,
    statusClassName: "text-critical",
  },
};

const PreferenceFitIconFallback = BadgeCheck;

const OpportunityPreferenceFit = ({
  className,
  items,
  variant = "compact",
}: {
  className?: string;
  items?: CareerPreferenceFitItem[];
  /** plain: theme B's opportunity page, each condition as its name, a small mark and the note, with no tiles. */
  variant?: "compact" | "detail" | "icons" | "plain";
}) => {
  const visibleItems = (items ?? []).filter((item) => item.note.trim());
  if (visibleItems.length === 0) return null;

  if (variant === "plain") {
    return (
      <dl className={cn("grid gap-2.5", className)}>
        {visibleItems.map((item) => (
          <div
            key={`${item.key}-${item.status}-${item.note}`}
            className="group/fit flex flex-wrap gap-x-4 gap-y-0.5"
            data-status={item.status}
          >
            <dt className={dotsText("description", "flex h-6 flex-[0_0_132px] items-center gap-1.5")}>
              <span
                className={cn(
                  "grid size-4 flex-none place-items-center [&>svg]:size-3.5",
                  "group-data-[status=Satisfied]/fit:text-dots-positive",
                  "group-data-[status=Neutral]/fit:text-dots-attention",
                  "group-data-[status=Dissatisfied]/fit:text-critical"
                )}
                aria-hidden
              >
                {PREFERENCE_FIT_STATUS_META[item.status].label}
              </span>
              {item.label}
            </dt>
            <dd className="min-w-0 flex-[1_1_260px] break-keep">{item.note}</dd>
          </div>
        ))}
      </dl>
    );
  }

  if (variant === "icons") {
    return (
      <div className={cn("flex flex-wrap items-center gap-2", className)}>
        {visibleItems.map((item) => {
          const Icon =
            PREFERENCE_FIT_ICON[item.key] ?? PreferenceFitIconFallback;
          return (
            <Tooltips key={item.key} text={`${item.label}\n${item.note}`}>
              <span
                aria-label={`${item.label}: ${item.note}`}
                className={cn(
                  "inline-flex size-8 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-neutral-1000-a10",
                  PREFERENCE_FIT_STATUS_META[item.status].iconClassName
                )}
                tabIndex={0}
              >
                <Icon aria-hidden className="size-4" strokeWidth={1.7} />
              </span>
            </Tooltips>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn(
        variant === "detail"
          ? "grid w-full gap-2 sm:grid-cols-1"
          : "w-full flex flex-row items-center justify-between gap-2",
        className
      )}
    >
      {visibleItems.map((item) => {
        const meta = PREFERENCE_FIT_STATUS_META[item.status];
        const Icon = PREFERENCE_FIT_ICON[item.key] ?? PreferenceFitIconFallback;

        return (
          <Tooltips
            text={item.note}
            key={`${item.key}-${item.status}-${item.note}`}
          >
            <div
              className={cn(
                "min-w-0 rounded-md py-2",
                variant === "detail"
                  ? "flex items-start gap-2.5"
                  : "inline-flex max-w-full items-center gap-2"
              )}
            >
              <span
                className={cn(
                  "mt-0.5 inline-flex shrink-0 items-center justify-center rounded-full bg-bg-weak text-neutral-primary",
                  variant === "detail" ? "h-7 w-7" : "h-6 w-6"
                )}
              >
                <Icon
                  className={variant === "detail" ? "h-4 w-4" : "h-3.5 w-3.5"}
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 flex-wrap items-center gap-0.5">
                  <span className="text-[13px] font-medium leading-5 text-neutral-primary">
                    {item.label}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-4",
                      meta.statusClassName
                    )}
                  >
                    {meta.label}
                  </span>
                </span>
                {variant !== "compact" && (
                  <span
                    className={cn(
                      "mt-0.5 block text-[13px] leading-5 text-neutral-muted"
                    )}
                  >
                    {item.note}
                  </span>
                )}
              </span>
            </div>
          </Tooltips>
        );
      })}
    </div>
  );
};

export default OpportunityPreferenceFit;
