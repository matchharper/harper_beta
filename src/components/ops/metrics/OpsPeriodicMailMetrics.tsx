import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Info, LoaderCircle, RefreshCw } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cx } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CompactDropdown } from "@/components/ui/compact-dropdown";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OpsDateRangeFilter } from "@/components/ops/OpsDateRangeFilter";
import { Tooltips } from "@/components/ui/tooltip";
import { OpsChartTooltipBox, type OpsChartTooltipRow } from "@/components/ops/metrics/OpsChartTooltip";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import OpsPeriodicMailChoiceChart from "@/components/ops/metrics/OpsPeriodicMailChoiceChart";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import {
  PERIODIC_MAIL_PRESET_DAYS,
  PERIODIC_MAIL_REACTION_WINDOWS,
  PERIODIC_MAIL_SEND_HOUR_WINDOW,
  PERIODIC_MAIL_UNSUBSCRIBE_SINCE,
  periodicMailPresetRange,
  type PeriodicMailMetricsResponse,
  type PeriodicMailPresetDays,
  type PeriodicMailReaction,
  type PeriodicMailReactionWindow,
} from "@/lib/ops/periodicMailMetrics";
import {
  PERIODIC_UNMAILED_WINDOW_HOURS,
  type PeriodicUnmailedCandidatePerson,
  type PeriodicUnmailedCandidatesResponse,
} from "@/lib/ops/periodicUnmailedCandidates";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const SECTION_DETAIL = `Harper의 기본 정기 실행(외부 기회 탐색 예약 career_check_in)이 날마다 몇 명에게 돌았고, 그중 몇 명에게 메일이 갔고, 메일을 받은 사람이 정해진 시간 안에 무엇을 했는지 봅니다. 사용자가 직접 부탁한 예약, 하루 확인, 가입 직후 첫 추천 메시지는 세지 않습니다. 날짜는 실행이 만들어진 KST 날짜이고, 한 사람이 하루에 여러 번 돌아도 한 명입니다. 3일·1주로 묶으면 날짜별 사람 수를 더하므로, 묶음 안 여러 날 메일을 받은 사람은 날마다 셉니다. 3일은 기간 첫 날부터 3일씩, 1주는 월요일부터 묶습니다. 나라는 프로필 위치로 정합니다. 팀·테스트 계정과 위 제외어에 걸린 이메일은 뺍니다.`;

const GRID = "color-mix(in srgb, var(--color-neutral-1000) 6%, transparent)";
const TICK = { fill: "var(--color-neutral-soft)" };
const DAY_MS = 24 * 60 * 60 * 1_000;

export type Period = { days: PeriodicMailPresetDays } | { from: string; to: string };
type PeriodChoice = `${PeriodicMailPresetDays}` | "custom";

const PERIOD_OPTIONS: Array<{ label: string; value: PeriodChoice }> = [
  ...PERIODIC_MAIL_PRESET_DAYS.map((days) => ({ label: `최근 ${days / 7}주`, value: `${days}` as PeriodChoice })),
  { label: "직접 선택", value: "custom" },
];

/** 차트 한 점이 묶는 날 수. 날짜별 사람 수를 묶음마다 더한다. */
type BucketUnit = "day" | "3day" | "week";
const BUCKET_DAYS: Record<BucketUnit, number> = { "3day": 3, day: 1, week: 7 };
const BUCKET_OPTIONS: Array<{ label: string; value: BucketUnit }> = [
  { label: "하루씩", value: "day" },
  { label: "3일씩", value: "3day" },
  { label: "1주씩", value: "week" },
];

/** 날짜별로 고른 나라를 더한 값. */
type DayTotal = {
  day: string;
  started: number;
  cancelled: number;
  mailed: number;
  unmailed: number;
  unmailedSearched: number;
  reactions: Record<PeriodicMailReactionWindow, PeriodicMailReaction>;
};

/**
 * 한 묶음(하루·3일·1주)의 값. 날짜별 사람 수를 더하므로, 묶음 안 여러 날 메일을 받은 사람은 날마다 센다.
 * 반응은 고른 반응 시간이 다 지난 날만 분자·분모에 넣는다.
 */
type Point = {
  /** 묶음의 첫 날(KST). */
  day: string;
  fullLabel: string;
  label: string;
  started: number;
  cancelled: number;
  mailed: number;
  /** 실행이 돌았지만 메일을 받지 않은 사람(실행이 모두 취소된 사람 제외). */
  unmailed: number;
  /** 그중 그 실행에서 search_opportunities로 새로 검색한 사람. */
  unmailedSearched: number;
  /** 반응 시간이 다 지난 날의 메일 받은 사람과 그 반응. */
  reactionMailed: number;
  reaction: PeriodicMailReaction;
  /** 반응 시간이 다 지났고 수신 거부 기록이 있는 날의 메일 받은 사람. */
  unsubscribeMailed: number;
};

function rate(part: number, whole: number) {
  return whole > 0 ? part / whole : null;
}

function formatPercent(value: number | null) {
  return value === null ? "" : `${(value * 100).toFixed(1)}%`;
}

function formatCount(value: number) {
  return value.toLocaleString("ko-KR");
}

function axisPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function dateMs(day: string) {
  return Date.parse(`${day}T00:00:00Z`);
}

function shortDate(ms: number) {
  const date = new Date(ms);
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
}

function emptyReaction(): PeriodicMailReaction {
  return { chatted: 0, opened: 0, replied: 0, unsubscribed: 0, visited: 0 };
}

function addReaction(target: PeriodicMailReaction, source: PeriodicMailReaction) {
  target.opened += source.opened;
  target.unsubscribed += source.unsubscribed;
  target.visited += source.visited;
  target.chatted += source.chatted;
  target.replied += source.replied;
}

/** 고른 나라만 날짜별로 더한다. */
function totalByDay(data: PeriodicMailMetricsResponse, excluded: ReadonlySet<string>): DayTotal[] {
  const byDay = new Map<string, DayTotal>();
  for (const row of data.days) {
    if (excluded.has(row.country)) continue;
    let total = byDay.get(row.day);
    if (!total) {
      total = {
        cancelled: 0,
        day: row.day,
        mailed: 0,
        reactions: Object.fromEntries(
          PERIODIC_MAIL_REACTION_WINDOWS.map((reactionWindow) => [reactionWindow, emptyReaction()])
        ) as DayTotal["reactions"],
        started: 0,
        unmailed: 0,
        unmailedSearched: 0,
      };
      byDay.set(row.day, total);
    }
    total.started += row.started;
    total.cancelled += row.cancelled;
    total.mailed += row.mailed;
    total.unmailed += row.unmailed;
    total.unmailedSearched += row.unmailedSearched;
    for (const reactionWindow of PERIODIC_MAIL_REACTION_WINDOWS) addReaction(total.reactions[reactionWindow], row.reactions[reactionWindow]);
  }
  return Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day));
}

