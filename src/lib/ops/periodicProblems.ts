// /ops/metrics/periodic-contact "문제 상황": 기본 정기 실행(career_check_in)에서 보통 문제로 보는 경우를 미리 정해 두고,
// 화면 기간에 몇 명에게 몇 번 있었는지 센다. 무엇을 세는지는 periodicProblems.server.ts의 SQL이 정본이다.

/** 좋은 후보로 보는 fit(0~100)과, 그런 후보가 몇 개면 "보낼 만했다"로 보는가. */
export const PERIODIC_PROBLEM_STRONG_FIT = 80;
export const PERIODIC_PROBLEM_STRONG_COUNT = 2;
/** "가입 초기"로 보는 날 수. 이 안의 정기 실행만 본다. */
export const PERIODIC_PROBLEM_EARLY_DAYS = 20;
/** 첫 주로 보는 날 수(보통 3·6일째 정기 실행). */
export const PERIODIC_PROBLEM_FIRST_WEEK_DAYS = 7;
/** 좋아요 뒤 며칠 안의 정기 실행을 보는가. */
export const PERIODIC_PROBLEM_LIKE_DAYS = 7;
/** 이 기간 안에 무엇이든 했으면 "활동 중"으로 본다(proactive-contact skill의 약 4주). */
export const PERIODIC_PROBLEM_ACTIVE_DAYS = 28;
/** 문제 하나에 내려 주는 사례 수(최근 것부터). */
export const PERIODIC_PROBLEM_CASE_LIMIT = 30;

export const PERIODIC_PROBLEM_KEYS = [
  "strong_unsent",
  "first_week_unsent",
  "twice_unsent",
  "unsent_after_like",
  "no_reason",
  "unsent_mail",
  "lengthened_active",
] as const;
export type PeriodicProblemKey = (typeof PERIODIC_PROBLEM_KEYS)[number];

/** 문제에 해당한 한 번(정기 실행 하나, 주기 변경은 변경 하나). */
export type PeriodicProblemCase = {
  /** 정기 실행 ID. 주기 변경은 그 변경을 한 실행을 모르면 null. */
  runId: string | null;
  userId: string;
  name: string;
  country: string;
  /** 실행이 만들어진 시각(주기 변경은 바꾼 시각). */
  at: string;
  /** 가입 뒤 며칠째(0부터). */
  day: number;
  /** Harper가 그 실행에서 남긴 마지막 글(주기 변경은 바꾼 이유). 없으면 null. */
  note: string | null;
  /** 좋은 후보: 입력에 들어간 후보 중 기준 이상인 fit들. */
  strongFits?: number[];
  /** 주기 변경: 바꾸기 전·후 간격(일). */
  fromDays?: number;
  toDays?: number;
};

export type PeriodicProblem = {
  key: PeriodicProblemKey;
  /** 나라별 사람 수와 횟수. 한 사람은 한 나라라 나라끼리 더할 수 있다. */
  countries: Array<{ country: string; count: number; people: number }>;
  /** KST 날짜·나라별 횟수. */
  days: Array<{ country: string; count: number; day: string }>;
  /** 최근 것부터 최대 PERIODIC_PROBLEM_CASE_LIMIT개. */
  cases: PeriodicProblemCase[];
};

export type PeriodicProblemsResponse = {
  problems: PeriodicProblem[];
  /** 좋은 후보를 보려고 후보 목록을 다시 만들어야 하는데 아직 못 만든 실행 수. 다음 집계가 이어서 만든다. */
  rebuildPending: number;
  filters: { from: string; to: string };
};
