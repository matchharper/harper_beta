import { useQuery } from "@tanstack/react-query";
import { CountUpNumber } from "@/components/common/TextAnimations";
import type { Locale } from "@/i18n/useMessage";
import {
  COMPANY_LANDING_STATS_CACHE_SECONDS,
  type CompanyLandingStats,
} from "@/lib/companyLandingStats";
import { cn } from "@/lib/utils";

type LandingStatKind = "talent" | "messages" | "assessed";
const ALL_KINDS: readonly LandingStatKind[] = ["talent", "messages", "assessed"];

export function LandingStats({
  locale,
  className,
  align = "start",
  kinds = ALL_KINDS,
}: {
  locale: Locale;
  className?: string;
  align?: "start" | "center";
  /** 보일 숫자와 순서. 기본은 셋 모두다. */
  kinds?: readonly LandingStatKind[];
}) {
  const c = (ko: string, en: string) => (locale === "ko" ? ko : en);
  const { data: stats } = useQuery<CompanyLandingStats>({
    queryKey: ["company-landing-stats", "daily-snapshot-v1"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/company/landing-stats", { signal });
      if (!response.ok) throw new Error("Could not load statistics");
      return response.json();
    },
    staleTime: COMPANY_LANDING_STATS_CACHE_SECONDS * 1000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const formatStat = (value: number | null | undefined, unit: string) =>
    value == null ? null : (
      <>
        <CountUpNumber value={value} locale={locale} />
        {unit}
      </>
    );
  return (
    <div
      data-landing-stats
      className={cn(
        "md:grid md:gap-6",
        kinds.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3",
        className
      )}
    >
      {[
        {
          kind: "talent" as const,
          label: c(
            "Harper와 함께하는 인재",
            "People who’ve spoken with Harper"
          ),
          value: formatStat(stats?.talentCount, c("명", " people")),
        },
        {
          kind: "messages" as const,
          label: c(
            "한 명과 주고받은 평균 메시지",
            "Average messages per person"
          ),
          value: formatStat(
            stats?.averageConversationMessages,
            c("개", " messages")
          ),
        },
        {
          kind: "assessed" as const,
          label: c("검토한 기회의 수", "Opportunities assessed"),
          value: formatStat(stats?.assessedPairCount, c("건", "")),
        },
      ]
        .filter((stat) => kinds.includes(stat.kind))
        .map(({ label, value }) => (
        <div
          key={label}
          className={cn(
            "py-4 md:block md:p-0",
            align === "center"
              ? "text-center"
              : "flex items-baseline justify-between gap-[18px]"
          )}
        >
          <span
            className="block text-2xl leading-[1.2] font-medium whitespace-nowrap text-neutral-primary tabular-nums md:text-[27px]"
            aria-label={
              value === null
                ? c("집계 준비 중", "Statistics unavailable")
                : undefined
            }
          >
            {value ?? "—"}
          </span>
          <span
            className={cn(
              "block text-xs break-keep text-neutral-muted md:mt-2 md:text-[13px]",
              align === "center"
                ? "mt-2 text-center"
                : "text-right md:text-left"
            )}
          >
            {label}
          </span>
        </div>
      ))}
    </div>
  );
}