/** 그 날이 속한 묶음의 첫 날. 3일은 기간 첫 날부터 3일씩, 1주는 월요일부터 센다. */
function bucketStartMs(day: string, unit: BucketUnit, rangeFrom: string) {
  const ms = dateMs(day);
  if (unit === "day") return ms;
  if (unit === "week") return ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;
  const start = dateMs(rangeFrom);
  return start + Math.floor((ms - start) / (3 * DAY_MS)) * 3 * DAY_MS;
}

function buildPoints(
  data: PeriodicMailMetricsResponse,
  days: DayTotal[],
  unit: BucketUnit,
  reactionWindow: PeriodicMailReactionWindow
): Point[] {
  const rangeToMs = dateMs(data.filters.to);
  const buckets = new Map<number, Point & { pending: boolean }>();
  for (const day of days) {
    const startMs = bucketStartMs(day.day, unit, data.filters.from);
    let point = buckets.get(startMs);
    if (!point) {
      const endMs = Math.min(startMs + (BUCKET_DAYS[unit] - 1) * DAY_MS, rangeToMs);
      const range = endMs > startMs ? `${shortDate(startMs)}–${shortDate(endMs)}` : shortDate(startMs);
      point = {
        cancelled: 0,
        day: new Date(startMs).toISOString().slice(0, 10),
        fullLabel: range,
        label: range,
        mailed: 0,
        pending: false,
        reaction: emptyReaction(),
        reactionMailed: 0,
        started: 0,
        unmailed: 0,
        unmailedSearched: 0,
        unsubscribeMailed: 0,
      };
      buckets.set(startMs, point);
    }
    point.started += day.started;
    point.cancelled += day.cancelled;
    point.mailed += day.mailed;
    point.unmailed += day.unmailed;
    point.unmailedSearched += day.unmailedSearched;
    if (data.windowComplete[day.day]?.[reactionWindow]) {
      const reaction = day.reactions[reactionWindow];
      point.reactionMailed += day.mailed;
      point.reaction.opened += reaction.opened;
      point.reaction.visited += reaction.visited;
      point.reaction.chatted += reaction.chatted;
      point.reaction.replied += reaction.replied;
      if (day.day >= PERIODIC_MAIL_UNSUBSCRIBE_SINCE) {
        point.unsubscribeMailed += day.mailed;
        point.reaction.unsubscribed += reaction.unsubscribed;
      }
    } else if (day.mailed > 0) {
      point.pending = true;
    }
  }
  return Array.from(buckets.entries())
    .sort(([a], [b]) => a - b)
    .map(([, { pending, ...point }]) => ({
      ...point,
      fullLabel: pending ? `${point.fullLabel} · ${reactionWindow}시간이 안 지난 날은 반응에서 뺌` : point.fullLabel,
    }));
}

export function InfoHint({ label, text }: { label: string; text: string }) {
  return (
    <Tooltips side="top" text={text}>
      <MuteButton aria-label={`${label} 설명`} className="-my-1" size="sm" variant="transparent">
        <Info aria-hidden className="h-3 w-3" />
      </MuteButton>
    </Tooltips>
  );
}

