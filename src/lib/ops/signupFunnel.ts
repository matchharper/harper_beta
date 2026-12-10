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
      "가입 양식(/career/onboarding·/career/join)이나 /jobs 공고 카드의 가입하기를 마쳐 /career에 들어온 사람입니다. 제출 로그(career_onboarding_submitted)와 제출 메시지(profile_submit) 중 이른 것으로 셉니다. /ops/career 상단 퍼널의 '제출 완료'와 같은 기준입니다. 공고 카드는 계정 확인(이메일 인증번호·Google)이 가입 끝 무렵일 때가 많아, /jobs 진입의 이 비율은 카드 배포 뒤 100%에 가까워집니다. /jobs의 카드 전후는 '페이지 방문' 대비로 봅니다.",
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

export type SignupFunnelEntry = "jobsSingle" | "jobsBundle" | "ashley" | "landing" | "other";

/**
 * Where a signup came from, checked in this order: a /jobs posting (the /ops/metrics 가입 경로 rule, jobSlug), split by
 * whether the posting is tied to one company's Role; Ashley (에이전트 소싱); the candidate landing (/); everything else.
 */
export const SIGNUP_FUNNEL_ENTRIES: Array<{ detail: string; jobs: boolean; key: SignupFunnelEntry; label: string }> = [
  {
    detail: "회사 1곳의 Role과 연결된 /jobs 공고를 보고 가입한 사람입니다.",
    jobs: true,
    key: "jobsSingle",
    label: "/jobs 1:1 공고",
  },
  {
    detail: "정해진 회사 없이 Harper가 여러 회사를 추천하는 /jobs 공고(Role 연결 없음)를 보고 가입한 사람입니다.",
    jobs: true,
    key: "jobsBundle",
    label: "/jobs 1:N 공고",
  },
  {
    detail: "Ashley 메일을 받고 가입한 사람입니다. /ops/metrics의 에이전트 소싱과 같은 규칙입니다.",
    jobs: false,
    key: "ashley",
    label: "애슐리",
  },
  {
    detail: "후보자 랜딩(/)을 본 브라우저로 가입한 사람입니다.",
    jobs: false,
    key: "landing",
    label: "랜딩페이지",
  },
  {
    detail: "위 어디에도 해당하지 않는 가입입니다(추천인, /career 직접 방문 등).",
    jobs: false,
    key: "other",
    label: "기타",
  },
];

/** One signup: when they signed up, where they came from, and hours after signup each step first happened. */
export type SignupFunnelRow = {
  /** Entry path. */
  e: SignupFunnelEntry;
  /** Hours after signup per SIGNUP_FUNNEL_STEPS entry, null when not reached. */
  h: Array<number | null>;
  /** Signup time, epoch ms. */
  t: number;
};

/**
 * Before the signup, per entry path: browsers (Ashley: addresses) that first visited in the period, members left out,
 * and how many of them pressed the page's start button. null: not recorded for that path.
 */
export type SignupFunnelPreSignup = Record<SignupFunnelEntry, { cta: number | null; visits: number | null }>;

export type SignupFunnelResponse = {
  filters: { from: string; to: string };
  pre: SignupFunnelPreSignup;
  rows: SignupFunnelRow[];
};

/** The two columns a chart can put before 회원가입. */
export const SIGNUP_FUNNEL_PRE_STEPS: Array<{ detail: string; key: "visits" | "cta"; label: string }> = [
  {
    detail:
      "기간 안에 처음 방문한 사람입니다(기존 회원 제외, 계정 전이라 브라우저 단위). /jobs는 공고 페이지를 연 브라우저(처음 연 공고로 1:1·1:N을 나눔)이고, 공고 카드가 다른 브라우저로 넘겨 연 것(Safari로 열기, 링크 복사)은 처음 브라우저와 같은 사람입니다. 랜딩은 후보자 랜딩(/)을 본 브라우저, 애슐리는 메일 링크를 누른 주소입니다. 기타는 기록이 없습니다.",
    key: "visits",
    label: "페이지 방문",
  },
  {
    detail:
      "방문한 뒤 가입을 시작한 사람입니다. /jobs는 'Harper와 이야기하기'(휴대폰에서 공고 카드를 여는 버튼 포함)를 누르거나, 공고 옆 카드에서 가입을 시작한(상자 열기, Google·이메일 인증번호, 이름·자료 입력 등, /ops/jobs와 같은 기준) 사람입니다. PC 카드는 공고 옆에 늘 보여 누를 버튼이 없습니다. 랜딩은 시작 버튼(본문·헤더·푸터·/about)입니다. 애슐리 링크는 가입 화면으로 바로 가서 이 단계가 없습니다.",
    key: "cta",
    label: "CTA 클릭",
  },
];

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
