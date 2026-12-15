import { Skeleton } from "@/components/ui/skeleton";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";

const useLoadingLabel = () =>
  useCareerT()("career.company.jobs.loading", "포지션 불러오는 중");

/** Opportunity cards still loading: the shape of CareerOpportunityPreviewCard, so nothing moves when they arrive. */
export function OpportunityCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2"
      role="status"
      aria-label={useLoadingLabel()}
    >
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className="flex min-w-0 flex-col gap-3 rounded-md border border-neutral-1000-a05 bg-bg-floating p-4"
        >
          <div className="flex items-start gap-3">
            <Skeleton className="size-11 shrink-0" />
            <div className="flex-1 space-y-2 pt-1">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-3/5" />
            </div>
          </div>
          <div className="flex h-6 items-center">
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Rows of a list or a table still loading: a title over a line, and something short at the right. */
export function OpportunityRowsSkeleton({
  count = 4,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1", className)} role="status" aria-label={useLoadingLabel()}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-4 py-2.5">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={cn("h-3.5", index % 2 ? "w-1/2" : "w-3/5")} />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="h-3.5 w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** An opportunity's page still loading: its logo, company and title, the buttons, then two sections. */
export function OpportunityPageSkeleton() {
  return (
    <div className="space-y-8 pt-3" role="status" aria-label={useLoadingLabel()}>
      <div className="space-y-5">
        <div className="flex items-start gap-4">
          <Skeleton className="size-14 shrink-0 rounded-[14px]" />
          <div className="flex-1 space-y-2.5 pt-0.5">
            <Skeleton className="h-3.5 w-1/5" />
            <Skeleton className="h-6 w-3/5" />
            <Skeleton className="h-3.5 w-2/5" />
          </div>
        </div>
        <div className="flex gap-3">
          <Skeleton className="h-9 w-24 rounded-full" />
          <Skeleton className="h-9 w-20 rounded-full" />
        </div>
      </div>
      {[0, 1].map((section) => (
        <div key={section} className="space-y-3">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}