function ChartBody({ children }: { children: React.ReactElement }) {
  return (
    <div className="mt-3 h-[260px] w-full">
      <ResponsiveContainer height="100%" width="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

/** Tooltip rows built from the hovered point itself, so counts sit next to the rates drawn. */
function PointTooltip({
  active,
  payload,
  rows,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: Point }>;
  rows: (point: Point) => OpsChartTooltipRow[];
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return <OpsChartTooltipBox point={{ date: point.day }} rows={rows(point)} title={point.fullLabel} />;
}

const MAILED_COLOR = "var(--color-blue-500)";
const RUN_ONLY_COLOR = "var(--color-blue-100)";
const MAIL_RATE_COLOR = "var(--color-primary)";

function SendingChart({ points }: { points: Point[] }) {
  const data = points.map((point) => ({
    ...point,
    mailRate: rate(point.mailed, point.started),
    runOnly: Math.max(0, point.started - point.mailed),
  }));
  const legend = [
    { color: MAILED_COLOR, label: "메일 받은 사람" },
    { color: RUN_ONLY_COLOR, label: "실행만 돈 사람" },
    { color: MAIL_RATE_COLOR, dashed: true, label: "메일 보낸 비율" },
  ];
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        정기 실행이 돈 사람과 메일 받은 사람
        <InfoHint
          label="정기 실행이 돈 사람과 메일 받은 사람"
          text="막대 전체가 그 기간 정기 실행이 돈 사람이고, 그 안의 진한 부분이 메일을 받은 사람입니다. 선은 메일 받은 사람 ÷ 실행이 돈 사람입니다. 마우스를 올리면 실행이 모두 취소된 사람도 보입니다."
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-primary">
        {legend.map((item) => (
          <span className="inline-flex items-center gap-1.5" key={item.label}>
            <span
              className={cx("h-2 w-2 rounded-sm", item.dashed && "h-0.5 w-3 rounded-none")}
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </div>
      <ChartBody>
        <ComposedChart data={data} margin={{ left: 0, right: 6, top: 8 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis axisLine={false} dataKey="label" fontSize={11} minTickGap={20} tick={TICK} tickLine={false} />
          <YAxis axisLine={false} fontSize={11} tick={TICK} tickFormatter={formatCount} tickLine={false} width={46} yAxisId="left" />
          <YAxis
            axisLine={false}
            domain={[0, 1]}
            fontSize={11}
            orientation="right"
            tick={TICK}
            tickFormatter={axisPercent}
            tickLine={false}
            width={40}
            yAxisId="right"
          />
          <Tooltip
            content={
              <PointTooltip
                rows={(point) => [
                  { color: RUN_ONLY_COLOR, key: "started", label: "정기 실행이 돈 사람", value: `${formatCount(point.started)}명` },
                  { color: MAILED_COLOR, key: "mailed", label: "메일 받은 사람", value: `${formatCount(point.mailed)}명` },
                  { color: MAIL_RATE_COLOR, key: "rate", label: "메일 보낸 비율", value: formatPercent(rate(point.mailed, point.started)) },
                  { color: "var(--color-neutral-600)", key: "cancelled", label: "실행이 모두 취소된 사람", value: `${formatCount(point.cancelled)}명` },
                ]}
              />
            }
          />
          <Bar dataKey="mailed" fill={MAILED_COLOR} isAnimationActive={false} maxBarSize={28} stackId="run" yAxisId="left" />
          <Bar
            dataKey="runOnly"
            fill={RUN_ONLY_COLOR}
            isAnimationActive={false}
            maxBarSize={28}
            radius={[2, 2, 0, 0]}
            stackId="run"
            yAxisId="left"
          />
          <Line dataKey="mailRate" dot={false} isAnimationActive={false} stroke={MAIL_RATE_COLOR} strokeWidth={2} yAxisId="right" />
        </ComposedChart>
      </ChartBody>
    </section>
  );
}

const SEARCHED_COLOR = "var(--color-green-600)";
const NOT_SEARCHED_COLOR = "var(--color-green-100)";

/** 막대 위 사람 수는 막대가 이보다 많으면 겹쳐서 숨긴다(사람 수는 마우스를 올리면 보인다). */
const UNMAILED_LABEL_MAX_POINTS = 40;

/** 메일을 받지 않은 사람을 100%로 놓고, 아래는 새로 검색한 비율, 위는 검색하지 않은 비율. 막대 위 숫자가 그 사람 수다. */
function UnmailedSearchChart({ points }: { points: Point[] }) {
  const data = points.map((point) => ({
    ...point,
    notSearchedRate: rate(point.unmailed - point.unmailedSearched, point.unmailed),
    searchedRate: rate(point.unmailedSearched, point.unmailed),
  }));
  const legend = [
    { color: SEARCHED_COLOR, label: "새로 검색함" },
    { color: NOT_SEARCHED_COLOR, label: "검색하지 않음" },
  ];
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        메일 받지 않은 사람 중 새로 검색한 비율
        <InfoHint
          label="메일 받지 않은 사람 중 새로 검색한 비율"
          text={`막대 하나가 그 기간 정기 실행이 돌았지만 메일을 받지 않은 사람 전체(100%)이고, 막대 위 숫자가 그 사람 수입니다. 막대가 ${UNMAILED_LABEL_MAX_POINTS}개를 넘으면 숫자가 겹쳐 숨기므로 마우스를 올려 봅니다. 실행이 모두 취소된 사람은 뺍니다. 아래 진한 부분은 그 실행에서 Harper가 search_opportunities로 새로 검색한 사람, 위 연한 부분은 검색하지 않은 사람입니다. 도구 로그에 실행 ID가 없어서, 같은 사람의 search_opportunities 로그가 실행 시작~끝 사이에 있으면 검색한 것으로 셉니다.`}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-primary">
        {legend.map((item) => (
          <span className="inline-flex items-center gap-1.5" key={item.label}>
            <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
      <ChartBody>
        <ComposedChart data={data} margin={{ left: 0, right: 6, top: 20 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis axisLine={false} dataKey="label" fontSize={11} minTickGap={20} tick={TICK} tickLine={false} />
          <YAxis axisLine={false} domain={[0, 1]} fontSize={11} tick={TICK} tickFormatter={axisPercent} tickLine={false} width={46} />
          <Tooltip
            content={
              <PointTooltip
                rows={(point) => [
                  { color: "var(--color-neutral-600)", key: "unmailed", label: "메일 받지 않은 사람", value: `${formatCount(point.unmailed)}명` },
                  {
                    color: NOT_SEARCHED_COLOR,
                    key: "notSearched",
                    label: "검색하지 않음",
                    value: `${formatCount(point.unmailed - point.unmailedSearched)}명 · ${formatPercent(rate(point.unmailed - point.unmailedSearched, point.unmailed))}`,
                  },
                  {
                    color: SEARCHED_COLOR,
                    key: "searched",
                    label: "새로 검색함",
                    value: `${formatCount(point.unmailedSearched)}명 · ${formatPercent(rate(point.unmailedSearched, point.unmailed))}`,
                  },
                ]}
              />
            }
          />
          <Bar dataKey="searchedRate" fill={SEARCHED_COLOR} isAnimationActive={false} maxBarSize={28} stackId="unmailed" />
          <Bar
            dataKey="notSearchedRate"
            fill={NOT_SEARCHED_COLOR}
            isAnimationActive={false}
            maxBarSize={28}
            radius={[2, 2, 0, 0]}
            stackId="unmailed"
          >
            {data.length <= UNMAILED_LABEL_MAX_POINTS && (
              <LabelList
                dataKey="unmailed"
                fill="var(--color-neutral-soft)"
                fontSize={10}
                formatter={(value: unknown) => (Number(value) > 0 ? formatCount(Number(value)) : "")}
                position="top"
              />
            )}
          </Bar>
        </ComposedChart>
      </ChartBody>
    </section>
  );
}

function RecentChip() {
  return (
    <span className="ml-1 rounded bg-neutral-1000-a05 px-1.5 py-0.5 text-[11px] font-normal text-neutral-soft">
      최근 {PERIODIC_UNMAILED_WINDOW_HOURS / 24}일
    </span>
  );
}

/** 최고 fit 구간. */
const TOP_FIT_BUCKETS: Array<{ label: string; min: number; max: number }> = [
  { label: "50 미만", max: 50, min: -Infinity },
  { label: "50~60", max: 60, min: 50 },
  { label: "60~70", max: 70, min: 60 },
  { label: "70~80", max: 80, min: 70 },
  { label: "80~90", max: 90, min: 80 },
  { label: "90 이상", max: Infinity, min: 90 },
];

const TOP_FIT_DETAIL = `최근 ${PERIODIC_UNMAILED_WINDOW_HOURS}시간 동안 끝까지 돌았지만 메일을 보내지 않은 기본 정기 실행을 한 사람에 가장 최근 것 하나씩 봅니다. 기간·묶음 선택과 상관없이 지금부터 거꾸로 ${PERIODIC_UNMAILED_WINDOW_HOURS}시간이고, 국가 선택은 따릅니다. 정기 실행은 시작할 때 '아직 추천하지 않은 후보' 중 순위가 높은 것을 입력으로 받습니다. 그 후보들에 Harper가 본 fit(0~100) 가운데 가장 높은 값으로 사람을 나누고, 그중 그 실행에서 search_opportunities로 새로 검색한 사람을 셉니다. 정기 실행이 받은 후보를 실행 기록에 남기기 전의 실행은 실행 시작 시각 기준으로 평가·추천 기록에서 같은 목록을 다시 만듭니다. 이때 마감 여부와 차단 회사는 지금 값으로 봅니다.`;

function TopFitTable({ people }: { people: PeriodicUnmailedCandidatePerson[] }) {
  const scored = people.filter((person) => person.topFit !== null);
  const rows = TOP_FIT_BUCKETS.map((bucket) => {
    const inBucket = scored.filter((person) => person.topFit! >= bucket.min && person.topFit! < bucket.max);
    return { ...bucket, people: inBucket.length, searched: inBucket.filter((person) => person.searched).length };
  });
  const legacy = people.filter((person) => !person.matched).length;
  const empty = people.filter((person) => person.matched && person.topFit === null).length;
  const left = [
    legacy ? `검색 조건 없이 옛 적합도 기록을 받은 ${formatCount(legacy)}명` : "",
    empty ? `후보가 없거나 fit이 없던 ${formatCount(empty)}명` : "",
  ].filter(Boolean);
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        기본 후보의 최고 fit
        <RecentChip />
        <InfoHint label="기본 후보의 최고 fit" text={TOP_FIT_DETAIL} />
      </div>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-neutral-1000-a10 text-left text-xs text-neutral-muted">
            <th className="py-2 pr-3 font-medium">최고 fit</th>
            <th className="py-2 pr-3 font-medium">사람</th>
            <th className="py-2 pr-3 font-medium">그중 새로 검색</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-b border-neutral-1000-a05 text-neutral-primary" key={row.label}>
              <td className="py-1.5 pr-3">{row.label}</td>
              <td className="py-1.5 pr-3">{formatCount(row.people)}</td>
              <td className="py-1.5 pr-3">
                {formatCount(row.searched)}명{row.people ? ` (${formatPercent(rate(row.searched, row.people))})` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {left.length ? <p className="mt-2 text-[11px] text-neutral-muted">{left.join(", ")}은 표에서 뺐습니다.</p> : null}
    </section>
  );
}

function RecentCandidates({ excludedCountries }: { excludedCountries: ReadonlySet<string> }) {
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams();
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicUnmailedCandidatesResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-unmailed-candidates",
    queryKey: ["ops-periodic-unmailed-candidates", ...exclusionTerms],
  });
  const data = query.data;
  // 한 번에 다 다시 만들지 못했으면, 저장된 몫을 보여 준 채 이어서 만들게 한다.
  const pending = data?.rebuildPending ?? 0;
  const busy = query.isFetching || Boolean(data?.snapshot.refreshing);
  const computedAt = data?.snapshot.computedAt;
  const failed = Boolean(data?.snapshot.refreshError);
  const refreshRef = useRef(query.refresh);
  useEffect(() => {
    refreshRef.current = query.refresh;
  });
  // 저장된 집계 하나에 한 번만 이어서 만들게 한다.
  const continuedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (pending === 0 || busy || failed || continuedFor.current === computedAt) return;
    continuedFor.current = computedAt;
    void refreshRef.current();
  }, [pending, busy, failed, computedAt]);
  const people = useMemo(
    () => (data?.people ?? []).filter((person) => !excludedCountries.has(person.country)),
    [data, excludedCountries]
  );

  if (!data) {
    return (
      <div className="flex min-h-[260px] items-center justify-center gap-2 border-t border-neutral-1000-a05 py-5 text-sm text-neutral-soft lg:col-span-1">
        {query.error instanceof Error ? (
          <span className="text-critical">{query.error.message}</span>
        ) : (
          <>
            <LoaderCircle className="h-4 w-4 animate-spin" />
            최근 3일 기본 후보를 계산하는 중입니다. 처음에는 몇 분 걸립니다.
          </>
        )}
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <TopFitTable people={people} />
      {pending > 0 ? (
        <p className="-mt-3 flex items-center gap-1.5 pb-4 text-[11px] text-neutral-muted">
          <LoaderCircle className="h-3 w-3 animate-spin" />
          {formatCount(pending)}명은 아직 다시 만드는 중이라 빠져 있습니다.
        </p>
      ) : null}
    </div>
  );
}

/** "메일을 받지 않은 사람" 토글: 기간 안 새로 검색한 비율과, 최근 3일 그 사람들이 받은 기본 후보. */
function UnmailedSection({ excludedCountries, points }: { excludedCountries: ReadonlySet<string>; points: Point[] }) {
  const [open, setOpen] = useState(false);
  const unmailed = points.reduce((sum, point) => sum + point.unmailed, 0);
  const searched = points.reduce((sum, point) => sum + point.unmailedSearched, 0);
  return (
    <div className="lg:col-span-2">
      <button
        aria-expanded={open}
        className="group flex w-full items-center gap-2 border-t border-neutral-1000-a05 py-4 text-left"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <ChevronDown
          aria-hidden
          className={cx("h-4 w-4 shrink-0 text-neutral-muted transition-transform", !open && "-rotate-90")}
        />
        <span className="text-sm font-medium text-neutral-primary">메일을 받지 않은 사람</span>
        <span className="text-xs text-neutral-soft">
          {formatCount(unmailed)}명 · 그중 새로 검색 {formatPercent(rate(searched, unmailed)) || "–"}
        </span>
        <span className="ml-auto text-xs text-neutral-muted group-hover:text-neutral-soft">{open ? "접기" : "펼치기"}</span>
      </button>
      {open ? (
        <div className="grid pb-2 lg:grid-cols-2 lg:gap-x-8">
          <UnmailedSearchChart points={points} />
          <RecentCandidates excludedCountries={excludedCountries} />
        </div>
      ) : null}
    </div>
  );
}

type ReactionKey = keyof PeriodicMailReaction;

const REACTIONS: Array<{ color: string; detail: string; key: ReactionKey; label: string }> = [
  {
    color: "var(--color-blue-500)",
    detail: "Resend가 열람을 기록한 사람(Apple 메일은 받기만 해도 열람으로 잡혀 실제보다 높습니다)",
    key: "opened",
    label: "열람",
  },
  { color: "var(--color-primary)", detail: "로그인했거나 Career 웹 화면에서 무언가 한 사람", key: "visited", label: "Harper 방문" },
  { color: "var(--color-green-600)", detail: "Harper 채팅에 메시지를 보낸 사람(채팅 버튼 포함)", key: "chatted", label: "채팅 보냄" },
  { color: "var(--color-yellow-600)", detail: "Harper 메일에 답장한 사람", key: "replied", label: "메일 답장" },
  {
    color: "var(--color-red-300)",
    detail: `Career 메일 수신을 끈 사람. 값이 작아 오른쪽 축을 따로 씁니다. 기록이 시작된 ${PERIODIC_MAIL_UNSUBSCRIBE_SINCE} 전은 비웁니다`,
    key: "unsubscribed",
    label: "수신 거부한 사람",
  },
];

function reactionRate(point: Point, key: ReactionKey) {
  return key === "unsubscribed"
    ? rate(point.reaction.unsubscribed, point.unsubscribeMailed)
    : rate(point.reaction[key], point.reactionMailed);
}

function ReactionsChart({
  onReactionWindowChange,
  points,
  reactionWindow,
}: {
  onReactionWindowChange: (reactionWindow: PeriodicMailReactionWindow) => void;
  points: Point[];
  reactionWindow: PeriodicMailReactionWindow;
}) {
  const [shown, setShown] = useState<ReadonlySet<ReactionKey>>(() => new Set(REACTIONS.map((item) => item.key)));
  const visible = REACTIONS.filter((item) => shown.has(item.key));
  const showUnsubscribed = shown.has("unsubscribed");
  const showLeftAxis = visible.some((item) => item.key !== "unsubscribed");
  const data = points.map((point) => ({
    ...point,
    ...Object.fromEntries(visible.map((item) => [`${item.key}Rate`, reactionRate(point, item.key)])),
  }));
  const toggle = (key: ReactionKey) =>
    setShown((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const detail = `분모는 그 기간 정기 실행 메일을 받은 사람이고, 각 선은 그중 메일이 나간 뒤 ${reactionWindow}시간 안에 그 일을 한 사람의 비율입니다. 한 사람이 여러 일을 하면 각 선에 모두 셉니다. 채팅은 Harper 화면에서 하므로 'Harper 방문'에도 들어갑니다. 아래 항목을 눌러 켜고 끕니다.\n${REACTIONS.map((item) => `· ${item.label}: ${item.detail}`).join("\n")}\n${reactionWindow}시간이 다 지나지 않은 최근 날은 반응에서 뺍니다.`;
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5 lg:col-span-2">
      <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-neutral-primary">
        <span>메일 받은 사람이</span>
        <CompactDropdown
          ariaLabel="반응을 세는 시간"
          className="h-7 w-[84px]"
          onValueChange={onReactionWindowChange}
          options={PERIODIC_MAIL_REACTION_WINDOWS.map((value) => ({ label: `${value}시간`, value }))}
          value={reactionWindow}
        />
        <span>안에 한 일 (분모: 메일 받은 사람)</span>
        <InfoHint label="메일 받은 사람이 한 일" text={detail} />
      </div>
      <ChartBody>
        <ComposedChart data={data} margin={{ left: 0, right: 6, top: 8 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis axisLine={false} dataKey="label" fontSize={11} minTickGap={20} tick={TICK} tickLine={false} />
          <YAxis
            axisLine={false}
            domain={[0, "auto"]}
            fontSize={11}
            hide={!showLeftAxis}
            tick={TICK}
            tickFormatter={axisPercent}
            tickLine={false}
            width={46}
            yAxisId="left"
          />
          <YAxis
            axisLine={false}
            domain={[0, "auto"]}
            fontSize={11}
            hide={!showUnsubscribed}
            orientation="right"
            tick={TICK}
            tickFormatter={(value: number) => `${(value * 100).toFixed(1)}%`}
            tickLine={false}
            width={44}
            yAxisId="right"
          />
          <Tooltip
            content={
              <PointTooltip
                rows={(point) => [
                  {
                    color: "var(--color-neutral-1000-a10)",
                    key: "mailed",
                    label: `메일 받은 사람(${reactionWindow}시간 지난 날)`,
                    value: `${formatCount(point.reactionMailed)}명`,
                  },
                  ...visible.map((item) => ({
                    color: item.color,
                    key: item.key,
                    label: item.label,
                    value: `${formatCount(point.reaction[item.key])}명 · ${formatPercent(reactionRate(point, item.key))}`,
                  })),
                ]}
              />
            }
          />
          {visible.map((item) => (
            <Line
              dataKey={`${item.key}Rate`}
              dot={false}
              isAnimationActive={false}
              key={item.key}
              stroke={item.color}
              strokeWidth={1.75}
              yAxisId={item.key === "unsubscribed" ? "right" : "left"}
            />
          ))}
        </ComposedChart>
      </ChartBody>
      <div aria-label="그래프에 보일 항목" className="mt-3 flex flex-wrap gap-1.5" role="group">
        {REACTIONS.map((item) => {
          const on = shown.has(item.key);
          return (
            <button
              aria-pressed={on}
              className={cx(
                "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
                on
                  ? "border-neutral-1000-a10 bg-bg-weak text-neutral-primary"
                  : "border-dashed border-neutral-1000-a10 text-neutral-muted hover:text-neutral-primary"
              )}
              key={item.key}
              onClick={() => toggle(item.key)}
              type="button"
            >
              <span
                className={cx(
                  "size-2 shrink-0 rounded-full",
                  !on && "opacity-30"
                )}
                style={{ backgroundColor: item.color }}
              />
              {item.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const SEND_HOUR_DETAIL = `행동한 시각이 아니라 메일이 나간 시각을 받는 사람의 시간대로 바꿔 1시간 단위로 묶었습니다(한국 시간으로 통일하지 않습니다). 분모는 그 시각에 나간 메일 수이고, 한 사람이 기간 중 여러 번 받으면 메일마다 셉니다. 각 비율은 메일이 나간 뒤 ${PERIODIC_MAIL_SEND_HOUR_WINDOW}시간 안의 반응입니다. 칸마다 중앙값을 흰색으로 두고, 그보다 높을수록 진한 초록, 낮을수록 진한 빨강입니다.
· 열람: Resend가 열람을 기록한 메일(Apple 메일은 받기만 해도 열람으로 잡혀 실제보다 높습니다)
· 답장: Harper 메일에 답장한 메일
· 돌아옴: Harper 방문 또는 메일 답장이 있었던 메일
시간대는 접속할 때 저장한 브라우저 시간대가 먼저이고, 없으면 프로필 위치(나라·도시)로 추정합니다. 위치가 없거나 미국처럼 시간대가 여럿인 나라에서 도시를 모르면 표에서 뺍니다. ${PERIODIC_MAIL_SEND_HOUR_WINDOW}시간이 다 지나지 않은 메일도 뺍니다.`;

type HourRow = { hour: number; mailed: number; opened: number; replied: number; returned: number };
type HourMetric = "opened" | "replied" | "returned";
const HOUR_METRICS: Array<{ key: HourMetric; label: string }> = [
  { key: "opened", label: "열람" },
  { key: "replied", label: "답장" },
  { key: "returned", label: "돌아옴" },
];
/** 가장 높은·낮은 칸의 배경 진하기(%). 가운데(중앙값)는 흰색이다. */
const MAX_STRENGTH = 40;

/**
 * 칸마다 중앙값을 흰색으로 두고, 높을수록 진한 초록·낮을수록 진한 빨강으로 칠한다.
 * 진하기는 중앙값에서 최댓값(또는 최솟값)까지 거리에 비례한다. 넘긴 시각만 칠한다.
 */
function gradientColors(rated: Array<{ hour: number; value: number }>) {
  const colors = new Map<number, string>();
  if (rated.length === 0) return colors;
  const sorted = rated.map((row) => row.value).sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median =
    sorted.length % 2 === 1 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  for (const row of rated) {
    const above = row.value >= median;
    const span = above ? max - median : median - min;
    const strength = span > 0 ? (Math.abs(row.value - median) / span) * MAX_STRENGTH : 0;
    const color = above ? "var(--color-green-600)" : "var(--color-red-500)";
    colors.set(row.hour, `color-mix(in srgb, ${color} ${strength.toFixed(1)}%, var(--color-neutral-00))`);
  }
  return colors;
}

function SendHourTable({ data, excluded }: { data: PeriodicMailMetricsResponse; excluded: ReadonlySet<string> }) {
  const rows: HourRow[] = Array.from({ length: 24 }, (_, hour) => ({ hour, mailed: 0, opened: 0, replied: 0, returned: 0 }));
  for (const row of data.sendHours) {
    if (excluded.has(row.country)) continue;
    const target = rows[row.hour];
    target.mailed += row.mailed;
    target.opened += row.opened;
    target.replied += row.replied;
    target.returned += row.returned;
  }
  const zones = { browser: 0, location: 0, unknown: 0 };
  for (const zone of data.sendHourZones) {
    if (excluded.has(zone.country)) continue;
    zones.browser += zone.browser;
    zones.location += zone.location;
    zones.unknown += zone.unknown;
  }
  // 메일이 없는 시각은 칠하지 않는다.
  const colors = Object.fromEntries(
    HOUR_METRICS.map((metric) => [
      metric.key,
      gradientColors(
        rows.filter((row) => row.mailed > 0).map((row) => ({ hour: row.hour, value: row[metric.key] / row.mailed }))
      ),
    ])
  ) as Record<HourMetric, Map<number, string>>;
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        메일 받은 시각별 {PERIODIC_MAIL_SEND_HOUR_WINDOW}시간 안 반응
        <InfoHint label="메일 받은 시각별 반응" text={SEND_HOUR_DETAIL} />
      </div>
      <div className="mt-1 text-xs tabular-nums text-neutral-muted">
        메일 {formatCount(zones.browser + zones.location)}통 · 시간대 출처: 브라우저 {formatCount(zones.browser)}통, 프로필 위치{" "}
        {formatCount(zones.location)}통 · 시간대 모름으로 뺀 메일 {formatCount(zones.unknown)}통
      </div>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-neutral-1000-a10 text-left text-xs text-neutral-muted">
            <th className="py-2 pr-3 font-medium">받은 시각</th>
            <th className="py-2 pr-3 text-right font-medium">메일</th>
            {HOUR_METRICS.map((metric) => (
              <th className="px-2 py-2 text-right font-medium" key={metric.key}>
                {metric.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-b border-neutral-1000-a05 text-neutral-primary" key={row.hour}>
              <td className="py-1.5 pr-3">
                {row.hour}시 ~ {(row.hour + 1) % 24}시
              </td>
              <td className="py-1.5 pr-3 text-right">{formatCount(row.mailed)}</td>
              {HOUR_METRICS.map((metric) => (
                <td
                  className="px-2 py-1.5 text-right"
                  key={metric.key}
                  style={{ backgroundColor: colors[metric.key].get(row.hour) }}
                >
                  {formatPercent(rate(row[metric.key], row.mailed)) || "-"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const ACTION_HOUR_DETAIL = `왼쪽 표와 같은 메일에서, 받는 사람이 그 행동을 처음 한 시각을 받는 사람의 시간대로 바꿔 1시간 단위로 묶었습니다. 메일마다 메일이 나간 뒤 ${PERIODIC_MAIL_SEND_HOUR_WINDOW}시간 안의 첫 열람·첫 답장·첫 돌아옴(방문 또는 답장)만 셉니다. 칸의 비율은 그 열의 전체 메일 중 그 시각에 처음 행동한 몫이라, 열마다 더하면 100%입니다. 색은 왼쪽 표와 같이 중앙값이 흰색이고, 높을수록 초록·낮을수록 빨강입니다.`;

function ActionHourTable({ data, excluded }: { data: PeriodicMailMetricsResponse; excluded: ReadonlySet<string> }) {
  const rows = Array.from({ length: 24 }, (_, hour) => ({ hour, opened: 0, replied: 0, returned: 0 }));
  for (const row of data.actionHours) {
    if (excluded.has(row.country)) continue;
    const target = rows[row.hour];
    target.opened += row.opened;
    target.replied += row.replied;
    target.returned += row.returned;
  }
  const totals = Object.fromEntries(
    HOUR_METRICS.map((metric) => [metric.key, rows.reduce((sum, row) => sum + row[metric.key], 0)])
  ) as Record<HourMetric, number>;
  const colors = Object.fromEntries(
    HOUR_METRICS.map((metric) => [
      metric.key,
      totals[metric.key] > 0
        ? gradientColors(rows.map((row) => ({ hour: row.hour, value: row[metric.key] / totals[metric.key] })))
        : new Map<number, string>(),
    ])
  ) as Record<HourMetric, Map<number, string>>;
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        행동한 시각별 (메일 받고 {PERIODIC_MAIL_SEND_HOUR_WINDOW}시간 안 첫 행동)
        <InfoHint label="행동한 시각별" text={ACTION_HOUR_DETAIL} />
      </div>
      <div className="mt-1 text-xs tabular-nums text-neutral-muted">
        {HOUR_METRICS.map((metric) => `${metric.label} ${formatCount(totals[metric.key])}통`).join(" · ")}
      </div>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-neutral-1000-a10 text-left text-xs text-neutral-muted">
            <th className="py-2 pr-3 font-medium">행동한 시각</th>
            {HOUR_METRICS.map((metric) => (
              <th className="px-2 py-2 text-right font-medium" key={metric.key}>
                {metric.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-b border-neutral-1000-a05 text-neutral-primary" key={row.hour}>
              <td className="py-1.5 pr-3">
                {row.hour}시 ~ {(row.hour + 1) % 24}시
              </td>
              {HOUR_METRICS.map((metric) => (
                <td
                  className="px-2 py-1.5 text-right"
                  key={metric.key}
                  style={{ backgroundColor: colors[metric.key].get(row.hour) }}
                >
                  <span>{formatPercent(rate(row[metric.key], totals[metric.key])) || "-"}</span>
                  <span className="ml-1.5 text-xs text-neutral-muted">{formatCount(row[metric.key])}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const AFTER_SIGNUP_DETAIL = `위 기간에 가입한 사람만 봅니다. 가로축은 가입 뒤 N일째(24시간 단위, 0은 가입 뒤 첫 24시간)이고, 그날 만들어진 정기 실행 중 취소되지 않은 실행 수와 그중 메일을 보낸 실행 수를 한 막대에 겹쳐 그립니다. 선(오른쪽 축)은 그날 정기 실행 주기가 바뀐 사람 수입니다. Harper가 스스로 바꾼 것과 사람의 메시지를 받고 바꾼 것을 함께 세고, 팀이 일괄로 바꾼 것은 뺍니다. 변경 기록에 바꾸기 전 값이 없어서, 직전 변경이나 직전 실행의 주기와 비교해 값이 달라진 것만 셉니다. 실행은 기간이 끝난 뒤 지금까지 만들어진 것도 셉니다. 늦게 가입한 사람은 아직 뒤쪽 날에 이르지 않았으므로, 마우스를 올리면 그날에 이른 가입자 수도 보입니다. 국가 선택을 따릅니다.`;

type AfterSignupPoint = {
  changed: number;
  changedRequested: number;
  day: number;
  label: string;
  mailed: number;
  ran: number;
  reached: number;
};

const CADENCE_CHANGE_COLOR = "var(--color-orange-700)";

function AfterSignupTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: AfterSignupPoint }> }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <OpsChartTooltipBox
      point={{}}
      rows={[
        { color: RUN_ONLY_COLOR, key: "ran", label: "정기 실행", value: `${formatCount(point.ran)}건` },
        {
          color: MAILED_COLOR,
          key: "mailed",
          label: "메일 발송",
          value: `${formatCount(point.mailed)}통${point.ran ? ` (${formatPercent(rate(point.mailed, point.ran))})` : ""}`,
        },
        {
          color: CADENCE_CHANGE_COLOR,
          key: "changed",
          label: "주기가 바뀐 사람",
          value: `${formatCount(point.changed)}명${point.changed ? ` (요청 ${formatCount(point.changedRequested)}명)` : ""}`,
        },
        { color: "var(--color-neutral-600)", key: "reached", label: "이 날에 이른 가입자", value: `${formatCount(point.reached)}명` },
      ]}
      title={`가입 뒤 ${point.day}일째`}
    />
  );
}

function AfterSignupChart({
  data,
  excludedCountries,
}: {
  data: PeriodicMailMetricsResponse;
  excludedCountries: ReadonlySet<string>;
}) {
  const { points, signups } = useMemo(() => {
    const empty = () => ({ changed: 0, changedRequested: 0, mailed: 0, ran: 0, signups: 0 });
    const byDay = new Map<number, ReturnType<typeof empty>>();
    for (const row of data.afterSignup) {
      if (excludedCountries.has(row.country) || row.day < 0) continue;
      const total = byDay.get(row.day) ?? empty();
      total.changed += row.changed;
      total.changedRequested += row.changedRequested;
      total.ran += row.ran;
      total.mailed += row.mailed;
      total.signups += row.signups;
      byDay.set(row.day, total);
    }
    const lastDay = Math.max(-1, ...byDay.keys());
    const rows: AfterSignupPoint[] = [];
    let reached = 0;
    for (let day = lastDay; day >= 0; day -= 1) {
      const total = byDay.get(day) ?? empty();
      reached += total.signups;
      rows.push({
        changed: total.changed,
        changedRequested: total.changedRequested,
        day,
        label: `${day}`,
        mailed: total.mailed,
        ran: total.ran,
        reached,
      });
    }
    return { points: rows.reverse(), signups: reached };
  }, [data, excludedCountries]);
  const legend = [
    { color: RUN_ONLY_COLOR, label: "정기 실행" },
    { color: MAILED_COLOR, label: "메일 발송" },
    { color: CADENCE_CHANGE_COLOR, line: true, label: "주기가 바뀐 사람(오른쪽 축)" },
  ];
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5 lg:col-span-2">
      <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-neutral-primary">
        <span className="flex items-center gap-0.5">
          가입 뒤 N일째 정기 실행과 메일 발송
          <InfoHint label="가입 뒤 N일째 정기 실행과 메일 발송" text={AFTER_SIGNUP_DETAIL} />
        </span>
        <span className="text-xs font-normal text-neutral-muted">기간 안 가입 {formatCount(signups)}명</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-primary">
        {legend.map((item) => (
          <span className="inline-flex items-center gap-1.5" key={item.label}>
            <span
              className={cx("h-2 w-2 rounded-sm", "line" in item && item.line && "h-0.5 w-3 rounded-none")}
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </div>
      <ChartBody>
        <ComposedChart data={points} margin={{ bottom: 12, left: 0, right: 6, top: 8 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            axisLine={false}
            dataKey="label"
            fontSize={11}
            label={{ fill: "var(--color-neutral-soft)", fontSize: 11, offset: -4, position: "insideBottom", value: "가입 뒤 일수" }}
            minTickGap={12}
            tick={TICK}
            tickLine={false}
            xAxisId="ran"
          />
          {/* 메일 막대를 실행 막대와 같은 자리에 겹치려고 같은 축을 하나 더 둔다. */}
          <XAxis dataKey="label" hide xAxisId="mailed" />
          <YAxis
            allowDecimals={false}
            axisLine={false}
            fontSize={11}
            tick={TICK}
            tickFormatter={formatCount}
            tickLine={false}
            width={46}
            yAxisId="left"
          />
          <YAxis
            allowDecimals={false}
            axisLine={false}
            fontSize={11}
            orientation="right"
            tick={TICK}
            tickFormatter={formatCount}
            tickLine={false}
            width={40}
            yAxisId="right"
          />
          <Tooltip content={<AfterSignupTooltip />} cursor={{ fill: GRID }} />
          <Bar dataKey="ran" fill={RUN_ONLY_COLOR} isAnimationActive={false} maxBarSize={28} radius={[2, 2, 0, 0]} xAxisId="ran" yAxisId="left" />
          <Bar dataKey="mailed" fill={MAILED_COLOR} isAnimationActive={false} maxBarSize={28} radius={[2, 2, 0, 0]} xAxisId="mailed" yAxisId="left" />
          <Line
            dataKey="changed"
            dot={false}
            isAnimationActive={false}
            stroke={CADENCE_CHANGE_COLOR}
            strokeWidth={2}
            xAxisId="ran"
            yAxisId="right"
          />
        </ComposedChart>
      </ChartBody>
    </section>
  );
}

/** Charts and the hour tables for one loaded result. */
export function OpsPeriodicMailMetricsView({
  data,
  excludedCountries,
  unit,
}: {
  data: PeriodicMailMetricsResponse;
  excludedCountries: ReadonlySet<string>;
  unit: BucketUnit;
}) {
  const [reactionWindow, setReactionWindow] = useState<PeriodicMailReactionWindow>("24");
  const days = useMemo(() => totalByDay(data, excludedCountries), [data, excludedCountries]);
  const points = useMemo(() => buildPoints(data, days, unit, reactionWindow), [data, days, unit, reactionWindow]);
  return (
    <>
      <div className="grid lg:grid-cols-2 lg:gap-x-8">
        <SendingChart points={points} />
        <OpsPeriodicMailChoiceChart buckets={points} from={data.filters.from} to={data.filters.to} />
        <UnmailedSection excludedCountries={excludedCountries} points={points} />
        <ReactionsChart onReactionWindowChange={setReactionWindow} points={points} reactionWindow={reactionWindow} />
        <AfterSignupChart data={data} excludedCountries={excludedCountries} />
      </div>
      <div className="pb-8">
        <div className="grid max-w-[1160px] gap-x-10 lg:grid-cols-2">
          <SendHourTable data={data} excluded={excludedCountries} />
          <ActionHourTable data={data} excluded={excludedCountries} />
        </div>
      </div>
    </>
  );
}

/** 나라를 여럿 고르는 팝오버. 기본은 전체이고, 끈 나라만 기억해 새로 생긴 나라는 켜진 채로 보인다. */
export function CountryFilter({
  countries,
  excluded,
  onChange,
}: {
  /** label: 나라 옆에 보일 값(예: 메일 받은 사람 수). */
  countries: Array<{ country: string; label: string }>;
  excluded: ReadonlySet<string>;
  onChange: (excluded: ReadonlySet<string>) => void;
}) {
  const selected = countries.filter((item) => !excluded.has(item.country));
  const allOn = selected.length === countries.length;
  const summary = allOn
    ? "전체"
    : selected.length === 0
      ? "선택 없음"
      : selected.length === 1
        ? selected[0].country
        : `${selected[0].country} 외 ${selected.length - 1}개`;
  const toggle = (country: string) => {
    const next = new Set(excluded);
    if (next.has(country)) next.delete(country);
    else next.add(country);
    onChange(next);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="flex h-8 w-[180px] items-center justify-between gap-2 rounded-control border-(length:--control-border-width) border-control-border bg-control bg-control-image px-2.5 text-[13px] text-control-foreground shadow-(--shadow-control) hover:bg-bg-weak"
          type="button"
        >
          <span className="min-w-0 truncate">{summary}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-neutral-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[260px] p-2">
        <div className="border-b border-neutral-1000-a05 px-1 pb-2">
          <Checkbox
            checked={allOn}
            indeterminate={!allOn && selected.length > 0}
            label="전체"
            onChange={() => onChange(allOn ? new Set(countries.map((item) => item.country)) : new Set())}
            size="small"
          />
        </div>
        <div className="max-h-[320px] overflow-y-auto pt-1">
          {countries.map((item) => (
            <div className="flex items-center justify-between gap-2 px-1 py-1" key={item.country}>
              <Checkbox
                checked={!excluded.has(item.country)}
                label={item.country}
                onChange={() => toggle(item.country)}
                size="small"
              />
              <span className="shrink-0 text-xs tabular-nums text-neutral-muted">{item.label}</span>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** 기간 고르기: 최근 N주이거나 달력으로 고른 날짜. */
export function PeriodField({ onChange, period }: { onChange: (period: Period) => void; period: Period }) {
  const shownRange = "days" in period ? periodicMailPresetRange(period.days) : period;
  return (
    <ToolbarField label="기간">
      <CompactDropdown<PeriodChoice>
        ariaLabel="기간"
        className="w-[112px]"
        onValueChange={(value) => {
          if (value === "custom") onChange(shownRange);
          else onChange({ days: Number(value) as PeriodicMailPresetDays });
        }}
        options={PERIOD_OPTIONS}
        value={"days" in period ? (`${period.days}` as PeriodChoice) : "custom"}
      />
      {"days" in period ? null : (
        <OpsDateRangeFilter
          align="end"
          buttonSize="compact"
          emptyLabel="기간 선택"
          from={period.from}
          onChange={(from, to) => {
            if (from && to) onChange({ from, to });
          }}
          to={period.to}
        />
      )}
    </ToolbarField>
  );
}

export function ToolbarField({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-neutral-muted">{label}</span>
      {children}
    </div>
  );
}

export default function OpsPeriodicMailMetrics() {
  const [period, setPeriod] = useState<Period>({ days: 28 });
  const shownRange = "days" in period ? periodicMailPresetRange(period.days) : period;
  const rangeDays = Math.round((dateMs(shownRange.to) - dateMs(shownRange.from)) / DAY_MS) + 1;
  const [unit, setUnit] = useState<BucketUnit>("day");
  // 한 묶음이 기간의 절반을 넘으면 점이 한두 개라 고를 수 없게 한다.
  const unitAllowed = (value: BucketUnit) => BUCKET_DAYS[value] * 2 <= rangeDays;
  const shownUnit = unitAllowed(unit) ? unit : "day";
  const [excludedCountries, setExcludedCountries] = useState<ReadonlySet<string>>(() => new Set());
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams(
    "days" in period ? { days: String(period.days) } : { from: period.from, to: period.to }
  );
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicMailMetricsResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-mail",
    queryKey: ["ops-periodic-mail", "days" in period ? period.days : `${period.from}_${period.to}`, ...exclusionTerms],
  });
  const data = query.data;
  const isFetching = query.isFetching || Boolean(data?.snapshot.refreshing);
  return (
    <section aria-label="정기 실행과 메일" className="pt-2">
      <div className="flex flex-col gap-4 pb-4 xl:flex-row xl:items-end xl:justify-between">
        <h2 className="flex items-center gap-1 font-hedvig text-[1.5rem] leading-none tracking-[-0.04em] text-neutral-primary">
          정기 실행과 메일
          <InfoHint label="정기 실행과 메일" text={SECTION_DETAIL} />
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ToolbarField label="국가">
            <CountryFilter
              countries={(data?.countries ?? []).map((item) => ({
                country: item.country,
                label: `${formatCount(item.mailed)}명`,
              }))}
              excluded={excludedCountries}
              onChange={setExcludedCountries}
            />
          </ToolbarField>
          <PeriodField onChange={setPeriod} period={period} />
          <ToolbarField label="묶음">
            <CompactDropdown<BucketUnit>
              ariaLabel="차트 한 점이 묶는 날 수"
              className="w-[92px]"
              onValueChange={setUnit}
              options={BUCKET_OPTIONS.map((option) => ({ ...option, disabled: !unitAllowed(option.value) }))}
              value={shownUnit}
            />
          </ToolbarField>
          <div className="flex items-center gap-1">
            <OpsMetricSnapshotStamp snapshots={[data?.snapshot]} />
            <MuteButton
              aria-label="정기 실행 지표 다시 집계"
              disabled={isFetching}
              onClick={() => void query.refresh()}
              variant="transparent"
            >
              <RefreshCw className={cx("h-4 w-4", isFetching && "animate-spin")} />
            </MuteButton>
          </div>
        </div>
      </div>
      {data ? (
        <OpsPeriodicMailMetricsView data={data} excludedCountries={excludedCountries} unit={shownUnit} />
      ) : query.error instanceof Error ? (
        <div className="flex min-h-32 flex-col items-center justify-center gap-3 border-t border-critical/25 py-5 text-sm text-critical">
          <span>{query.error.message}</span>
          <MuteButton onClick={() => void query.refetch()} size="sm" variant="transparent">
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />다시 불러오기
          </MuteButton>
        </div>
      ) : (
        <div className="flex min-h-40 items-center justify-center border-t border-neutral-1000-a05 text-sm text-neutral-muted">
          <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
          정기 실행 지표 집계 중
        </div>
      )}
    </section>
  );
}
