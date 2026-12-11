// /ops/metrics/periodic-contact "주기 조절": Harper의 기본 정기 실행(career_check_in)이 그 사람이 얼마나 조용했을 때
// 메일을 보냈는지, 메일 없이 끝냈는지, 주기를 늘리거나 줄였는지. 그리고 주기를 바꾼 실행 하나하나의 이유와 그 뒤.

/** 그 실행에서 Harper가 고른 일. 주기를 바꿨으면 메일을 보냈어도 바꾼 쪽으로 센다. */
export const PERIODIC_CADENCE_CHOICES = ["mailed", "quiet", "longer", "shorter"] as const;
export type PeriodicCadenceChoice = (typeof PERIODIC_CADENCE_CHOICES)[number];

/** 마지막 행동 뒤 지난 날. 각 칸은 이 날 수 이하이고, 마지막 칸은 그 위 전부(기록을 찾지 못한 사람 포함). */
export const PERIODIC_CADENCE_SILENCE_BUCKETS = [
  { label: "0–3일", maxDays: 3 },
  { label: "4–7일", maxDays: 7 },
  { label: "8–14일", maxDays: 14 },
  { label: "15–28일", maxDays: 28 },
  { label: "29–56일", maxDays: 56 },
  { label: "57일 이상", maxDays: Infinity },
] as const;

/** 마지막 행동 뒤 받은 정기 메일 수. 각 칸은 이 수 이하. */
export const PERIODIC_CADENCE_MAIL_BUCKETS = [
  { label: "0통", max: 0 },
  { label: "1통", max: 1 },
  { label: "2통", max: 2 },
  { label: "3–4통", max: 4 },
  { label: "5통 이상", max: Infinity },
] as const;

/** 실행 뒤 이 날 수 안에 본인이 무언가 했으면 돌아온 것으로 센다. 가장 짧게 늘린 주기(7일)에 맞췄다. */
export const PERIODIC_CADENCE_RETURN_DAYS = 7;

/** 마지막 행동을 찾는 범위: 기간 시작 전 이 날 수부터. 그 안에 없으면 가장 오래 조용한 칸에 넣는다. */
export const PERIODIC_CADENCE_LOOKBACK_DAYS = 120;

/** 사람별 띠가 보여 주는 범위: 주기를 바꾼 때를 기준으로 앞뒤 날 수. */
export const PERIODIC_CADENCE_PERSON_DAYS = { after: 21, before: 45 } as const;

export function silenceBucketOf(days: number | null) {
  if (days === null) return PERIODIC_CADENCE_SILENCE_BUCKETS.length - 1;
  return PERIODIC_CADENCE_SILENCE_BUCKETS.findIndex((bucket) => days <= bucket.maxDays);
}

export function mailBucketOf(mails: number) {
  return PERIODIC_CADENCE_MAIL_BUCKETS.findIndex((bucket) => mails <= bucket.max);
}

/** 조용한 기간 칸 × 받은 메일 칸 × 고른 일 하나의 실행 수와 그 뒤. */
export type PeriodicCadenceCell = {
  silence: number;
  mails: number;
  choice: PeriodicCadenceChoice;
  runs: number;
  /** 실행 뒤 돌아온 것을 셀 날이 다 지난 실행. 돌아온 비율의 분모다. */
  eligible: number;
  returned: number;
  /** 날이 다 지났고 수신 거부 기록이 있는 기간의 실행. 수신 거부 비율의 분모다. */
  unsubscribeEligible: number;
  unsubscribed: number;
};

/** 하루(실행이 만들어진 KST 날짜)에 고른 일별 실행 수. */
export type PeriodicCadenceDay = { day: string } & Record<PeriodicCadenceChoice, number>;

/** 주기를 바꾼 정기 실행 하나. */
export type PeriodicCadenceChange = {
  runId: string;
  at: string;
  userId: string;
  name: string;
  fromDays: number | null;
  toDays: number;
  /** 같은 실행에서 메일도 보냈는가. */
  mailed: boolean;
  /** 실행 때 마지막 행동 뒤 지난 날. 범위 안에서 행동을 찾지 못하면 null. */
  silenceDays: number | null;
  /** 마지막 행동 뒤 받은 정기 메일 수. */
  unansweredMails: number;
  /** 옛 런타임이 변경 기록에 남긴 이유, 없으면 그 실행의 마지막 글(결론), 그것도 없으면 예약 지시문. */
  reason: string | null;
  reasonSource: "operation" | "conclusion" | "instruction" | null;
  /** 실행 뒤 처음 한 행동. */
  nextActionAt: string | null;
  /** 돌아온 것을 셀 날이 다 지났는가. */
  eligible: boolean;
  unsubscribedAt: string | null;
};

