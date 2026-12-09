import { useMemo, useState } from "react";
import { Info, LoaderCircle, RefreshCw } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cx, opsTheme } from "@/components/ops/theme";
import { MuteButton } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { Tooltips } from "@/components/ui/tooltip";
import { OpsChartTooltipBox, type OpsChartTooltipRow } from "@/components/ops/metrics/OpsChartTooltip";
import OpsMetricSnapshotStamp from "@/components/ops/metrics/OpsMetricSnapshotStamp";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { isInternalEmail } from "@/lib/internalAccess";
import {
  PERIODIC_MAIL_PRESET_DAYS,
  PERIODIC_MAIL_REACTION_HOURS,
  PERIODIC_MAIL_UNSUBSCRIBE_SINCE,
  type PeriodicMailDay,
  type PeriodicMailMetricsResponse,
  type PeriodicMailPresetDays,
} from "@/lib/ops/periodicMailMetrics";
import { useAuthStore } from "@/store/useAuthStore";
import { useOpsInternalDataExclusionStore } from "@/store/useOpsInternalDataExclusionStore";

const H = PERIODIC_MAIL_REACTION_HOURS;

const SECTION_DETAIL = `Harper의 기본 정기 실행(외부 기회 탐색 예약 career_check_in)이 날마다 몇 명에게 돌았고, 그중 몇 명에게 메일이 갔고, 메일을 받은 사람이 ${H}시간 안에 무엇을 했는지 봅니다. 사용자가 직접 부탁한 예약, 하루 확인, 가입 직후 첫 추천 메시지는 세지 않습니다. 날짜는 실행이 만들어진 KST 날짜이고, 한 사람이 하루에 여러 번 돌아도 한 명입니다. 팀·테스트 계정과 위 제외어에 걸린 이메일은 뺍니다.`;

const GRID = "color-mix(in srgb, var(--color-neutral-1000) 6%, transparent)";
const TICK = { fill: "var(--color-neutral-soft)" };

type Point = PeriodicMailDay & { fullLabel: string; label: string };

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

