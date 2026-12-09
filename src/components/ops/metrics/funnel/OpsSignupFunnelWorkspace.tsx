import { useQueries } from "@tanstack/react-query";
import { useMemo, useRef, useState, type MouseEvent } from "react";
import { ChevronDown, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { OpsDateRangeFilter } from "@/components/ops/OpsDateRangeFilter";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import { cx } from "@/components/ops/theme";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltips } from "@/components/ui/tooltip";
import { isInternalEmail } from "@/lib/internalAccess";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import { opsMetricSnapshotPollInterval, type WithOpsMetricSnapshot } from "@/lib/ops/metricSnapshots";
import {
  SIGNUP_FUNNEL_ENTRIES,
  SIGNUP_FUNNEL_MAX_DAYS,
  SIGNUP_FUNNEL_PRE_STEPS,
  SIGNUP_FUNNEL_PRESET_WEEKS,
  SIGNUP_FUNNEL_STEPS,
  SIGNUP_FUNNEL_WINDOWS,
  signupFunnelPresetRange,
  type SignupFunnelEntry,
  type SignupFunnelResponse,
  type SignupFunnelRow,
} from "@/lib/ops/signupFunnel";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";
import {
  type SignupFunnelChart,
  type SignupFunnelChartKind,
  type SignupFunnelPeriod,
  type SignupFunnelSeries,
  useOpsSignupFunnelChartsStore,
} from "@/store/useOpsSignupFunnelChartsStore";

const DAY_MS = 24 * 60 * 60 * 1_000;
const API_PATH = "/api/internal/ops/metrics/funnel";

const CONTROL =
  "relative inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-[#ECEAE6] bg-white px-2.5 py-1.5 text-xs tabular-nums text-neutral-primary hover:border-[#DAD6CF]";

/** One color per line of a chart, in the order the lines were added. */
const SERIES_COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#e87ba4", "#eda100", "#7c5cd6"];

const ENTRY_SHORT: Record<SignupFunnelEntry, string> = {
  ashley: "애슐리",
  jobsBundle: "/jobs 1:N",
  jobsSingle: "/jobs 1:1",
  landing: "랜딩",
  other: "기타",
};
const ALL_ENTRIES = SIGNUP_FUNNEL_ENTRIES.map((entry) => entry.key);
const JOBS_ENTRIES = new Set(SIGNUP_FUNNEL_ENTRIES.filter((entry) => entry.jobs).map((entry) => entry.key));

function entriesLabel(entries: SignupFunnelEntry[]) {
  if (entries.length === ALL_ENTRIES.length) return "전체 진입";
  const jobs = entries.filter((key) => JOBS_ENTRIES.has(key));
  const rest = entries.filter((key) => !JOBS_ENTRIES.has(key));
  if (jobs.length === JOBS_ENTRIES.size && !rest.length) return "/jobs 전체";
  if (!jobs.length && rest.length === ALL_ENTRIES.length - JOBS_ENTRIES.size) return "/jobs 외 전체";
  return entries.map((key) => ENTRY_SHORT[key]).join(" + ");
}

function shortDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function periodLabel(period: SignupFunnelPeriod) {
  return period.type === "preset" ? `최근 ${period.weeks}주` : `${shortDate(period.from)}~${shortDate(period.to)}`;
}

function daysLabel(days: number | null) {
  return SIGNUP_FUNNEL_WINDOWS.find((option) => option.days === days)?.label ?? "";
}

function seriesLabel(series: SignupFunnelSeries) {
  return `${entriesLabel(series.entries)} · ${periodLabel(series.period)} · ${daysLabel(series.days)}`;
}

function periodParams(period: SignupFunnelPeriod, excludedEmails: string[]) {
  const params = new URLSearchParams();
  if (period.type === "preset") params.set("weeks", String(period.weeks));
  else {
    params.set("from", period.from);
    params.set("to", period.to);
  }
  for (const value of excludedEmails) params.append("excludedEmail", value);
  return params;
}

