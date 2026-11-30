import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { OpsDateRangeFilter } from "@/components/ops/OpsDateRangeFilter";
import { cx, opsTheme } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import {
  ApplySection,
  ChannelSection,
  FunnelSection,
  PendingSection,
  PostingSection,
} from "@/components/ops/metrics/OpsTalentMetricsOverviewDetails";
import {
  AnnotationDialog,
  AnnotationList,
  type AnnotationDraft,
} from "@/components/ops/metrics/health/HealthAnnotations";
import {
  HealthLineChart,
  HealthStackedBars,
  replyTooltip,
} from "@/components/ops/metrics/health/HealthCharts";
import {
  annotationsByBucket,
  bucketLabel,
  connections,
  formatDelta,
  formatRate,
  formatValue,
  goalStatus,
  HEALTH_COLORS,
  lastFinished,
  ratio,
  statusColor,
  UNIT_WORDS,
  type ValueFormat,
} from "@/components/ops/metrics/health/format";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import {
  useOpsMetricAnnotations,
  useOpsTalentHealth,
  type TalentHealthPeriod,
} from "@/hooks/ops/useOpsTalentHealth";
import { useOpsTalentMetricsOverview } from "@/hooks/ops/useOpsTalentMetrics";
import { isInternalEmail } from "@/lib/internalAccess";
import type {
  OpsTalentMetricInterval,
  OpsTalentMetricsConversionResponse,
} from "@/lib/ops/talentMetrics";
import {
  TALENT_HEALTH_APPLY_SUCCESS_GOAL,
  TALENT_HEALTH_CONNECTION_GOALS,
  TALENT_HEALTH_DELEGATED_GOAL,
  TALENT_HEALTH_PRESETS,
  TALENT_HEALTH_RETENTION_W4_GOAL,
  TALENT_HEALTH_SLOW_REPLY_GOAL,
  TALENT_HEALTH_UNIT_NAMES,
  type OpsMetricAnnotation,
  type OpsMetricAnnotationInput,
  type TalentHealthChartScope,
  type TalentHealthCohort,
  type TalentHealthResponse,
} from "@/lib/ops/talentHealth";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const DAY_MS = 24 * 60 * 60 * 1_000;

const UNIT_OPTIONS: Array<{ label: string; value: OpsTalentMetricInterval }> = [
  { label: "일", value: "day" },
  { label: "주", value: "week" },
  { label: "월", value: "month" },
];

const HEADER_BUTTON =
  "rounded-[7px] border border-[#ECEAE6] bg-white px-3 py-1.5 text-xs text-neutral-primary hover:border-neutral-1000-a10";

