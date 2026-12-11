import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Info, LoaderCircle, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cx } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { CompactDropdown } from "@/components/ui/compact-dropdown";
import { Tooltips } from "@/components/ui/tooltip";
import { OpsDateRangeFilter } from "@/components/ops/OpsDateRangeFilter";
import { OpsChartTooltipBox, type OpsChartTooltipRow } from "@/components/ops/metrics/OpsChartTooltip";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import {
  PERIODIC_CADENCE_LOOKBACK_DAYS,
  PERIODIC_CADENCE_MAIL_BUCKETS,
  PERIODIC_CADENCE_RETURN_DAYS,
  PERIODIC_CADENCE_SILENCE_BUCKETS,
  PERIODIC_CADENCE_WATCH,
  mailBucketOf,
  silenceBucketOf,
  type PeriodicCadenceCell,
  type PeriodicCadenceChange,
  type PeriodicCadenceChoice,
  type PeriodicCadenceMetricsResponse,
  type PeriodicCadenceOtherChange,
  type PeriodicCadencePersonResponse,
  type PeriodicCadenceWatch,
  type PeriodicCadenceWatchKey,
  type PeriodicCadenceWatchPerson,
} from "@/lib/ops/periodicCadenceMetrics";
import {
  PERIODIC_MAIL_PRESET_DAYS,
  PERIODIC_MAIL_UNSUBSCRIBE_SINCE,
  periodicMailPresetRange,
  type PeriodicMailPresetDays,
} from "@/lib/ops/periodicMailMetrics";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const SECTION_DETAIL = `Harper의 기본 정기 실행(career_check_in) 중 끝까지 돈 실행마다, 그때 그 사람이 얼마나 조용했는지와 Harper가 고른 일을 셉니다. 주기를 바꿨으면 같은 실행에서 메일을 보냈어도 늘림·줄임으로 세고, 아니면 메일 보냄·메일 없이 끝냄입니다. 조용한 기간은 마지막 본인 행동(방문·채팅·메일 답장, 가입도 행동으로 봄) 뒤 지난 날이고, 기간 시작 ${PERIODIC_CADENCE_LOOKBACK_DAYS}일 전부터 찾아 없으면 57일 이상에 넣습니다. 받은 메일은 그 행동 뒤 받은 정기 메일 수입니다. 돌아옴은 실행 뒤 ${PERIODIC_CADENCE_RETURN_DAYS}일 안에 본인 행동이 있었던 것이고, ${PERIODIC_CADENCE_RETURN_DAYS}일이 다 지난 실행만 셉니다. 사용자가 채팅에서 부탁해 바꾼 주기는 세지 않습니다. 팀·테스트 계정과 제외어에 걸린 이메일은 뺍니다.`;

const GRID = "color-mix(in srgb, var(--color-neutral-1000) 6%, transparent)";
const TICK = { fill: "var(--color-neutral-soft)" };
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const PAGE_SIZE = 40;

const CHOICES: Array<{ color: string; key: PeriodicCadenceChoice; label: string }> = [
  { color: "var(--color-blue-500)", key: "mailed", label: "메일 보냄" },
  { color: "var(--color-blue-100)", key: "quiet", label: "메일 없이 끝냄" },
  { color: "var(--color-yellow-500)", key: "longer", label: "주기 늘림" },
  { color: "var(--color-green-500)", key: "shorter", label: "주기 줄임" },
];
const CHOICE = Object.fromEntries(CHOICES.map((item) => [item.key, item])) as Record<
  PeriodicCadenceChoice,
  (typeof CHOICES)[number]
>;

type Axis = "silence" | "mails";
const AXES: Record<Axis, { buckets: ReadonlyArray<{ label: string }>; label: string }> = {
  mails: { buckets: PERIODIC_CADENCE_MAIL_BUCKETS, label: "답 없이 받은 메일" },
  silence: { buckets: PERIODIC_CADENCE_SILENCE_BUCKETS, label: "조용한 기간" },
};

type Period = { days: PeriodicMailPresetDays } | { from: string; to: string };
type PeriodChoice = `${PeriodicMailPresetDays}` | "custom";
const PERIOD_OPTIONS: Array<{ label: string; value: PeriodChoice }> = [
  ...PERIODIC_MAIL_PRESET_DAYS.map((days) => ({ label: `최근 ${days / 7}주`, value: `${days}` as PeriodChoice })),
  { label: "직접 선택", value: "custom" },
];

function rate(part: number, whole: number) {
  return whole > 0 ? part / whole : null;
}

function formatPercent(value: number | null) {
  return value === null ? "" : `${(value * 100).toFixed(1)}%`;
}

function formatCount(value: number) {
  return value.toLocaleString("ko-KR");
}

