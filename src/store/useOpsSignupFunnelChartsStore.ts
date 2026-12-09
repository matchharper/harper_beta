import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  SIGNUP_FUNNEL_ENTRIES,
  SIGNUP_FUNNEL_MAX_DAYS,
  SIGNUP_FUNNEL_PRESET_WEEKS,
  SIGNUP_FUNNEL_WINDOWS,
  type SignupFunnelEntry,
} from "@/lib/ops/signupFunnel";

// /ops/metrics/funnel(가입 퍼널)에 만든 그래프들. 그래프마다 막대/선, 가입 전 단계 표시, 겹쳐 그린 선(기간·진입·가입 후 N일)을 저장해
// 다음에 들어와도 그대로 보인다.

export type SignupFunnelPeriod = { type: "preset"; weeks: number } | { from: string; to: string; type: "custom" };

export type SignupFunnelSeries = {
  days: number | null;
  entries: SignupFunnelEntry[];
  id: string;
  period: SignupFunnelPeriod;
};

export type SignupFunnelChartKind = "bar" | "line";

export type SignupFunnelChart = {
  id: string;
  kind: SignupFunnelChartKind;
  /** Shows 페이지 방문 and CTA 클릭 before 회원가입. */
  pre: boolean;
  series: SignupFunnelSeries[];
};

type State = {
  addChart: () => void;
  addSeries: (chartId: string) => void;
  charts: SignupFunnelChart[];
  hasHydrated: boolean;
  removeChart: (chartId: string) => void;
  removeSeries: (chartId: string, seriesId: string) => void;
  setHasHydrated: (hasHydrated: boolean) => void;
  setKind: (chartId: string, kind: SignupFunnelChartKind) => void;
  setPre: (chartId: string, pre: boolean) => void;
  updateSeries: (chartId: string, seriesId: string, patch: Partial<Omit<SignupFunnelSeries, "id">>) => void;
};

const DAY_MS = 24 * 60 * 60 * 1_000;
const ALL_ENTRIES = SIGNUP_FUNNEL_ENTRIES.map((entry) => entry.key);
const JOBS_ENTRIES = SIGNUP_FUNNEL_ENTRIES.filter((entry) => entry.jobs).map((entry) => entry.key);
const DEFAULT_PERIOD: SignupFunnelPeriod = { type: "preset", weeks: SIGNUP_FUNNEL_PRESET_WEEKS[0] };
const DEFAULT_DAYS = 7;

const newId = () => Math.random().toString(36).slice(2, 10);

function defaultCharts(): SignupFunnelChart[] {
  return [
    {
      id: newId(),
      kind: "line",
      pre: false,
      series: [
        { days: DEFAULT_DAYS, entries: JOBS_ENTRIES, id: newId(), period: DEFAULT_PERIOD },
        {
          days: DEFAULT_DAYS,
          entries: ALL_ENTRIES.filter((key) => !JOBS_ENTRIES.includes(key)),
          id: newId(),
          period: DEFAULT_PERIOD,
        },
      ],
    },
  ];
}

const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));

function normalizePeriod(value: unknown): SignupFunnelPeriod {
  const period = (value ?? {}) as Record<string, unknown>;
  if (period.type === "preset" && SIGNUP_FUNNEL_PRESET_WEEKS.includes(Number(period.weeks))) {
    return { type: "preset", weeks: Number(period.weeks) };
  }
  if (period.type === "custom") {
    const { from, to } = period;
    if (isDate(from) && isDate(to)) {
      const length = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
      if (length >= 1 && length <= SIGNUP_FUNNEL_MAX_DAYS) return { from, to, type: "custom" };
    }
  }
  return DEFAULT_PERIOD;
}

function normalizeDays(value: unknown): number | null {
  const match = SIGNUP_FUNNEL_WINDOWS.find((option) => option.days === value);
  return match ? match.days : DEFAULT_DAYS;
}

