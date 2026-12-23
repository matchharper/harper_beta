import { useQuery } from "@tanstack/react-query";
import { Info, RefreshCw } from "lucide-react";
import { formatAbsoluteKst } from "@/components/ops/debugging/shared";
import { cx, opsTheme } from "@/components/ops/theme";
import { Badge } from "@/components/ui/badge";
import { MuteButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { Tooltips } from "@/components/ui/tooltip";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type { CareerThemeAbMetric, CareerThemeAbResponse } from "@/lib/ops/careerThemeExperiment";

const ARMS = [
  { key: "current", name: "A · 기존", dot: "bg-action", bar: "bg-action", text: "text-action" },
  { key: "dots", name: "B · Muse", dot: "bg-primary", bar: "bg-primary", text: "text-primary" },
] as const;

const percent = (value: number | null) => (value === null ? "-" : `${(value * 100).toFixed(1)}%`);
const points = (value: number) => `${Math.abs(value * 100).toFixed(1)}%p`;

function Verdict({ metric }: { metric: CareerThemeAbMetric }) {
  const { conclusion } = metric;
  if (conclusion.state === "collecting" || conclusion.delta === null) {
    return <Badge tone="neutral" variant="solid" size="sm">모으는 중</Badge>;
  }
  const higher = conclusion.delta > 0 ? "B" : "A";
  if (conclusion.state === "leader") {
    return (
      <Badge tone={higher === "B" ? "positive" : "critical"} variant="faded" size="sm">
        {higher}가 {points(conclusion.delta)} 높음 · 확실
      </Badge>
    );
  }
  return (
    <Badge tone="warning" variant="faded" size="sm">
      {conclusion.delta === 0 ? "같음" : `${higher}가 ${points(conclusion.delta)} 높지만 아직 우연일 수 있음`}
    </Badge>
  );
}

function MetricRow({ metric, primary }: { metric: CareerThemeAbMetric; primary: boolean }) {
  const scale = Math.max(metric.current.rate ?? 0, metric.dots.rate ?? 0, 0.0001);
  return (
    <div className={cx("rounded-lg p-4", primary ? "bg-bg-weak" : "bg-bg-weak/60")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Text className={cx(primary ? "text-[17px] font-semibold" : "font-semibold")}>
            {primary ? "가장 중요 · " : ""}
            {metric.label}
          </Text>
          <Tooltips text={metric.rule}>
            <span aria-label={`${metric.label} 기준`} className="inline-flex text-neutral-subtle">
              <Info className="size-3.5" />
            </span>
          </Tooltips>
          <Text tone="subtle" variant="subtle">{metric.base}</Text>
        </div>
        <Verdict metric={metric} />
      </div>
      <div className="mt-3 space-y-2">
        {ARMS.map((arm) => {
          const rate = metric[arm.key];
          return (
            <div key={arm.key} className="grid grid-cols-[88px_1fr_auto] items-center gap-3">
              <Text className={cx("font-medium", arm.text)} variant="subtle">{arm.name}</Text>
              <div className="h-3 overflow-hidden rounded-full bg-bg-default">
                <div
                  className={cx("h-full rounded-full", arm.bar)}
                  style={{ width: `${((rate.rate ?? 0) / scale) * 100}%` }}
                />
              </div>
              <div className="min-w-[112px] text-right tabular-nums">
                <span className={cx(primary ? "text-[20px]" : "text-[15px]", "font-semibold")}>
                  {percent(rate.rate)}
                </span>
                <Text as="span" className="ml-1.5" tone="subtle" variant="subtle">
                  {rate.numerator}/{rate.denominator}
                </Text>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** One card per round of the ended test, newest first; round 1 counts everyone since it began. */
const ROUNDS = [
  {
    fromRound: 2,
    title: "Career 테마 A/B · B 첫 화면을 고친 뒤",
    description:
      "끝난 시험입니다. 이제 모두 B를 봅니다. PC에서 공고로 가입하면 B에서도 채팅이 추천 옆에 함께 열리게 고친 뒤 가입한 사람만 셉니다.",
  },
  {
    fromRound: 1,
    title: "Career 테마 A/B · 기존 vs B. Muse",
    description:
      "끝난 시험입니다. 이제 모두 B를 봅니다. 새로 가입한 사람의 절반에게 B를 보여 줬고, 가입 질문을 마치고 Career 화면을 연 사람부터 셉니다.",
  },
] as const;

type CardProps = { canFetch: boolean; excludedEmails: string[] };

export function CareerThemeAbCards(props: CardProps) {
  return ROUNDS.map((round) => <CareerThemeAbCard key={round.fromRound} {...props} {...round} />);
}

/** What the Career theme test (new sign-ups, half on theme B) recorded: the few numbers that said which kept people. */
function CareerThemeAbCard({
  canFetch,
  excludedEmails,
  fromRound,
  title,
  description,
}: CardProps & (typeof ROUNDS)[number]) {
  const query = useQuery({
    queryKey: ["ops-career-theme-ab", fromRound, ...excludedEmails],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ fromRound: String(fromRound) });
      for (const value of excludedEmails) params.append("exclude", value);
      return fetchWithInternalAuth<CareerThemeAbResponse>(
        `/api/internal/debug/ab-tests/career-theme?${params.toString()}`,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) }
      );
    },
    enabled: canFetch,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const data = query.data;

  return (
    <article className={cx(opsTheme.panel, "p-4 sm:p-5")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <Text className="mt-1" tone="subtle" variant="subtle">
            {description}
          </Text>
        </div>
        <MuteButton
          aria-label={`${title} 새로고침`}
          size="sm"
          variant="transparent"
          disabled={!canFetch || query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={cx("size-3.5", query.isFetching && "animate-spin")} />
        </MuteButton>
      </div>
      {query.isPending ? <Skeleton className="mt-4 h-64 w-full" aria-label="불러오는 중" /> : null}
      {query.isError ? (
        <div className={cx(opsTheme.errorNotice, "mt-3")}>
          {query.error instanceof Error ? query.error.message : "Career 테마 A/B를 불러오지 못했습니다."}
        </div>
      ) : null}
      {data ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {ARMS.map((arm) => (
              <div key={arm.key} className="rounded-lg bg-bg-weak/60 p-3">
                <div className="flex items-center gap-1.5">
                  <span aria-hidden="true" className={cx("size-2 rounded-full", arm.dot)} />
                  <Text className={cx("font-medium", arm.text)} variant="subtle">{arm.name}</Text>
                </div>
                <div className="mt-1 text-[24px] font-semibold tabular-nums">
                  {data.people[arm.key].toLocaleString()}명
                </div>
                <Text tone="subtle" variant="subtle">
                  1인당 메시지 {data.averageChatTurns[arm.key]?.toFixed(1) ?? "-"}개
                </Text>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-2">
            {data.metrics.map((metric, index) => (
              <MetricRow key={metric.key} metric={metric} primary={index === 0} />
            ))}
          </div>
          <Text className="mt-3" tone="subtle" variant="subtle">
            {data.startedAt ? `시작 ${formatAbsoluteKst(data.startedAt)} · ` : "시험에 들어온 사람이 없습니다 · "}
            {formatAbsoluteKst(data.generatedAt)} 기준. “확실”은 두 비율 차이의 95% 구간이 0을 넘지 않을 때입니다.
            시험이 끝난 뒤에는 A였던 사람도 B를 쓰므로, 그 뒤의 행동이 A 숫자에 섞입니다.
          </Text>
        </>
      ) : null}
    </article>
  );
}