function formatRate(value: number | null) {
  if (value === null) return "–";
  return `${(value * 100).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
}

function reached(row: SignupFunnelRow, index: number, days: number | null) {
  const hours = row.h[index];
  return hours !== null && hours !== undefined && (days === null || hours <= days * 24);
}

/**
 * x axis: optionally the visit and the start button, then the signup and each step after it; /jobs-only steps show
 * when a line of the chart includes /jobs. `index`: the step's place in SIGNUP_FUNNEL_STEPS.
 */
type Column = {
  detail: string;
  index: number | null;
  jobsOnly: boolean;
  label: string;
  number: number;
  pre: "visits" | "cta" | null;
};

const PRE_COLUMNS: Column[] = SIGNUP_FUNNEL_PRE_STEPS.map((step) => ({
  detail: step.detail,
  index: null,
  jobsOnly: false,
  label: step.label,
  number: 0,
  pre: step.key,
}));
const SIGNUP_COLUMN: Column = {
  detail: "기간 안에 가입한 사람입니다(계정 단위). 가입 전 단계가 보이면 비율의 분모는 맨 앞 단계입니다.",
  index: null,
  jobsOnly: false,
  label: "회원가입",
  number: 0,
  pre: null,
};
const STEP_COLUMNS: Column[] = SIGNUP_FUNNEL_STEPS.map((step, index) => ({
  detail: step.detail,
  index,
  jobsOnly: Boolean(step.jobsOnly),
  label: step.label,
  number: 0,
  pre: null,
}));

/**
 * A drawn line: per column, how many reached it (null: not recorded for it), and the count rates are read against
 * (its first recorded column).
 */
type Line = { base: number; color: string; counts: Array<number | null>; id: string; label: string; loading: boolean };

type Hover = { index: number; width: number; x: number };

function FunnelChart({ columns, kind, lines }: { columns: Column[]; kind: SignupFunnelChartKind; lines: Line[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const n = columns.length;
  const single = lines.length === 1;
  const rate = (line: Line, index: number) => {
    const count = line.counts[index];
    return count === null || !line.base ? null : count / line.base;
  };
  const track = (event: MouseEvent, index: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setHover({ index, width: box.width, x: event.clientX - box.left });
  };
  const active = hover ? columns[hover.index] : null;

  return (
    <div className="relative" onMouseLeave={() => setHover(null)} ref={ref}>
      <div className="flex">
        <div className="relative h-60 w-10 shrink-0">
          <div className="absolute inset-x-0 bottom-0 top-8">
            {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
              <span
                className="absolute right-2 translate-y-1/2 text-[11px] tabular-nums text-neutral-muted"
                key={tick}
                style={{ bottom: `${tick * 100}%` }}
              >
                {tick * 100}%
              </span>
            ))}
          </div>
        </div>
        <div className="relative h-60 min-w-0 flex-1">
          <div className="absolute inset-x-0 bottom-0 top-8">
            {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
              <div
                className={cx("absolute inset-x-0 h-px", tick ? "bg-[#EFEDE9]" : "bg-[#DAD6CF]")}
                key={tick}
                style={{ bottom: `${tick * 100}%` }}
              />
            ))}
            {hover ? (
              <div
                className="absolute inset-y-0 bg-[#F6F5F2]"
                style={{ left: `${(hover.index / n) * 100}%`, width: `${100 / n}%` }}
              />
            ) : null}
            {kind === "bar" ? (
              <div className="absolute inset-0 flex">
                {columns.map((column, index) => (
                  <div className="flex min-w-0 flex-1 justify-center" key={column.number}>
                    {/* Width in %, not padding: padding % is taken from the whole chart's width, not the column's. */}
                    <div className="flex h-full w-4/5 items-end gap-[2px]">
                    {lines.map((line) => {
                      const value = rate(line, index);
                      return (
                        <div className="relative h-full min-w-0 flex-1" key={line.id}>
                          {value === null ? null : (
                            <div
                              className="absolute inset-x-0 bottom-0 rounded-t-[3px]"
                              style={{
                                backgroundColor: line.color,
                                height: `${Math.max(value * 100, line.counts[index] ? 0.8 : 0)}%`,
                              }}
                            >
                              {single ? (
                                <div className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap text-center text-[11px] font-semibold leading-tight tabular-nums text-neutral-primary">
                                  {formatRate(value)}
                                  <div className="font-normal text-neutral-muted">{line.counts[index]}</div>
                                </div>
                              ) : null}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <svg
                  aria-hidden
                  className="absolute inset-0 h-full w-full overflow-visible"
                  preserveAspectRatio="none"
                  viewBox={`0 0 ${n} 100`}
                >
                  {lines.map((line) => {
                    let open = false;
                    let path = "";
                    columns.forEach((_, index) => {
                      const value = rate(line, index);
                      if (value === null) {
                        open = false;
                        return;
                      }
                      path += `${open ? "L" : "M"}${index + 0.5},${100 - value * 100}`;
                      open = true;
                    });
                    return (
                      <path
                        d={path}
                        fill="none"
                        key={line.id}
                        stroke={line.color}
                        strokeLinejoin="round"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </svg>
                {lines.map((line) =>
                  columns.map((column, index) => {
                    const value = rate(line, index);
                    if (value === null) return null;
                    return (
                      <div
                        className="absolute"
                        key={`${line.id}-${column.number}`}
                        style={{ bottom: `${value * 100}%`, left: `${((index + 0.5) / n) * 100}%` }}
                      >
                        <span
                          className={cx(
                            "block -translate-x-1/2 translate-y-1/2 rounded-full border border-white",
                            hover?.index === index ? "h-2.5 w-2.5" : "h-2 w-2"
                          )}
                          style={{ backgroundColor: line.color }}
                        />
                        {single ? (
                          <span className="absolute bottom-2.5 left-0 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold tabular-nums text-neutral-primary">
                            {formatRate(value)}
                          </span>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </>
            )}
            <div className="absolute inset-0 flex">
              {columns.map((column, index) => (
                <div className="flex-1" key={column.number} onMouseMove={(event) => track(event, index)} />
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="ml-10 flex">
        {columns.map((column) => (
          <div
            className="min-w-0 flex-1 px-0.5 pt-1.5 text-center text-[11px] leading-4 text-neutral-primary [overflow-wrap:anywhere]"
            key={column.number}
          >
            <span className="tabular-nums text-neutral-muted">{column.number}. </span>
            {column.label}
          </div>
        ))}
      </div>
      {hover && active ? (
        <div
          className="pointer-events-none absolute top-0 z-10 w-72 rounded-md bg-[#1A1A1A] px-3 py-2 text-xs leading-5 text-white shadow-lg"
          style={
            hover.x > hover.width / 2 ? { right: hover.width - hover.x + 14 } : { left: hover.x + 14 }
          }
        >
          <div className="font-semibold">
            {active.number}. {active.label}
          </div>
          {lines.map((line) => {
            const value = rate(line, hover.index);
            const count = line.counts[hover.index];
            const previous = hover.index > 0 ? line.counts[hover.index - 1] : null;
            return (
              <div className="mt-1" key={line.id}>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: line.color }} />
                  <span className="min-w-0 flex-1 truncate text-white/80">{line.label}</span>
                </div>
                <div className="pl-3.5 tabular-nums">
                  {count === null ? (
                    "해당 없음"
                  ) : (
                    <>
                      {formatRate(value)} · {count.toLocaleString("ko-KR")}/{line.base.toLocaleString("ko-KR")}명
                      {previous ? (
                        <span className="text-white/60"> · 앞 단계 대비 {formatRate(count / previous)}</span>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          <div className="mt-1.5 text-white/60">{active.detail}</div>
        </div>
      ) : null}
    </div>
  );
}

function EntryPicker({
  entries,
  onChange,
}: {
  entries: SignupFunnelEntry[];
  onChange: (entries: SignupFunnelEntry[]) => void;
}) {
  const all = entries.length === ALL_ENTRIES.length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className={CONTROL} type="button">
          {entriesLabel(entries)}
          <ChevronDown aria-hidden className="h-3.5 w-3.5 text-neutral-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-1.5">
        <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs font-semibold hover:bg-black/5">
          <input checked={all} onChange={() => onChange(all ? [ALL_ENTRIES[0]] : ALL_ENTRIES)} type="checkbox" />
          전부
        </label>
        <div className="my-1 h-px bg-black/10" />
        {SIGNUP_FUNNEL_ENTRIES.map((entry) => {
          const checked = entries.includes(entry.key);
          const last = checked && entries.length === 1;
          return (
            <label
              className={cx(
                "flex items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-black/5",
                last ? "cursor-default" : "cursor-pointer"
              )}
              key={entry.key}
            >
              <input
                checked={checked}
                className="mt-0.5"
                disabled={last}
                onChange={() =>
                  onChange(checked ? entries.filter((key) => key !== entry.key) : [...entries, entry.key])
                }
                type="checkbox"
              />
              <span>
                <span className="block">{entry.label}</span>
                <span className="block text-[11px] leading-4 text-neutral-muted">{entry.detail}</span>
              </span>
            </label>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

function PeriodPicker({
  fetchedRange,
  onChange,
  period,
}: {
  fetchedRange: { from: string; to: string } | undefined;
  onChange: (period: SignupFunnelPeriod) => void;
  period: SignupFunnelPeriod;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <label className={CONTROL}>
        {period.type === "preset" ? periodLabel(period) : "직접 고르기"}
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-neutral-muted" />
        <select
          aria-label="가입 기간"
          className="absolute inset-0 cursor-pointer opacity-0"
          onChange={(event) => {
            setError(null);
            if (event.target.value === "custom") {
              const range = fetchedRange ?? signupFunnelPresetRange(SIGNUP_FUNNEL_PRESET_WEEKS[0]);
              onChange({ from: range.from, to: range.to, type: "custom" });
            } else onChange({ type: "preset", weeks: Number(event.target.value) });
          }}
          value={period.type === "preset" ? String(period.weeks) : "custom"}
        >
          {SIGNUP_FUNNEL_PRESET_WEEKS.map((weeks) => (
            <option key={weeks} value={weeks}>
              최근 {weeks}주
            </option>
          ))}
          <option value="custom">직접 고르기</option>
        </select>
      </label>
      {period.type === "custom" ? (
        <OpsDateRangeFilter
          activeButtonClassName="border-[#ECEAE6] bg-white text-neutral-primary"
          buttonSize="compact"
          emptyLabel="기간 선택"
          from={period.from}
          inactiveButtonClassName="border-[#ECEAE6] bg-white text-neutral-muted hover:text-neutral-primary"
          onChange={(from, to) => {
            if (!from || !to) return;
            const length = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
            if (length > SIGNUP_FUNNEL_MAX_DAYS) {
              setError(`최대 ${SIGNUP_FUNNEL_MAX_DAYS}일`);
              return;
            }
            setError(null);
            onChange({ from, to, type: "custom" });
          }}
          to={period.to}
        />
      ) : period.type === "preset" && fetchedRange ? (
        <span className="text-[11px] tabular-nums text-neutral-muted">
          {shortDate(fetchedRange.from)}~{shortDate(fetchedRange.to)}
        </span>
      ) : null}
      {error ? <span className="text-[11px] text-critical">{error}</span> : null}
    </>
  );
}

function DaysPicker({ days, onChange }: { days: number | null; onChange: (days: number | null) => void }) {
  return (
    <Tooltips
      side="top"
      text="가입한 뒤 이 기간 안에 처음 도달한 사람만 셉니다. 분모는 기간 안의 가입자 전원이라, 가입한 지 얼마 안 된 사람이 많으면 값이 낮게 보일 수 있습니다."
    >
      <label className={CONTROL}>
        {daysLabel(days)} 안
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-neutral-muted" />
        <select
          aria-label="가입 후 기간"
          className="absolute inset-0 cursor-pointer opacity-0"
          onChange={(event) => onChange(event.target.value === "all" ? null : Number(event.target.value))}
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
  );
}

const KINDS: Array<{ label: string; value: SignupFunnelChartKind }> = [
  { label: "막대", value: "bar" },
  { label: "선", value: "line" },
];

function ChartCard({
  chart,
  dataByPeriod,
  errorByPeriod,
}: {
  chart: SignupFunnelChart;
  dataByPeriod: Map<string, SignupFunnelResponse | undefined>;
  errorByPeriod: Map<string, string | undefined>;
}) {
  const addSeries = useOpsSignupFunnelChartsStore((state) => state.addSeries);
  const removeChart = useOpsSignupFunnelChartsStore((state) => state.removeChart);
  const removeSeries = useOpsSignupFunnelChartsStore((state) => state.removeSeries);
  const setKind = useOpsSignupFunnelChartsStore((state) => state.setKind);
  const setPre = useOpsSignupFunnelChartsStore((state) => state.setPre);
  const updateSeries = useOpsSignupFunnelChartsStore((state) => state.updateSeries);

  const withJobs = chart.series.some((series) => series.entries.some((key) => JOBS_ENTRIES.has(key)));
  const columns = useMemo(
    () =>
      [
        ...(chart.pre ? PRE_COLUMNS : []),
        SIGNUP_COLUMN,
        ...STEP_COLUMNS.filter((column) => withJobs || !column.jobsOnly),
      ].map((column, position) => ({ ...column, number: position + 1 })),
    [chart.pre, withJobs]
  );
  const lines: Array<Line & { signups: number }> = chart.series.map((series, position) => {
    const data = dataByPeriod.get(periodKey(series.period));
    const entries = new Set(series.entries);
    const rows = (data?.rows ?? []).filter((row) => entries.has(row.e));
    const seriesHasJobs = series.entries.some((key) => JOBS_ENTRIES.has(key));
    const counts = columns.map((column) => {
      // Before the signup: the sum over the line's entry paths, when every one of them records the step.
      if (column.pre) {
        const step = column.pre;
        const values = series.entries.map((key) => data?.pre?.[key]?.[step] ?? null);
        return values.some((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      }
      if (column.index === null) return rows.length;
        if (column.jobsOnly && !seriesHasJobs) return null;
      const index = column.index;
      return rows.filter((row) => reached(row, index, series.days)).length;
    });
    return {
      base: counts.find((count) => count !== null) ?? 0,
      color: SERIES_COLORS[position % SERIES_COLORS.length],
      counts,
      id: series.id,
      label: seriesLabel(series),
      loading: !data,
      signups: rows.length,
    };
  });
  const drawn = lines.filter((line) => !line.loading);

  return (
    <section className="rounded-[10px] border border-[#ECEAE6] bg-white p-4">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {chart.series.map((series, position) => {
            const key = periodKey(series.period);
            const data = dataByPeriod.get(key);
            const error = errorByPeriod.get(key);
            const line = lines[position];
            return (
              <div className="flex flex-wrap items-center gap-2" key={series.id}>
                <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: line.color }} />
                <EntryPicker
                  entries={series.entries}
                  onChange={(entries) => updateSeries(chart.id, series.id, { entries })}
                />
                <PeriodPicker
                  fetchedRange={data?.filters}
                  onChange={(period) => updateSeries(chart.id, series.id, { period })}
                  period={series.period}
                />
                <DaysPicker days={series.days} onChange={(days) => updateSeries(chart.id, series.id, { days })} />
                <span className="text-xs tabular-nums text-neutral-muted">
                  {error ? (
                    <span className="text-critical">{error}</span>
                  ) : data ? (
                    `가입 ${line.signups.toLocaleString("ko-KR")}명`
                  ) : (
                    "집계 중…"
                  )}
                </span>
                {chart.series.length > 1 ? (
                  <button
                    aria-label="이 선 빼기"
                    className="text-neutral-muted hover:text-neutral-primary"
                    onClick={() => removeSeries(chart.id, series.id)}
                    type="button"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            );
          })}
          <div>
            <button
              className="inline-flex items-center gap-1 text-xs text-neutral-muted hover:text-neutral-primary"
              onClick={() => addSeries(chart.id)}
              type="button"
            >
              <Plus className="h-3.5 w-3.5" />
              겹쳐 그리기
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Tooltips side="top" text="회원가입 앞에 페이지 방문과 CTA 클릭을 넣습니다. 기록이 없는 진입 경로(기타, 애슐리의 CTA)가 섞인 선은 그 칸이 비고, 기록된 맨 앞 칸이 분모가 됩니다.">
            <button
              aria-pressed={chart.pre}
              className={cx(
                "rounded-[7px] border px-2.5 py-1.5 text-xs",
                chart.pre
                  ? "border-[#1A1A1A] bg-[#1A1A1A] text-white"
                  : "border-[#ECEAE6] bg-white text-neutral-muted hover:text-neutral-primary"
              )}
              onClick={() => setPre(chart.id, !chart.pre)}
              type="button"
            >
              가입 전 단계
            </button>
          </Tooltips>
          <div
            aria-label="그래프 모양"
            className="inline-flex overflow-hidden rounded-[7px] border border-[#ECEAE6] bg-white"
            role="group"
          >
            {KINDS.map((option) => {
              const active = chart.kind === option.value;
              return (
                <button
                  aria-pressed={active}
                  className={cx(
                    "px-2.5 py-1.5 text-xs",
                    active ? "bg-[#1A1A1A] text-white" : "text-neutral-muted hover:text-neutral-primary"
                  )}
                  key={option.value}
                  onClick={() => setKind(chart.id, option.value)}
                  type="button"
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <button
            aria-label="그래프 삭제"
            className="p-1 text-neutral-muted hover:text-critical"
            onClick={() => removeChart(chart.id)}
            type="button"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="mt-4">
        {drawn.length ? (
          <FunnelChart columns={columns} kind={chart.kind} lines={drawn} />
        ) : (
          <div className="flex h-60 items-center justify-center text-xs text-neutral-muted">
            집계 중입니다. 처음 여는 기간은 10~20초쯤 걸립니다.
          </div>
        )}
      </div>
    </section>
  );
}

function periodKey(period: SignupFunnelPeriod) {
  return period.type === "preset" ? `weeks:${period.weeks}` : `range:${period.from}~${period.to}`;
}

/**
 * /ops/metrics/funnel: of the people who signed up in a period, how many reached each step. Each chart draws one or
 * more lines, each with its own signup period, entry paths and "가입 후 N일" window; charts live in local storage.
 */
export default function OpsSignupFunnelWorkspace() {
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const excludedEmails = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const charts = useOpsSignupFunnelChartsStore((state) => state.charts);
  const hasHydrated = useOpsSignupFunnelChartsStore((state) => state.hasHydrated);
  const addChart = useOpsSignupFunnelChartsStore((state) => state.addChart);
  // Waits for the stored charts, so a visit never first computes the default period it is about to leave.
  const canFetch = !authLoading && hasHydrated && isInternalEmail(userEmail);

  const periods = useMemo(() => {
    const byKey = new Map<string, SignupFunnelPeriod>();
    for (const chart of charts) for (const series of chart.series) byKey.set(periodKey(series.period), series.period);
    return [...byKey.entries()];
  }, [charts]);

  const forced = useRef(new Set<string>());
  const queries = useQueries({
    queries: periods.map(([key, period]) => {
      const params = periodParams(period, excludedEmails);
      return {
        enabled: canFetch,
        gcTime: 15 * 60 * 1_000,
        queryFn: ({ signal }: { signal: AbortSignal }) => {
          const search = new URLSearchParams(params);
          if (forced.current.delete(key)) search.set("refresh", "1");
          return fetchWithInternalAuth<WithOpsMetricSnapshot<SignupFunnelResponse>>(`${API_PATH}?${search}`, {
            signal,
          });
        },
        queryKey: ["ops-signup-funnel", params.toString()],
        refetchInterval: (query: { state: { data: WithOpsMetricSnapshot<SignupFunnelResponse> | undefined } }) =>
          opsMetricSnapshotPollInterval(query.state.data),
        retry: false,
        staleTime: 2 * 60 * 1_000,
      };
    }),
  });

  const dataByPeriod = new Map<string, SignupFunnelResponse | undefined>();
  const errorByPeriod = new Map<string, string | undefined>();
  periods.forEach(([key], index) => {
    const query = queries[index];
    dataByPeriod.set(key, query?.data);
    errorByPeriod.set(key, query?.error instanceof Error ? query.error.message : undefined);
  });
  const fetching = queries.some((query) => query.isFetching);
  const refreshing = queries.some((query) => query.data?.snapshot.refreshing);
  const refresh = () => {
    periods.forEach(([key], index) => {
      forced.current.add(key);
      void queries[index]?.refetch();
    });
  };

  return (
    <div>
      <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-neutral-1000-a05 pb-3.5 pt-2">
        <h1 className="font-hedvig text-[2rem] leading-none tracking-[-0.06em] text-neutral-primary">가입 퍼널</h1>
        <span className="inline-flex items-center gap-1.5">
          <OpsMetricSnapshotStamp snapshots={queries.map((query) => query.data?.snapshot)} />
          <button
            aria-label="지표 다시 집계"
            className="text-neutral-muted hover:text-neutral-primary disabled:opacity-50"
            disabled={!canFetch || fetching}
            onClick={refresh}
            type="button"
          >
            <RefreshCw className={cx("h-3.5 w-3.5", (fetching || refreshing) && "animate-spin")} />
          </button>
        </span>
      </header>

      {hasHydrated ? (
        <div className="mt-5 flex flex-col gap-4">
          {charts.map((chart) => (
            <ChartCard chart={chart} dataByPeriod={dataByPeriod} errorByPeriod={errorByPeriod} key={chart.id} />
          ))}
          <button
            className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[#DAD6CF] py-3 text-xs text-neutral-muted hover:border-[#BDB8AF] hover:text-neutral-primary"
            onClick={addChart}
            type="button"
          >
            <Plus className="h-3.5 w-3.5" />
            그래프 추가
          </button>
        </div>
      ) : null}
    </div>
  );
}
