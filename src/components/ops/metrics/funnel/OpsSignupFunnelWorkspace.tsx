import { useMemo, useRef, useState, type MouseEvent } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { OpsDateRangeFilter } from "@/components/ops/OpsDateRangeFilter";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import { cx } from "@/components/ops/theme";
import { Tooltips } from "@/components/ui/tooltip";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import {
  kstDate,
  kstWeekStart,
  SIGNUP_FUNNEL_MAX_DAYS,
  SIGNUP_FUNNEL_PRESET_WEEKS,
  SIGNUP_FUNNEL_STEPS,
  SIGNUP_FUNNEL_WINDOWS,
  type SignupFunnelGroup,
  type SignupFunnelResponse,
  type SignupFunnelRow,
} from "@/lib/ops/signupFunnel";
import { useAuthStore } from "@/store/useAuthStore";
import { type SignupFunnelTrendUnit, useOpsSignupFunnelFilterStore } from "@/store/useOpsSignupFunnelFilterStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const DAY_MS = 24 * 60 * 60 * 1_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;

const HEADER_CONTROL =
  "relative inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-[7px] border border-[#ECEAE6] bg-white px-3 py-1.5 text-xs tabular-nums text-neutral-primary";

/** One hue per stage of the journey (categorical slots 1-6 in order); steps inside a stage differ by dash. */
const GROUP_COLORS: Record<SignupFunnelGroup, string> = {
  apply: "#e87ba4",
  chat: "#eb6834",
  confirm: "#008300",
  entry: "#2a78d6",
  external: "#eda100",
  internal: "#1baf7a",
};
const DASHES = [undefined, "7 4", "2 3"];

type Cohort = "jobs" | "general";

const COHORTS: Array<{ detail: string; key: Cohort; title: string }> = [
  {
    detail:
      "/jobs 공고를 보고 들어와 가입한 사람입니다. 가입 경로는 /ops/metrics의 가입 경로와 같은 규칙으로 정합니다(Harper 자리 연결 여부와 상관없이). 이 사람들에게는 가입 직후 그 공고의 내부 기회부터 보여 줍니다.",
    key: "jobs",
    title: "/jobs로 진입",
  },
  {
    detail: "/jobs 공고가 아닌 경로(랜딩, 추천인, 광고, 직접 방문 등)로 가입한 사람입니다.",
    key: "general",
    title: "일반 진입",
  },
];

/** The steps a cohort's charts show, with the step number from the full list (1 is the signup itself). */
function cohortSteps(cohort: Cohort) {
  return SIGNUP_FUNNEL_STEPS.map((step, index) => ({ ...step, index, number: index + 2 })).filter(
    (step) => cohort === "jobs" || !step.jobsOnly
  );
}

type CohortStep = ReturnType<typeof cohortSteps>[number];

const COHORT_STEPS: Record<Cohort, CohortStep[]> = { general: cohortSteps("general"), jobs: cohortSteps("jobs") };

function stepStyle(step: CohortStep) {
  const sameGroup = SIGNUP_FUNNEL_STEPS.filter((item) => item.group === step.group);
  const position = sameGroup.findIndex((item) => item.key === step.key);
  return { color: GROUP_COLORS[step.group], dash: DASHES[position] ?? DASHES[0] };
}

function reached(row: SignupFunnelRow, index: number, days: number | null) {
  const hours = row.h[index];
  return hours !== null && hours !== undefined && (days === null || hours <= days * 24);
}

