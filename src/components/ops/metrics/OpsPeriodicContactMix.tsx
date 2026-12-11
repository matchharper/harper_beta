import { useMemo, useState } from "react";
import { Info, LoaderCircle, RefreshCw } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cx } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { CompactDropdown } from "@/components/ui/compact-dropdown";
import { Tooltips } from "@/components/ui/tooltip";
import { OpsSeriesTooltip } from "@/components/ops/metrics/OpsChartTooltip";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import {
  CONTENT_ORDER,
  NO_RECOMMENDATION_TAG,
  PERIODIC_CONTACT_MIX_PRESET_DAYS,
  WAKE_ORDER,
  contentTag,
  periodicContactMixRange,
  wakeKindLabel,
  wakeTag,
  type MixTag,
  type PeriodicContactMixPresetDays,
  type PeriodicContactMixResponse,
} from "@/lib/ops/periodicContactMix";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const SECTION_DETAIL =
  "Harper가 실행 중에 보낸 Career 메일 한 통마다, 왜 보냈는지(실행을 깨운 사건)와 무엇을 담았는지(그 실행이 시작된 뒤 메일이 나가기 전까지 그 사람에게 올라간 추천)를 붙여 셉니다. 한 메일이 여러 갈래에 들 수 있어 갈래별 합은 메일 수보다 큽니다. 날짜는 메일이 나간 KST 날짜입니다. 사용자 메일에 대한 답장(auto_reply)과 가입 환영 메일은 실행이 보낸 메일이 아니라 빠집니다. 팀·테스트 계정과 제외어에 걸린 이메일은 뺍니다.";

const GRID = "color-mix(in srgb, var(--color-neutral-1000) 6%, transparent)";
const TICK = { fill: "var(--color-neutral-soft)" };
const PALETTE = [
  "var(--color-blue-500)",
  "var(--color-green-600)",
  "var(--color-yellow-600)",
  "var(--color-red-300)",
  "var(--color-primary)",
  "var(--color-neutral-600)",
  "var(--color-blue-100)",
];

type Axis = "wake" | "content";
type Tagged = { day: string; wake: string[]; content: string[]; wakeKinds: string[]; mails: number };
type TagTotal = MixTag & { color: string; mails: number; kinds: Array<{ label: string; mails: number }> };

const PERIOD_OPTIONS = PERIODIC_CONTACT_MIX_PRESET_DAYS.map((days) => ({
  label: `최근 ${days / 7}주`,
  value: `${days}` as `${PeriodicContactMixPresetDays}`,
}));
const AXIS_OPTIONS: Array<{ label: string; value: Axis }> = [
  { label: "왜 보냈나", value: "wake" },
  { label: "무엇을 담았나", value: "content" },
];

const formatCount = (value: number) => value.toLocaleString("ko-KR");
const formatShare = (value: number, total: number) =>
  total ? `${((value / total) * 100).toFixed(value / total < 0.1 ? 1 : 0)}%` : "";

function InfoHint({ label, text }: { label: string; text: string }) {
  return (
    <Tooltips side="top" text={text}>
      <MuteButton aria-label={`${label} 설명`} className="-my-1" size="sm" variant="transparent">
        <Info aria-hidden className="h-3 w-3" />
      </MuteButton>
    </Tooltips>
  );
}

/** 메일마다 화면 갈래로 바꾼 행. 깨움은 원래 이름을 갈래로 묶고, 추천이 없으면 '추천 없음'을 붙인다. */
function tagRows(data: PeriodicContactMixResponse): Tagged[] {
  return data.rows.map((row) => ({
    day: row.day,
    wake: [...new Set(row.wake.map((kind) => wakeTag(kind).key))],
    wakeKinds: row.wake,
    content: row.content.length ? row.content.map((type) => contentTag(type).key) : [NO_RECOMMENDATION_TAG.key],
    mails: row.mails,
  }));
}

