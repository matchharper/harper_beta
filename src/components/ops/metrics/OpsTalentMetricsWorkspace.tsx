import dynamic from "next/dynamic";
import { useEffect } from "react";
import { AlertTriangle, Info, LoaderCircle, RefreshCw } from "lucide-react";
import { OpsDateRangeFilter } from "@/components/ops/OpsDateRangeFilter";
import { cx, opsTheme } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { Tooltips } from "@/components/ui/tooltip";
import { OpsChangeMarksProvider } from "@/components/ops/metrics/OpsChartTooltip";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import OpsTalentMetricsOverviewDetails from "@/components/ops/metrics/OpsTalentMetricsOverviewDetails";
import { useOpsTrackedChanges } from "@/hooks/ops/useOpsUpdateMetrics";
import { OPS_TRACKED_CHANGES, trackedChangeDeploys } from "@/lib/ops/updateMetrics";
import {
  useOpsTalentMetrics,
  useOpsTalentMetricsOverview,
} from "@/hooks/ops/useOpsTalentMetrics";
import type {
  OpsTalentMetricConversionSummary,
  OpsTalentMetricInterval,
  OpsTalentMetricWeeklyRetentionCohort,
} from "@/lib/ops/talentMetrics";
import { isInternalEmail } from "@/lib/internalAccess";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";
import { useOpsTalentMetricsFilterStore } from "@/store/useOpsTalentMetricsFilterStore";

function ChartLoading() {
  return (
    <div className="flex h-[320px] items-center justify-center border-t border-neutral-1000-a05 text-sm text-neutral-muted">
      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
      차트를 준비하는 중입니다.
    </div>
  );
}

const ConversionCharts = dynamic(
  () =>
    import("@/components/ops/metrics/OpsTalentMetricsCharts").then(
      (module) => module.OpsTalentMetricsConversionCharts
    ),
  { loading: ChartLoading, ssr: false }
);

const EngagementCharts = dynamic(
  () =>
    import("@/components/ops/metrics/OpsTalentMetricsCharts").then(
      (module) => module.OpsTalentMetricsEngagementCharts
    ),
  { loading: ChartLoading, ssr: false }
);

const RetentionTable = dynamic(
  () =>
    import("@/components/ops/metrics/OpsTalentMetricsCharts").then(
      (module) => module.OpsTalentMetricsRetentionTable
    ),
  { loading: ChartLoading, ssr: false }
);

const OverviewCharts = dynamic(
  () =>
    import("@/components/ops/metrics/OpsTalentMetricsCharts").then(
      (module) => module.OpsTalentMetricsOverviewCharts
    ),
  { loading: ChartLoading, ssr: false }
);

const QUICK_RANGE_DAYS = [30, 90, 180] as const;
const RETENTION_WEEK = 4;

/** W4 of the latest signup cohort whose fourth week has ended, and of the cohort before it. */
function latestCompleteWeekRetention(
  cohorts: OpsTalentMetricWeeklyRetentionCohort[] | undefined
) {
  const complete = (cohorts ?? [])
    .map((cohort) => ({
      cell: cohort.weeks.find(
        (week) => week.weekIndex === RETENTION_WEEK && week.isComplete
      ),
      cohort,
    }))
    .filter((item) => item.cell)
    .sort((a, b) => a.cohort.cohortStart.localeCompare(b.cohort.cohortStart));
  const latest = complete.at(-1);
  const previous = complete.at(-2);
  return {
    cohortLabel: latest?.cohort.label ?? null,
    current: latest?.cell?.retentionRate ?? null,
    previous: previous?.cell?.retentionRate ?? null,
  };
}

function formatNumber(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }
  return value.toLocaleString("ko-KR", { maximumFractionDigits: digits });
}

function formatPercent(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }
  return `${(value * 100).toFixed(1)}%`;
}

/** External + internal connections; unmeasured when either source was not recording (an older snapshot has both). */
function connectionTotal(summary: {
  externalConnections: number | null;
  internalConnections: number | null;
}) {
  return summary.externalConnections === null || summary.internalConnections === null
    ? null
    : summary.externalConnections + summary.internalConnections;
}

function formatSummaryDate(value: string | null | undefined) {
  const match = value ? /^\d{4}-(\d{2})-(\d{2})$/.exec(value) : null;
  return match ? `${match[1]}.${match[2]}` : null;
}

function formatRatio(summary: OpsTalentMetricConversionSummary) {
  if (summary.recommendationRejectedCount === 0) {
    return summary.recommendationAcceptedCount > 0
      ? `${summary.recommendationAcceptedCount} : 0`
      : "-";
  }
  return `${formatNumber(summary.recommendationAcceptRejectRatio, 2)} : 1`;
}