function sum(days: PeriodicMailDay[], key: keyof PeriodicMailDay) {
  return days.reduce((total, day) => total + Number(day[key] ?? 0), 0);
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

function SummaryCell({
  children,
  detail,
  label,
  sub,
}: {
  children: React.ReactNode;
  detail: string;
  label: string;
  sub?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 px-1 py-4 md:px-5 md:first:pl-0">
      <div className={`${opsTheme.eyebrow} flex items-center gap-0.5`}>
        <span>{label}</span>
        <InfoHint label={label} text={detail} />
      </div>
      <div className="mt-2 text-[26px] font-semibold tracking-[-0.04em] text-neutral-primary tabular-nums">
        {children}
      </div>
      {sub ? <div className="mt-1 text-xs tabular-nums text-neutral-primary">{sub}</div> : null}
    </div>
  );
}

const RETURNED_DETAIL = `분모는 메일을 받은 사람입니다(정기 실행이 돈 전체가 아닙니다). 분자는 메일이 나간 뒤 ${H}시간 안에 Harper로 돌아온 사람으로, 둘 중 하나라도 하면 셉니다.
· Harper 방문: 로그인했거나 Career 웹 화면에서 무언가 한 사람(화면 열기, 버튼 클릭, 채팅 보내기, 기회 보기 등 그 사람이 남긴 기록)
· 메일 답장: Harper 메일에 답장을 보낸 사람
메일 열람만 한 사람은 세지 않습니다. ${H}시간이 다 지난 날만 셉니다.`;

function Summary({ data }: { data: PeriodicMailMetricsResponse }) {
  const complete = data.days.filter((day) => day.windowComplete);
  const started = sum(data.days, "started");
  const mailed = sum(data.days, "mailed");
  const completeMailed = sum(complete, "mailed");
  const returned = sum(complete, "returned");
  const unsubscribeDays = complete.filter((day) => day.day >= PERIODIC_MAIL_UNSUBSCRIBE_SINCE);
  const unsubscribed = sum(unsubscribeDays, "unsubscribed");
  const unsubscribeMailed = sum(unsubscribeDays, "mailed");
  return (
    <div className="grid border-t border-neutral-1000-a05 md:grid-cols-2 md:divide-x md:divide-neutral-1000-a05 xl:grid-cols-4">
      <SummaryCell
        detail="지금 정기 실행 예약이 켜진 사람입니다. 아래 줄은 그중 다음 실행 시각이 하루 넘게 지났는데 돌지 않은 사람으로, 0이 아니면 스케줄러나 실행 큐를 봐야 합니다. 연락을 멈췄거나 가입을 마치지 않고 두 번 돈 사람은 예약이 멈춰 있어 세지 않습니다."
        label="정기 실행이 켜진 사람"
        sub={
          <span className={data.schedules.overdue > 0 ? "text-critical" : undefined}>
            하루 넘게 밀림 {formatCount(data.schedules.overdue)}명
          </span>
        }
      >
        {formatCount(data.schedules.active)}
      </SummaryCell>
      <SummaryCell
        detail="기간 동안 날마다 정기 실행이 돈 사람을 더한 값 중 그 실행이 메일을 보낸 비율입니다. Harper는 알릴 것이 없으면 메일 없이 끝낼 수 있고, 실행 전에 그 사람이 먼저 행동하면 실행이 취소됩니다."
        label="정기 실행 중 메일 보낸 비율"
        sub={`메일 받음 ${formatCount(mailed)}명 / 실행 ${formatCount(started)}명`}
      >
        {formatPercent(rate(mailed, started))}
      </SummaryCell>
      <SummaryCell
        detail={RETURNED_DETAIL}
        label={`메일 받고 ${H}시간 안에 돌아온 사람`}
        sub={`돌아옴 ${formatCount(returned)}명 / 메일 받음 ${formatCount(completeMailed)}명`}
      >
        {formatPercent(rate(returned, completeMailed))}
      </SummaryCell>
      <SummaryCell
        detail={`메일을 받은 사람 중 ${H}시간 안에 Career 메일 수신을 끈 사람입니다. ${H}시간이 다 지난 날만 셉니다. 수신 거부 기록은 ${PERIODIC_MAIL_UNSUBSCRIBE_SINCE}에 시작해 그 전 날은 분모에서도 뺍니다.`}
        label={`메일 받고 ${H}시간 안에 수신 거부`}
        sub={`수신 거부 ${formatCount(unsubscribed)}명 / 메일 받음 ${formatCount(unsubscribeMailed)}명`}
      >
        {formatPercent(rate(unsubscribed, unsubscribeMailed))}
      </SummaryCell>
    </div>
  );
}

function ChartFrame({
  children,
  detail,
  legend,
  title,
  wide = false,
}: {
  children: React.ReactElement;
  detail: string;
  legend: Array<{ color: string; dashed?: boolean; label: string }>;
  title: string;
  wide?: boolean;
}) {
  return (
    <section className={cx("min-w-0 border-t border-neutral-1000-a05 py-5", wide && "lg:col-span-2")}>
      <div className="flex items-center gap-0.5 text-sm font-medium text-neutral-primary">
        {title}
        <InfoHint label={title} text={detail} />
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
      <div className="mt-3 h-[260px] w-full">
        <ResponsiveContainer height="100%" width="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </section>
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
  return (
    <ChartFrame
      detail="막대 전체가 그날 정기 실행이 돈 사람이고, 그 안의 진한 부분이 메일을 받은 사람입니다. 선은 메일 받은 사람 ÷ 실행이 돈 사람입니다. 마우스를 올리면 실행이 모두 취소된 사람도 보입니다."
      legend={[
        { color: MAILED_COLOR, label: "메일 받은 사람" },
        { color: RUN_ONLY_COLOR, label: "실행만 돈 사람" },
        { color: MAIL_RATE_COLOR, dashed: true, label: "메일 보낸 비율" },
      ]}
      title="정기 실행이 돈 사람과 메일 받은 사람"
    >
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
    </ChartFrame>
  );
}

const OPENED_COLOR = "var(--color-blue-500)";
const UNSUBSCRIBED_COLOR = "var(--color-red-300)";

function ReadingChart({ points }: { points: Point[] }) {
  const data = points.map((point) => ({
    ...point,
    openRate: point.windowComplete ? rate(point.opened, point.mailed) : null,
    unsubscribedDrawn:
      point.windowComplete && point.day >= PERIODIC_MAIL_UNSUBSCRIBE_SINCE ? point.unsubscribed : null,
  }));
  return (
    <ChartFrame
      detail={`분모는 그날 메일을 받은 사람입니다. 열람은 메일 뒤 ${H}시간 안에 Resend가 열람을 기록한 사람이고, Apple 메일은 받기만 해도 열람으로 잡혀 실제보다 높습니다. 수신 거부는 ${H}시간 안에 Career 메일 수신을 끈 사람 수이고, 기록이 시작된 ${PERIODIC_MAIL_UNSUBSCRIBE_SINCE} 전은 비웁니다. ${H}시간이 다 지나지 않은 최근 날은 비웁니다.`}
      legend={[
        { color: OPENED_COLOR, dashed: true, label: "열람한 비율" },
        { color: UNSUBSCRIBED_COLOR, label: "수신 거부한 사람" },
      ]}
      title={`메일을 열고, 끄는가 (메일 받은 사람 중 ${H}시간 안)`}
    >
      <ComposedChart data={data} margin={{ left: 0, right: 6, top: 8 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis axisLine={false} dataKey="label" fontSize={11} minTickGap={20} tick={TICK} tickLine={false} />
        <YAxis axisLine={false} domain={[0, 1]} fontSize={11} tick={TICK} tickFormatter={axisPercent} tickLine={false} width={46} yAxisId="left" />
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
        <Tooltip
          content={
            <PointTooltip
              rows={(point) => [
                { color: "var(--color-neutral-600)", key: "mailed", label: "메일 받은 사람", value: `${formatCount(point.mailed)}명` },
                {
                  color: OPENED_COLOR,
                  key: "opened",
                  label: "열람",
                  value: `${formatCount(point.opened)}명 · ${formatPercent(rate(point.opened, point.mailed))}`,
                },
                {
                  color: UNSUBSCRIBED_COLOR,
                  key: "unsubscribed",
                  label: "수신 거부",
                  value: `${formatCount(point.unsubscribed)}명 · ${formatPercent(rate(point.unsubscribed, point.mailed))}`,
                },
              ]}
            />
          }
        />
        <Bar dataKey="unsubscribedDrawn" fill={UNSUBSCRIBED_COLOR} isAnimationActive={false} maxBarSize={8} yAxisId="right" />
        <Line dataKey="openRate" dot={false} isAnimationActive={false} stroke={OPENED_COLOR} strokeWidth={2} yAxisId="left" />
      </ComposedChart>
    </ChartFrame>
  );
}

const ACTIONS: Array<{ color: string; detail: string; key: keyof PeriodicMailDay; label: string; strong?: boolean }> = [
  {
    color: "var(--color-primary)",
    detail: "Harper 방문 또는 메일 답장 중 하나라도 한 사람(요약의 '돌아온 사람')",
    key: "returned",
    label: "돌아옴 (방문 또는 메일 답장)",
    strong: true,
  },
  { color: "var(--color-blue-500)", detail: "로그인했거나 Career 웹 화면에서 무언가 한 사람", key: "visited", label: "Harper 방문" },
  { color: "var(--color-green-600)", detail: "Harper 채팅에 메시지를 보낸 사람(채팅 버튼 포함)", key: "chatted", label: "채팅 보냄" },
  { color: "var(--color-yellow-600)", detail: "Harper 메일에 답장한 사람", key: "replied", label: "메일 답장" },
  { color: "var(--color-blue-200)", detail: "추천 기회를 누르거나 좋아요·싫어요·저장한 사람", key: "opportunity", label: "기회 클릭·평가" },
  { color: "var(--color-neutral-600)", detail: "'Harper와 지원하기'를 누른 사람", key: "applied", label: "Harper와 지원하기" },
];

function ActionsChart({ points }: { points: Point[] }) {
  const data = points.map((point) => ({
    ...point,
    ...Object.fromEntries(
      ACTIONS.map((action) => [
        `${action.key}Rate`,
        point.windowComplete ? rate(Number(point[action.key]), point.mailed) : null,
      ])
    ),
  }));
  return (
    <ChartFrame
      detail={`분모는 그날 정기 실행 메일을 받은 사람이고, 각 선은 그중 메일이 나간 뒤 ${H}시간 안에 그 행동을 한 사람의 비율입니다. 한 사람이 여러 행동을 하면 각 선에 모두 셉니다. 채팅·기회 클릭·지원하기는 Harper 화면에서 하므로 'Harper 방문'에도 들어갑니다.\n${ACTIONS.map((action) => `· ${action.label}: ${action.detail}`).join("\n")}\n${H}시간이 다 지나지 않은 최근 날은 비웁니다.`}
      legend={ACTIONS.map((action) => ({ color: action.color, dashed: true, label: action.label }))}
      title={`메일 받은 사람이 ${H}시간 안에 한 일 (분모: 그날 메일 받은 사람)`}
      wide
    >
      <ComposedChart data={data} margin={{ left: 0, right: 6, top: 8 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis axisLine={false} dataKey="label" fontSize={11} minTickGap={20} tick={TICK} tickLine={false} />
        <YAxis axisLine={false} domain={[0, "auto"]} fontSize={11} tick={TICK} tickFormatter={axisPercent} tickLine={false} width={46} />
        <Tooltip
          content={
            <PointTooltip
              rows={(point) => [
                { color: "var(--color-neutral-1000-a10)", key: "mailed", label: "메일 받은 사람", value: `${formatCount(point.mailed)}명` },
                ...ACTIONS.map((action) => {
                  const count = Number(point[action.key]);
                  return {
                    color: action.color,
                    key: action.key,
                    label: action.label,
                    value: `${formatCount(count)}명 · ${formatPercent(rate(count, point.mailed))}`,
                  };
                }),
              ]}
            />
          }
        />
        {ACTIONS.map((action) => (
          <Line
            dataKey={`${action.key}Rate`}
            dot={false}
            isAnimationActive={false}
            key={action.key}
            stroke={action.color}
            strokeWidth={action.strong ? 2.5 : 1.5}
          />
        ))}
      </ComposedChart>
    </ChartFrame>
  );
}

/** Summary and charts for one loaded result. */
export function OpsPeriodicMailMetricsView({ data }: { data: PeriodicMailMetricsResponse }) {
  const points = useMemo<Point[]>(
    () =>
      data.days.map((day) => ({
        ...day,
        fullLabel: `${day.day}${day.windowComplete ? "" : ` · ${H}시간이 아직 안 지남`}`,
        label: `${Number(day.day.slice(5, 7))}/${Number(day.day.slice(8, 10))}`,
      })),
    [data.days]
  );
  return (
    <>
      <Summary data={data} />
      <div className="grid pb-8 lg:grid-cols-2 lg:gap-x-8">
        <SendingChart points={points} />
        <ReadingChart points={points} />
        <ActionsChart points={points} />
      </div>
    </>
  );
}

export default function OpsPeriodicMailMetrics() {
  const [days, setDays] = useState<PeriodicMailPresetDays>(30);
  const authLoading = useAuthStore((state) => state.loading);
  const userEmail = useAuthStore((state) => state.user?.email);
  const exclusionTerms = useOpsInternalDataExclusionStore((state) => state.emailExclusionTerms);
  const params = new URLSearchParams({ days: String(days) });
  for (const value of exclusionTerms) params.append("excludedEmail", value);
  const query = useOpsMetricSnapshotQuery<PeriodicMailMetricsResponse>({
    enabled: !authLoading && isInternalEmail(userEmail),
    params,
    path: "/api/internal/ops/metrics/periodic-mail",
    queryKey: ["ops-periodic-mail", days, ...exclusionTerms],
  });
  const data = query.data;
  const isFetching = query.isFetching || Boolean(data?.snapshot.refreshing);
  return (
    <section aria-label="정기 실행과 메일" className="mt-10 border-t border-neutral-1000-a10 pt-6">
      <div className="flex flex-col gap-4 pb-4 xl:flex-row xl:items-end xl:justify-between">
        <h2 className="flex items-center gap-1 font-hedvig text-[1.5rem] leading-none tracking-[-0.04em] text-neutral-primary">
          정기 실행과 메일
          <InfoHint label="정기 실행과 메일" text={SECTION_DETAIL} />
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            activeValue={String(days)}
            className="w-fit"
            items={PERIODIC_MAIL_PRESET_DAYS.map((value) => ({ label: `${value}일`, value: String(value) }))}
            onValueChange={(value) => setDays(Number(value) as PeriodicMailPresetDays)}
            size="small"
            variant="borderless"
          />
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
      {data ? (
        <OpsPeriodicMailMetricsView data={data} />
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