/** 갈래별 메일 수. 기본 순서를 따르고, 모르는 갈래는 메일 수 순서로 뒤에 둔다. */
function totals(rows: Tagged[], axis: Axis, colorOffset: number): TagTotal[] {
  const byKey = new Map<string, { tag: MixTag; mails: number; kinds: Map<string, number> }>();
  for (const row of rows) {
    const keys = axis === "wake" ? row.wake : row.content;
    for (const key of keys) {
      const tag =
        axis === "wake"
          ? wakeTag(row.wakeKinds.find((kind) => wakeTag(kind).key === key) ?? key)
          : key === NO_RECOMMENDATION_TAG.key
            ? NO_RECOMMENDATION_TAG
            : contentTag(key);
      const entry = byKey.get(key) ?? { tag, mails: 0, kinds: new Map<string, number>() };
      entry.mails += row.mails;
      if (axis === "wake") {
        for (const kind of row.wakeKinds.filter((value) => wakeTag(value).key === key)) {
          const label = wakeKindLabel(kind);
          entry.kinds.set(label, (entry.kinds.get(label) ?? 0) + row.mails);
        }
      }
      byKey.set(key, entry);
    }
  }
  const order = axis === "wake" ? WAKE_ORDER : CONTENT_ORDER;
  return [...byKey.entries()]
    .sort(([a, x], [b, y]) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
      return y.mails - x.mails;
    })
    .map(([, entry], index) => ({
      ...entry.tag,
      color: PALETTE[(index + colorOffset) % PALETTE.length],
      mails: entry.mails,
      kinds: [...entry.kinds.entries()]
        .map(([label, mails]) => ({ label, mails }))
        .sort((a, b) => b.mails - a.mails),
    }));
}

