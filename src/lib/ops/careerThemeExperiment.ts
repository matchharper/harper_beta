import {
  compareOpsAbTestRates,
  makeOpsAbTestRate,
  type OpsAbTestConclusion,
  type OpsAbTestRate,
} from "@/lib/ops/abTests";

/**
 * The Career theme test, which ran from 2026-12-17 to 2026-12-22: half of the people who signed up from this time on
 * saw theme B (Muse), the other half theme A. B is now the only design and nobody is assigned any more; the rows the
 * test left in `logs` (career_theme_ab_exposure, with `arm` and `round`) are still read here for its results.
 */
export const CAREER_THEME_AB_START = "2026-12-17T14:30:00.000Z";

export type CareerThemeArm = "current" | "dots";

/** One account in the theme test, from CAREER_THEME_AB_SQL. */
export type CareerThemeAbRow = {
  arm: CareerThemeArm;
  chat3At: string | Date | null;
  chatTurns: number;
  connectedAt: string | Date | null;
  feedbackAt: string | Date | null;
  firstAt: string | Date;
  recommended: number;
  returnedAt: string | Date | null;
  userId: string;
  viewedAt: string | Date | null;
};

export type CareerThemeAbMetricKey = "returned" | "chat3" | "viewed" | "feedback" | "connected";

export type CareerThemeAbMetric = {
  key: CareerThemeAbMetricKey;
  label: string;
  /** Who the rate is out of, in a few words. */
  base: string;
  /** What counts, for the tooltip. */
  rule: string;
  current: OpsAbTestRate;
  dots: OpsAbTestRate;
  /** delta is dots − current; a leader exists only when the 95% interval of the delta leaves zero. */
  conclusion: OpsAbTestConclusion;
};

export type CareerThemeAbResponse = {
  generatedAt: string;
  /** The first exposure anywhere (the deploy); null before anyone is in the test. */
  startedAt: string | null;
  people: Record<CareerThemeArm, number>;
  averageChatTurns: Record<CareerThemeArm, number | null>;
  metrics: CareerThemeAbMetric[];
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

const kstDay = (value: string | Date) => Math.floor((new Date(value).getTime() + KST_OFFSET_MS) / DAY_MS);

const METRICS: Array<{
  key: CareerThemeAbMetricKey;
  label: string;
  base: string;
  rule: string;
  eligible: (row: CareerThemeAbRow, today: number) => boolean;
  did: (row: CareerThemeAbRow) => boolean;
}> = [
  {
    key: "returned",
    label: "다시 찾아옴",
    base: "처음 본 날이 지난 사람 중",
    rule: "처음 본 날(한국 시간) 다음 날부터 7일 안에 Career 화면을 다시 연 사람. 오늘 처음 본 사람은 아직 셀 수 없어 뺍니다.",
    eligible: (row, today) => kstDay(row.firstAt) < today,
    did: (row) => Boolean(row.returnedAt),
  },
  {
    key: "chat3",
    label: "Harper와 3번 이상 대화",
    base: "전체 중",
    rule: "처음 본 뒤 직접 보낸 메시지(답장·추천 요청·폼 응답 포함)가 3개 이상인 사람.",
    eligible: () => true,
    did: (row) => Boolean(row.chat3At),
  },
  {
    key: "viewed",
    label: "추천 기회를 열어 봄",
    base: "추천을 받은 사람 중",
    rule: "추천받은 기회를 한 번이라도 열거나 누른 사람. 추천을 하나도 못 받은 사람은 뺍니다.",
    eligible: (row) => row.recommended > 0,
    did: (row) => Boolean(row.viewedAt),
  },
  {
    key: "feedback",
    label: "추천에 반응함",
    base: "추천을 받은 사람 중",
    rule: "추천받은 기회에 좋아요·싫어요 같은 반응을 남긴 사람.",
    eligible: (row) => row.recommended > 0,
    did: (row) => Boolean(row.feedbackAt),
  },
  {
    key: "connected",
    label: "연결 요청·지원",
    base: "전체 중",
    rule: "처음 본 뒤 회사 연결을 요청했거나 Harper에게 지원을 맡겨 확정한 사람.",
    eligible: () => true,
    did: (row) => Boolean(row.connectedAt),
  },
];

export function buildCareerThemeAb(rows: CareerThemeAbRow[], now = new Date()): CareerThemeAbResponse {
  const today = kstDay(now);
  const byArm = (arm: CareerThemeArm) => rows.filter((row) => row.arm === arm);
  const arms = { current: byArm("current"), dots: byArm("dots") };
  const rate = (list: CareerThemeAbRow[], metric: (typeof METRICS)[number]) => {
    const eligible = list.filter((row) => metric.eligible(row, today));
    return makeOpsAbTestRate(eligible.filter(metric.did).length, eligible.length);
  };
  const averageTurns = (list: CareerThemeAbRow[]) =>
    list.length ? list.reduce((sum, row) => sum + row.chatTurns, 0) / list.length : null;
  const firstAt = rows.reduce<number | null>((earliest, row) => {
    const at = new Date(row.firstAt).getTime();
    return earliest === null || at < earliest ? at : earliest;
  }, null);

  return {
    generatedAt: now.toISOString(),
    startedAt: firstAt === null ? null : new Date(firstAt).toISOString(),
    people: { current: arms.current.length, dots: arms.dots.length },
    averageChatTurns: { current: averageTurns(arms.current), dots: averageTurns(arms.dots) },
    metrics: METRICS.map((metric) => {
      const current = rate(arms.current, metric);
      const dots = rate(arms.dots, metric);
      return {
        key: metric.key,
        label: metric.label,
        base: metric.base,
        rule: metric.rule,
        current,
        dots,
        conclusion: compareOpsAbTestRates({
          first: current,
          firstVariantId: "current",
          second: dots,
          secondVariantId: "dots",
        }),
      };
    }),
  };
}
