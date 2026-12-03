// /ops/metrics/funnel (가입 퍼널): 가입한 사람이 각 단계에 처음 도달했는지, 가입 후 몇 시간 만인지.
// 서버는 사람마다 단계별 도달 시각만 돌려주고, 화면이 "가입 후 N일 안"과 주별 묶음을 계산한다.

export type SignupFunnelStepKey =
  | "onboarded"
  | "chat1"
  | "chat3"
  | "internalRecommended"
  | "internalViewed"
  | "internalRequested"
  | "externalRecommended"
  | "externalViewed"
  | "externalFeedback"
  | "applyModal"
  | "applyHarper"
  | "confirmProposed"
  | "confirmed";

export type SignupFunnelGroup = "entry" | "chat" | "internal" | "external" | "apply" | "confirm";

export type SignupFunnelStep = {
  detail: string;
  group: SignupFunnelGroup;
  key: SignupFunnelStepKey;
  label: string;
  /** Only the /jobs entry funnel shows it. */
  jobsOnly?: boolean;
};

/** In the order the funnel draws them; the signup itself is the 100% bar before these. */
export const SIGNUP_FUNNEL_STEPS: SignupFunnelStep[] = [
  {
    detail:
      "/career/onboarding 양식을 제출해 /career에 들어온 사람입니다. 제출 로그(career_onboarding_submitted)와 제출 메시지(profile_submit) 중 이른 것으로 셉니다. /ops/career 상단 퍼널의 '제출 완료'와 같은 기준입니다.",
    group: "entry",
    key: "onboarded",
    label: "온보딩 완료",
  },
  {
    detail:
      "Harper에게 채팅을 1번 이상 보낸 사람입니다. 직접 입력한 메시지와 채팅 버튼으로 보낸 메시지(오픈 포지션 더 추천, 소개 요청, 양식 답변)를 셉니다. 온보딩 제출은 세지 않습니다.",
    group: "chat",
    key: "chat1",
    label: "메시지 1번+",
  },
  {
    detail: "같은 기준으로 채팅을 3번 이상 보낸 사람입니다. 도달 시각은 세 번째 메시지입니다.",
    group: "chat",
    key: "chat3",
    label: "메시지 3번+",
  },
  {
    detail: "내부 Role(source_type = internal) 추천을 받은 사람입니다. /jobs 연결 공고를 가입 때 내 기회에 넣은 것도 셉니다. 테스트 Role은 뺍니다.",
    group: "internal",
    jobsOnly: true,
    key: "internalRecommended",
    label: "내부 기회 추천",
  },
  {
    detail: "내부 기회 카드를 열었거나(viewed_at·clicked_at) 좋아요·싫어요를 남긴 사람입니다.",
    group: "internal",
    jobsOnly: true,
    key: "internalViewed",
    label: "내부 열람·피드백",
  },
  {
    detail:
      "내부 기회에 연결을 요청한 사람입니다. 연결 요청 버튼, 채팅의 소개 요청 버튼, 추천 수락 기록, 회사에 전달된 소개 중 가장 이른 것으로 셉니다.",
    group: "internal",
    jobsOnly: true,
    key: "internalRequested",
    label: "내부 연결 요청",
  },
  {
    detail: "내부 Role이 아닌 기회(공개 공고·채용 글·회사) 추천을 받은 사람입니다.",
    group: "external",
    key: "externalRecommended",
    label: "외부 기회 추천",
  },
  {
    detail: "외부 기회 카드를 연 사람입니다(viewed_at·clicked_at).",
    group: "external",
    key: "externalViewed",
    label: "외부 열람",
  },
  {
    detail: "외부 기회에 좋아요·싫어요를 남긴 사람입니다(feedback_at).",
    group: "external",
    key: "externalFeedback",
    label: "외부 피드백",
  },
  {
    detail: "기회 카드에서 ‘지원하기’를 눌러 Harper와 지원하기 창을 연 사람입니다(PC·모바일).",
    group: "apply",
    key: "applyModal",
    label: "지원하기 클릭",
  },
  {
    detail: "지원 창에서 ‘Harper와 지원하기’를 누른 사람입니다(source = application_modal). 채팅으로만 맡긴 경우는 세지 않습니다.",
    group: "apply",
    key: "applyHarper",
    label: "창에서 Harper와 지원",
  },
  {
    detail:
      "Harper가 지원 확인 양식을 보여 준 사람입니다. 웹 지원 검토(브라우저 세션 연결), 대신 지원 시작 양식, 지원 메일 검토(후보 요약 링크 칸) 양식을 셉니다. 양식 기록은 11/2부터 있고, 메일 검토는 11/16부터 구분됩니다.",
    group: "confirm",
    key: "confirmProposed",
    label: "최종 확인 제안",
  },
  {
    detail:
      "Harper에게 지원 실행을 승인한 사람입니다. /ops/metrics ‘대신지원 성공률’의 최종 컨펌과 같은 기준(첫 실행 시작 또는 승인한 지원 메일)입니다.",
    group: "confirm",
    key: "confirmed",
    label: "최종 확인 완료",
  },
];

/** One signup: when they signed up, whether they came through /jobs, and hours after signup each step first happened. */
export type SignupFunnelRow = {
  /** Hours after signup per SIGNUP_FUNNEL_STEPS entry, null when not reached. */
  h: Array<number | null>;
  /** 1 when the signup is attributed to a /jobs posting. */
  j: 0 | 1;
  /** Signup time, epoch ms. */
  t: number;
};

export type SignupFunnelResponse = {
  filters: { from: string; to: string };
  rows: SignupFunnelRow[];
};

/** 12 weeks of signups (3.8k, 11/30) took 80s to read against the 90s statement timeout. */
export const SIGNUP_FUNNEL_MAX_DAYS = 91;
export const SIGNUP_FUNNEL_PRESET_WEEKS = [4, 8, 12];

const DAY_MS = 24 * 60 * 60 * 1_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;

/** KST date of `ms`, YYYY-MM-DD. */
export function kstDate(ms: number) {
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Monday (KST) of the week holding `ms`, YYYY-MM-DD: the weekly charts' bucket. */
export function kstWeekStart(ms: number) {
  const local = new Date(ms + KST_OFFSET_MS);
  const back = (local.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - back))
    .toISOString()
    .slice(0, 10);
}

/** The last `weeks` Monday-started weeks, the current one included, through today (KST). */
export function signupFunnelPresetRange(weeks: number, nowMs = Date.now()) {
  const monday = Date.parse(`${kstWeekStart(nowMs)}T00:00:00Z`);
  return {
    from: new Date(monday - (weeks - 1) * 7 * DAY_MS).toISOString().slice(0, 10),
    to: kstDate(nowMs),
  };
}

export const SIGNUP_FUNNEL_WINDOWS: Array<{ days: number | null; label: string }> = [
  { days: 1, label: "가입 후 1일" },
  { days: 3, label: "가입 후 3일" },
  { days: 7, label: "가입 후 7일" },
  { days: 14, label: "가입 후 14일" },
  { days: null, label: "지금까지" },
];