function TagBars({ items, title, total }: { items: TagTotal[]; title: string; total: number }) {
  const max = Math.max(1, ...items.map((item) => item.mails));
  return (
    <div className="min-w-0 flex-1">
      <h3 className="mb-2 text-sm font-medium text-neutral-primary">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {items.map((item) => (
          <li className="grid grid-cols-[112px_1fr_120px] items-center gap-3 text-sm" key={item.key}>
            <span className="flex items-center gap-0.5 truncate text-neutral-primary">
              {item.label}
              <InfoHint
                label={item.label}
                text={[
                  item.detail,
                  item.kinds.length > 1
                    ? item.kinds.map((kind) => `${kind.label} ${formatCount(kind.mails)}통`).join(" · ")
                    : "",
                ]
                  .filter(Boolean)
                  .join("\n")}
              />
            </span>
            <span className="h-3 rounded-sm bg-neutral-1000-a05">
              <span
                className="block h-full rounded-sm"
                style={{ backgroundColor: item.color, width: `${(item.mails / max) * 100}%` }}
              />
            </span>
            <span className="text-right tabular-nums text-neutral-primary">
              {formatCount(item.mails)}통 <span className="inline-block w-12">{formatShare(item.mails, total)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 날짜별로 갈래마다 그 갈래가 든 메일 수. 한 메일이 여러 갈래에 들면 각 선에 한 번씩 센다. */
function DailyChart({ axis, rows, tags }: { axis: Axis; rows: Tagged[]; tags: TagTotal[] }) {
  const points = useMemo(() => {
    const byDay = new Map<string, Record<string, number | string>>();
    for (const row of rows) {
      const point = byDay.get(row.day) ?? { day: row.day, label: row.day.slice(5).replace("-", "/"), total: 0 };
      point.total = Number(point.total) + row.mails;
      for (const key of axis === "wake" ? row.wake : row.content) {
        point[key] = Number(point[key] ?? 0) + row.mails;
      }
      byDay.set(row.day, point);
    }
    return [...byDay.values()]
      .sort((a, b) => String(a.day).localeCompare(String(b.day)))
      .map((point) => ({ ...Object.fromEntries(tags.map((tag) => [tag.key, 0])), ...point, fullLabel: point.day }));
  }, [axis, rows, tags]);
  const labelOf = new Map(tags.map((tag) => [tag.key, tag.label]));
  return (
    <div className="mt-3 h-[260px] w-full">
      <ResponsiveContainer height="100%" width="100%">
        <LineChart data={points} margin={{ bottom: 0, left: 0, right: 8, top: 8 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis axisLine={false} dataKey="label" tick={TICK} tickLine={false} />
          <YAxis allowDecimals={false} axisLine={false} tick={TICK} tickLine={false} width={44} />
          <Tooltip
            content={
              <OpsSeriesTooltip
                describe={(key, value) =>
                  key === "total"
                    ? { color: "var(--color-neutral-1000-a20)", label: "전체 메일", value: `${formatCount(value)}통` }
                    : { label: labelOf.get(key) ?? key, value: `${formatCount(value)}통` }
                }
              />
            }
          />
          <Line
            dataKey="total"
            dot={false}
            isAnimationActive={false}
            stroke="var(--color-neutral-1000-a20)"
            strokeDasharray="4 3"
            strokeWidth={1.5}
          />
          {tags.map((tag) => (
            <Line dataKey={tag.key} dot={false} isAnimationActive={false} key={tag.key} stroke={tag.color} strokeWidth={2} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function MixView({ axis, data }: { axis: Axis; data: PeriodicContactMixResponse }) {
  const rows = useMemo(() => tagRows(data), [data]);
  const total = rows.reduce((sum, row) => sum + row.mails, 0);
  const wake = useMemo(() => totals(rows, "wake", 0), [rows]);
  const content = useMemo(() => totals(rows, "content", wake.length), [rows, wake.length]);
  if (!total) {
    return <div className="border-t border-neutral-1000-a05 py-10 text-center text-sm text-neutral-primary">메일 없음</div>;
  }
  return (
    <div className="flex flex-col gap-6 border-t border-neutral-1000-a05 pt-4">
      <div className="text-sm text-neutral-primary">
        메일 <span className="tabular-nums font-medium">{formatCount(total)}</span>통
      </div>
      <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
        <TagBars items={wake} title="왜 보냈나" total={total} />
        <TagBars items={content} title="무엇을 담았나" total={total} />
      </div>
      <div>
        <h3 className="text-sm font-medium text-neutral-primary">날짜별</h3>
        <DailyChart axis={axis} rows={rows} tags={axis === "wake" ? wake : content} />
      </div>
    </div>
  );
}

export default function OpsPeriodicContactMix() {
  const [days, setDays] = useState<PeriodicContactMixPresetDays>(28);
  const [axis, setAxis] = useState<Axis>("wake");
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams({ days: String(days) });
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicContactMixResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-contact-mix",
    queryKey: ["ops-periodic-contact-mix", days, ...exclusionTerms],
  });
  const data = query.data;
  const isFetching = query.isFetching || Boolean(data?.snapshot.refreshing);
  const range = periodicContactMixRange(days);
  return (
    <section aria-label="메일 갈래" className="pt-10">
      <div className="flex flex-col gap-4 pb-4 xl:flex-row xl:items-end xl:justify-between">
        <h2 className="flex items-center gap-1 font-hedvig text-[1.5rem] leading-none tracking-[-0.04em] text-neutral-primary">
          메일 갈래
          <InfoHint label="메일 갈래" text={SECTION_DETAIL} />
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-neutral-muted">날짜별 선</span>
            <CompactDropdown<Axis> ariaLabel="날짜별 선" className="w-[124px]" onValueChange={setAxis} options={AXIS_OPTIONS} value={axis} />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-neutral-muted">기간</span>
            <CompactDropdown<`${PeriodicContactMixPresetDays}`>
              ariaLabel={`기간 ${range.from}~${range.to}`}
              className="w-[112px]"
              onValueChange={(value) => setDays(Number(value) as PeriodicContactMixPresetDays)}
              options={PERIOD_OPTIONS}
              value={`${days}`}
            />
          </div>
          <div className="flex items-center gap-1">
            <OpsMetricSnapshotStamp snapshots={[data?.snapshot]} />
            <MuteButton
              aria-label="메일 갈래 다시 집계"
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
        <MixView axis={axis} data={data} />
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
          메일 갈래 집계 중
        </div>
      )}
    </section>
  );
}