/**
 * 주기 조절이 어긋난 사람을 세는 두 경보 지표의 기준.
 * - 오래 조용한데 계속 받음: silentDays 넘게 본인 행동도 메일 열람도 없는데, 그동안 Harper 메일을 minMails통 이상 받았다.
 * - 돌아왔는데 늘린 주기 그대로: Harper가 스스로 늘린 기본 실행 주기가 그대로인데, recentDays 안에 본인 행동(가입 포함)이 있다.
 */
export const PERIODIC_CADENCE_WATCH = { minMails: 4, recentDays: 14, silentDays: 28 } as const;

export type PeriodicCadenceWatchKey = "overContact" | "staleLonger";

/** 경보 지표에 걸린 사람 한 명의 지금 상태. */
export type PeriodicCadenceWatchPerson = {
  userId: string;
  name: string;
  /** 마지막 본인 행동(가입 포함). 찾는 범위(PERIODIC_CADENCE_LOOKBACK_DAYS + 기간) 밖이면 null. */
  lastActionAt: string | null;
  /** 지난 silentDays 동안 받은 Harper 메일 수. */
  recentMails: number;
  lastOpenAt: string | null;
  /** 지금 기본 실행 예약의 간격. */
  intervalDays: number | null;
  /** Harper가 마지막으로 주기를 늘린 때와 그 전후 주기. staleLonger에만 있다. */
  changedAt: string | null;
  fromDays: number | null;
  toDays: number | null;
  /** 늘린 뒤에 본인 행동이 있었는가. */
  actedAfterChange: boolean;
  reason: string | null;
};

export type PeriodicCadenceWatch = {
  /**
   * 날마다 그날이 끝날 때(오늘은 지금) 지표에 걸린 사람 수. 메일 기록이 시작된 뒤 silentDays가 지나지 않은 날은
   * overContact를 셀 수 없어 null이다.
   */
  days: Array<{ day: string } & Record<PeriodicCadenceWatchKey, number | null>>;
  /** 지금 걸린 사람. 오래 조용한 사람부터, 늘린 지 오래된 사람부터. */
  people: Record<PeriodicCadenceWatchKey, PeriodicCadenceWatchPerson[]>;
  /** 지금의 분모: silentDays 넘게 행동도 열람도 없는 사람, recentDays 안에 행동한 사람(기본 실행이 켜진 사람만). */
  base: Record<PeriodicCadenceWatchKey, number>;
};

/**
 * Harper가 정기 실행 밖에서 스스로 바꾼 기본 실행 주기(그 사람의 메시지 없이). 대개 그 사람이 돌아온 날의 밤 돌아보기가
 * 정기 실행이 늘린 주기를 되돌린 것이다. 실행 ID가 남은 변경만 읽는다(12/10 뒤).
 */
export type PeriodicCadenceOtherChange = {
  at: string;
  userId: string;
  name: string;
  /** 바로 앞 변경의 주기. 앞 변경이 없으면 null. */
  fromDays: number | null;
  toDays: number;
  /** 바꾼 실행의 trigger(career_memory_review 등). */
  trigger: string;
  /** 변경 기록의 이유, 없으면 그 실행의 마지막 글. */
  reason: string | null;
};

export type PeriodicCadenceMetricsResponse = {
  cells: PeriodicCadenceCell[];
  days: PeriodicCadenceDay[];
  /** 최근 것부터. */
  changes: PeriodicCadenceChange[];
  /** 최근 것부터. 이전 배포가 저장한 집계에는 없다. */
  otherChanges?: PeriodicCadenceOtherChange[];
  /** 이전 배포가 저장한 집계에는 없다. */
  watch?: PeriodicCadenceWatch;
  filters: { from: string; to: string };
};

/** 사람 한 명의 띠: 본인 행동, Harper 정기 메일, 메일 없이 끝난 정기 실행, 주기 변경. */
export type PeriodicCadencePersonResponse = {
  from: string;
  to: string;
  /** 본인이 무언가 한 날(방문은 하루 한 번으로 묶음)과 채팅·메일 답장. */
  actions: Array<{ at: string; kind: "visit" | "chat" | "reply" }>;
  mails: string[];
  quietRuns: string[];
  changes: Array<{ at: string; fromDays: number | null; toDays: number }>;
};
