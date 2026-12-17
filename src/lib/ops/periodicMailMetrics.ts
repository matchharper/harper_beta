// /ops/metrics/periodic-contact "정기적 선제 연락": Harper의 기본 정기 실행(career_check_in 예약)이 날마다 몇 명에게
// 돌았고, 그중 몇 명에게 메일이 갔고, 메일을 받은 사람이 24·48·72시간 안에 무엇을 했는지. 나라별로 나눠 보낸다.

/** 기간 버튼: 최근 1·4·8·16주. 달력으로 고른 기간은 from·to로 받는다. */
export const PERIODIC_MAIL_PRESET_DAYS = [7, 28, 56, 112] as const;
export type PeriodicMailPresetDays = (typeof PERIODIC_MAIL_PRESET_DAYS)[number];

/** 메일을 받은 뒤 반응을 세는 시간. 화면에서 고른다. */
export const PERIODIC_MAIL_REACTION_WINDOWS = ["24", "48", "72"] as const;
export type PeriodicMailReactionWindow = (typeof PERIODIC_MAIL_REACTION_WINDOWS)[number];

/** 받는 사람 시각별 표의 반응 시간. */
export const PERIODIC_MAIL_SEND_HOUR_WINDOW = 24;

/** 위치로 나라를 알 수 없는 사람. */
export const PERIODIC_MAIL_UNKNOWN_COUNTRY = "위치 모름";

/**
 * 수신 거부 기록이 시작된 KST 날짜. 그 전 날은 비운다. 수신 거부 링크가 정기 실행을 일시 중지한 변경을 세는데,
 * 그 기록은 연락 설정을 정기 실행으로 합친 2026-12-17부터 있다.
 */
export const PERIODIC_MAIL_UNSUBSCRIBE_SINCE = "2026-12-17";

/** 메일을 받은 사람 중 메일 뒤 정해진 시간 안에 그 일을 한 사람. */
export type PeriodicMailReaction = {
  /** Resend가 열람을 기록한 사람. */
  opened: number;
  /** Career 메일 수신을 끈 사람. */
  unsubscribed: number;
  /** 로그인하거나 Career 화면에서 무언가 한 사람(리텐션의 활동과 같은 로그). */
  visited: number;
  /** Harper 채팅에 메시지를 보낸 사람(채팅 버튼으로 보낸 것 포함). */
  chatted: number;
  /** Harper 메일에 답장한 사람. */
  replied: number;
};

/** 한 KST 날짜·한 나라의 사람 수. 한 사람이 그날 여러 번 돌아도 한 명이다. */
export type PeriodicMailDay = {
  /** 실행이 만들어진 KST 날짜. */
  day: string;
  /** 프로필 위치로 정한 나라. */
  country: string;
  /** 정기 실행이 만들어진 사람. */
  started: number;
  /** 실행이 모두 취소된 사람(돌기 전에 그 사람이 먼저 행동했거나 예약이 바뀜). */
  cancelled: number;
  /** 정기 실행이 메일을 보낸 사람. 반응의 분모다. */
  mailed: number;
  /** 실행이 돌았지만(모두 취소된 사람 제외) 메일을 받지 않은 사람. */
  unmailed: number;
  /** 그중 그날 실행에서 Harper가 search_opportunities로 새로 검색한 사람. */
  unmailedSearched: number;
  reactions: Record<PeriodicMailReactionWindow, PeriodicMailReaction>;
};

/** 한 나라에서, 받는 사람 현지 시각으로 메일이 나간 시(0~23)별 메일 수와 그중 24시간 안에 반응한 메일 수. */
export type PeriodicMailSendHour = {
  country: string;
  hour: number;
  mailed: number;
  opened: number;
  replied: number;
  returned: number;
};

/**
 * 한 나라에서, 받는 사람 현지 시각으로 그 행동을 처음 한 시(0~23)별 메일 수.
 * sendHours와 같은 메일(24시간이 지난 메일)에서, 메일 뒤 24시간 안의 첫 열람·첫 답장·첫 돌아옴 시각으로 센다.
 */
export type PeriodicMailActionHour = {
  country: string;
  hour: number;
  opened: number;
  replied: number;
  returned: number;
};

/**
 * 기간 안에 가입한 사람(나라별)을 가입 뒤 N일째(24시간 단위, 0은 가입 뒤 첫 24시간)로 나눈 값.
 * 정기 실행은 기간 밖이라도 가입 뒤 지금까지 만들어진 것을 모두 센다.
 */
export type PeriodicMailAfterSignupDay = {
  country: string;
  day: number;
  /** N일째에 만들어진 정기 실행 중 취소되지 않은 것. */
  ran: number;
  /** 그중 메일을 보낸 실행. */
  mailed: number;
  /** 지금 가입 뒤 N일째인 가입자. N 이상인 행을 더하면 N일째에 이른 가입자다. */
  signups: number;
  /** N일째에 정기 실행 주기(career_check_in의 interval_days)가 바뀐 사람. 팀의 일괄 변경은 뺀다. */
  changed: number;
  /** 그중 사람의 메시지를 받고 바꾼 사람. 나머지는 Harper가 스스로 바꿨다. */
  changedRequested: number;
};

export type PeriodicMailMetricsResponse = {
  /** 메일이나 실행이 있는 (날짜, 나라)만 들어 있다. */
  days: PeriodicMailDay[];
  afterSignup: PeriodicMailAfterSignupDay[];
  /** 날짜별로, 그날 보낸 메일의 각 반응 시간이 다 지났는가. 안 지났으면 값이 더 오를 수 있다. */
  windowComplete: Record<string, Record<PeriodicMailReactionWindow, boolean>>;
  /** 24시간이 다 지난 메일만 센다. 시간대를 모르는 받는 사람의 메일은 빠진다. */
  sendHours: PeriodicMailSendHour[];
  actionHours: PeriodicMailActionHour[];
  /** 나라별로 sendHours에 쓴 시간대의 출처별 메일 수. unknown은 표에서 빠진 메일이다. */
  sendHourZones: Array<{ browser: number; country: string; location: number; unknown: number }>;
  /** 기간 안에 정기 실행이 돈 사람의 나라. 메일 받은 사람이 많은 순서다. */
  countries: Array<{ country: string; mailed: number; started: number }>;
  filters: { from: string; to: string };
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** 달력으로 고른 기간이 올바른 날짜 두 개(from ≤ to)인지. */
export function isPeriodicMailDateRange(from: string | null, to: string | null): from is string {
  return Boolean(
    from && to && DATE_ONLY.test(from) && DATE_ONLY.test(to) &&
      !Number.isNaN(Date.parse(`${from}T00:00:00Z`)) && !Number.isNaN(Date.parse(`${to}T00:00:00Z`)) && from <= to
  );
}

/** 오늘(KST)까지 최근 N일. */
export function periodicMailPresetRange(days: number, nowMs = Date.now()) {
  const today = new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return { from, to: today };
}