function formatDays(value: number) {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}일`;
}

function kstParts(iso: string) {
  const date = new Date(new Date(iso).getTime() + KST_OFFSET_MS);
  return {
    day: `${date.getUTCMonth() + 1}/${date.getUTCDate()}`,
    time: `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`,
  };
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function directionKey(change: Pick<PeriodicCadenceChange, "fromDays" | "toDays">) {
  return `${change.fromDays ?? "?"}→${change.toDays}`;
}

function directionLabel(change: Pick<PeriodicCadenceChange, "fromDays" | "toDays">) {
  return `${change.fromDays === null ? "?" : formatDays(change.fromDays).replace("일", "")} → ${formatDays(change.toDays)}`;
}

function InfoHint({ label, text }: { label: string; text: string }) {
  return (
    <Tooltips side="top" text={text}>
      <MuteButton aria-label={`${label} 설명`} className="-my-1" size="sm" variant="transparent">
        <Info aria-hidden className="h-3 w-3" />
      </MuteButton>
    </Tooltips>
  );
}

function Legend() {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-primary">
      {CHOICES.map((item) => (
        <span className="inline-flex items-center gap-1.5" key={item.key}>
          <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

type ChoiceCounts = Record<PeriodicCadenceChoice, { eligible: number; returned: number; runs: number }>;

function emptyCounts(): ChoiceCounts {
  return {
    longer: { eligible: 0, returned: 0, runs: 0 },
    mailed: { eligible: 0, returned: 0, runs: 0 },
    quiet: { eligible: 0, returned: 0, runs: 0 },
    shorter: { eligible: 0, returned: 0, runs: 0 },
  };
}

type BucketRow = { bucket: number; counts: ChoiceCounts; label: string; total: number } & Partial<
  Record<PeriodicCadenceChoice, number>
>;

function bucketRows(cells: PeriodicCadenceCell[], axis: Axis): BucketRow[] {
  const rows = AXES[axis].buckets.map((bucket, index) => ({
    bucket: index,
    counts: emptyCounts(),
    label: bucket.label,
    total: 0,
  }));
  for (const cell of cells) {
    const row = rows[axis === "silence" ? cell.silence : cell.mails];
    if (!row) continue;
    row.counts[cell.choice].runs += cell.runs;
    row.counts[cell.choice].eligible += cell.eligible;
    row.counts[cell.choice].returned += cell.returned;
    row.total += cell.runs;
  }
  return rows.map((row) => ({
    ...row,
    ...Object.fromEntries(CHOICES.map((item) => [item.key, row.total ? row.counts[item.key].runs / row.total : 0])),
  }));
}

/** The bucket name with its run count under it. */
function BucketTick({ payload, rows, x, y }: { payload?: { value: string }; rows: BucketRow[]; x?: number; y?: number }) {
  const row = rows.find((item) => item.label === payload?.value);
  return (
    <g transform={`translate(${x ?? 0},${y ?? 0})`}>
      <text fill="var(--color-neutral-primary)" fontSize={11} textAnchor="middle" y={12}>
        {payload?.value}
      </text>
      <text fill="var(--color-neutral-soft)" fontSize={10} textAnchor="middle" y={26}>
        {row ? `${formatCount(row.total)}회` : ""}
      </text>
    </g>
  );
}

function ChoiceTooltip({
  active,
  axis,
  payload,
}: {
  active?: boolean;
  axis: Axis;
  payload?: ReadonlyArray<{ payload?: BucketRow }>;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const rows: OpsChartTooltipRow[] = CHOICES.filter((item) => row.counts[item.key].runs > 0).map((item) => {
    const count = row.counts[item.key];
    const returned = rate(count.returned, count.eligible);
    return {
      color: item.color,
      key: item.key,
      label: item.label,
      value: `${formatCount(count.runs)}회 · ${formatPercent(rate(count.runs, row.total))}${
        returned === null ? "" : ` · ${PERIODIC_CADENCE_RETURN_DAYS}일 안 돌아옴 ${formatPercent(returned)}`
      }`,
    };
  });
  return <OpsChartTooltipBox point={{}} rows={rows} title={`${AXES[axis].label} ${row.label}`} />;
}

function ChoiceByQuietChart({ data }: { data: PeriodicCadenceMetricsResponse }) {
  const [axis, setAxis] = useState<Axis>("silence");
  const rows = useMemo(() => bucketRows(data.cells, axis), [data.cells, axis]);
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
          {AXES[axis].label}별로 Harper가 한 일
          <InfoHint
            label="조용한 정도별로 Harper가 한 일"
            text={`막대 하나가 그 칸의 정기 실행 전체입니다. 조용한 기간의 음영은 마지막 행동 뒤 4주가 넘은 칸으로, 지침이 주기를 바꾸거나 중요한 것만 보내도 된다고 한 때입니다.`}
          />
        </div>
        <div aria-label="가로축" className="flex gap-1" role="group">
          {(Object.keys(AXES) as Axis[]).map((key) => (
            <button
              aria-pressed={axis === key}
              className={cx(
                "rounded-md px-2 py-1 text-xs",
                axis === key ? "bg-black text-neutral-00" : "bg-bg-weak text-neutral-primary hover:bg-bg-floating"
              )}
              key={key}
              onClick={() => setAxis(key)}
              type="button"
            >
              {AXES[key].label}
            </button>
          ))}
        </div>
      </div>
      <Legend />
      <div className="mt-3 h-[280px] w-full">
        <ResponsiveContainer height="100%" width="100%">
          <BarChart data={rows} margin={{ bottom: 8, left: 0, right: 6, top: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            {axis === "silence" ? (
              <ReferenceArea
                fill="var(--color-neutral-1000)"
                fillOpacity={0.04}
                x1={PERIODIC_CADENCE_SILENCE_BUCKETS[4].label}
                x2={PERIODIC_CADENCE_SILENCE_BUCKETS[5].label}
              />
            ) : null}
            <XAxis
              axisLine={false}
              dataKey="label"
              height={34}
              interval={0}
              tick={<BucketTick rows={rows} />}
              tickLine={false}
            />
            <YAxis
              axisLine={false}
              domain={[0, 1]}
              fontSize={11}
              tick={TICK}
              tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
              tickLine={false}
              width={40}
            />
            <Tooltip content={<ChoiceTooltip axis={axis} />} cursor={{ fill: "var(--color-neutral-1000)", fillOpacity: 0.04 }} />
            {CHOICES.map((item, index) => (
              <Bar
                dataKey={item.key}
                fill={item.color}
                isAnimationActive={false}
                key={item.key}
                maxBarSize={56}
                radius={index === CHOICES.length - 1 ? [2, 2, 0, 0] : undefined}
                stackId="choice"
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function DailyChoiceChart({ data }: { data: PeriodicCadenceMetricsResponse }) {
  const rows = useMemo(
    () =>
      data.days.map((day) => {
        const total = CHOICES.reduce((sum, item) => sum + day[item.key], 0);
        const [, month, date] = day.day.split("-");
        return {
          ...Object.fromEntries(CHOICES.map((item) => [item.key, total ? day[item.key] / total : 0])),
          counts: day,
          label: `${Number(month)}/${Number(date)}`,
          total,
        };
      }),
    [data.days]
  );
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        날마다 Harper가 한 일
        <InfoHint
          label="날마다 Harper가 한 일"
          text="그날(KST) 만들어진 정기 실행 중 Harper가 고른 일의 비율입니다. 지침이나 런타임을 바꾼 날 전후로 비율이 달라지는지 봅니다."
        />
      </div>
      <Legend />
      <div className="mt-3 h-[280px] w-full">
        <ResponsiveContainer height="100%" width="100%">
          <BarChart data={rows} margin={{ bottom: 8, left: 0, right: 6, top: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis axisLine={false} dataKey="label" fontSize={11} height={34} minTickGap={16} tick={TICK} tickLine={false} />
            <YAxis
              axisLine={false}
              domain={[0, 1]}
              fontSize={11}
              tick={TICK}
              tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
              tickLine={false}
              width={40}
            />
            <Tooltip
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                if (!active || !row) return null;
                return (
                  <OpsChartTooltipBox
                    point={{ date: row.counts.day }}
                    rows={CHOICES.filter((item) => row.counts[item.key] > 0).map((item) => ({
                      color: item.color,
                      key: item.key,
                      label: item.label,
                      value: `${formatCount(row.counts[item.key])}회 · ${formatPercent(rate(row.counts[item.key], row.total))}`,
                    }))}
                    title={`${row.label} · 정기 실행 ${formatCount(row.total)}회`}
                  />
                );
              }}
              cursor={{ fill: "var(--color-neutral-1000)", fillOpacity: 0.04 }}
            />
            {CHOICES.map((item) => (
              <Bar dataKey={item.key} fill={item.color} isAnimationActive={false} key={item.key} maxBarSize={20} stackId="choice" />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/** Return rate of unchanged runs (mailed or quiet) per silence × mails cell, and per silence alone as a fallback. */
function unchangedReturnRates(cells: PeriodicCadenceCell[]) {
  const strata = new Map<string, { eligible: number; returned: number }>();
  const add = (key: string, cell: PeriodicCadenceCell) => {
    const value = strata.get(key) ?? { eligible: 0, returned: 0 };
    value.eligible += cell.eligible;
    value.returned += cell.returned;
    strata.set(key, value);
  };
  for (const cell of cells) {
    if (cell.choice !== "mailed" && cell.choice !== "quiet") continue;
    add(`${cell.silence}|${cell.mails}`, cell);
    add(`${cell.silence}`, cell);
  }
  return (silence: number, mails: number) => {
    const exact = strata.get(`${silence}|${mails}`);
    if (exact && exact.eligible >= 20) return exact.returned / exact.eligible;
    const loose = strata.get(`${silence}`);
    return loose && loose.eligible > 0 ? loose.returned / loose.eligible : null;
  };
}

type DirectionRow = {
  baseline: number | null;
  count: number;
  eligible: number;
  key: string;
  label: string;
  medianMails: number | null;
  medianSilence: number | null;
  returned: number;
  unsubscribeEligible: number;
  unsubscribed: number;
};

function directionRows(data: PeriodicCadenceMetricsResponse): DirectionRow[] {
  const baselineOf = unchangedReturnRates(data.cells);
  const unsubscribeSinceMs = Date.parse(`${PERIODIC_MAIL_UNSUBSCRIBE_SINCE}T00:00:00+09:00`);
  const groups = new Map<string, PeriodicCadenceChange[]>();
  for (const change of data.changes) {
    const key = directionKey(change);
    groups.set(key, [...(groups.get(key) ?? []), change]);
  }
  return [...groups.entries()]
    .map(([key, changes]) => {
      const eligible = changes.filter((change) => change.eligible);
      let expected = 0;
      let expectedCount = 0;
      for (const change of eligible) {
        const value = baselineOf(silenceBucketOf(change.silenceDays), mailBucketOf(change.unansweredMails));
        if (value === null) continue;
        expected += value;
        expectedCount += 1;
      }
      const returned = eligible.filter(
        (change) =>
          change.nextActionAt !== null &&
          Date.parse(change.nextActionAt) <= Date.parse(change.at) + PERIODIC_CADENCE_RETURN_DAYS * DAY_MS
      ).length;
      const unsubscribeEligible = eligible.filter((change) => Date.parse(change.at) >= unsubscribeSinceMs);
      return {
        baseline: expectedCount ? expected / expectedCount : null,
        count: changes.length,
        eligible: eligible.length,
        key,
        label: directionLabel(changes[0]),
        medianMails: median(changes.map((change) => change.unansweredMails)),
        medianSilence: median(changes.flatMap((change) => (change.silenceDays === null ? [] : [change.silenceDays]))),
        returned,
        unsubscribeEligible: unsubscribeEligible.length,
        unsubscribed: unsubscribeEligible.filter(
          (change) =>
            change.unsubscribedAt !== null &&
            Date.parse(change.unsubscribedAt) <= Date.parse(change.at) + PERIODIC_CADENCE_RETURN_DAYS * DAY_MS
        ).length,
      };
    })
    .sort((a, b) => b.count - a.count);
}

function DirectionTable({ data }: { data: PeriodicCadenceMetricsResponse }) {
  const rows = useMemo(() => directionRows(data), [data]);
  if (!rows.length) return null;
  const head = "px-2 py-2 text-left text-xs font-normal text-neutral-muted";
  const cell = "px-2 py-2";
  return (
    <section className="border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        바꾼 주기
        <InfoHint
          label="바꾼 주기"
          text={`돌아옴은 실행 뒤 ${PERIODIC_CADENCE_RETURN_DAYS}일 안에 본인 행동이 있었던 비율이고 ${PERIODIC_CADENCE_RETURN_DAYS}일이 다 지난 실행만 셉니다. 그대로 둔 실행은 같은 조용한 기간·받은 메일 칸에서 주기를 바꾸지 않은 실행이 돌아온 비율을 이 줄의 실행 분포에 맞춰 평균한 값입니다(칸의 실행이 20회 미만이면 조용한 기간 칸만 봅니다). 수신 거부는 기록이 시작된 ${PERIODIC_MAIL_UNSUBSCRIBE_SINCE.slice(5).replace("-", "/")} 뒤 실행만 셉니다.`}
        />
      </div>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-neutral-1000-a05">
            <th className={head}>바꾼 주기</th>
            <th className={cx(head, "text-right")}>실행</th>
            <th className={cx(head, "text-right")}>조용했던 기간</th>
            <th className={cx(head, "text-right")}>답 없이 받은 메일</th>
            <th className={cx(head, "text-right")}>{PERIODIC_CADENCE_RETURN_DAYS}일 안 돌아옴</th>
            <th className={cx(head, "text-right")}>그대로 둔 실행</th>
            <th className={cx(head, "text-right")}>수신 거부</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const returned = rate(row.returned, row.eligible);
            return (
              <tr className="border-b border-neutral-1000-a05 last:border-0" key={row.key}>
                <td className={cell}>{row.label}</td>
                <td className={cx(cell, "text-right")}>{formatCount(row.count)}</td>
                <td className={cx(cell, "text-right")}>{row.medianSilence === null ? "" : formatDays(row.medianSilence)}</td>
                <td className={cx(cell, "text-right")}>{row.medianMails === null ? "" : `${row.medianMails}통`}</td>
                <td className={cx(cell, "text-right")} title={`${formatCount(row.returned)} / ${formatCount(row.eligible)}`}>
                  {formatPercent(returned)}
                </td>
                <td className={cx(cell, "text-right text-neutral-muted")}>{formatPercent(row.baseline)}</td>
                <td
                  className={cx(cell, "text-right")}
                  title={row.unsubscribeEligible ? `${formatCount(row.unsubscribed)} / ${formatCount(row.unsubscribeEligible)}` : undefined}
                >
                  {row.unsubscribeEligible ? formatCount(row.unsubscribed) : ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

const TRIGGER_LABEL: Record<string, string> = {
  career_daily_due: "하루 처리",
  career_memory_review: "밤 돌아보기",
  conversation_completed: "첫 대화 뒤",
};

/** 정기 실행 밖에서 Harper가 스스로 바꾼 주기. 대개 돌아온 날의 밤 돌아보기가 늘린 주기를 되돌린 것이다. */
function OtherChangeList({ changes }: { changes: PeriodicCadenceOtherChange[] }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const [open, setOpen] = useState<string | null>(null);
  const columns = "grid-cols-[72px_minmax(96px,150px)_88px_88px_minmax(0,1fr)]";
  return (
    <section className="border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        정기 실행 밖에서 바꾼 주기
        <InfoHint
          label="정기 실행 밖에서 바꾼 주기"
          text="Harper가 그 사람의 메시지 없이, 정기 실행이 아닌 실행에서 기본 실행 주기를 바꾼 기록입니다. 대개 그 사람이 돌아온 날의 밤 돌아보기가 정기 실행이 늘린 주기를 되돌린 것입니다. 바꾸기 전 주기는 같은 예약의 바로 앞 변경입니다. 실행 ID가 남은 변경만 읽습니다."
        />
        <span className="ml-1 text-xs font-normal text-neutral-muted tabular-nums">{formatCount(changes.length)}</span>
      </div>
      {changes.length ? (
        <div className="mt-3">
          <div className={cx("grid gap-x-3 border-b border-neutral-1000-a05 px-2 pb-2 text-xs text-neutral-muted", columns)}>
            <span>날짜</span>
            <span>사람</span>
            <span>주기</span>
            <span>실행</span>
            <span>이유</span>
          </div>
          {changes.slice(0, shown).map((change) => {
            const key = `${change.userId}-${change.at}`;
            const expanded = open === key;
            return (
              <div className="border-b border-neutral-1000-a05 last:border-0" key={key}>
                <button
                  aria-expanded={expanded}
                  className={cx("grid w-full items-start gap-x-3 px-2 py-2 text-left text-sm hover:bg-bg-weak", columns)}
                  onClick={() => setOpen(expanded ? null : key)}
                  type="button"
                >
                  <span className="tabular-nums">{kstParts(change.at).day}</span>
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <ChevronRight
                      className={cx("h-3 w-3 shrink-0 text-neutral-muted transition-transform", expanded && "rotate-90")}
                    />
                    <span className="truncate">{change.name}</span>
                  </span>
                  <span className="tabular-nums">{directionLabel(change)}</span>
                  <span>{TRIGGER_LABEL[change.trigger] ?? change.trigger}</span>
                  <span className={cx("min-w-0", expanded ? "" : "line-clamp-2")}>{expanded ? "" : change.reason}</span>
                </button>
                {expanded ? (
                  <div className="space-y-3 px-2 pb-4 pl-6">
                    <PersonStrip at={change.at} userId={change.userId} />
                    <Link
                      className="text-xs text-neutral-muted underline hover:text-neutral-primary"
                      href={{ pathname: "/ops/career", query: { userId: change.userId } }}
                    >
                      사람 보기
                    </Link>
                    {change.reason ? (
                      <p className="max-h-[320px] overflow-y-auto whitespace-pre-wrap text-sm text-neutral-primary">{change.reason}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {changes.length > shown ? (
            <MuteButton className="mt-2" onClick={() => setShown((value) => value + PAGE_SIZE)} size="sm" variant="transparent">
              {formatCount(Math.min(PAGE_SIZE, changes.length - shown))}건 더 보기
            </MuteButton>
          ) : null}
        </div>
      ) : (
        <p className="mt-2 text-sm text-neutral-muted">이 기간에는 없습니다.</p>
      )}
    </section>
  );
}

/** `at` centres the window; `mark` draws a dashed line there (the change being looked at). */
function PersonStrip({ at, mark = true, userId }: { at: string; mark?: boolean; userId: string }) {
  const query = useQuery({
    queryFn: () =>
      fetchWithInternalAuth<PeriodicCadencePersonResponse>(
        `/api/internal/ops/metrics/periodic-cadence/person?${new URLSearchParams({ at, userId })}`
      ),
    queryKey: ["ops-periodic-cadence-person", userId, at],
    staleTime: 5 * 60 * 1_000,
  });
  const data = query.data;
  if (!data) {
    return (
      <div className="flex h-[92px] items-center text-xs text-neutral-muted">
        {query.error instanceof Error ? query.error.message : <LoaderCircle className="h-4 w-4 animate-spin" />}
      </div>
    );
  }
  const width = 800;
  const left = 64;
  const right = 12;
  const fromMs = Date.parse(data.from);
  const toMs = Math.max(Date.parse(data.to), fromMs + DAY_MS);
  const x = (iso: string) => left + ((Date.parse(iso) - fromMs) / (toMs - fromMs)) * (width - left - right);
  const lanes = { harper: 58, person: 30 };
  const ticks: string[] = [];
  for (let at = fromMs; at <= toMs; at += 7 * DAY_MS) ticks.push(new Date(at).toISOString());
  return (
    <svg aria-label="이 사람의 행동과 Harper 연락" className="h-[104px] w-full" role="img" viewBox={`0 0 ${width} 104`}>
      {ticks.map((tick) => (
        <g key={tick}>
          <line stroke={GRID} x1={x(tick)} x2={x(tick)} y1={14} y2={72} />
          <text fill="var(--color-neutral-soft)" fontSize={10} textAnchor="middle" x={x(tick)} y={88}>
            {kstParts(tick).day}
          </text>
        </g>
      ))}
      <text fill="var(--color-neutral-muted)" fontSize={11} x={0} y={lanes.person + 4}>
        본인
      </text>
      <text fill="var(--color-neutral-muted)" fontSize={11} x={0} y={lanes.harper + 4}>
        Harper
      </text>
      {mark ? <line stroke="var(--color-neutral-600)" strokeDasharray="3 3" x1={x(at)} x2={x(at)} y1={8} y2={76} /> : null}
      {data.actions.map((action) => (
        <circle
          cx={x(action.at)}
          cy={lanes.person}
          fill={action.kind === "visit" ? "var(--color-neutral-600)" : "var(--color-neutral-1000)"}
          key={`${action.kind}-${action.at}`}
          r={action.kind === "visit" ? 3 : 4.5}
        >
          <title>{`${kstParts(action.at).day} ${kstParts(action.at).time} · ${action.kind === "visit" ? "방문" : action.kind === "chat" ? "채팅" : "메일 답장"}`}</title>
        </circle>
      ))}
      {data.mails.map((at) => (
        <circle cx={x(at)} cy={lanes.harper} fill={CHOICE.mailed.color} key={`mail-${at}`} r={4.5}>
          <title>{`${kstParts(at).day} ${kstParts(at).time} · 정기 메일`}</title>
        </circle>
      ))}
      {data.quietRuns.map((at) => (
        <circle cx={x(at)} cy={lanes.harper} fill="var(--color-bg-default)" key={`quiet-${at}`} r={4} stroke={CHOICE.mailed.color} strokeWidth={1.5}>
          <title>{`${kstParts(at).day} ${kstParts(at).time} · 메일 없이 끝낸 정기 실행`}</title>
        </circle>
      ))}
      {data.changes.map((item) => (
        <g key={`change-${item.at}`}>
          <rect
            fill={item.toDays > (item.fromDays ?? 3) ? CHOICE.longer.color : CHOICE.shorter.color}
            height={8}
            transform={`rotate(45 ${x(item.at)} ${lanes.harper - 14})`}
            width={8}
            x={x(item.at) - 4}
            y={lanes.harper - 18}
          />
          <text fill="var(--color-neutral-primary)" fontSize={10} x={x(item.at) + 7} y={lanes.harper - 12}>
            {directionLabel(item)}
          </text>
        </g>
      ))}
    </svg>
  );
}


const WATCH: Array<{ detail: string; key: PeriodicCadenceWatchKey; label: string }> = [
  {
    detail: `${PERIODIC_CADENCE_WATCH.silentDays}일 넘게 방문·채팅·메일 답장이 없고 그동안 Harper 메일도 한 통 열지 않았는데, 그 ${PERIODIC_CADENCE_WATCH.silentDays}일 동안 Harper 메일을 ${PERIODIC_CADENCE_WATCH.minMails}통 이상 받은 사람입니다. 메일 앱이 열람 기록을 막으면 열고도 여기에 들 수 있습니다. 비율의 분모는 기본 실행이 켜진 사람 중 ${PERIODIC_CADENCE_WATCH.silentDays}일 넘게 행동도 열람도 없는 사람입니다. 선은 날마다 그날이 끝날 때의 수이고, 메일 기록이 시작된 뒤 ${PERIODIC_CADENCE_WATCH.silentDays}일이 지나기 전 날은 셀 수 없어 비웁니다.`,
    key: "overContact",
    label: "오래 조용한데 계속 받는 사람",
  },
  {
    detail: `Harper가 스스로 늘린 기본 실행 주기가 지금도 그대로인데, 최근 ${PERIODIC_CADENCE_WATCH.recentDays}일 안에 방문·채팅·메일 답장이나 가입이 있었던 사람입니다. 사용자가 채팅에서 부탁해 바꾼 주기는 세지 않습니다. 비율의 분모는 기본 실행이 켜진 사람 중 최근 ${PERIODIC_CADENCE_WATCH.recentDays}일 안에 행동한 사람입니다. 선은 날마다 그날이 끝날 때의 수입니다.`,
    key: "staleLonger",
    label: "돌아왔는데 늘린 주기 그대로인 사람",
  },
];

function WatchCard({
  active,
  item,
  onToggle,
  watch,
}: {
  active: boolean;
  item: (typeof WATCH)[number];
  onToggle: () => void;
  watch: PeriodicCadenceWatch;
}) {
  const value = watch.people[item.key].length;
  const base = watch.base[item.key];
  return (
    <div className={cx("min-w-0 px-1 py-4 md:px-5", active && "bg-bg-weak")}>
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        {item.label}
        <InfoHint label={item.label} text={item.detail} />
      </div>
      <div className="mt-2 flex items-end justify-between gap-4">
        <button
          aria-expanded={active}
          aria-label={`${item.label} 명단`}
          className="inline-flex shrink-0 items-baseline gap-2 text-left"
          onClick={onToggle}
          type="button"
        >
          <span className="text-[26px] font-semibold tabular-nums tracking-[-0.04em] text-neutral-primary">
            {formatCount(value)}명
          </span>
          <span className="text-xs tabular-nums text-neutral-muted">
            {base ? `${formatCount(base)}명 중 ${formatPercent(rate(value, base))}` : ""}
          </span>
          <ChevronRight
            aria-hidden
            className={cx("h-3.5 w-3.5 self-center text-neutral-muted transition-transform", active && "rotate-90")}
          />
        </button>
        <div className="h-[56px] min-w-0 flex-1">
          <ResponsiveContainer height="100%" width="100%">
            <LineChart data={watch.days} margin={{ bottom: 2, left: 2, right: 2, top: 4 }}>
              <XAxis dataKey="day" hide />
              <YAxis domain={[0, "dataMax"]} hide />
              <Tooltip
                content={({ active: hovered, payload }) => {
                  const row = payload?.[0]?.payload as PeriodicCadenceWatch["days"][number] | undefined;
                  if (!hovered || !row || row[item.key] === null) return null;
                  const [, month, date] = row.day.split("-");
                  return (
                    <OpsChartTooltipBox
                      point={{ date: row.day }}
                      rows={[{ color: "var(--color-critical)", key: item.key, label: "그날 끝", value: `${formatCount(row[item.key] ?? 0)}명` }]}
                      title={`${Number(month)}/${Number(date)}`}
                    />
                  );
                }}
                cursor={{ stroke: GRID }}
              />
              <Line
                dataKey={item.key}
                dot={false}
                isAnimationActive={false}
                stroke="var(--color-critical)"
                strokeWidth={1.5}
                type="monotone"
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function daysAgoLabel(iso: string | null, nowMs: number) {
  if (!iso) return "";
  const days = Math.floor((nowMs - Date.parse(iso)) / DAY_MS);
  return `${kstParts(iso).day} · ${days === 0 ? "오늘" : `${days}일 전`}`;
}

const WATCH_COLUMNS: Record<PeriodicCadenceWatchKey, string> = {
  overContact: "grid-cols-[minmax(120px,1fr)_128px_88px_88px_72px]",
  staleLonger: "grid-cols-[minmax(96px,150px)_56px_88px_112px_72px_minmax(0,1fr)]",
};

function WatchList({ kind, people }: { kind: PeriodicCadenceWatchKey; people: PeriodicCadenceWatchPerson[] }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const [open, setOpen] = useState<string | null>(null);
  const [nowMs] = useState(() => Date.now());
  const columns = WATCH_COLUMNS[kind];
  return (
    <div className="border-t border-neutral-1000-a05 pb-3 pt-2">
      <div className={cx("grid gap-x-3 border-b border-neutral-1000-a05 px-2 pb-2 pt-2 text-xs text-neutral-muted", columns)}>
        {kind === "overContact" ? (
          <>
            <span>사람</span>
            <span>마지막 행동</span>
            <span className="text-right">{PERIODIC_CADENCE_WATCH.silentDays}일간 메일</span>
            <span>마지막 열람</span>
            <span className="text-right">지금 주기</span>
          </>
        ) : (
          <>
            <span>사람</span>
            <span>늘린 날</span>
            <span>주기</span>
            <span>마지막 행동</span>
            <span>행동 시점</span>
            <span>이유</span>
          </>
        )}
      </div>
      {people.slice(0, shown).map((person) => {
        const expanded = open === person.userId;
        return (
          <div className="border-b border-neutral-1000-a05 last:border-0" key={person.userId}>
            <button
              aria-expanded={expanded}
              className={cx("grid w-full items-start gap-x-3 px-2 py-2 text-left text-sm hover:bg-bg-weak", columns)}
              onClick={() => setOpen(expanded ? null : person.userId)}
              type="button"
            >
              <span className="inline-flex min-w-0 items-center gap-1">
                <ChevronRight
                  className={cx("h-3 w-3 shrink-0 text-neutral-muted transition-transform", expanded && "rotate-90")}
                />
                <span className="truncate">{person.name}</span>
              </span>
              {kind === "overContact" ? (
                <>
                  <span className="tabular-nums">{daysAgoLabel(person.lastActionAt, nowMs)}</span>
                  <span className="text-right tabular-nums">{`${person.recentMails}통`}</span>
                  <span className="tabular-nums">{person.lastOpenAt ? kstParts(person.lastOpenAt).day : ""}</span>
                  <span className="text-right tabular-nums">{person.intervalDays === null ? "" : formatDays(person.intervalDays)}</span>
                </>
              ) : (
                <>
                  <span className="tabular-nums">{person.changedAt ? kstParts(person.changedAt).day : ""}</span>
                  <span className="tabular-nums">
                    {person.toDays === null ? "" : directionLabel({ fromDays: person.fromDays, toDays: person.toDays })}
                  </span>
                  <span className="tabular-nums">{daysAgoLabel(person.lastActionAt, nowMs)}</span>
                  <span>{person.actedAfterChange ? "늘린 뒤" : "늘리기 전"}</span>
                  <span className={cx("min-w-0", expanded ? "" : "line-clamp-2")}>{expanded ? "" : person.reason}</span>
                </>
              )}
            </button>
            {expanded ? (
              <div className="space-y-3 px-2 pb-4 pl-6">
                <PersonStrip
                  at={person.changedAt ?? new Date(nowMs - 21 * DAY_MS).toISOString()}
                  mark={Boolean(person.changedAt)}
                  userId={person.userId}
                />
                <Link
                  className="text-xs text-neutral-muted underline hover:text-neutral-primary"
                  href={{ pathname: "/ops/career", query: { userId: person.userId } }}
                >
                  사람 보기
                </Link>
                {person.reason ? (
                  <p className="max-h-[320px] overflow-y-auto whitespace-pre-wrap text-sm text-neutral-primary">{person.reason}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {people.length > shown ? (
        <MuteButton className="mt-2" onClick={() => setShown((value) => value + PAGE_SIZE)} size="sm" variant="transparent">
          {formatCount(Math.min(PAGE_SIZE, people.length - shown))}명 더 보기
        </MuteButton>
      ) : null}
    </div>
  );
}

function WatchCards({ watch }: { watch: PeriodicCadenceWatch }) {
  const [open, setOpen] = useState<PeriodicCadenceWatchKey | null>(null);
  return (
    <section aria-label="주기 경보" className="border-t border-neutral-1000-a05">
      <div className="grid md:grid-cols-2 md:divide-x md:divide-neutral-1000-a05">
        {WATCH.map((item) => (
          <WatchCard
            active={open === item.key}
            item={item}
            key={item.key}
            onToggle={() => setOpen((current) => (current === item.key ? null : item.key))}
            watch={watch}
          />
        ))}
      </div>
      {open ? <WatchList key={open} kind={open} people={watch.people[open]} /> : null}
    </section>
  );
}

export function OpsPeriodicCadenceView({ data }: { data: PeriodicCadenceMetricsResponse }) {
  return (
    <>
      {data.watch ? <WatchCards watch={data.watch} /> : null}
      <div className="grid lg:grid-cols-2 lg:gap-x-8">
        <ChoiceByQuietChart data={data} />
        <DailyChoiceChart data={data} />
      </div>
      <DirectionTable data={data} />
      {data.otherChanges ? <OtherChangeList changes={data.otherChanges} /> : null}
    </>
  );
}

export default function OpsPeriodicCadence() {
  const [period, setPeriod] = useState<Period>({ days: 28 });
  const shownRange = "days" in period ? periodicMailPresetRange(period.days) : period;
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams("days" in period ? { days: String(period.days) } : { from: period.from, to: period.to });
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicCadenceMetricsResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-cadence",
    queryKey: ["ops-periodic-cadence", "days" in period ? period.days : `${period.from}_${period.to}`, ...exclusionTerms],
  });
  const data = query.data;
  const isFetching = query.isFetching || Boolean(data?.snapshot.refreshing);
  return (
    <section aria-label="주기 조절" className="pt-6">
      <div className="flex flex-col gap-4 pb-4 xl:flex-row xl:items-end xl:justify-between">
        <h2 className="flex items-center gap-1 font-hedvig text-[1.5rem] leading-none tracking-[-0.04em] text-neutral-primary">
          주기 조절
          <InfoHint label="주기 조절" text={SECTION_DETAIL} />
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-neutral-muted">기간</span>
            <CompactDropdown<PeriodChoice>
              ariaLabel="주기 조절 기간"
              className="w-[112px]"
              onValueChange={(value) => {
                if (value === "custom") setPeriod(shownRange);
                else setPeriod({ days: Number(value) as PeriodicMailPresetDays });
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
                  if (from && to) setPeriod({ from, to });
                }}
                to={period.to}
              />
            )}
          </div>
          <div className="flex items-center gap-1">
            <OpsMetricSnapshotStamp snapshots={[data?.snapshot]} />
            <MuteButton
              aria-label="주기 조절 지표 다시 집계"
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
        <OpsPeriodicCadenceView data={data} />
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
          주기 조절 집계 중
        </div>
      )}
    </section>
  );
}