function Delta({
  current,
  previous,
  percent = false,
}: {
  current: number | null | undefined;
  percent?: boolean;
  previous: number | null | undefined;
}) {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous)
  ) {
    return <span>직전 동기간 비교 없음</span>;
  }
  const delta = percent ? (current - previous) * 100 : current - previous;
  const prefix = delta > 0 ? "+" : delta < 0 ? "−" : "";
  return (
    <span>
      직전 동기간 {prefix}
      {Math.abs(delta).toLocaleString("ko-KR", {
        maximumFractionDigits: 1,
      })}
      {percent ? "%p" : ""}
    </span>
  );
}

function MetricInfoLabel({ detail, label }: { detail: string; label: string }) {
  return (
    <div className={`${opsTheme.eyebrow} flex items-center gap-0.5`}>
      <span>{label}</span>
      <Tooltips side="top" text={detail}>
        <MuteButton
          aria-label={`${label} 설명`}
          className="-my-1"
          size="sm"
          variant="transparent"
        >
          <Info className="h-3 w-3" aria-hidden />
        </MuteButton>
      </Tooltips>
    </div>
  );
}

function MetricCell({
  children,
  current,
  detail,
  label,
  percentDelta = false,
  previous,
}: {
  children: React.ReactNode;
  current?: number | null;
  detail: string;
  label: string;
  percentDelta?: boolean;
  previous?: number | null;
}) {
  return (
    <div className="min-w-0 px-1 py-4 md:px-5">
      <MetricInfoLabel detail={detail} label={label} />
      <div className="mt-2 text-[26px] font-semibold tracking-[-0.04em] text-neutral-primary">
        {children}
      </div>
      <div className="mt-3 text-[11px] text-neutral-soft">
        <Delta current={current} percent={percentDelta} previous={previous} />
      </div>
    </div>
  );
}

function MetricRow({
  children,
  columns = 5,
}: {
  children: React.ReactNode;
  columns?: 3 | 4 | 5;
}) {
  return (
    <div
      className={cx(
        "grid border-t border-neutral-1000-a05 md:grid-cols-2 md:divide-x md:divide-neutral-1000-a05",
        columns === 3 ? "xl:grid-cols-3" : columns === 4 ? "xl:grid-cols-4" : "xl:grid-cols-5"
      )}
    >
      {children}
    </div>
  );
}

function SectionState({
  error,
  label,
  onRetry,
}: {
  error: Error | null;
  label: string;
  onRetry: () => void;
}) {
  if (!error) {
    return (
      <div className="flex min-h-40 items-center justify-center border-b border-neutral-1000-a05 text-sm text-neutral-muted">
        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
        {label} 집계 중
      </div>
    );
  }
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-3 border-b border-critical/25 py-5 text-sm text-critical">
      <span>{error.message}</span>
      <MuteButton onClick={onRetry} size="sm" variant="transparent">
        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />이 영역 다시 불러오기
      </MuteButton>
    </div>
  );
}

/**
 * 그래프마다 그 그래프에 영향을 주는 추적 중인 변화만 배포일에 표시한다. 마우스를 올리면 무엇을 바꿨는지 보이고, 표시를
 * 누르면 /ops/update-metrics의 그 변화가 열린다(OpsChartTooltip, 원칙은 src/lib/ops/updateMetrics.ts).
 */
export default function OpsTalentMetricsWorkspaceWithChanges() {
  const interval = useOpsTalentMetricsFilterStore((state) => state.interval);
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const tracking = useOpsTrackedChanges(!authLoading && isInternalEmail(userEmail));
  return (
    <OpsChangeMarksProvider
      changes={OPS_TRACKED_CHANGES.filter((change) => !tracking.ended.has(change.key)).flatMap(trackedChangeDeploys)}
      interval={interval}
    >
      <OpsTalentMetricsWorkspace />
    </OpsChangeMarksProvider>
  );
}