function normalizeEntries(value: unknown): SignupFunnelEntry[] {
  const list = Array.isArray(value) ? value : [];
  const picked = ALL_ENTRIES.filter((key) => list.includes(key));
  return picked.length ? picked : ALL_ENTRIES;
}

function normalizeSeries(value: unknown): SignupFunnelSeries {
  const series = (value ?? {}) as Record<string, unknown>;
  return {
    days: "days" in series ? normalizeDays(series.days) : DEFAULT_DAYS,
    entries: normalizeEntries(series.entries),
    id: typeof series.id === "string" && series.id ? series.id : newId(),
    period: normalizePeriod(series.period),
  };
}

function normalizeCharts(value: unknown): SignupFunnelChart[] {
  if (!Array.isArray(value)) return defaultCharts();
  return value.map((item) => {
    const chart = (item ?? {}) as Record<string, unknown>;
    const series = Array.isArray(chart.series) ? chart.series.map(normalizeSeries) : [];
    return {
      id: typeof chart.id === "string" && chart.id ? chart.id : newId(),
      kind: chart.kind === "bar" ? "bar" : "line",
      pre: chart.pre === true,
      series: series.length ? series : [normalizeSeries({})],
    };
  });
}

const mapChart = (
  charts: SignupFunnelChart[],
  chartId: string,
  update: (chart: SignupFunnelChart) => SignupFunnelChart
) => charts.map((chart) => (chart.id === chartId ? update(chart) : chart));

export const useOpsSignupFunnelChartsStore = create<State>()(
  persist(
    (set) => ({
      addChart: () =>
        set((state) => {
          // A new chart starts from the last chart's last line, so its period and window carry over.
          const last = state.charts.at(-1)?.series.at(-1);
          const series = last ? { ...last, id: newId() } : normalizeSeries({});
          return { charts: [...state.charts, { id: newId(), kind: "bar", pre: false, series: [series] }] };
        }),
      addSeries: (chartId) =>
        set((state) => ({
          charts: mapChart(state.charts, chartId, (chart) => {
            const last = chart.series.at(-1) ?? normalizeSeries({});
            return { ...chart, kind: "line", series: [...chart.series, { ...last, id: newId() }] };
          }),
        })),
      charts: defaultCharts(),
      hasHydrated: false,
      removeChart: (chartId) => set((state) => ({ charts: state.charts.filter((chart) => chart.id !== chartId) })),
      removeSeries: (chartId, seriesId) =>
        set((state) => ({
          charts: mapChart(state.charts, chartId, (chart) => ({
            ...chart,
            series: chart.series.length > 1 ? chart.series.filter((series) => series.id !== seriesId) : chart.series,
          })),
        })),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
      setKind: (chartId, kind) =>
        set((state) => ({ charts: mapChart(state.charts, chartId, (chart) => ({ ...chart, kind })) })),
      setPre: (chartId, pre) =>
        set((state) => ({ charts: mapChart(state.charts, chartId, (chart) => ({ ...chart, pre })) })),
      // The page checks a picked range; a stored one is checked again when it is read back.
      updateSeries: (chartId, seriesId, patch) =>
        set((state) => ({
          charts: mapChart(state.charts, chartId, (chart) => ({
            ...chart,
            series: chart.series.map((series) =>
              series.id === seriesId
                ? { ...series, ...patch, entries: patch.entries ? normalizeEntries(patch.entries) : series.entries }
                : series
            ),
          })),
        })),
    }),
    {
      merge: (persisted, current) => ({
        ...current,
        charts: normalizeCharts((persisted as Partial<State> | undefined)?.charts),
      }),
      name: "ops-signup-funnel-charts",
      onRehydrateStorage: () => (state) => state?.setHasHydrated(true),
      partialize: (state) => ({ charts: state.charts }),
      storage: createJSONStorage(() => localStorage),
      version: 1,
    }
  )
);