function formatRate(value: number | null) {
  if (value === null) return "";
  return `${(value * 100).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
}

function shortDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/** `children`: a control at the right end of the title row. */
function SectionTitle({
  aside,
  children,
  detail,
  title,
}: {
  aside?: string;
  children?: React.ReactNode;
  detail: string;
  title: string;
}) {
  return (
    <div className="mb-3 flex items-baseline gap-2">
      <Tooltips side="top" text={detail}>
        <h2 className="cursor-help text-base font-semibold text-neutral-primary">{title}</h2>
      </Tooltips>
      {aside ? <span className="text-xs tabular-nums text-neutral-muted">{aside}</span> : null}
      {children ? <div className="ml-auto self-center">{children}</div> : null}
    </div>
  );
}

const TREND_UNITS: Array<{ label: string; value: SignupFunnelTrendUnit }> = [
  { label: "주별", value: "week" },
  { label: "일별", value: "day" },
];

function TrendUnitToggle({
  onChange,
  unit,
}: {
  onChange: (unit: SignupFunnelTrendUnit) => void;
  unit: SignupFunnelTrendUnit;
}) {
  return (
    <div
      aria-label="묶는 단위"
      className="inline-flex overflow-hidden rounded-[7px] border border-[#ECEAE6] bg-white"
      role="group"
    >
      {TREND_UNITS.map((option) => {
        const active = unit === option.value;
        return (
          <button
            aria-pressed={active}
            className={cx(
              "px-3 py-1.5 text-xs",
              active ? "bg-[#1A1A1A] text-white" : "text-neutral-muted hover:text-neutral-primary"
            )}
            key={option.value}
            onClick={() => onChange(option.value)}
            type="button"
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

type Hover = { index: number; x: number; y: number; width: number };

function useHover() {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const track = (event: MouseEvent, index: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setHover({ index, width: box.width, x: event.clientX - box.left, y: event.clientY - box.top });
  };
  return { hover, ref, setHover, track };
}

/** `pinned`: stays at the top of the chart (a long list would run off the bottom if it followed the pointer). */
function TooltipBox({ children, hover, pinned }: { children: React.ReactNode; hover: Hover; pinned?: boolean }) {
  const left = hover.x > hover.width / 2;
  return (
    <div
      className="pointer-events-none absolute z-10 w-64 rounded-md bg-[#1A1A1A] px-3 py-2 text-xs leading-5 text-white shadow-lg"
      style={{
        left: left ? undefined : hover.x + 14,
        right: left ? hover.width - hover.x + 14 : undefined,
        top: pinned ? 0 : Math.max(0, hover.y - 20),
      }}
    >
      {children}
    </div>
  );
}

/** Left to right: the share of the cohort's signups that reached each step. */
function FunnelChart({ days, rows, steps }: { days: number | null; rows: SignupFunnelRow[]; steps: CohortStep[] }) {
  const { hover, ref, setHover, track } = useHover();
  const total = rows.length;
  const bars = [
    { color: "#1A1A1A", count: total, detail: "기간 안에 가입한 사람입니다.", label: "회원가입", number: 1 },
    ...steps.map((step) => ({
      color: stepStyle(step).color,
      count: rows.filter((row) => reached(row, step.index, days)).length,
      detail: step.detail,
      label: step.label,
      number: step.number,
    })),
  ];
  const active = hover ? bars[hover.index] : null;
  const previous = hover && hover.index > 0 ? bars[hover.index - 1] : null;

  return (
    <div className="relative" onMouseLeave={() => setHover(null)} ref={ref}>
      <div className="flex items-end gap-1.5">
        {bars.map((bar, index) => {
          const rate = total ? bar.count / total : 0;
          return (
            <div
              className="flex min-w-0 flex-1 flex-col items-stretch"
              key={bar.number}
              onMouseMove={(event) => track(event, index)}
            >
              <div className="mb-1 text-center text-xs font-semibold tabular-nums text-neutral-primary">
                {total ? formatRate(rate) : ""}
              </div>
              <div className="mb-1 text-center text-[11px] tabular-nums text-neutral-muted">
                {bar.count.toLocaleString("ko-KR")}
              </div>
              <div className="flex h-56 items-end">
                <div
                  className={cx(
                    "w-full rounded-t-[4px] transition-opacity",
                    hover && hover.index !== index && "opacity-55"
                  )}
                  style={{ backgroundColor: bar.color, height: `${Math.max(rate * 100, bar.count ? 0.8 : 0)}%` }}
                />
              </div>
              <div className="mt-2 h-14 border-t border-[#ECEAE6] pt-1.5 text-center text-[11px] leading-4 text-neutral-primary [overflow-wrap:anywhere]">
                <span className="tabular-nums text-neutral-muted">{bar.number}. </span>
                {bar.label}
              </div>
            </div>
          );
        })}
      </div>
      {hover && active ? (
        <TooltipBox hover={hover}>
          <div className="font-semibold">
            {active.number}. {active.label}
          </div>
          <div className="tabular-nums">
            {active.count.toLocaleString("ko-KR")}명 / 가입 {total.toLocaleString("ko-KR")}명 ·{" "}
            {formatRate(total ? active.count / total : null)}
          </div>
          {previous && previous.count ? (
            <div className="tabular-nums text-white/70">
              바로 앞 단계({previous.number}) 대비 {formatRate(active.count / previous.count)}
            </div>
          ) : null}
          <div className="mt-1 text-white/70">{active.detail}</div>
        </TooltipBox>
      ) : null}
    </div>
  );
}

const WIDTH = 1000;
const HEIGHT = 300;
const PAD = { bottom: 28, left: 44, right: 16, top: 16 };

function niceTop(max: number) {
  const raw = Math.max(max, 0.05) * 1.1;
  const step = raw <= 0.2 ? 0.05 : raw <= 0.5 ? 0.1 : 0.2;
  return Math.min(1, Math.ceil(raw / step) * step);
}

/** At most this many dates under the x axis, so 91 days of labels do not run into each other. */
const MAX_X_LABELS = 16;

/**
 * Per signup week (Monday, KST) or day (KST): the share of that week's or day's signups that reached each step, one
 * line per step. A week or day with no signups between the first and the last keeps its place on the axis, without a
 * point.
 */
function TrendChart({
  days,
  nowMs,
  rows,
  steps,
  unit,
}: {
  days: number | null;
  nowMs: number;
  rows: SignupFunnelRow[];
  steps: CohortStep[];
  unit: SignupFunnelTrendUnit;
}) {
  const { hover, ref, setHover, track } = useHover();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [focus, setFocus] = useState<string | null>(null);

  const weeks = useMemo(() => {
    const bucketMs = (unit === "week" ? 7 : 1) * DAY_MS;
    const byStart = new Map<string, SignupFunnelRow[]>();
    for (const row of rows) {
      const key = unit === "week" ? kstWeekStart(row.t) : kstDate(row.t);
      byStart.set(key, [...(byStart.get(key) ?? []), row]);
    }
    const keys = [...byStart.keys()].sort();
    if (!keys.length) return [];
    const starts: string[] = [];
    const lastMs = Date.parse(`${keys[keys.length - 1]}T00:00:00Z`);
    for (let ms = Date.parse(`${keys[0]}T00:00:00Z`); ms <= lastMs; ms += bucketMs) {
      starts.push(new Date(ms).toISOString().slice(0, 10));
    }
    return starts.map((start) => {
      const list = byStart.get(start) ?? [];
      const endMs = Date.parse(`${start}T00:00:00Z`) - KST_OFFSET_MS + bucketMs;
      return {
        counts: steps.map((step) => list.filter((row) => reached(row, step.index, days)).length),
        // Still filling: signups are still coming in, or the window after the last signup has not passed.
        partial: endMs + (days ?? 0) * DAY_MS > nowMs,
        signups: list.length,
        start,
      };
    });
  }, [days, nowMs, rows, steps, unit]);
  const labelEvery = Math.ceil(weeks.length / MAX_X_LABELS);

  const visible = steps.filter((step) => !hidden.has(step.key));
  const rate = (week: (typeof weeks)[number], position: number) =>
    week.signups ? week.counts[position] / week.signups : null;
  const max = Math.max(
    0,
    ...weeks.flatMap((week) =>
      steps.map((step, position) => (hidden.has(step.key) ? 0 : (rate(week, position) ?? 0)))
    )
  );
  const top = niceTop(max);
  const ticks = Array.from({ length: Math.round(top / (top <= 0.2 ? 0.05 : top <= 0.5 ? 0.1 : 0.2)) + 1 }, (_, i) =>
    i * (top <= 0.2 ? 0.05 : top <= 0.5 ? 0.1 : 0.2)
  );
  const innerWidth = WIDTH - PAD.left - PAD.right;
  const slot = innerWidth / Math.max(weeks.length, 1);
  const x = (index: number) => PAD.left + slot * (index + 0.5);
  const y = (value: number) => HEIGHT - PAD.bottom - (value / top) * (HEIGHT - PAD.top - PAD.bottom);
  const week = hover ? weeks[hover.index] : null;

  if (!weeks.length) return <div className="py-10 text-center text-xs text-neutral-muted">가입한 사람이 없습니다.</div>;

  return (
    <div>
      <div className="relative" onMouseLeave={() => setHover(null)} ref={ref}>
        <svg className="h-auto w-full" role="img" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line stroke="#EFEDE9" x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} />
              <text fill="#A3A3A3" fontSize={11} textAnchor="end" x={PAD.left - 8} y={y(tick) + 4}>
                {Math.round(tick * 100)}%
              </text>
            </g>
          ))}
          {weeks.map((item, index) =>
            index % labelEvery ? null : (
              <text fill="#A3A3A3" fontSize={11} key={item.start} textAnchor="middle" x={x(index)} y={HEIGHT - 8}>
                {shortDate(item.start)}
                {unit === "week" ? "~" : ""}
              </text>
            )
          )}
          {hover ? (
            <line stroke="#DAD6CF" x1={x(hover.index)} x2={x(hover.index)} y1={PAD.top} y2={HEIGHT - PAD.bottom} />
          ) : null}
          {visible.map((step) => {
            const position = steps.indexOf(step);
            const { color, dash } = stepStyle(step);
            const points = weeks.map((item, index) => ({ index, value: rate(item, position) }));
            const path = points
              .filter((point) => point.value !== null)
              .map((point, order) => `${order ? "L" : "M"}${x(point.index)},${y(point.value as number)}`)
              .join(" ");
            const faded = focus !== null && focus !== step.key;
            return (
              <g key={step.key} opacity={faded ? 0.15 : 1}>
                <path d={path} fill="none" stroke={color} strokeDasharray={dash} strokeLinejoin="round" strokeWidth={2} />
                {points.map((point) =>
                  point.value === null ? null : (
                    <circle
                      cx={x(point.index)}
                      cy={y(point.value)}
                      fill={weeks[point.index].partial ? "#FFFFFF" : color}
                      key={point.index}
                      r={hover?.index === point.index ? 4.5 : weeks.length > 40 ? 2 : 3}
                      stroke={weeks[point.index].partial ? color : "#FFFFFF"}
                      strokeWidth={weeks[point.index].partial ? 1.5 : 1}
                    />
                  )
                )}
              </g>
            );
          })}
          {weeks.map((item, index) => (
            <rect
              fill="transparent"
              height={HEIGHT - PAD.top - PAD.bottom}
              key={item.start}
              onMouseMove={(event) => track(event, index)}
              width={slot}
              x={PAD.left + slot * index}
              y={PAD.top}
            />
          ))}
        </svg>
        {hover && week ? (
          <TooltipBox hover={hover} pinned>
            <div className="font-semibold">
              {shortDate(week.start)}
              {unit === "week" ? " 주" : ""} 가입 {week.signups.toLocaleString("ko-KR")}명
              {week.partial ? " (진행 중)" : ""}
            </div>
            {visible.map((step) => {
              const position = steps.indexOf(step);
              const { color } = stepStyle(step);
              return (
                <div className="flex items-center gap-1.5 tabular-nums" key={step.key}>
                  <span className="inline-block h-0.5 w-3 shrink-0" style={{ backgroundColor: color }} />
                  <span className="min-w-0 flex-1 truncate">
                    {step.number}. {step.label}
                  </span>
                  <span>{formatRate(rate(week, position))}</span>
                  <span className="w-9 text-right text-white/60">{week.counts[position]}</span>
                </div>
              );
            })}
          </TooltipBox>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5" role="group" aria-label="보일 단계">
        {steps.map((step) => {
          const { color, dash } = stepStyle(step);
          const off = hidden.has(step.key);
          return (
            <button
              aria-pressed={!off}
              className={cx(
                "inline-flex items-center gap-1.5 text-xs text-neutral-primary",
                off && "text-neutral-muted line-through opacity-55"
              )}
              key={step.key}
              onClick={() => {
                const next = new Set(hidden);
                if (off) next.delete(step.key);
                else next.add(step.key);
                setHidden(next);
              }}
              onMouseEnter={() => !off && setFocus(step.key)}
              onMouseLeave={() => setFocus(null)}
              type="button"
            >
              <svg aria-hidden height={8} width={20}>
                <line stroke={color} strokeDasharray={dash} strokeWidth={2} x1={0} x2={20} y1={4} y2={4} />
              </svg>
              <span className="tabular-nums">{step.number}.</span>
              {step.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * /ops/metrics/funnel: of the people who signed up in the period, how many reached each step, split by entry
 * (/jobs posting or not). The top charts take the whole period; the trend charts split it by signup week or day.
 */
export default function OpsSignupFunnelWorkspace() {
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const excludedEmails = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const period = useOpsSignupFunnelFilterStore((state) => state.period);
  const days = useOpsSignupFunnelFilterStore((state) => state.days);
  const hasHydrated = useOpsSignupFunnelFilterStore((state) => state.hasHydrated);
  const setPeriod = useOpsSignupFunnelFilterStore((state) => state.setPeriod);
  const setDays = useOpsSignupFunnelFilterStore((state) => state.setDays);
  const unit = useOpsSignupFunnelFilterStore((state) => state.unit);
  const setUnit = useOpsSignupFunnelFilterStore((state) => state.setUnit);
  // Waits for the stored filters, so a visit never first computes the default period it is about to leave.
  const canFetch =
    !authLoading &&
    hasHydrated &&
    (period.type === "preset" || Boolean(period.from && period.to)) &&
    isInternalEmail(userEmail);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const params = new URLSearchParams();
  if (period.type === "preset") params.set("weeks", String(period.weeks));
  else {
    params.set("from", period.from);
    params.set("to", period.to);
  }
  for (const value of excludedEmails) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<SignupFunnelResponse>({
    enabled: canFetch,
    params,
    path: "/api/internal/ops/metrics/funnel",
    queryKey: ["ops-signup-funnel", params.toString()],
  });
  const data = query.data;
  // Charts render only with data, so the fallback is never drawn.
  const nowMs = data?.snapshot ? Date.parse(data.snapshot.computedAt) : 0;
  const cohorts = useMemo(() => {
    const rows = data?.rows ?? [];
    return {
      general: rows.filter((row) => !row.j),
      jobs: rows.filter((row) => row.j),
    };
  }, [data?.rows]);
  const windowLabel = SIGNUP_FUNNEL_WINDOWS.find((option) => option.days === days)?.label ?? "";

  return (
    <div>
      <header className="flex flex-col gap-4 border-b-2 border-neutral-1000-a05 pb-3.5 pt-2 xl:flex-row xl:items-center xl:justify-between">
        <h1 className="font-hedvig text-[2rem] leading-none tracking-[-0.06em] text-neutral-primary">가입 퍼널</h1>
        <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-muted">
          <div
            aria-label="가입 기간"
            className="inline-flex overflow-hidden rounded-[7px] border border-[#ECEAE6] bg-white"
            role="group"
          >
            {SIGNUP_FUNNEL_PRESET_WEEKS.map((weeks) => {
              const active = period.type === "preset" && period.weeks === weeks;
              return (
                <button
                  aria-pressed={active}
                  className={cx(
                    "px-3 py-1.5 text-xs tabular-nums",
                    active ? "bg-[#1A1A1A] text-white" : "text-neutral-muted hover:text-neutral-primary"
                  )}
                  key={weeks}
                  onClick={() => {
                    setRangeError(null);
                    setPeriod({ type: "preset", weeks });
                  }}
                  type="button"
                >
                  최근 {weeks}주
                </button>
              );
            })}
            <button
              aria-pressed={period.type === "custom"}
              className={cx(
                "px-3 py-1.5 text-xs",
                period.type === "custom" ? "bg-[#1A1A1A] text-white" : "text-neutral-muted hover:text-neutral-primary"
              )}
              onClick={() => {
                if (period.type === "custom") return;
                const range = data?.filters ?? { from: "", to: "" };
                setPeriod({ from: range.from, to: range.to, type: "custom" });
              }}
              type="button"
            >
              직접 고르기
            </button>
          </div>
          {period.type === "preset" && data?.filters ? (
            <span className="tabular-nums text-neutral-primary">
              {shortDate(data.filters.from)} ~ {shortDate(data.filters.to)}
            </span>
          ) : null}
          {period.type === "custom" ? (
            <OpsDateRangeFilter
              activeButtonClassName="border-[#ECEAE6] bg-white text-neutral-primary"
              emptyLabel="기간 선택"
              from={period.from}
              inactiveButtonClassName="border-[#ECEAE6] bg-white text-neutral-muted hover:text-neutral-primary"
              onChange={(from, to) => {
                if (!from || !to) return;
                const length = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
                if (length > SIGNUP_FUNNEL_MAX_DAYS) {
                  setRangeError(`최대 ${SIGNUP_FUNNEL_MAX_DAYS}일까지 볼 수 있습니다.`);
                  return;
                }
                setRangeError(null);
                setPeriod({ from, to, type: "custom" });
              }}
              to={period.to}
            />
          ) : null}
          <Tooltips
            side="bottom"
            text="가입한 뒤 이 기간 안에 처음 도달한 사람만 셉니다. 분모는 기간 안의 가입자 전원이라, 가입한 지 얼마 안 된 사람이 많은 최근 주나 날은 기간이 차면서 값이 오를 수 있습니다(선그래프의 빈 점)."
          >
            <label className={HEADER_CONTROL}>
              <span>{windowLabel} 안</span>
              <ChevronDown aria-hidden className="h-3.5 w-3.5 text-neutral-muted" />
              <select
                aria-label="가입 후 기간"
                className="absolute inset-0 cursor-pointer opacity-0"
                onChange={(event) => setDays(event.target.value === "all" ? null : Number(event.target.value))}
                value={days === null ? "all" : String(days)}
              >
                {SIGNUP_FUNNEL_WINDOWS.map((option) => (
                  <option key={option.label} value={option.days ?? "all"}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </Tooltips>
          <span className="inline-flex items-center gap-1.5">
            <OpsMetricSnapshotStamp snapshots={[data?.snapshot]} />
            <button
              aria-label="지표 다시 집계"
              className="text-neutral-muted hover:text-neutral-primary disabled:opacity-50"
              disabled={!canFetch || query.isFetching}
              onClick={() => void query.refresh()}
              type="button"
            >
              <RefreshCw
                className={cx("h-3.5 w-3.5", (query.isFetching || data?.snapshot.refreshing) && "animate-spin")}
              />
            </button>
          </span>
        </div>
      </header>

      {rangeError ? <p className="mt-3 text-xs text-critical">{rangeError}</p> : null}
      {query.error instanceof Error ? <p className="mt-3 text-xs text-critical">{query.error.message}</p> : null}
      {!data && query.isLoading ? (
        <p className="mt-6 text-xs text-neutral-muted">집계 중입니다. 처음 여는 기간은 10~20초쯤 걸립니다.</p>
      ) : null}

      {data ? (
        <div className="mt-5 flex flex-col gap-8">
          {COHORTS.map((cohort) => (
            <section key={cohort.key}>
              <SectionTitle
                aside={`가입 ${cohorts[cohort.key].length.toLocaleString("ko-KR")}명`}
                detail={cohort.detail}
                title={cohort.title}
              />
              <FunnelChart days={days} rows={cohorts[cohort.key]} steps={COHORT_STEPS[cohort.key]} />
            </section>
          ))}
          {COHORTS.map((cohort) => (
            <section key={`${cohort.key}-trend`}>
              <SectionTitle
                detail={`${cohort.detail} ${
                  unit === "week" ? "가입한 주(월요일 시작, KST)별로 그 주 가입자 중" : "가입한 날(KST)별로 그날 가입자 중"
                } 각 단계에 도달한 비율입니다. 범례를 누르면 선을 숨기고, 올리면 그 선만 진하게 보입니다.`}
                title={`${cohort.title} · ${unit === "week" ? "주별" : "일별"}`}
              >
                <TrendUnitToggle onChange={setUnit} unit={unit} />
              </SectionTitle>
              <TrendChart
                days={days}
                nowMs={nowMs}
                rows={cohorts[cohort.key]}
                steps={COHORT_STEPS[cohort.key]}
                unit={unit}
              />
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}
