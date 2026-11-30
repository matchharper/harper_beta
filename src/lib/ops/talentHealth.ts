import type { OpsTalentMetricInterval } from "@/lib/ops/talentMetrics";

/**
 * /ops/metrics (Talent 지표): the one-minute health check from the 11/24 handoff "Talent 지표 개선안".
 * Each bucket is one day, week (from Monday) or month in KST. A bucket still running is `partial`: drawn dashed and
 * left out of comparisons. Early-step rates count only signups whose window (24 hours, 3 or 7 days) has passed.
 */

/** 연결 목표 per unit (handoff 11/24, pending Chris's confirmation). */
export const TALENT_HEALTH_CONNECTION_GOALS: Record<OpsTalentMetricInterval, number> = {
  day: 114,
  month: 3_400,
  week: 800,
};
export const TALENT_HEALTH_APPLY_SUCCESS_GOAL = 0.9;
export const TALENT_HEALTH_SLOW_REPLY_GOAL = 0.01;
export const TALENT_HEALTH_RETENTION_W4_GOAL = 0.2;
export const TALENT_HEALTH_DELEGATED_GOAL = 0.4;

/** Period presets per unit, the default first ("최근 30일 / 18주 / 5개월"). Each ends today and includes the running unit. */
export const TALENT_HEALTH_PRESETS: Record<OpsTalentMetricInterval, number[]> = {
  day: [30, 14, 60, 90],
  month: [5, 3, 6, 12],
  week: [18, 8, 12, 26],
};

