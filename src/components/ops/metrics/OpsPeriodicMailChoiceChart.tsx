import { useMemo } from "react";
import { Info, LoaderCircle } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MuteButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { OpsChartTooltipBox } from "@/components/ops/metrics/OpsChartTooltip";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import type { PeriodicMailChoiceResponse } from "@/lib/ops/periodicMailChoice";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

// /ops/update-metrics '메일 선택지 버튼'과 같은 집계와 색. 묶음(하루·3일·1주)은 위 섹션의 점을 그대로 쓴다.

const DETAIL =
  "/ops/update-metrics '메일 선택지 버튼'과 같은 값입니다. 막대는 Harper가 정기 실행(예약·일일 실행)에서 보낸 메일을 선택지 버튼이 있는 것과 없는 것으로 나눠 보낸 날로 셉니다. 선은 그 메일 중 72시간 안에 그 메일에 답장이 온 비율입니다. 답장은 같은 제목의 Harper 메일(없으면 그 전 마지막 Harper 메일)에 온 것으로 보고, 다른 메일에 온 답장은 세지 않습니다. 보낸 지 72시간이 안 된 메일은 지금까지 온 답장만 셉니다. 사용자가 부탁한 예약과 하루 확인 메일도 들어가므로 막대가 왼쪽 '메일 받은 사람'보다 조금 많을 수 있고, 이 섹션의 나라 선택은 적용되지 않습니다.";

const GRID = "color-mix(in srgb, var(--color-neutral-1000) 6%, transparent)";
const TICK = { fill: "var(--color-neutral-soft)" };
const CHOICE_BAR = "color-mix(in srgb, var(--color-action) 45%, transparent)";
const PLAIN_BAR = "var(--color-neutral-1000-a10)";
const CHOICE_LINE = "var(--color-primary)";
const PLAIN_LINE = "var(--color-positive)";

type Bucket = { day: string; fullLabel: string; label: string };
type ChoicePoint = Bucket & {
  choiceEmails: number;
  choiceReplied: number;
  choiceRate: number | null;
  plainEmails: number;
  plainReplied: number;
  plainRate: number | null;
};

function rate(part: number, whole: number) {
  return whole > 0 ? part / whole : null;
}

function formatCount(value: number) {
  return value.toLocaleString("ko-KR");
}

function formatPercent(value: number | null) {
  return value === null ? "" : `${(value * 100).toFixed(1)}%`;
}

/** Days summed into the section's buckets: a day belongs to the last bucket that starts on or before it. */
function choicePoints(buckets: readonly Bucket[], days: PeriodicMailChoiceResponse["days"]): ChoicePoint[] {
  const points = buckets.map((bucket) => ({
    ...bucket,
    choiceEmails: 0,
    choiceRate: null,
    choiceReplied: 0,
    plainEmails: 0,
    plainRate: null,
    plainReplied: 0,
  }));
  for (const day of days) {
    let index = -1;
    for (let i = 0; i < points.length && points[i].day <= day.day; i += 1) index = i;
    const point = points[index];
    if (!point) continue;
    point.choiceEmails += day.choiceEmails;
    point.choiceReplied += day.choiceReplied;
    point.plainEmails += day.plainEmails;
    point.plainReplied += day.plainReplied;
  }
  return points.map((point) => ({
    ...point,
    choiceRate: rate(point.choiceReplied, point.choiceEmails),
    plainRate: rate(point.plainReplied, point.plainEmails),
  }));
}

export default function OpsPeriodicMailChoiceChart({
  buckets,
  from,
  to,
}: {
  buckets: readonly Bucket[];
  from: string;
  to: string;
}) {
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams({ from, to });
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicMailChoiceResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-mail-choice",
    queryKey: ["ops-periodic-mail-choice", from, to, ...exclusionTerms],
  });
  const days = query.data?.days;
  const points = useMemo(() => (days ? choicePoints(buckets, days) : []), [buckets, days]);
  const legend = [
    { color: CHOICE_BAR, label: "버튼 메일" },
    { color: PLAIN_BAR, label: "버튼 없는 메일" },
    { color: CHOICE_LINE, label: "버튼 메일 답장", line: true },
    { color: PLAIN_LINE, label: "버튼 없는 메일 답장", line: true },
  ];
  return (
    <section className="min-w-0 border-t border-neutral-1000-a05 py-5">
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        메일 선택지 버튼
        <Tooltips side="top" text={DETAIL}>
          <MuteButton aria-label="메일 선택지 버튼 설명" className="-my-1" size="sm" variant="transparent">
            <Info aria-hidden className="h-3 w-3" />
          </MuteButton>
        </Tooltips>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-primary">
        {legend.map((item) => (
          <span className="inline-flex items-center gap-1.5" key={item.label}>
            <span
              className={item.line ? "h-0.5 w-3" : "h-2 w-2 rounded-sm"}
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </div>
      <div className="mt-3 h-[260px] w-full">
        {days ? (
          <ResponsiveContainer height="100%" width="100%">
            <ComposedChart data={points} margin={{ left: 0, right: 6, top: 8 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis axisLine={false} dataKey="label" fontSize={11} minTickGap={20} tick={TICK} tickLine={false} />
              <YAxis axisLine={false} fontSize={11} tick={TICK} tickFormatter={formatCount} tickLine={false} width={46} yAxisId="left" />
              <YAxis
                axisLine={false}
                fontSize={11}
                orientation="right"
                tick={TICK}
                tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
                tickLine={false}
                width={40}
                yAxisId="right"
              />
              <Tooltip
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as ChoicePoint | undefined;
                  if (!active || !point) return null;
                  return (
                    <OpsChartTooltipBox
                      point={{ date: point.day }}
                      rows={[
                        { color: CHOICE_BAR, key: "choiceEmails", label: "버튼 메일", value: `${formatCount(point.choiceEmails)}통` },
                        { color: PLAIN_BAR, key: "plainEmails", label: "버튼 없는 메일", value: `${formatCount(point.plainEmails)}통` },
                        {
                          color: CHOICE_LINE,
                          key: "choiceRate",
                          label: "버튼 메일 답장",
                          value: `${formatPercent(point.choiceRate)} · ${formatCount(point.choiceReplied)}통`,
                        },
                        {
                          color: PLAIN_LINE,
                          key: "plainRate",
                          label: "버튼 없는 메일 답장",
                          value: `${formatPercent(point.plainRate)} · ${formatCount(point.plainReplied)}통`,
                        },
                        {
                          color: "var(--color-neutral-600)",
                          key: "replies",
                          label: "답장 온 메일",
                          value: `${formatCount(point.choiceReplied + point.plainReplied)}통`,
                        },
                      ]}
                      title={point.fullLabel}
                    />
                  );
                }}
              />
              <Bar dataKey="choiceEmails" fill={CHOICE_BAR} isAnimationActive={false} maxBarSize={28} stackId="mail" yAxisId="left" />
              <Bar
                dataKey="plainEmails"
                fill={PLAIN_BAR}
                isAnimationActive={false}
                maxBarSize={28}
                radius={[2, 2, 0, 0]}
                stackId="mail"
                yAxisId="left"
              />
              <Line dataKey="choiceRate" dot={false} isAnimationActive={false} stroke={CHOICE_LINE} strokeWidth={2} yAxisId="right" />
              <Line dataKey="plainRate" dot={false} isAnimationActive={false} stroke={PLAIN_LINE} strokeWidth={2} yAxisId="right" />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-critical">
            {query.error instanceof Error ? query.error.message : <LoaderCircle className="h-4 w-4 animate-spin text-neutral-muted" />}
          </div>
        )}
      </div>
    </section>
  );
}
