// /ops/metrics/archived 맨 아래 "정기 실행과 메일": Harper의 기본 정기 실행(career_check_in 예약)이 날마다 몇 명에게
// 돌았고, 그중 몇 명에게 메일이 갔고, 메일을 받은 사람이 72시간 안에 무엇을 했는지.

export const PERIODIC_MAIL_PRESET_DAYS = [14, 30, 60, 90] as const;
export type PeriodicMailPresetDays = (typeof PERIODIC_MAIL_PRESET_DAYS)[number];

/** 메일을 받은 뒤 반응을 세는 시간. 기본 주기(3일)와 같다. */
export const PERIODIC_MAIL_REACTION_HOURS = 72;

/** 수신 거부 기록(talent_setting.career_email_unsubscribed_at)이 시작된 KST 날짜. 그 전 날은 비운다. */
export const PERIODIC_MAIL_UNSUBSCRIBE_SINCE = "2026-12-02";

/** 한 KST 날짜의 사람 수. 한 사람이 그날 여러 번 돌아도 한 명이다. */
export type PeriodicMailDay = {
  /** 실행이 만들어진 KST 날짜. */
  day: string;
  /** 정기 실행이 만들어진 사람. */
  started: number;
  /** 실행이 모두 취소된 사람(돌기 전에 그 사람이 먼저 행동했거나 예약이 바뀜). */
  cancelled: number;
  /** 정기 실행이 메일을 보낸 사람. 아래 값의 분모다. */
  mailed: number;
  // 아래는 메일을 받은 사람 중 메일 뒤 72시간 안에 한 사람.
  opened: number;
  /** 로그인하거나 Career 화면에서 무언가 한 사람(리텐션의 활동과 같은 로그). */
  visited: number;
  /** Harper 채팅에 메시지를 보낸 사람(채팅 버튼으로 보낸 것 포함). */
  chatted: number;
  /** Harper 메일에 답장한 사람. */
  replied: number;
  /** 추천 기회를 누르거나 평가한 사람. */
  opportunity: number;
  /** 'Harper와 지원하기'를 누른 사람. */
  applied: number;
  /** Harper에 왔거나(visited) 메일로 답한(replied) 사람. */
  returned: number;
  unsubscribed: number;
  /** 그날 보낸 메일의 72시간이 모두 지났는가. 아니면 반응 값이 더 오를 수 있다. */
  windowComplete: boolean;
};

export type PeriodicMailMetricsResponse = {
  days: PeriodicMailDay[];
  filters: { from: string; to: string };
  /** 집계한 순간의 정기 실행 예약 상태. */
  schedules: { active: number; overdue: number };
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

/** 오늘(KST)까지 최근 N일. */
export function periodicMailPresetRange(days: number, nowMs = Date.now()) {
  const today = new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return { from, to: today };
}