function percentOf(value: number) {
  const percent = value * 100;
  return `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

function InfoMark({ text }: { text: string }) {
  return (
    <Tooltips side="top" text={text}>
      <span className="inline-flex h-[13px] w-[13px] cursor-default items-center justify-center rounded-full border border-[#C9C6C0] text-[9px] not-italic leading-none text-[#9A978F]">
        i
      </span>
    </Tooltips>
  );
}

function Kpi({
  info,
  label,
  left,
  r,
  right,
  unit,
  value,
}: {
  info: string;
  label: string;
  left: string;
  /** Value against its goal (1 = on goal); null for a card without a goal. */
  r: number | null;
  right: string;
  unit?: string;
  value: string;
}) {
  const status = goalStatus(r);
  return (
    <div className="min-w-0 border-neutral-1000-a05 px-1 py-4 md:px-4 xl:border-r xl:last:border-r-0">
      <div className="flex items-center gap-1.5 whitespace-nowrap text-xs text-neutral-muted">
        {label}
        <InfoMark text={info} />
      </div>
      <div
        className="mt-2 whitespace-nowrap text-[28px] font-bold leading-tight tracking-[-0.02em] tabular-nums text-neutral-primary"
        style={{ color: statusColor(status) }}
      >
        {value || "–"}
        {unit && value ? <small className="ml-0.5 text-[13px] font-medium text-neutral-muted">{unit}</small> : null}
      </div>
      <div className="mt-3 h-[3px] overflow-hidden rounded-sm" style={{ background: r === null ? "transparent" : "#EFEDE9" }}>
        {r !== null && Number.isFinite(r) ? (
          <i
            className="block h-full rounded-sm"
            style={{ background: statusColor(status, true), width: `${Math.max(2, Math.min(100, r * 100))}%` }}
          />
        ) : null}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 whitespace-nowrap text-[11px] tabular-nums text-neutral-muted">
        <span>{left}</span>
        <span className="text-neutral-soft">{right}</span>
      </div>
    </div>
  );
}

function ChartCard({
  children,
  full,
  legend,
  note,
  now,
  title,
}: {
  children: ReactNode;
  full?: boolean;
  legend?: ReactNode;
  note?: string;
  now?: string;
  title: string;
}) {
  return (
    <div className={cx("min-w-0 border-b border-neutral-1000-a05 px-0.5 pb-3 pt-4", full && "lg:col-span-2")}>
      <div className="flex items-baseline justify-between gap-3">
        <b className="text-sm font-semibold text-neutral-primary">{title}</b>
        <span className="whitespace-nowrap text-xs tabular-nums text-neutral-muted">{now}</span>
      </div>
      {legend ? <div className="mt-0.5 flex gap-2.5 text-[11px] text-neutral-muted">{legend}</div> : null}
      {children}
      {note ? <div className="mt-0.5 text-[11px] text-neutral-soft">{note}</div> : null}
    </div>
  );
}

function Dot({ color, label }: { color: string; label: string }) {
  return (
    <span>
      <i className="mr-1 inline-block h-[7px] w-[7px] rounded-full align-[1px]" style={{ background: color }} />
      {label}
    </span>
  );
}

function HorizontalBars({ items, title }: { items: Array<{ count: number; label: string }>; title: string }) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <div>
      <div className="text-[11px] text-neutral-muted">{title}</div>
      {items.length ? (
        items.map((item) => (
          <div
            className="mt-2 grid grid-cols-[150px_1fr_34px] items-center gap-2 text-xs text-neutral-muted"
            key={item.label}
          >
            <span className="truncate">{item.label}</span>
            <div className="h-[9px] rounded-sm bg-[#E1F5EE]">
              <i className="block h-full rounded-sm" style={{ background: HEALTH_COLORS.accent, width: `${(item.count / max) * 100}%` }} />
            </div>
            <b className="text-right font-semibold tabular-nums text-neutral-primary">{item.count}</b>
          </div>
        ))
      ) : (
        <div className="mt-2 text-xs text-neutral-soft">없음</div>
      )}
    </div>
  );
}

const COHORT_HEADERS: Record<OpsTalentMetricInterval, (offset: number) => string> = {
  day: (offset) => `D${offset}`,
  month: (offset) => `M${offset}`,
  week: (offset) => `W${offset}`,
};

function cohortEnd(cohort: TalentHealthCohort, interval: OpsTalentMetricInterval) {
  const date = new Date(`${cohort.cohortStart}T00:00:00Z`);
  if (interval === "month") date.setUTCMonth(date.getUTCMonth() + 1);
  else date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}

function CohortTable({
  annotations,
  cohorts,
  interval,
}: {
  annotations: OpsMetricAnnotation[];
  cohorts: TalentHealthCohort[];
  interval: OpsTalentMetricInterval;
}) {
  const offsets = cohorts[0]?.cells.map((cell) => cell.offset) ?? [];
  return (
    <table className="mt-2.5 w-full border-collapse text-xs">
      <thead>
        <tr className="text-neutral-soft">
          <th className="px-2 py-1.5 text-left font-medium">가입 코호트</th>
          <th className="px-2 py-1.5 text-right font-medium">인원</th>
          {offsets.map((offset) => (
            <th className="px-2 py-1.5 text-right font-medium" key={offset}>
              {COHORT_HEADERS[interval](offset)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {cohorts.map((cohort) => {
          const end = cohortEnd(cohort, interval);
          const memos = annotations.filter(
            (annotation) =>
              (annotation.scope === "all" || annotation.scope === "coh") &&
              annotation.occurredOn >= cohort.cohortStart &&
              annotation.occurredOn < end
          );
          const review = memos.some((annotation) => annotation.status === "needs_review");
          return (
            <tr className="border-t border-[#F3F1EE]" key={cohort.cohortStart}>
              <td className="px-2 py-[7px] text-left">
                {bucketLabel(cohort.cohortStart, interval)}
                {interval === "day" ? " 주" : ""}
                {memos.length ? (
                  <Tooltips side="top" text={memos.map((annotation) => `${annotation.occurredOn.slice(5).replace("-", "/")} ${annotation.title}`).join("\n")}>
                    <span
                      className={cx(
                        "ml-1.5 inline-block h-[15px] min-w-[15px] rounded-full px-1 text-center align-[1px] text-[9px] leading-[15px]",
                        review ? "border-[1.5px] border-[#5F5E5A] bg-white leading-3 text-[#5F5E5A]" : "bg-[#5F5E5A] text-white"
                      )}
                    >
                      {memos.length}
                    </span>
                  </Tooltips>
                ) : null}
              </td>
              <td className="px-2 py-[7px] text-right tabular-nums">{cohort.size.toLocaleString("ko-KR")}</td>
              {cohort.cells.map((cell, index) =>
                cell.rate === null ? (
                  <td className="px-2 py-[7px]" key={cell.offset} />
                ) : (
                  <td
                    className="px-2 py-[7px] text-right tabular-nums text-neutral-primary"
                    key={cell.offset}
                    style={
                      index
                        ? {
                            background: `rgba(29,158,117,${(0.06 + Math.min(1, cell.rate / 0.35) * 0.55).toFixed(2)})`,
                            color: "#085041",
                          }
                        : undefined
                    }
                  >
                    {formatRate(cell.rate)}
                  </td>
                )
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Pace of the running bucket: connections so far, and where this pace ends the bucket. */
function paceText(data: TalentHealthResponse, conn: number[]) {
  const lastIndex = data.buckets.length - 1;
  const last = data.buckets[lastIndex];
  if (!last?.partial) return "";
  const start = Date.parse(`${last.bucketStart}T00:00:00+09:00`);
  const end = new Date(`${last.bucketStart}T00:00:00+09:00`);
  if (data.filters.interval === "day") end.setTime(start + DAY_MS);
  else if (data.filters.interval === "week") end.setTime(start + 7 * DAY_MS);
  else end.setMonth(end.getMonth() + 1);
  const elapsed = (Date.now() - start) / (end.getTime() - start);
  const done = conn[lastIndex];
  const name = { day: "오늘", month: "이번 달", week: "이번 주" }[data.filters.interval];
  if (elapsed <= 0 || data.filters.interval === "day") return ` ${name} 지금까지 ${done}건.`;
  return ` ${name} (${bucketLabel(last.bucketStart, "day")}~) ${done}건, 이 속도면 ${Math.round(done / Math.min(1, elapsed)).toLocaleString("ko-KR")}건.`;
}

function OverviewTables({
  enabled,
  excludedEmails,
  filters,
}: {
  enabled: boolean;
  excludedEmails: string[];
  filters: TalentHealthResponse["filters"];
}) {
  const [open, setOpen] = useState(false);
  const overview = useOpsTalentMetricsOverview(enabled, { excludedEmails, ...filters });
  const params = new URLSearchParams({ ...filters, section: "conversion" });
  for (const value of excludedEmails) params.append("excludedEmail", value);
  const conversion = useOpsMetricSnapshotQuery<OpsTalentMetricsConversionResponse>({
    enabled: enabled && open,
    params,
    path: "/api/internal/ops/metrics",
    queryKey: ["ops-talent-metrics", "conversion", filters.from, filters.to, filters.interval, ...excludedEmails],
  });
  const data = overview.data;
  if (!data) {
    return (
      <div className="flex min-h-32 items-center justify-center border-b border-neutral-1000-a05 text-sm text-neutral-muted">
        {overview.error instanceof Error ? (
          <span className="text-critical">{overview.error.message}</span>
        ) : (
          <>
            <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            가입 퍼널, 사이트별 대신 지원, 연결 요청 대기 집계 중
          </>
        )}
      </div>
    );
  }
  const summary = conversion.data?.summary;
  return (
    <>
      <div className="grid lg:grid-cols-3 lg:gap-x-8">
        <FunnelSection funnel={data.funnel} />
        <ApplySection failures={data.applyFailures} sites={data.applySites} />
        <PendingSection pending={data.pendingConnections} />
      </div>
      <button
        className="mt-4 flex items-center gap-1 text-xs text-neutral-muted hover:text-neutral-primary"
        onClick={() => setOpen(!open)}
        type="button"
      >
        <ChevronDown className={cx("h-3.5 w-3.5 transition", open && "rotate-180")} />
        진단 (채널별 전환, 공고별 가입, Internal 추천 수락률)
      </button>
      {open ? (
        <>
          <div className="border-b border-neutral-1000-a05 py-4">
            <div className="flex items-center gap-1.5 text-xs text-neutral-muted">
              Internal 추천 수락률
              <InfoMark text="선택 기간 internal 추천 쌍 중 추천 후 14일 안에 수락한 비율" />
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-neutral-primary">
              {summary ? formatRate(summary.internalAcceptanceRate) || "–" : conversion.error instanceof Error ? (
                <span className="text-sm text-critical">{conversion.error.message}</span>
              ) : (
                <LoaderCircle className="h-4 w-4 animate-spin text-neutral-muted" />
              )}
            </div>
            {summary ? (
              <div className="text-[11px] text-neutral-soft">
                {summary.internalAcceptedCount.toLocaleString("ko-KR")} /{" "}
                {(summary.internalRecommendationPairCount ?? 0).toLocaleString("ko-KR")}쌍
              </div>
            ) : null}
          </div>
          <div className="grid lg:grid-cols-2 lg:gap-x-8">
            <ChannelSection channels={data.channels} />
            <PostingSection postings={data.postings} />
          </div>
        </>
      ) : null}
    </>
  );
}

/**
 * /ops/metrics: Talent 지표 as a one-minute health check (handoff "Talent 지표 개선안", Chris 11/24). Pick the unit
 * first, then a period preset for it. Cards show the last finished unit against its goal; charts draw the running
 * unit dashed and leave it out of comparisons; memos mark launches, deploys and why a metric moved.
 */
export default function OpsTalentHealthWorkspace() {
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const excludedEmails = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const canFetch = !authLoading && isInternalEmail(userEmail);
  const [interval, setInterval] = useState<OpsTalentMetricInterval>("week");
  const [period, setPeriod] = useState<TalentHealthPeriod>({
    count: TALENT_HEALTH_PRESETS.week[0],
    type: "preset",
  });
  const health = useOpsTalentHealth(canFetch, { excludedEmails, interval, period });
  const memos = useOpsMetricAnnotations(canFetch);
  const [listOpen, setListOpen] = useState(false);
  const [draft, setDraft] = useState<AnnotationDraft | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const data = health.data;
  const annotations = useMemo(() => memos.query.data ?? [], [memos.query.data]);
  const reviewCount = annotations.filter((annotation) => annotation.status === "needs_review").length;

  const chooseInterval = (next: OpsTalentMetricInterval) => {
    setInterval(next);
    setPeriod({ count: TALENT_HEALTH_PRESETS[next][0], type: "preset" });
  };

  const submitAnnotation = (input: OpsMetricAnnotationInput, annotation?: OpsMetricAnnotation) =>
    annotation
      ? memos.update.mutateAsync({ ...input, id: annotation.id })
      : memos.create.mutateAsync(input);

  const act = (promise: Promise<unknown>) => {
    setActionError(null);
    promise.catch((error: unknown) =>
      setActionError(error instanceof Error ? error.message : "메모를 바꾸지 못했습니다.")
    );
  };

  const rangeText = data?.buckets.length
    ? `${bucketLabel(data.buckets[0].bucketStart, data.filters.interval)} ~ ${bucketLabel(
        data.buckets[data.buckets.length - 1].bucketStart,
        data.filters.interval
      )}`
    : "";

  const memoError =
    actionError ?? (memos.query.error instanceof Error ? memos.query.error.message : null);

  return (
    <div>
      <header className="flex flex-col gap-4 border-b-2 border-neutral-1000-a05 pb-3.5 pt-2 xl:flex-row xl:items-center xl:justify-between">
        <h1 className="font-hedvig text-[2rem] leading-none tracking-[-0.06em] text-neutral-primary">
          Talent 지표
        </h1>
        <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-muted">
          <div
            aria-label="단위"
            className="inline-flex overflow-hidden rounded-[7px] border border-[#ECEAE6] bg-white"
            role="group"
          >
            {UNIT_OPTIONS.map((option) => (
              <button
                aria-pressed={interval === option.value}
                className={cx(
                  "px-3 py-1.5 text-xs",
                  interval === option.value
                    ? "bg-[#1A1A1A] text-white"
                    : "text-neutral-muted hover:text-neutral-primary"
                )}
                key={option.value}
                onClick={() => chooseInterval(option.value)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
          <label className="relative inline-flex cursor-pointer items-center gap-3 whitespace-nowrap rounded-[7px] border border-[#ECEAE6] bg-white px-3 py-1.5 text-xs tabular-nums text-neutral-primary">
            <span>
              {period.type === "preset"
                ? `최근 ${period.count}${TALENT_HEALTH_UNIT_NAMES[interval]}`
                : "직접 고르기"}
            </span>
            {rangeText ? <span>{rangeText}</span> : null}
            <ChevronDown aria-hidden className="h-3.5 w-3.5 text-neutral-muted" />
            <select
              aria-label="기간"
              className="absolute inset-0 cursor-pointer opacity-0"
              onChange={(event) => {
                const value = event.target.value;
                if (value === "custom") {
                  const range = data?.filters ?? { from: "", to: "" };
                  setPeriod({ from: range.from, to: range.to, type: "custom" });
                } else {
                  setPeriod({ count: Number(value), type: "preset" });
                }
              }}
              value={period.type === "preset" ? String(period.count) : "custom"}
            >
              {TALENT_HEALTH_PRESETS[interval].map((count) => (
                <option key={count} value={count}>
                  최근 {count}
                  {TALENT_HEALTH_UNIT_NAMES[interval]}
                </option>
              ))}
              <option value="custom">직접 고르기</option>
            </select>
          </label>
          {period.type === "custom" ? (
            <OpsDateRangeFilter
              activeButtonClassName="border-[#ECEAE6] bg-white text-neutral-primary"
              emptyLabel="기간 선택"
              from={period.from}
              inactiveButtonClassName="border-[#ECEAE6] bg-white text-neutral-muted hover:text-neutral-primary"
              onChange={(from, to) => {
                if (from && to) setPeriod({ from, to, type: "custom" });
              }}
              to={period.to}
            />
          ) : null}
          <span className="inline-flex gap-1.5">
            <button className={HEADER_BUTTON} onClick={() => setListOpen(!listOpen)} type="button">
              메모 {annotations.length}
              {reviewCount ? ` (확인 ${reviewCount})` : ""}
            </button>
            <button
              className={HEADER_BUTTON}
              onClick={() =>
                setDraft({
                  mode: "create",
                  occurredOn: new Date(Date.now() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10),
                  scope: "all",
                })
              }
              type="button"
            >
              + 메모
            </button>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <OpsMetricSnapshotStamp snapshots={[data?.snapshot]} />
            <button
              aria-label="지표 다시 집계"
              className="text-neutral-muted hover:text-neutral-primary disabled:opacity-50"
              disabled={!canFetch || health.isFetching}
              onClick={() => void health.refresh()}
              type="button"
            >
              <RefreshCw
                className={cx("h-3.5 w-3.5", (health.isFetching || data?.snapshot.refreshing) && "animate-spin")}
              />
            </button>
          </span>
        </div>
      </header>

      {listOpen || actionError ? (
        <AnnotationList
          annotations={annotations}
          error={memoError}
          isInPeriod={(annotation) =>
            Boolean(
              data &&
                annotation.occurredOn >= (data.buckets[0]?.bucketStart ?? data.filters.from) &&
                annotation.occurredOn <= data.filters.to
            )
          }
          onConfirm={(annotation) => act(memos.update.mutateAsync({ id: annotation.id }))}
          onDelete={(annotation) => {
            if (window.confirm(`'${annotation.title}' 메모를 지울까요?`)) act(memos.remove.mutateAsync(annotation.id));
          }}
          onEdit={(annotation) => setDraft({ annotation, mode: "edit" })}
        />
      ) : null}

      {data ? (
        <HealthBody
          annotations={annotations}
          data={data}
          onAdd={(occurredOn, scope) => setDraft({ mode: "create", occurredOn, scope })}
          onOpenList={() => setListOpen(true)}
        />
      ) : (
        <div className="flex min-h-48 items-center justify-center border-b border-neutral-1000-a05 text-sm text-neutral-muted">
          {health.error instanceof Error ? (
            <span className="text-critical">{health.error.message}</span>
          ) : (
            <>
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
              지표 집계 중
            </>
          )}
        </div>
      )}

      {data ? (
        <div className="mt-2">
          <OverviewTables enabled={canFetch} excludedEmails={excludedEmails} filters={data.filters} />
        </div>
      ) : null}

      <AnnotationDialog
        draft={draft}
        onClose={() => setDraft(null)}
        onSubmit={submitAnnotation}
        saving={memos.create.isPending || memos.update.isPending}
      />
    </div>
  );
}

function HealthBody({
  annotations,
  data,
  onAdd,
  onOpenList,
}: {
  annotations: OpsMetricAnnotation[];
  data: TalentHealthResponse;
  onAdd: (occurredOn: string, scope: TalentHealthChartScope) => void;
  onOpenList: () => void;
}) {
  const interval = data.filters.interval;
  const words = UNIT_WORDS[interval];
  const buckets = data.buckets;
  const starts = buckets.map((bucket) => bucket.bucketStart);
  const labels = starts.map((start) => bucketLabel(start, interval));
  const partial = buckets.map((bucket) => bucket.partial);
  const conn = buckets.map(connections);
  const per = buckets.map((bucket, index) =>
    bucket.activeTalents ? (conn[index] / bucket.activeTalents) * 100 : null
  );
  const signups = buckets.map((bucket) => bucket.signups);
  const chat = buckets.map((bucket) => ratio(bucket.firstChatHits, bucket.firstChatBase));
  const gmail = buckets.map((bucket) => ratio(bucket.gmailHits, bucket.gmailBase));
  const delegated = buckets.map((bucket) => ratio(bucket.delegatedHits, bucket.delegatedBase));
  const active = buckets.map((bucket) => bucket.activeTalents);
  const like = buckets.map((bucket) => ratio(bucket.likes, bucket.feedbacks));
  const p50 = buckets.map((bucket) => bucket.replyP50Seconds);
  const p90 = buckets.map((bucket) => bucket.replyP90Seconds);
  const slow = buckets.map((bucket) => ratio(bucket.slowReplies, bucket.userMessages));
  const deletions = buckets.map((bucket) => bucket.deletions);
  const goal = TALENT_HEALTH_CONNECTION_GOALS[interval];

  /** "지난주 20 (+0)": the last finished unit and its change. */
  const nowText = (values: Array<number | null>, format: ValueFormat, prefix = "") => {
    const { last, previous } = lastFinished(values, partial);
    if (last < 0) return "";
    const delta = previous >= 0 ? formatDelta(values[last], values[previous], format) : "";
    return `${words.last} ${prefix}${formatValue(values[last], format)}${delta ? ` (${delta})` : ""}`;
  };

  const frame = (scope: TalentHealthChartScope) => ({
    annotations: annotationsByBucket(annotations, starts, data.filters.to, scope),
    compareWord: words.compare,
    labels,
    onAddAnnotation: (index: number) => onAdd(starts[index], scope),
    onOpenAnnotations: onOpenList,
    partial,
  });

  const connIndex = lastFinished(conn, partial);
  const lastConn = connIndex.last >= 0 ? conn[connIndex.last] : null;
  const connDelta =
    connIndex.last >= 0 && connIndex.previous >= 0
      ? formatDelta(conn[connIndex.last], conn[connIndex.previous], "count")
      : "";
  const perIndex = lastFinished(per, partial);
  const slowIndex = lastFinished(slow, partial);
  const lastSlow = slowIndex.last >= 0 ? slow[slowIndex.last] : null;
  const apply = data.applySuccess;
  const applyRate = apply.finished ? apply.submitted / apply.finished : null;
  const pending = data.pendingRequests;
  const overdue = pending.total ? pending.overSevenDays / pending.total : null;
  const fourthWeek = data.cohorts.week
    .map((cohort) => ({ cohort, rate: cohort.cells.find((cell) => cell.offset === 4)?.rate ?? null }))
    .filter((item) => item.rate !== null);
  const w4 = fourthWeek.at(-1);
  const w4Previous = fourthWeek.at(-2);
  const lastBucketLabel = connIndex.last >= 0 ? labels[connIndex.last] : "";

  const cohorts = data.cohorts[interval];
  const firstOffset = cohorts[0]?.cells[1]?.offset;
  const firstRetention = cohorts
    .map((cohort) => ({ cohort, rate: cohort.cells[1]?.rate ?? null }))
    .filter((item) => item.rate !== null);
  const latestFirst = firstRetention.at(-1);
  const previousFirst = firstRetention.at(-2);
  const offsetName = firstOffset === undefined ? "" : COHORT_HEADERS[interval](firstOffset);

  return (
    <>
      <section
        aria-label="Talent 핵심 지표"
        className="grid grid-cols-2 border-b border-neutral-1000-a05 md:grid-cols-3 xl:grid-cols-6"
      >
        <Kpi
          info={`${lastBucketLabel} 기준. 외부(유저 Gmail로 회사에 나간 메일, 받는 주소마다 첫 건) ${connIndex.last >= 0 ? buckets[connIndex.last].externalConnections : 0}건 + 내부(고객사 연결) ${connIndex.last >= 0 ? buckets[connIndex.last].internalConnections : 0}건.${paceText(data, conn)}`}
          label="연결"
          left={lastConn === null ? "" : `목표 ${goal.toLocaleString("ko-KR")}의 ${percentOf(lastConn / goal)}`}
          r={lastConn === null ? null : lastConn / goal}
          right={connDelta ? `${words.compare} ${connDelta}` : ""}
          unit="건"
          value={lastConn === null ? "" : lastConn.toLocaleString("ko-KR")}
        />
        <Kpi
          info={
            perIndex.last >= 0
              ? `${labels[perIndex.last]} 연결 ${conn[perIndex.last]}건 ÷ 활동 유저 ${active[perIndex.last].toLocaleString("ko-KR")}명 × 100. 유저가 늘어서 연결이 늘었는지, 매칭이 좋아졌는지 구분합니다.`
              : "연결 ÷ 활동 유저 × 100"
          }
          label="활동 유저 100명당 연결"
          left="연결 ÷ 활동 유저"
          r={null}
          right={
            perIndex.last >= 0 && perIndex.previous >= 0
              ? `${words.compare} ${formatDelta(per[perIndex.last], per[perIndex.previous], "decimal")}`
              : ""
          }
          unit="건"
          value={perIndex.last >= 0 ? formatValue(per[perIndex.last], "decimal") : ""}
        />
        <Kpi
          info={`지난 7일에 시작한 웹 대신 지원(유저와 공고 하나가 지원 하나) 중 끝난 ${apply.finished}건, 제출 확인 ${apply.submitted}건. 단위와 상관없이 지금부터 지난 7일입니다.`}
          label="대신 지원 성공"
          left={applyRate === null ? "" : `목표 90%의 ${percentOf(applyRate / TALENT_HEALTH_APPLY_SUCCESS_GOAL)}`}
          r={applyRate === null ? null : applyRate / TALENT_HEALTH_APPLY_SUCCESS_GOAL}
          right="지난 7일"
          unit="%"
          value={applyRate === null ? "" : (applyRate * 100).toFixed(1)}
        />
        <Kpi
          info="고객사 연결 요청(내부:연결대기) 중 7일 넘게 답이 없는 비율. Wonderful, Sierra 제외. 지금 기준입니다."
          label="7일 넘은 연결 요청"
          left={`${pending.overSevenDays} / ${pending.total}건`}
          r={overdue === null ? null : pending.overSevenDays === 0 ? 1 : 0}
          right="목표 0"
          unit="%"
          value={overdue === null ? "" : (overdue * 100).toFixed(1)}
        />
        <Kpi
          info="유저 메시지 뒤 첫 에이전트 답(대화, 질문 폼)까지 3분 넘거나 답이 없는 비율 (11/24 팀 정의)"
          label="답 3분 넘음"
          left="목표 1% 이하"
          r={lastSlow === null ? null : lastSlow === 0 ? 1 : TALENT_HEALTH_SLOW_REPLY_GOAL / lastSlow}
          right={
            slowIndex.last >= 0 && slowIndex.previous >= 0
              ? `${words.compare} ${formatDelta(slow[slowIndex.last], slow[slowIndex.previous], "rate")}`
              : ""
          }
          unit="%"
          value={lastSlow === null ? "" : (lastSlow * 100).toFixed(1)}
        />
        <Kpi
          info={
            w4
              ? `4주차가 끝난 가장 최근 가입 주(${bucketLabel(w4.cohort.cohortStart, "week")})에서 가입 4주 뒤 그 주에 활동한 비율. 비교는 그 전 가입 주입니다.`
              : "4주차가 끝난 가입 주가 아직 없습니다."
          }
          label="4주차 리텐션"
          left={w4?.rate == null ? "" : `목표 20%의 ${percentOf(w4.rate / TALENT_HEALTH_RETENTION_W4_GOAL)}`}
          r={w4?.rate == null ? null : w4.rate / TALENT_HEALTH_RETENTION_W4_GOAL}
          right={w4 && w4Previous ? `직전 ${formatDelta(w4.rate, w4Previous.rate, "rate")}` : ""}
          unit="%"
          value={w4?.rate == null ? "" : (w4.rate * 100).toFixed(1)}
        />
      </section>

      <div className="grid lg:grid-cols-2 lg:gap-x-8">
        <ChartCard
          legend={
            <>
              <Dot color={HEALTH_COLORS.accent} label="외부" />
              <Dot color={HEALTH_COLORS.accentSoft} label="내부" />
            </>
          }
          note={`외부: 유저 Gmail로 회사에 나간 메일 (받는 주소마다 첫 건), 내부: 고객사 연결. 목표 ${goal.toLocaleString("ko-KR")} / ${words.name}`}
          now={nowText(conn, "count")}
          title="연결"
        >
          <HealthStackedBars
            {...frame("conn")}
            format="count"
            lower={{ color: HEALTH_COLORS.accent, name: "외부", values: buckets.map((bucket) => bucket.externalConnections) }}
            upper={{ color: HEALTH_COLORS.accentSoft, name: "내부", values: buckets.map((bucket) => bucket.internalConnections) }}
          />
        </ChartCard>
        <ChartCard note="연결 ÷ 활동 유저 × 100" now={nowText(per, "decimal")} title="활동 유저 100명당 연결">
          <HealthLineChart
            {...frame("per")}
            format="decimal"
            series={[{ color: HEALTH_COLORS.accent, name: "100명당 연결", values: per }]}
          />
        </ChartCard>
        <ChartCard now={nowText(signups, "count")} title="신규 가입">
          <HealthLineChart
            {...frame("sg")}
            format="count"
            series={[{ color: HEALTH_COLORS.accent, name: "신규 가입", values: signups }]}
          />
        </ChartCard>
        <ChartCard
          note="그 기간 가입자 중 24시간 안에 대화 메시지를 보낸 비율. 24시간이 다 지난 가입자만"
          now={nowText(chat, "rate")}
          title="가입 24시간 안 첫 대화"
        >
          <HealthLineChart
            {...frame("chat")}
            format="rate"
            series={[{ color: HEALTH_COLORS.accent, name: "첫 대화", values: chat }]}
          />
        </ChartCard>
        <ChartCard note="가입 7일 안. 7일이 다 지난 가입자만" now={nowText(gmail, "rate")} title="Gmail 연동률">
          <HealthLineChart
            {...frame("gmail")}
            format="rate"
            series={[{ color: HEALTH_COLORS.accent, name: "Gmail 연동", values: gmail }]}
          />
        </ChartCard>
        <ChartCard
          note="'Harper와 지원하기'나 내부 연결 요청으로 지원을 맡긴 비율. 3일이 다 지난 가입자만"
          now={nowText(delegated, "rate")}
          title="가입 3일 안 맡김"
        >
          <HealthLineChart
            {...frame("dl")}
            format="rate"
            goal={TALENT_HEALTH_DELEGATED_GOAL}
            series={[{ color: HEALTH_COLORS.accent, name: "3일 안 맡김", values: delegated }]}
          />
        </ChartCard>
        <ChartCard
          note="로그인, 앱 열기, 클릭, 페이지 보기를 한 번 이상 한 유저 (Harper가 대신 남긴 기록은 뺌)"
          now={nowText(active, "count")}
          title="활동 유저"
        >
          <HealthLineChart
            {...frame("au")}
            format="count"
            series={[{ color: HEALTH_COLORS.accent, name: "활동 유저", values: active }]}
          />
        </ChartCard>
        <ChartCard note="추천에 남긴 좋아요 ÷ (좋아요 + 싫어요)" now={nowText(like, "rate")} title="추천 피드백 중 좋아요">
          <HealthLineChart
            {...frame("like")}
            format="rate"
            series={[{ color: HEALTH_COLORS.accent, name: "좋아요", values: like }]}
          />
        </ChartCard>
        <ChartCard
          legend={
            <>
              <Dot color={HEALTH_COLORS.accent} label="중간값" />
              <Dot color={HEALTH_COLORS.comparison} label="느린 10%" />
            </>
          }
          note="평균은 몇 시간짜리 작업 몇 건에 끌려가서 중간값을 씀 (평균은 마우스 올리면)"
          now={nowText(p50, "seconds", "중간값 ")}
          title="답까지 걸린 시간"
        >
          <HealthLineChart
            {...frame("time")}
            extraTooltip={(index) => replyTooltip(buckets[index].replyAverageSeconds, slow[index])}
            format="seconds"
            series={[
              { color: HEALTH_COLORS.accent, name: "중간값", values: p50, worseUp: true },
              { color: HEALTH_COLORS.comparison, name: "느린 10%", quiet: true, values: p90, worseUp: true },
            ]}
          />
        </ChartCard>
        <ChartCard now={nowText(deletions, "count")} title="탈퇴">
          <HealthLineChart
            {...frame("dele")}
            format="count"
            series={[{ color: HEALTH_COLORS.accent, name: "탈퇴", values: deletions, worseUp: true }]}
          />
        </ChartCard>
        <ChartCard
          full
          legend={
            <span>
              {interval === "day"
                ? "가입 후 N일째 그날 활동한 비율 (가입 주별로 묶음)"
                : interval === "month"
                  ? "가입 후 N개월째 그 달에 활동한 비율"
                  : "가입 후 N주째 그 주에 활동한 비율"}
              . 다 안 찬 칸은 비움
            </span>
          }
          now={
            latestFirst
              ? `${offsetName}: ${bucketLabel(latestFirst.cohort.cohortStart, interval)} ${formatRate(latestFirst.rate)}${
                  previousFirst ? ` (직전 ${formatDelta(latestFirst.rate, previousFirst.rate, "rate")})` : ""
                }`
              : ""
          }
          title="리텐션 (가입 코호트)"
        >
          <CohortTable annotations={annotations} cohorts={cohorts} interval={interval} />
        </ChartCard>
        <ChartCard full now="지금 기준" title="지금 막힌 곳">
          <div className="mt-1.5 grid gap-6 md:grid-cols-2">
            <HorizontalBars items={pending.buckets} title="연결 요청 대기 기간 (Wonderful, Sierra 제외)" />
            <HorizontalBars items={apply.reasons} title="대신 지원이 제출되지 않은 이유 (지난 7일, 마지막 시도 기준)" />
          </div>
        </ChartCard>
      </div>
      <div className="mt-3 text-[11px] text-neutral-soft">
        차트 위 숫자 동그라미는 그 기간의 메모입니다 (속이 빈 것은 확인 필요). 차트를 누르면 그 날짜로 메모를 추가합니다.
        {partial.at(-1) ? " 점선은 아직 진행 중인 기간이라 비교에서 뺍니다." : ""}
      </div>
    </>
  );
}