export const TALENT_HEALTH_UNIT_NAMES: Record<OpsTalentMetricInterval, string> = {
  day: "일",
  month: "개월",
  week: "주",
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;

function kstDate(valueMs: number) {
  return new Date(valueMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The dates (KST) of the last `count` units, ending today. */
export function talentHealthPresetRange(
  interval: OpsTalentMetricInterval,
  count: number,
  nowMs = Date.now()
) {
  const today = kstDate(nowMs);
  const date = new Date(`${today}T00:00:00Z`);
  if (interval === "day") {
    date.setUTCDate(date.getUTCDate() - (count - 1));
  } else if (interval === "week") {
    const sinceMonday = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - sinceMonday - (count - 1) * 7);
  } else {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - (count - 1));
  }
  return { from: date.toISOString().slice(0, 10), to: today };
}

export type TalentHealthBucket = {
  bucketStart: string;
  partial: boolean;
  externalConnections: number;
  internalConnections: number;
  activeTalents: number;
  signups: number;
  /** Signups whose 24 hours have passed, and those who sent a chat message within them. */
  firstChatBase: number;
  firstChatHits: number;
  /** Signups whose 7 days have passed, and those who connected Gmail within them. */
  gmailBase: number;
  gmailHits: number;
  /** Signups whose 3 days have passed, and those who handed an application to Harper within them. */
  delegatedBase: number;
  delegatedHits: number;
  likes: number;
  feedbacks: number;
  deletions: number;
  /** User messages, and those with no agent reply within 3 minutes (or none at all). */
  userMessages: number;
  slowReplies: number;
  replyP50Seconds: number | null;
  replyP90Seconds: number | null;
  replyAverageSeconds: number | null;
};

export type TalentHealthCohortKind = "day" | "week" | "month";

export type TalentHealthCohort = {
  cohortStart: string;
  size: number;
  /** One cell per offset (W0–W7, M0–M3, D0/1/2/3/7/14/21/28). A cell whose window has not ended has rate null. */
  cells: Array<{ offset: number; active: number; rate: number | null }>;
};

export type TalentHealthResponse = {
  filters: { from: string; interval: OpsTalentMetricInterval; to: string };
  generatedAt: string;
  buckets: TalentHealthBucket[];
  cohorts: Record<TalentHealthCohortKind, TalentHealthCohort[]>;
  /** 대신 지원 of the last 7 days: applications whose latest attempt finished, and those submitted. */
  applySuccess: {
    finished: number;
    submitted: number;
    reasons: Array<{ label: string; count: number }>;
  };
  /** 연결 요청 waiting now (without Wonderful and Sierra). */
  pendingRequests: {
    total: number;
    overSevenDays: number;
    buckets: Array<{ label: string; count: number }>;
  };
};

export type TalentHealthSeriesRow = Omit<TalentHealthBucket, "activeTalents">;

export type TalentHealthActivityRow = {
  rowType: "bucket" | "cohort";
  key: string;
  kind: TalentHealthCohortKind | null;
  offset: number | null;
  size: number | null;
  active: number;
  complete: boolean | null;
};

export type TalentHealthApplicationRow = {
  submitted: boolean;
  latestStatus: string;
  latestSubmitted: string;
  latestNeedsCode: boolean;
  latestNeedsUser: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1_000;

/** Why an application Harper ran was not submitted, from the latest attempt's receipt. */
function notSubmittedReason(row: TalentHealthApplicationRow) {
  if (row.latestStatus === "cancelled") return "취소됨";
  if (row.latestStatus === "failed") return "실행 실패";
  if (row.latestNeedsCode) return "인증 코드 필요";
  if (row.latestNeedsUser) return "사람 확인 필요 (로그인 등)";
  if (row.latestSubmitted === "unclear") return "제출 확인 안 됨";
  return "제출 전 멈춤 (양식 등)";
}

const FINISHED_STATUSES = new Set(["completed", "cancelled", "failed", "succeeded", "uncertain"]);

export function buildTalentHealth(args: {
  activity: TalentHealthActivityRow[];
  applications: TalentHealthApplicationRow[];
  filters: TalentHealthResponse["filters"];
  generatedAt: Date;
  pending: Array<{ since: string | Date }>;
  series: TalentHealthSeriesRow[];
}): TalentHealthResponse {
  const activeByBucket = new Map(
    args.activity.filter((row) => row.rowType === "bucket").map((row) => [row.key, row.active])
  );
  const buckets = args.series.map((row) => ({
    ...row,
    activeTalents: activeByBucket.get(row.bucketStart) ?? 0,
  }));

  const cohorts: TalentHealthResponse["cohorts"] = { day: [], month: [], week: [] };
  const byCohort = new Map<string, TalentHealthCohort>();
  for (const row of args.activity) {
    if (row.rowType !== "cohort" || !row.kind || row.offset === null || !row.size) continue;
    const id = `${row.kind}:${row.key}`;
    let cohort = byCohort.get(id);
    if (!cohort) {
      cohort = { cells: [], cohortStart: row.key, size: row.size };
      byCohort.set(id, cohort);
      cohorts[row.kind].push(cohort);
    }
    cohort.cells.push({
      active: row.active,
      offset: row.offset,
      rate: row.complete ? row.active / row.size : null,
    });
  }
  for (const list of Object.values(cohorts)) {
    list.sort((a, b) => a.cohortStart.localeCompare(b.cohortStart));
    for (const cohort of list) cohort.cells.sort((a, b) => a.offset - b.offset);
  }

  const finished = args.applications.filter(
    (row) => row.submitted || FINISHED_STATUSES.has(row.latestStatus)
  );
  const reasonCounts = new Map<string, number>();
  for (const row of finished) {
    if (row.submitted) continue;
    const label = notSubmittedReason(row);
    reasonCounts.set(label, (reasonCounts.get(label) ?? 0) + 1);
  }

  const nowMs = args.generatedAt.getTime();
  const waits = args.pending.map((row) => (nowMs - new Date(row.since).getTime()) / DAY_MS);
  const waitBuckets = [
    { count: waits.filter((days) => days < 7).length, label: "7일 안" },
    { count: waits.filter((days) => days >= 7 && days < 14).length, label: "7~13일" },
    { count: waits.filter((days) => days >= 14 && days < 28).length, label: "14~27일" },
    { count: waits.filter((days) => days >= 28).length, label: "28일 넘음" },
  ];

  return {
    applySuccess: {
      finished: finished.length,
      reasons: Array.from(reasonCounts, ([label, count]) => ({ count, label })).sort(
        (a, b) => b.count - a.count
      ),
      submitted: finished.filter((row) => row.submitted).length,
    },
    buckets,
    cohorts,
    filters: args.filters,
    generatedAt: args.generatedAt.toISOString(),
    pendingRequests: {
      buckets: waitBuckets,
      overSevenDays: waits.filter((days) => days >= 7).length,
      total: waits.length,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 메모 (annotations): dated notes on the charts. People write why a metric moved; deploys and log changes can fill
// them in automatically (source ≠ manual) and wait for a person's check (needs_review).

export const TALENT_HEALTH_CHARTS = {
  all: "전체 차트",
  conn: "연결",
  per: "활동 유저 100명당 연결",
  sg: "신규 가입",
  chat: "가입 24시간 안 첫 대화",
  gmail: "Gmail 연동률",
  dl: "가입 3일 안 맡김",
  au: "활동 유저",
  like: "추천 피드백 중 좋아요",
  time: "답까지 걸린 시간",
  dele: "탈퇴",
  coh: "리텐션 (가입 코호트)",
} as const;

export type TalentHealthChartScope = keyof typeof TALENT_HEALTH_CHARTS;

export const OPS_METRIC_ANNOTATION_KINDS = {
  launch: "신규 런칭",
  improvement: "기능 개선",
  experiment: "실험 (A/B)",
  incident: "버그, 장애",
  external: "외부 요인",
  insight: "지표 해석",
} as const;

export type OpsMetricAnnotationKind = keyof typeof OPS_METRIC_ANNOTATION_KINDS;

export const OPS_METRIC_ANNOTATION_SOURCES = {
  manual: "직접",
  harper_list: "Harper List",
  deploy: "배포",
  log_detect: "로그 변화",
  metric_jump: "지표 급변",
} as const;

export type OpsMetricAnnotationSource = keyof typeof OPS_METRIC_ANNOTATION_SOURCES;

export type OpsMetricAnnotation = {
  id: string;
  occurredOn: string;
  kind: OpsMetricAnnotationKind;
  title: string;
  scope: TalentHealthChartScope;
  note: string | null;
  link: string | null;
  source: OpsMetricAnnotationSource;
  status: "confirmed" | "needs_review";
  createdByEmail: string | null;
  createdAt: string;
};

export type OpsMetricAnnotationInput = {
  occurredOn: string;
  kind: OpsMetricAnnotationKind;
  title: string;
  scope: TalentHealthChartScope;
  note?: string | null;
  link?: string | null;
};