function OpsTalentMetricsWorkspace() {
  const from = useOpsTalentMetricsFilterStore((state) => state.from);
  const hasHydratedFilters = useOpsTalentMetricsFilterStore(
    (state) => state.hasHydrated
  );
  const interval = useOpsTalentMetricsFilterStore((state) => state.interval);
  const setDateRange = useOpsTalentMetricsFilterStore(
    (state) => state.setDateRange
  );
  const setInterval = useOpsTalentMetricsFilterStore(
    (state) => state.setInterval
  );
  const setQuickRange = useOpsTalentMetricsFilterStore(
    (state) => state.setQuickRange
  );
  const to = useOpsTalentMetricsFilterStore((state) => state.to);
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore(
    (state) => state.emailExclusionTerms
  );
  const canFetch =
    !authLoading &&
    hasHydratedFilters &&
    Boolean(from && to) &&
    isInternalEmail(userEmail);
  const queries = useOpsTalentMetrics(canFetch, {
    excludedEmails: exclusionTerms,
    from,
    interval,
    to,
  });
  const overviewQuery = useOpsTalentMetricsOverview(canFetch, {
    excludedEmails: exclusionTerms,
    from,
    interval,
    to,
  });
  const overview = overviewQuery.data;
  const conversion = queries.conversion.data;
  const engagement = queries.engagement.data;
  const retention = queries.retention.data;
  const engagementSummaryDate = formatSummaryDate(
    engagement?.summary.summaryDate
  );
  const weekRetention = latestCompleteWeekRetention(
    retention?.weeklyRetentionCohorts
  );
  const snapshots = [
    overview?.snapshot,
    conversion?.snapshot,
    engagement?.snapshot,
    retention?.snapshot,
  ];
  const isFetching =
    overviewQuery.isFetching ||
    queries.conversion.isFetching ||
    queries.engagement.isFetching ||
    queries.retention.isFetching ||
    snapshots.some((snapshot) => snapshot?.refreshing);
  const sourceLimitReached =
    conversion?.sourceLimitReached ||
    engagement?.sourceLimitReached ||
    retention?.sourceLimitReached;

  useEffect(() => {
    if (!hasHydratedFilters || (from && to)) return;
    setQuickRange(90);
  }, [from, hasHydratedFilters, setQuickRange, to]);

  const refreshAll = () => {
    void Promise.all([
      overviewQuery.refresh(),
      queries.conversion.refresh(),
      queries.engagement.refresh(),
      queries.retention.refresh(),
    ]);
  };

  return (
    <div className="space-y-0">
      <header className="border-b border-neutral-1000-a05 pb-5 pt-2">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <h1 className="mt-1 font-hedvig text-[2rem] leading-none tracking-[-0.06em] text-neutral-primary">
            Talent 지표
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {QUICK_RANGE_DAYS.map((days) => (
              <MuteButton
                key={days}
                onClick={() => setQuickRange(days)}
                size="sm"
                variant="transparent"
              >
                {days}일
              </MuteButton>
            ))}
            <OpsDateRangeFilter
              activeButtonClassName="border-neutral-1000-a10 bg-transparent text-neutral-primary"
              emptyLabel="기간 선택"
              from={from}
              inactiveButtonClassName="border-neutral-1000-a10 bg-transparent text-neutral-muted hover:text-neutral-primary"
              onChange={(nextFrom, nextTo) => {
                if (!nextFrom || !nextTo) return;
                setDateRange(nextFrom, nextTo);
              }}
              to={to}
            />
            <Tabs
              activeValue={interval}
              className="w-fit"
              items={[
                { label: "일", value: "day" },
                { label: "주", value: "week" },
                { label: "월", value: "month" },
              ]}
              onValueChange={(value) =>
                setInterval(value as OpsTalentMetricInterval)
              }
              size="small"
              variant="borderless"
            />
            <OpsMetricSnapshotStamp snapshots={snapshots} />
            <MuteButton
              aria-label="지표 다시 집계"
              disabled={!canFetch || isFetching}
              onClick={refreshAll}
              variant="transparent"
            >
              <RefreshCw
                className={cx("h-4 w-4", isFetching && "animate-spin")}
              />
            </MuteButton>
          </div>
        </div>
      </header>

      {isFetching ? (
        <div className="h-0.5 w-full overflow-hidden bg-bg-weak">
          <div className="h-full w-1/3 animate-pulse bg-primary" />
        </div>
      ) : null}
      {sourceLimitReached ? (
        <div className="flex items-center gap-2 border-b border-info/25 py-3 text-xs text-neutral-muted">
          <AlertTriangle className="h-4 w-4 shrink-0 text-info" />
          일부 원천 행이 조회 한도에 도달했습니다. 기간을 줄여 다시 확인해
          주세요.
        </div>
      ) : null}

      {overview ? (
        <>
          <section aria-label="Talent 핵심 지표">
            <MetricRow columns={4}>
              <MetricCell
                current={connectionTotal(overview.summary)}
                detail={`외부 ${formatNumber(overview.summary.externalConnections, 0)}건(Harper가 대신 낸 지원 중 Gmail 발송·사이트 제출이 끝난 것, 같은 공고는 한 번) · 내부 ${formatNumber(overview.summary.internalConnections, 0)}건(contact_company로 고객사에 전달된 소개) · 연결된 talent ${formatNumber(overview.summary.connectedTalents, 0)}명. 두 기록은 11/4에 시작해 그 전 기간과는 비교하지 않습니다.`}
                label="연결 (North Star)"
                previous={connectionTotal(overview.comparison)}
              >
                {formatNumber(connectionTotal(overview.summary), 0)}
                <span className="ml-1.5 text-sm font-normal tracking-normal text-neutral-muted">
                  건 · {formatNumber(overview.summary.connectedTalents, 0)}명
                </span>
              </MetricCell>
              <MetricCell
                current={overview.summary.activeTalents}
                detail="선택 기간에 메시지, 로그인, Career 행동, 추천 열람·클릭·피드백을 한 번 이상 남긴 고유 talent"
                label="활동 유저"
                previous={overview.comparison.activeTalents}
              >
                {overview.summary.activeTalents.toLocaleString("ko-KR")}
              </MetricCell>
              <MetricCell
                current={overview.summary.signups}
                detail="선택 기간에 가입한 talent. 공고 비중은 매일 GTM 리포트 규칙으로 /jobs 공고 채널에 들어간 가입자의 비율입니다."
                label="신규 가입"
                previous={overview.comparison.signups}
              >
                {overview.summary.signups.toLocaleString("ko-KR")}
                <span className="ml-1.5 text-sm font-normal tracking-normal text-neutral-muted">
                  공고 {formatPercent(overview.summary.jobsSignupShare)}
                </span>
              </MetricCell>
              <MetricCell
                current={weekRetention.current}
                detail={
                  weekRetention.cohortLabel
                    ? `4주차가 끝난 가장 최근 가입 주(${weekRetention.cohortLabel})에서 4주차에 활동한 비율입니다. 비교는 그 전 가입 주입니다.`
                    : "선택 기간에 4주차가 끝난 가입 주가 없습니다."
                }
                label="4주차 리텐션"
                percentDelta
                previous={weekRetention.previous}
              >
                {formatPercent(weekRetention.current)}
              </MetricCell>
            </MetricRow>
          </section>
          <OverviewCharts trend={overview.trend} />
          <OpsTalentMetricsOverviewDetails overview={overview} />
        </>
      ) : (
        <SectionState
          error={
            overviewQuery.error instanceof Error ? overviewQuery.error : null
          }
          label="핵심 지표"
          onRetry={() => void overviewQuery.refetch()}
        />
      )}

      {conversion ? (
        <>
          <section className="grid grid-cols-2 divide-x divide-neutral-1000-a05 border-b border-neutral-1000-a05 py-5">
            <div className="pr-4">
              <MetricInfoLabel
                detail="현재 internal 추천을 받을 수 있고 프로필 공유가 허용되어 있으며, 선택 기간 종료 전 온보딩을 완료한 고유 talent입니다."
                label="서비스 가능"
              />
              <div className="mt-2 text-2xl font-semibold tabular-nums text-neutral-primary">
                {conversion.summary.serviceReadyTalentCount.toLocaleString("ko-KR")}
              </div>
            </div>
            <div className="pl-4">
              <MetricInfoLabel
                detail="선택 기간에 수락 또는 거절을 하나 이상 남긴 고유 인원입니다. 여러 공고에 응답해도 한 명으로 집계합니다."
                label="피드백 참여자"
              />
              <div className="mt-2 text-2xl font-semibold tabular-nums text-neutral-primary">
                {formatNumber(conversion.summary.recommendationFeedbackTalentCount, 0)}
              </div>
            </div>
          </section>

          <section aria-label="Talent 전환 지표">
            <MetricRow columns={3}>
              <MetricCell
                current={conversion.summary.recommendationAcceptRejectRatio}
                detail={`선택 기간의 최신 명시적 결정 기준으로 ${conversion.summary.recommendationAcceptedCount.toLocaleString("ko-KR")}건 수락 / ${conversion.summary.recommendationRejectedCount.toLocaleString("ko-KR")}건 거절입니다. 표시값은 거절 1건당 수락 건수입니다.`}
                label="추천 수락 : 거절"
                previous={conversion.comparison.recommendationAcceptRejectRatio}
              >
                {formatRatio(conversion.summary)}
              </MetricCell>
              <MetricCell
                current={conversion.summary.internalAcceptanceRate}
                detail={`이 기간 internal 추천 ${formatNumber(conversion.summary.internalRecommendationPairCount, 0)}쌍 중 추천 후 14일 안에 수락 ${formatNumber(conversion.summary.internalAcceptedCount, 0)}쌍`}
                label="Internal 매칭 수락률"
                percentDelta
                previous={conversion.comparison.internalAcceptanceRate}
              >
                {formatPercent(conversion.summary.internalAcceptanceRate)}
              </MetricCell>
              <MetricCell
                current={conversion.summary.pendingConnectionTalentCount}
                detail="후보자 수락과 Harper 확인을 거쳐 연결 대기에 처음 진입한 고유 talent"
                label="연결 대기 진입"
                previous={conversion.comparison.pendingConnectionTalentCount}
              >
                {conversion.summary.pendingConnectionTalentCount.toLocaleString(
                  "ko-KR"
                )}
              </MetricCell>
            </MetricRow>
          </section>
          <ConversionCharts trend={conversion.trend} />
        </>
      ) : (
        <SectionState
          error={
            queries.conversion.error instanceof Error
              ? queries.conversion.error
              : null
          }
          label="연결·전환 지표"
          onRetry={() => void queries.conversion.refetch()}
        />
      )}

      {engagement ? (
        <>
          <section aria-label="Talent 활동 지표">
            <MetricRow>
              <MetricCell
                current={engagement.summary.messageCount}
                detail={`선택 기간에 talent가 보낸 user 역할 메시지의 전체 개수입니다. 발신 talent는 ${engagement.summary.messageSenderCount.toLocaleString("ko-KR")}명입니다.`}
                label="사용자 메시지"
                previous={engagement.comparison.messageCount}
              >
                {formatNumber(engagement.summary.messageCount, 0)}
              </MetricCell>
              <MetricCell
                current={engagement.summary.messageCharacterCount}
                detail="선택 기간에 talent가 보낸 user 역할 메시지 본문의 Unicode 글자 수 합계입니다. 가입 이후 누적값이 아닙니다."
                label="사용자 메시지 글자"
                previous={engagement.comparison.messageCharacterCount}
              >
                {formatNumber(engagement.summary.messageCharacterCount, 0)}
              </MetricCell>
              <MetricCell
                current={engagement.summary.interactionTalentCount}
                detail="메시지, Career 행동, 추천 열람·클릭·피드백 고유 talent"
                label="상호작용 talent"
                previous={engagement.comparison.interactionTalentCount}
              >
                {engagement.summary.interactionTalentCount.toLocaleString(
                  "ko-KR"
                )}
              </MetricCell>
              <MetricCell
                current={engagement.summary.dau}
                detail={
                  engagementSummaryDate
                    ? `선택 기간에서 마지막으로 끝난 KST 날짜(${engagementSummaryDate})에 활동한 고유 talent`
                    : "선택 기간의 마지막 KST 날짜에 활동한 고유 talent"
                }
                label="DAU"
                previous={engagement.comparison.dau}
              >
                {engagement.summary.dau.toLocaleString("ko-KR")}
              </MetricCell>
              <MetricCell
                current={engagement.summary.wau}
                detail={
                  engagementSummaryDate
                    ? `선택 기간에서 마지막으로 끝난 KST 날짜(${engagementSummaryDate})까지 7일 동안 활동한 고유 인원입니다.`
                    : "선택 기간 내 최근 7개 KST 날짜의 고유 활성 인원입니다. 마지막으로 완료된 날짜를 기준으로 하며, 오늘만 선택하면 현재까지 집계합니다."
                }
                label="최근 7일 AU"
                previous={engagement.comparison.wau}
              >
                {engagement.summary.wau.toLocaleString("ko-KR")}
              </MetricCell>
            </MetricRow>
          </section>
          <EngagementCharts
            dailyActivity={engagement.dailyActivity}
            retention={engagement.retention}
            trend={engagement.trend}
          />
        </>
      ) : (
        <SectionState
          error={
            queries.engagement.error instanceof Error
              ? queries.engagement.error
              : null
          }
          label="메시지·활동 지표"
          onRetry={() => void queries.engagement.refetch()}
        />
      )}

      {retention ? (
        <RetentionTable cohorts={retention.weeklyRetentionCohorts} />
      ) : (
        <SectionState
          error={
            queries.retention.error instanceof Error
              ? queries.retention.error
              : null
          }
          label="주간 리텐션"
          onRetry={() => void queries.retention.refetch()}
        />
      )}
    </div>
  );
}
