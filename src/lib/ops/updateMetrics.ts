// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// /ops/update-metrics — "배포 후 실험중인 지표"
//
// 사용자가 정한 화면 원칙(2026-11-24). 이 화면을 고칠 때 먼저 읽고 지킨다.
//  1. 우리가 배포한 변화 중 지표로 추적해야 하는 것만 둔다. 단순 오류 수정은 넣지 않는다.
//  2. 맨 위에는 화면별 반응(OPS_SURFACE_CHARTS: 할 일, 공고 아래 비슷한 기회, 회사의 다른 공고, 검토한 전체 기회를 누른
//     사람과 그 뒤 반응한 사람, 2026-11-26)을 접히는 줄 하나에 넣는다(2026-12-01). 그 바로 아래 접히는 줄에는 둘러보기
//     (OPS_EXPLORE_CHARTS: 시작하기를 누른 사람과 전체 보기에 들어온 사람, 그래프 하나씩, 2026-12-10)를 둔다. 그래프 아래에는 사용자가 요청한 카드별 표(exploreCardTotals, 2026-12-08)를 둔다. 그 아래에 회사·공고 추천의 좋아요·지원 클릭 비율(OPS_RECOMMENDATION_CHARTS, 2026-12-01)을
//     펼쳐 둔다. 그 아래에 여러 변화가 함께 반영되는 대표 지표 하나
//     (OPS_HEADLINE_CHART: 가입과 3일 안 채팅)를 두고, 추적 중인 변화의 배포일을 세로선으로 표시한다.
//     내부 Role이 연결된 /jobs 유입의 가입·추천·연결요청(OPS_JOBS_WITH_ROLE_CHART)은 대표 지표 아래 접히는 줄에 둔다.
//  3. 그 아래는 추적할 작업 단위(OPS_TRACKED_CHANGES)마다 접히는 줄을 둔다. 접힌 줄에는 이름, 배포일, 대표 값의 배포 전후만
//     보인다. 펼치면 그 작업을 확인할 지표를 한 그래프에 그린다. 함께 볼 수 있는 지표는 한 그래프에 막대(건수)와
//     선(비율)으로 같이 넣는다.
//  4. 추적을 계속할지 끝낼지는 화면에서 누른다(ops_tracked_changes.ended_at). 끝낸 변화는 맨 아래 '종료'에 접혀 있고
//     다시 켤 수 있다. 변화 자체와 그 지표는 코드(OPS_TRACKED_CHANGES)에 더한다.
//  5. 범위(30·90·180일, 직접 선택)와 단위(일·주)를 /ops/metrics처럼 고른다.
//  6. 화면 글씨는 최소로 둔다. 설명과 계산식은 ⓘ 안에 넣는다. "가입·첫 추천 업데이트" 같은 묶음 제목, 메일 종류별 표,
//     "버튼 메일 행동 비율 -", "안 본 답장 메일 0통" 같은 숫자 칸을 다시 만들지 않는다.
//  7. /ops 지표 그래프(Talent 지표와 이 화면)에는 그 그래프에 정말 영향을 주는 중요한 변화만 배포일에 표시한다. 모든 커밋을
//     넣지 않는다. 표시는 OPS_TRACKED_CHANGES 중 추적 중인 것이고, 어느 그래프에 영향을 주는지는 talentCharts에 적는다.
//     마우스를 올리면 날짜 아래에 무엇을 바꿨는지 쉬운 말(detail)로 보이고, 표시를 누르면 이 화면의 그 변화 줄이 열린다.
//     그 줄에서 PR(links)로 갈 수 있다. (OpsChartTooltip, OpsChangeMarks)
//  8. 새 배포를 추적할 때 이미 있는 줄에 지표를 더해서 볼 수 있으면 새 줄을 만들지 않고 그 줄에 합친다(2026-12-01). 새 줄은
//     맞는 줄이 없을 때만 만든다. 합친 배포는 그 줄의 later에 날짜·설명·PR을 따로 더한다(2026-12-02). 그래프는 배포마다
//     그날 점선을 긋고 그 배포의 설명만 보여 준다. 첫 배포의 detail에 다음 배포 설명을 덧붙이지 않는다. 접힌 줄은 배포일을
//     모두 보이고, 배포 전후는 가장 최근 배포를 기준으로 비교하며, 줄 순서도 가장 최근 배포 순이다.
//  9. 표시는 점선이다. 사용자가 그 배포를 실선으로 표시해 달라고 한 경우에만 그 배포에 line: "solid"를 둔다(2026-12-10
//     대신 지원 3차). 다른 배포의 표시는 점선 그대로다.
//
// 새 변화를 추적하려면 먼저 합칠 줄이 있는지 보고(원칙 8), 없을 때만 OPS_TRACKED_CHANGES에 항목을 더한다. detail에는 사용자에게
// 무엇이 바뀌었는지 한두 문장으로 쓰고, talentCharts에는 그 변화가 실제로 움직일 Talent 지표 그래프만 적는다. 필요한 지표가
// 없으면 UPDATE_METRICS에 정의를 더하고 buildOpsUpdateMetrics에서 날마다 값을 만든다.
// 아직 배포하지 않은 변화는 deployedOn을 null로 둔다. 접힌 줄에 "배포 전"과 최근 28일 기준값만 보이고, 배포한 날을 넣으면
// 그날부터 전후를 비교한다.
//
// 값은 KST 날짜마다 만든다. 가입 코호트 지표는 그날 가입한 사람, 그 밖의 지표는 그날 일어난 일로 센다. 화면이 날을 주로
// 묶는다. 사람 수 지표(kind "people")는 주로 묶을 때도 같은 사람을 한 번만 센다. 가입 N일 안 지표는 가입한 지 N일이 안 된 사람도 지금까지 한 것으로 센다(2026-11-21·11-23 기준). 그래서 최근
// 값은 기간이 차면서 오를 수 있다.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** Cohort metrics look at what a talent did in the first 3 days after signing up. */
const COHORT_DAYS = 3;
/** A landing visit converts when the same browser signs up within a day. */
const LANDING_CONVERSION_DAYS = 1;
/** A /jobs posting visit converts when the person finishes signing up within a day, like a landing visit. */
const JOBS_VISIT_FINISH_DAYS = 1;
/** The folded row compares the days since the deploy with this many days before it. */
export const UPDATE_METRICS_BEFORE_DAYS = 28;

export type UpdateMetricUnit = "count" | "minutes" | "percent";

export type UpdateMetricValue =
  /** A share: numerator out of denominator. */
  | { denominator: number; kind: "rate"; numerator: number }
  /** A count over `days` days (the running day counts as the part that has passed). */
  | { days: number; kind: "count"; value: number }
  /** A per-person average: total over denominator people. */
  | { denominator: number; kind: "average"; total: number }
  /**
   * People who did something, each once however often they did it. `ids` number the people within one response, so
   * days add into a week without counting anyone twice. `personDays` adds each day's people, for a per-day average.
   */
  | { days: number; ids: number[]; kind: "people"; personDays: number };

export type UpdateMetricDefinition = {
  /** Which way is an improvement; null when either way is fine. */
  better: "down" | "up" | null;
  /** ⓘ text: what is counted and how. */
  detail: string;
  label: string;
  /** For an average: what it is per, shown after the count in tooltips ("명" when absent). */
  per?: string;
  unit: UpdateMetricUnit;
};

const SINCE_SO_FAR = "가입한 지 기간이 안 된 사람은 지금까지 한 것으로 셉니다.";
const ONCE_PER_PERSON = "한 점(하루·한 주) 안에서 같은 사람은 한 번만 셉니다.";
const LANDING_MEMBERS =
  "기존 회원은 뺍니다: 방문 전에 만든 계정의 주소로 로그인한 브라우저와 방문 전에 가입한 브라우저입니다.";
const SIGNUP_SCREEN_MEMBERS =
  "기존 회원은 뺍니다: 가입 화면에 오기 전에 만든 계정과 이어진 브라우저, 그 전에 로그인한 적 있는 브라우저입니다.";
/** Why /jobs moved out of the 로그인 row (12/10): that row is the landing's login screen, which /jobs never used. */
const JOBS_NOT_LOGIN =
  "/jobs 공고는 이 로그인 화면을 거치지 않아(공고 카드 전에는 /jobs용 옛 로그인 화면, 뒤에는 공고 카드) 세지 않고, '/jobs 공고 카드 가입' 줄에서 봅니다.";
/** Who a /jobs visit is (UPDATE_METRICS_JOBS_PATH_SQL). */
const JOBS_VISIT =
  "공고 방문은 /jobs 공고 페이지를 처음 연 새 브라우저입니다. 카드가 다른 브라우저로 넘겨 연 것(Safari로 열기, 링크 복사)은 처음 브라우저와 같은 사람입니다. 기존 회원(처음 연 때보다 먼저 만든 계정과 이어진 브라우저, 그 전에 로그인한 브라우저), 내부·테스트 계정, 봇(/ops/jobs와 같은 규칙)은 뺍니다.";
/** What 온보딩 완료 is on the /jobs path, and why the path is read from the visit. */
const JOBS_FINISHED =
  "온보딩 완료는 /ops/metrics/funnel의 '온보딩 완료'(제출 로그와 제출 메시지 중 이른 것)입니다. 공고 카드 전에는 로그인 화면에서 계정을 만든 뒤 가입 양식을 낸 때, 카드로는 카드의 가입하기가 끝난 때로, 같은 제출 기록입니다. 카드는 계정 확인(이메일 인증번호·Google)이 가입 끝 무렵일 때가 많아, 카드 전후는 계정이 아니라 공고 방문을 분모로 비교합니다.";
/**
 * What the posting card (JOBS_CARD_DEPLOYED_ON) changes for numbers that count /jobs signups: a signup is an account on
 * both sides, but the card often makes it at the end of signing up.
 */
const JOBS_CARD_ACCOUNT =
  "공고 카드로는 계정을 확인한 때(이메일 인증번호·Google)를 가입으로 셉니다. 이메일로는 대개 이름·자료를 넣고 가입하기를 누른 뒤 인증번호로 계정을 확인해, 계정만 만들고 떠나는 사람이 줄어듭니다.";
const JOBS_CARD_SIGNUP = `${JOBS_CARD_ACCOUNT} 그래서 /jobs 가입을 분모로 한 비율은 카드 배포일부터 오를 수 있습니다. 카드 전후 비교는 '/jobs 공고 카드 가입' 줄의 '공고 방문→온보딩 완료'로 봅니다.`;
/** How the card's steps on the /jobs 공고 카드 가입 row count (UPDATE_METRICS_JOBS_PATH_SQL cardStartedAt and on). */
const JOBS_CARD_STEPS =
  "공고 방문 중 공고를 처음 연 지 하루 안에 공고 카드에서 그 단계를 한 사람 수로, 한 사람은 단계마다 한 번 공고를 처음 연 날에 셉니다. 카드가 다른 브라우저로 넘겨 연 것(Safari로 열기, 링크 복사)도 같은 사람입니다. 공고 카드 배포일부터 셉니다. 배포 전 A/B 카드(11월 25일부터)도 같은 단계를 남겼지만 일부 공고와 절반의 방문자에게만 보였고 동의 칸과 소개가 있던 다른 카드라 그 기간은 빈칸이며, /ops A/B 화면의 끝난 실험에서 봅니다. 이메일로 가입하면 이름·자료를 먼저 넣고 가입하기를 누른 뒤 인증번호로 계정을 확인하므로, 막대가 단계 순서대로 줄지는 않습니다.";
const JOBS_CARD_STEP_SAME = "'카드 가입 시작'처럼 공고를 처음 연 지 하루 안, 사람마다 한 번, 카드 배포일부터 셉니다.";
const ONBOARDED =
  "온보딩 완료는 /ops/metrics/funnel의 '온보딩 완료'처럼 제출 로그(career_onboarding_submitted)와 제출 메시지(profile_submit) 중 이른 것입니다.";
const RECURRING_TASK =
  "반복 작업은 사람이 부탁한 반복 예약(매일·매주 확인 등, Harper의 기본 정기 실행은 빼고), 회사 팔로우, Gmail 연결 중 처음 생긴 것입니다.";
const APPLY_OR_INTRO_REQUEST =
  "요청은 'Harper와 지원하기'·연결 수락을 누르거나 채팅에서 연결을 부탁한 것, 그리고 채팅으로 지원을 부탁해 Harper가 그 공고의 지원 확인 폼을 보여 준 것입니다.";
/** What "지원" counts for the /jobs entry rows: the /ops/metrics 맡김 plus the person's own 직접 지원. */
const APPLIED_7D =
  "가입 후 7일 안에 지원한 사람의 비율입니다. 지원은 다음 중 하나라도 한 것입니다: ① 공고의 'Harper와 지원하기'를 누름 ② 하퍼 자리에 연결 요청을 보냄 ③ 대신 지원을 확정함(제출에 실패해도 셈) ④ Harper가 회사에 소개를 보냄 ⑤ 공고의 '직접 지원했어요'(채용 글이면 '직접 연락했어요')를 누름. ①~④는 /ops/metrics의 '맡김'과 같습니다. ⑤는 본인이 누른 표시라 실제로 냈는지는 확인하지 못합니다.";
/** What "연결" counts: the /ops/metrics rule. */
const CONNECTED_7D =
  "가입 후 7일 안에 회사에 실제로 닿은 사람의 비율입니다. 연결은 /ops/metrics와 같이 대신 지원이 실제로 제출됨(메일 지원은 발송 성공, 사이트 지원은 실행 기록이 제출을 확인함) 또는 Harper가 회사에 소개를 보낸 것입니다. 직접 지원은 제출을 확인할 수 없어 들어가지 않습니다.";
/** Which recommendations the company·posting reaction rates read, and when (UPDATE_METRICS_RECOMMENDATIONS_SQL). */
const RECOMMENDATION_REACTION =
  "추천한 날로 세고, 반응은 지금까지 한 것을 셉니다. 그래서 최근 값은 오를 수 있습니다. 사람이 열어 보지 않은 추천도 분모에 들어갑니다. Worker 정기 추천과 사용자가 직접 넣은 링크는 뺍니다.";
const RECOMMENDED_POSTINGS = "공고는 외부 공식 공고만 셉니다. 하퍼 자리(내부 Role)와 채용 글은 뺍니다.";
const RECOMMENDATION_LIKE =
  "좋아요는 지금 상태로 봅니다. 지원하기·연락하기로 저장된 것도 좋아요로 남고, ‘이미 지원했던 회사/역할’로 제외한 것도 좋아요로 셉니다.";
/** Which replies the 추천 소요시간 rows read (UPDATE_METRICS_RECOMMENDATION_TURNS_SQL). */
const RECOMMENDATION_TURN =
  "추천 답은 사람이 채팅으로 보낸 메시지(직접 입력, '기회 더 찾아줘' 같은 버튼, 폼 답)에 Harper가 회사·공고를 추천하며 답한 것입니다. 정기 실행·예약처럼 사람 없이 돈 실행의 추천, Worker 추천, 사람이 직접 넣은 링크는 뺍니다. 사람이 중단한 답도 뺍니다.";
/** Which requests the 지원 소요시간 rows read (UPDATE_METRICS_APPLY_REQUESTS_SQL). */
const APPLY_REQUEST =
  "요청은 공고의 'Harper와 지원하기'를 누른 것입니다. 같은 공고를 다시 눌러도 처음 누른 날에 한 번만 셉니다. 회사 카드의 '연락하기'와 채팅으로만 한 요청은 세지 않습니다.";
const APPLY_SUBMITTED =
  "제출은 /ops/metrics '대신지원 성공률'과 같은 기준으로, 그 공고를 대상으로 한 회사 사이트 실행이 제출을 확인한 것입니다. 회사 메일로 낸 지원은 어느 공고인지 남지 않아 세지 않습니다. 제출은 지금까지 된 것을 세므로 최근 값은 오를 수 있습니다.";
const RECOMMENDATION_CLICK =
  "기회 목록·상세에서 누른 것과 채팅 카드에서 누른 것을 셉니다. 채팅 카드의 공고 '지원하기'는 누를 때 남기는 기록(career_click_chat_opportunity_apply)이 생기기 전에는 이어서 연 창에서 'Harper와 지원하기'를 고른 것만 셉니다. 2026-11-10~11-24 사이 클릭 일부는 어느 추천인지 남지 않아 빠집니다.";
/** How the 회사 연락하기 rows split and match (UPDATE_METRICS_COMPANY_CONTACT_SQL). */
const COMPANY_RECOMMENDATION_PATH =
  "정기 실행·예약·리뷰 실행이 도는 동안 저장된 추천은 정기 실행, 나머지는 채팅 추천으로 셉니다. 두 막대를 더하면 '회사 연락하기'(추천 반응 그래프)의 분모입니다.";
const COMPANY_MAIL =
  "메일은 그 사람의 Gmail에서 발송에 성공한 메일 중 받는 사람·참조 주소의 도메인이 회사 홈페이지 도메인과 같은 것입니다. 홈페이지가 채용 플랫폼·링크 서비스·개인 메일 도메인이면 맞추지 않습니다.";
/** Which runs and mails the 정기 메일 rows read (fetchPeriodicMailDays, the /ops/metrics/periodic-contact rule). */
const PERIODIC_RUN =
  "정기 실행은 Harper의 기본 주기 실행이고, 돌기 전에 취소된 것은 뺍니다. 실행이 만들어진 날로 세며, /ops/metrics/periodic-contact와 같은 정의입니다. 사람이 부탁한 예약과 하루 확인은 세지 않습니다.";
/** 방문: the activity of the /ops retention logs, as on /ops/metrics/periodic-contact. */
const PERIODIC_VISIT =
  "방문은 로그인이나 Career 화면에서 한 행동이고, 메일을 눌러서 왔는지는 가리지 않습니다.";
const PERIODIC_RUN_REACTION =
  "메일을 보내지 않은 실행도 분모에 넣어, 메일을 더 보낸 만큼 사람들이 더 반응했는지 봅니다. 메일을 보낸 실행은 메일이 나간 때부터, 보내지 않은 실행은 끝난 때부터 24시간입니다.";
const PERIODIC_MAIL_SO_FAR = "24시간이 안 지난 메일은 지금까지 한 것으로 세므로 최근 값은 오를 수 있습니다.";

/** How the 둘러보기 rows count (UPDATE_METRICS_EXPLORE_SQL). */
/** Every metric the screen can draw. Keys are stable: tracked changes and stored snapshots refer to them. */
export const UPDATE_METRICS = {
  signups: {
    better: "up",
    detail:
      "그 기간에 가입한 talent 수입니다. 가입은 계정이 생긴 때로, /jobs 공고 카드로는 계정을 확인한 때(이메일 인증번호·Google)입니다.",
    label: "가입",
    unit: "count",
  },
  chatRate24h: {
    better: "up",
    detail: `그 기간 가입자 중 가입 후 24시간 안에 채팅 메시지를 보낸 비율입니다. 직접 입력과 채팅 버튼(선택지, 오픈 포지션 더 추천, 소개 요청, 양식 답변)으로 보낸 메시지를 모두 셉니다. ${SINCE_SO_FAR}`,
    label: "24시간 안 채팅",
    unit: "percent",
  },
  chatRate3d: {
    better: "up",
    detail: `그 기간 가입자 중 가입 후 3일 안에 채팅 메시지를 보낸 비율입니다. 직접 입력과 채팅 버튼으로 보낸 메시지를 모두 셉니다. ${SINCE_SO_FAR}`,
    label: "3일 안 채팅",
    unit: "percent",
  },
  recommendedRate24h: {
    better: "up",
    detail: `그 기간 가입자 중 가입 후 24시간 안에 추천을 하나 이상 받은 비율입니다. 채팅에서 말을 걸지 않은 사람도 들어갑니다. 테스트 Role 추천은 세지 않습니다. ${SINCE_SO_FAR}`,
    label: "24시간 안 추천",
    unit: "percent",
  },
  startedWithoutMaterials: {
    better: null,
    detail:
      "그 기간 가입자 중 이력서·LinkedIn 없이 3일 안에 온보딩을 제출하거나 채팅을 시작한 비율입니다. 자료 여부는 지금 프로필 기준입니다.",
    label: "자료 없이 시작",
    unit: "percent",
  },
  companyLikeRate: {
    better: "up",
    detail: `Harper가 회사 자체를 추천한 것 중 좋아요를 받은 비율입니다. ${RECOMMENDATION_LIKE} ${RECOMMENDATION_REACTION}`,
    label: "회사 좋아요",
    unit: "percent",
  },
  postingLikeRate: {
    better: "up",
    detail: `Harper가 공고를 추천한 것 중 좋아요를 받은 비율입니다. ${RECOMMENDED_POSTINGS} ${RECOMMENDATION_LIKE} ${RECOMMENDATION_REACTION}`,
    label: "공고 좋아요",
    unit: "percent",
  },
  companyJoinClickRate: {
    better: "up",
    detail: `Harper가 회사 자체를 추천한 것 중 '연락하기'(12/8 전 이름은 '합류 방법 찾기')를 누른 비율입니다. ${RECOMMENDATION_CLICK} ${RECOMMENDATION_REACTION}`,
    label: "회사 연락하기",
    unit: "percent",
  },
  postingApplyClickRate: {
    better: "up",
    detail: `Harper가 공고를 추천한 것 중 '지원하기'를 누른 비율입니다. ${RECOMMENDED_POSTINGS} ${RECOMMENDATION_CLICK} ${RECOMMENDATION_REACTION}`,
    label: "공고 지원하기",
    unit: "percent",
  },
  companyRecommendationsChat: {
    better: null,
    detail: `Harper가 채팅에서 회사 자체를 추천한 수입니다. ${COMPANY_RECOMMENDATION_PATH} Worker 정기 추천과 사용자가 직접 넣은 링크는 뺍니다.`,
    label: "채팅 회사 추천",
    unit: "count",
  },
  companyRecommendationsRun: {
    better: null,
    detail: `Harper가 정기 실행·예약처럼 사람 없이 돈 실행에서 회사 자체를 추천한 수입니다. ${COMPANY_RECOMMENDATION_PATH} Worker 정기 추천과 사용자가 직접 넣은 링크는 뺍니다.`,
    label: "정기 실행 회사 추천",
    unit: "count",
  },
  companyChatContactRate: {
    better: "up",
    detail: `채팅에서 회사를 추천한 것 중 '연락하기'(12/8 전 이름은 '합류 방법 찾기')를 누른 비율입니다. ${COMPANY_RECOMMENDATION_PATH} ${RECOMMENDATION_CLICK} ${RECOMMENDATION_REACTION}`,
    label: "채팅 추천 연락하기",
    unit: "percent",
  },
  companyRunContactRate: {
    better: "up",
    detail: `정기 실행에서 회사를 추천한 것 중 '연락하기'를 누른 비율입니다. ${COMPANY_RECOMMENDATION_PATH} ${RECOMMENDATION_CLICK} ${RECOMMENDATION_REACTION}`,
    label: "정기 실행 추천 연락하기",
    unit: "percent",
  },
  companyContactMailRate: {
    better: "up",
    detail: `회사 추천 중 '연락하기'를 누른 것 가운데, 처음 누른 뒤 그 회사에 메일이 나간 비율입니다. ${COMPANY_MAIL} ${RECOMMENDATION_REACTION}`,
    label: "연락하기 뒤 메일",
    unit: "percent",
  },
  companyMailRate: {
    better: "up",
    detail: `회사 추천 중 추천 뒤 그 회사에 메일이 나간 비율입니다. '연락하기'를 누르지 않고 채팅으로 부탁해 보낸 메일도 셉니다. ${COMPANY_MAIL} ${RECOMMENDATION_REACTION}`,
    label: "추천 회사에 메일",
    unit: "percent",
  },
  companyContactGmailRate: {
    better: "up",
    detail: `회사 추천 중 '연락하기'를 누른 것 가운데, 처음 누른 뒤 하루 안까지 그 사람이 Gmail을 연결해 둔 비율입니다. 누르기 전에 연결한 사람도 셉니다. Harper는 연결된 Gmail로만 메일을 보냅니다. ${RECOMMENDATION_REACTION}`,
    label: "연락하기 뒤 Gmail 연결",
    unit: "percent",
  },
  recommendationRecipients: {
    better: "up",
    detail: "그 기간 가입자 중 가입 후 3일 안에 추천을 받은 사람 수입니다.",
    label: "3일 안 추천 받은 사람",
    unit: "count",
  },
  recipientLikeRate: {
    better: "up",
    detail:
      "가입 후 3일 안에 추천을 받은 사람 중 그 추천에 3일 안에 좋아요를 하나 이상 누른 비율입니다. ‘이미 지원했던 회사/역할’로 제외한 것도 좋아요로 셉니다.",
    label: "추천 받은 사람 중 좋아요",
    unit: "percent",
  },
  applyWithHarperRate: {
    better: "up",
    detail: "가입 후 3일 안에 추천을 받은 사람 중 3일 안에 ‘Harper와 지원하기’를 누른 비율입니다.",
    label: "Harper와 지원하기",
    unit: "percent",
  },
  gmailProposedRate: {
    better: null,
    detail: `그 기간 가입자 중 3일 안에 Harper가 채팅에서 Gmail 연결 카드를 보여 준 비율입니다. ${SINCE_SO_FAR}`,
    label: "Gmail 연결 제안",
    unit: "percent",
  },
  gmailProposedChatterRate: {
    better: null,
    detail: `그 기간 가입자 중 3일 안에 Harper에게 말을 건 사람 가운데 3일 안에 채팅에서 Gmail 연결 카드를 본 비율입니다. 12/2부터 Harper는 말을 건 사람에게, 공고가 없는 답장에서 한 번 묻습니다. ${SINCE_SO_FAR}`,
    label: "Gmail 제안 (말 건 사람)",
    unit: "percent",
  },
  gmailCardConnectRate: {
    better: "up",
    detail: `그 기간 가입자 중 3일 안에 Gmail 연결 카드를 본 사람 가운데, 처음 본 뒤 24시간 안에 Gmail을 연결한 비율입니다. ${SINCE_SO_FAR}`,
    label: "카드 본 뒤 24시간 안 연결",
    unit: "percent",
  },
  gmailRate: {
    better: "up",
    detail: `그 기간 가입자 중 3일 안에 Gmail을 연결한 비율입니다. ${SINCE_SO_FAR}`,
    label: "Gmail 연결",
    unit: "percent",
  },
  landingVisitors: {
    better: "up",
    detail: `후보자 랜딩(/)을 처음 본 브라우저 수입니다(landing_stats_exposure). ${LANDING_MEMBERS}`,
    label: "랜딩 방문",
    unit: "count",
  },
  landingConversion: {
    better: "up",
    detail: `후보자 랜딩을 본 브라우저 중 하루 안에 같은 브라우저로 가입한 비율입니다. 본 지 하루가 안 된 방문은 지금까지 가입한 것으로 셉니다. ${LANDING_MEMBERS}`,
    label: "랜딩→가입",
    unit: "percent",
  },
  landingOnboardedConversion: {
    better: "up",
    detail:
      `후보자 랜딩을 본 브라우저 중 하루 안에 같은 브라우저로 가입하고 /career/onboarding까지 마친 비율입니다. 온보딩 완료는 /ops/metrics/funnel의 '온보딩 완료'와 같이 제출 로그(career_onboarding_submitted)와 제출 메시지(profile_submit) 중 이른 것이고, 랜딩을 본 뒤 하루 안에 마친 것만 셉니다. 본 지 하루가 안 된 방문은 지금까지 마친 것으로 셉니다. ${LANDING_MEMBERS}`,
    label: "랜딩→온보딩 완료",
    unit: "percent",
  },
  googleJobsVisitors: {
    better: "up",
    detail:
      "Google 채용 검색에서 /jobs 공고로 들어온 브라우저 수입니다. Google이 채용 검색의 링크에 붙이는 utm_source=google_jobs_apply로 세고, 처음 들어온 날로 셉니다. 한국은 Google 채용 검색 지역이 아니라 해외 공고 유입만 생깁니다.",
    label: "Google 채용 유입",
    unit: "count",
  },
  googleJobsSignups: {
    better: "up",
    detail:
      `Google 채용 검색으로 들어온 브라우저 중 하루 안에 같은 브라우저로 가입한 수입니다. 들어온 날로 셉니다. 들어온 지 하루가 안 된 방문은 지금까지 가입한 것으로 셉니다. ${JOBS_CARD_ACCOUNT} 카드 전후의 /jobs 전환은 '/jobs 공고 카드 가입' 줄에서 봅니다.`,
    label: "Google 채용 가입",
    unit: "count",
  },
  googleJobsSignupRate: {
    better: "up",
    detail:
      `Google 채용 검색으로 들어온 브라우저 중 하루 안에 같은 브라우저로 가입한 비율입니다. 들어온 지 하루가 안 된 방문은 지금까지 가입한 것으로 셉니다. ${JOBS_CARD_ACCOUNT} 카드 전후의 /jobs 전환은 '/jobs 공고 카드 가입' 줄에서 봅니다.`,
    label: "Google 채용→가입",
    unit: "percent",
  },
  jobsWithoutRoleSignups: {
    better: null,
    detail: `하퍼 자리(내부 Role)가 없는 /jobs 공고(묶음 공고 등)로 가입한 사람 수입니다. 가입한 날로 셉니다. 어느 공고로 왔는지는 /ops/metrics 가입 경로와 같은 규칙으로 정합니다. ${JOBS_CARD_SIGNUP}`,
    label: "미연결 공고로 가입",
    unit: "count",
  },
  jobsWithoutRoleRecommended: {
    better: "up",
    detail: "미연결 /jobs 공고로 가입한 사람 중 가입 후 3일 안에 다른 추천을 받은 비율입니다.",
    label: "다른 추천을 받음",
    unit: "percent",
  },
  jobsWithRoleSignups: {
    better: null,
    detail: `내부 Role이 연결된 /jobs 공고로 가입한 사람 수입니다. 가입 경로는 /ops/metrics와 같은 규칙으로 정하고, 공고의 Role 연결은 현재 기준입니다. 테스트 Role은 제외합니다. ${JOBS_CARD_SIGNUP}`,
    label: "연결 공고로 가입",
    unit: "count",
  },
  jobsWithRoleRecommended: {
    better: "up",
    detail: `연결 공고로 가입한 사람 중 가입 후 3일 안에 그 공고의 내부 Role을 추천받은 비율입니다. 다른 Role 추천은 세지 않습니다. ${SINCE_SO_FAR}`,
    label: "3일 안 추천",
    unit: "percent",
  },
  jobsWithRoleConnectionRequested: {
    better: "up",
    detail: `연결 공고로 가입한 사람 중 가입 후 3일 안에 그 공고의 내부 Role에 연결을 요청한 비율입니다. 저장된 소개 요청, 추천 수락, Harper를 통한 소개 기록을 셉니다. 분모는 추천받은 사람이 아니라 연결 공고 가입자 전체이며, 회사의 수락 여부는 무관합니다. ${SINCE_SO_FAR}`,
    label: "3일 안 연결요청",
    unit: "percent",
  },
  jobsWithoutRoleApplied7d: {
    better: "up",
    detail: `${APPLIED_7D} 계산: 지원한 사람 ÷ 미연결 공고로 가입한 사람. 예: 10명 가입, 그중 3명이 지원 → 30%. ${SINCE_SO_FAR}`,
    label: "미연결 공고 7일 안 지원",
    unit: "percent",
  },
  jobsWithoutRoleConnected7d: {
    better: "up",
    detail: `${CONNECTED_7D} 계산: 연결된 사람 ÷ 미연결 공고로 가입한 사람. 예: 10명 가입, 그중 1명 연결 → 10%. ${SINCE_SO_FAR}`,
    label: "미연결 공고 7일 안 연결",
    unit: "percent",
  },
  jobsUnfinishedSignups: {
    better: null,
    detail: `/jobs 공고(하퍼 자리 유무와 상관없이)로 가입하고 가입 후 3일 안에 가입 양식(공고 카드 뒤에는 카드의 가입하기)을 끝내지 않은 사람 수입니다. 가입한 날로 셉니다. 가입한 지 3일이 안 된 사람은 아직 끝내지 않았으면 들어갑니다. ${JOBS_CARD_SIGNUP}`,
    label: "양식 미완료 공고 가입",
    unit: "count",
  },
  jobsUnfinishedApplied7d: {
    better: "up",
    detail: `${APPLIED_7D} 양식을 안 낸 사람은 주로 Harper 메일에 답해서 맡깁니다. 계산: 지원한 사람 ÷ 양식 미완료 공고 가입자. ${SINCE_SO_FAR}`,
    label: "양식 미완료 7일 안 지원",
    unit: "percent",
  },
  jobsUnfinishedConnected7d: {
    better: "up",
    detail: `${CONNECTED_7D} 계산: 연결된 사람 ÷ 양식 미완료 공고 가입자. ${SINCE_SO_FAR}`,
    label: "양식 미완료 7일 안 연결",
    unit: "percent",
  },
  replySignups: {
    better: "up",
    detail:
      "가입 양식을 끝내지 않은 사람이 양식 대신 메일 답장이나 채팅으로 이력서·LinkedIn·하는 일 몇 줄을 보내 가입을 마친 수입니다(2026-12-01부터). /jobs 공고로 왔는지와 상관없이 모두 셉니다. 가입을 마친 날로 셉니다.",
    label: "답장으로 가입 완료",
    unit: "count",
  },
  choiceEmails: {
    better: null,
    detail:
      "Harper가 정기 실행(예약·일일 실행)에서 보낸 메일 중 선택지 버튼이 들어간 메일 수입니다. 사용자 메일에 단 답장, /ops/crm 단체 메일, 다른 실행이 보낸 메일은 세지 않습니다. 보낸 날로 셉니다.",
    label: "버튼 메일",
    unit: "count",
  },
  plainEmails: {
    better: null,
    detail: "Harper가 정기 실행에서 보낸 메일 중 선택지 버튼이 없는 메일 수입니다.",
    label: "버튼 없는 메일",
    unit: "count",
  },
  emailActionRate: {
    better: "up",
    detail:
      "Harper가 정기 실행에서 보낸 메일 중 받은 사람이 72시간 안에 행동한 비율입니다. 행동은 답장 메일, 채팅, 기회 반응(좋아요·싫어요, 저장 단계 변경)입니다. 72시간이 안 된 메일은 지금까지 한 것으로 셉니다.",
    label: "메일 받은 뒤 행동",
    unit: "percent",
  },
  choiceEmailActionRate: {
    better: "up",
    detail: "선택지 버튼이 들어간 메일 중 72시간 안에 행동한 비율입니다. 행동의 기준은 ‘메일 받은 뒤 행동’과 같습니다.",
    label: "버튼 메일 행동",
    unit: "percent",
  },
  plainEmailActionRate: {
    better: "up",
    detail: "선택지 버튼이 없는 메일 중 72시간 안에 행동한 비율입니다.",
    label: "버튼 없는 메일 행동",
    unit: "percent",
  },
  choiceEmailReplyRate: {
    better: "up",
    detail:
      "선택지 버튼이 들어간 정기 실행 메일 중 72시간 안에 그 메일에 답장이 온 비율입니다. 답장은 같은 제목의 Harper 메일(없으면 그 전 마지막 Harper 메일)에 온 것으로 보고, 다른 메일에 온 답장이나 채팅·기회 반응은 세지 않습니다. 보낸 날로 세므로 72시간이 안 된 메일은 지금까지 온 답장만 셉니다.",
    label: "버튼 메일 답장",
    unit: "percent",
  },
  plainEmailReplyRate: {
    better: "up",
    detail:
      "선택지 버튼이 없는 정기 실행 메일 중 72시간 안에 그 메일에 답장이 온 비율입니다. 답장을 세는 법은 '버튼 메일 답장'과 같습니다.",
    label: "버튼 없는 메일 답장",
    unit: "percent",
  },
  unseenReviewed: {
    better: null,
    detail:
      "답장을 5분 동안 보지 않고 떠나 Harper가 메일로도 전할지 검토한 수입니다(Career 실행 career_reply_unseen). 그사이 돌아와 본 답장은 검토하지 않습니다.",
    label: "안 본 답장 검토",
    unit: "count",
  },
  unseenEmailed: {
    better: null,
    detail: "그 검토에서 Harper가 실제로 메일을 보낸 수입니다.",
    label: "메일로 전함",
    unit: "count",
  },
  unseenEmailActionRate: {
    better: "up",
    detail:
      "안 본 답장을 메일로 받은 사람 중 72시간 안에 행동한 비율입니다. 행동은 답장 메일, 채팅, 기회 반응입니다.",
    label: "메일 받고 돌아옴",
    unit: "percent",
  },
  actionItemClickers: {
    better: "up",
    detail: `홈의 할 일 카드를 누르거나 밀어서 답장을 연 사람 수입니다(career_click_action_item). ${ONCE_PER_PERSON}`,
    label: "누른 사람",
    unit: "count",
  },
  actionItemSenders: {
    better: "up",
    detail: `할 일에서 전송을 누르거나 답장을 써서 채팅 메시지를 보낸 사람 수입니다. 채팅 서버가 그 메시지를 받으면 남기는 기록(career_action_item_sent)으로 셉니다. ${ONCE_PER_PERSON}`,
    label: "채팅까지 보낸 사람",
    unit: "count",
  },
  similarClickers: {
    better: "up",
    detail: `기회 상세 아래 '비슷한 기회'에서 공고를 연 사람 수입니다(career_click_similar_opportunity_open_detail). ${ONCE_PER_PERSON}`,
    label: "누른 사람",
    unit: "count",
  },
  similarFeedbackers: {
    better: "up",
    detail: `비슷한 기회에서 연 공고에 '관심 있어요'나 '지원하기'를 누른 사람 수입니다. 그 공고를 비슷한 기회에서 먼저 열었는지로 가립니다. ${ONCE_PER_PERSON}`,
    label: "관심·지원한 사람",
    unit: "count",
  },
  companyJobClickers: {
    better: "up",
    detail: `회사 페이지의 '채용 공고'와 관심 회사의 '이 회사의 모든 포지션'에서 공고를 연 사람 수입니다(career_click_company_job_open_detail). ${ONCE_PER_PERSON}`,
    label: "누른 사람",
    unit: "count",
  },
  companyJobFeedbackers: {
    better: "up",
    detail: `그렇게 연 공고 창에서 '저장하기'로 저장한 사람 수입니다(career_click_company_job_save). ${ONCE_PER_PERSON}`,
    label: "저장한 사람",
    unit: "count",
  },
  reviewedOpeners: {
    better: "up",
    detail: `'Harper가 검토한 기회 전체 보기'를 눌러 목록을 연 사람 수입니다(career_click_reviewed_open). ${ONCE_PER_PERSON}`,
    label: "목록을 연 사람",
    unit: "count",
  },
  reviewedClickers: {
    better: "up",
    detail: `그 목록에서 기회나 회사를 눌러 연 사람 수입니다(career_click_reviewed_role_open, career_click_reviewed_company_open). ${ONCE_PER_PERSON}`,
    label: "누른 사람",
    unit: "count",
  },
  reviewedFeedbackers: {
    better: "up",
    detail: `목록의 공고 행에서 '관심 있어요'를 누르거나(되돌리지 않은 것, career_click_reviewed_role_positive), 목록에서 연 공고에 '관심 있어요'나 '지원하기'를 누르거나, 목록에서 연 회사를 팔로우한 사람 수입니다. ${ONCE_PER_PERSON}`,
    label: "관심·지원·팔로우한 사람",
    unit: "count",
  },
  exploreStarters: {
    better: "up",
    detail: `둘러보기 카드에서 시작하기를 누른 사람 수입니다. 홈과 전체 보기를 모두 셉니다. 다른 AI 정보 옮기기 카드는 붙여 넣은 답을 보냈을 때 셉니다. ${ONCE_PER_PERSON}`,
    label: "시작하기를 누른 사람",
    unit: "count",
  },
  exploreAllViewers: {
    better: "up",
    detail: `둘러보기 전체 보기에 들어온 사람 수입니다. 전체 보기 화면이 보이면 셉니다. ${ONCE_PER_PERSON}`,
    label: "전체 보기에 들어온 사람",
    unit: "count",
  },
  applyConfirmed: {
    better: null,
    detail:
      "talent가 Harper에게 실행을 승인한 대신 지원 수입니다. 같은 공고는 다시 실행해도 지원 하나로 세고, 처음 실행한 날에 둡니다. /ops/metrics ‘대신지원 성공률’의 최종 컨펌과 같습니다.",
    label: "최종 컨펌",
    unit: "count",
  },
  applySubmitted: {
    better: "up",
    detail:
      "승인한 대신 지원 중 한 번이라도 제출된 지원 수입니다. 회사 메일은 Gmail 발송 성공, 회사 사이트는 실행 기록의 제출 확인(11/19 전 실행은 보고의 첫 문장)으로 봅니다. 처음 실행한 날로 셉니다.",
    label: "제출 완료",
    unit: "count",
  },
  applySuccessRate: {
    better: "up",
    detail:
      "처음 실행한 날이 같은 대신 지원 중 제출 완료의 비율(제출 완료 ÷ 최종 컨펌)입니다. 아직 진행 중인 지원은 제출 전으로 세므로 최근 값은 오를 수 있습니다.",
    label: "대신지원 성공률",
    unit: "percent",
  },
  waitingUpdates: {
    better: null,
    detail:
      "회사의 결정을 기다리는 연결에 대해 Harper가 후보에게 진행 상황을 알린 수입니다. 연결이 회사에 닿은 날로부터 한국 날짜 3일째·7일째에 회사 결정이 없으면 그날의 실행이 알립니다. 채팅 메시지나 메일이 실제로 간 것만 세고(메일은 발송된 것, 채팅은 숨기지 않은 것), 간 날로 셉니다. 로컬 개발 환경의 실행은 뺍니다.",
    label: "연결 대기 소식",
    unit: "count",
  },
  waitingUpdateActionRate: {
    better: "up",
    detail:
      "연결 대기 소식을 받은 사람 중 72시간 안에 행동한 비율입니다. 행동은 답장 메일, 채팅, 기회 반응(좋아요·싫어요, 저장 단계 변경)입니다. 72시간이 안 된 소식은 지금까지 한 것으로 셉니다.",
    label: "소식 뒤 행동",
    unit: "percent",
  },
  companyProfileViews: {
    better: null,
    detail:
      "회사의 결정을 기다리는 동안 회사가 후보의 프로필을 열어, 후보의 '내 활동'에 \"회사가 프로필을 열어봤어요\"가 생긴 수입니다(역할마다 한 번). 생긴 날로 셉니다.",
    label: "회사가 프로필 열어봄",
    unit: "count",
  },
  recommendationTurns: {
    better: null,
    detail: `${RECOMMENDATION_TURN} 메시지를 보낸 날로 셉니다.`,
    label: "추천 답",
    unit: "count",
  },
  recommendationTurnMinutes: {
    better: "down",
    detail: `추천 답마다 사람이 메시지를 보낸 때부터 Harper의 답이 끝나 채팅에 보이기까지 걸린 시간의 평균입니다. 답이 도는 동안 다시 보낸 메시지가 첫 추천보다 앞서면 그 메시지부터 잽니다. ${RECOMMENDATION_TURN}`,
    label: "추천 답까지",
    per: "번",
    unit: "minutes",
  },
  recommendationLikeRate: {
    better: "up",
    detail: `추천 답에 담긴 추천(회사·공고) 중 좋아요를 받은 비율입니다. ${RECOMMENDATION_LIKE} 추천 답을 받은 날로 세고 반응은 지금까지 한 것을 셉니다. 그래서 최근 값은 오를 수 있습니다.`,
    label: "추천 좋아요",
    unit: "percent",
  },
  recommendationLikers: {
    better: "up",
    detail: `추천 답을 받고 그 추천 중 하나라도 좋아요를 누른 사람 수입니다. 추천 답을 받은 날로 셉니다. ${ONCE_PER_PERSON}`,
    label: "좋아요 누른 사람",
    unit: "count",
  },
  applyRequests: {
    better: "up",
    detail: APPLY_REQUEST,
    label: "Harper와 지원하기",
    unit: "count",
  },
  applyFormMinutes: {
    better: "down",
    detail: `'Harper와 지원하기'를 누른 뒤 그 공고를 담은 폼(Harper가 공고를 묶어 보낸 확인·질문 폼)이 채팅에 보이기까지 걸린 시간의 평균입니다. 폼은 Harper의 답이 끝날 때 함께 보이므로 그 답이 끝난 때로 잽니다. 누른 뒤 60분 안에 폼이 보인 요청만 셉니다. ${APPLY_REQUEST}`,
    label: "폼까지",
    per: "건",
    unit: "minutes",
  },
  applyRequestSubmitRate: {
    better: "up",
    detail: `'Harper와 지원하기'를 누른 공고 중 Harper가 실제로 제출한 비율입니다. ${APPLY_SUBMITTED} ${APPLY_REQUEST}`,
    label: "요청 대비 제출",
    unit: "percent",
  },
  applyFormSubmitRate: {
    better: "up",
    detail: `'Harper와 지원하기'를 누르고 60분 안에 그 공고의 폼을 본 요청 중 Harper가 실제로 제출한 비율입니다. ${APPLY_SUBMITTED}`,
    label: "폼 대비 제출",
    unit: "percent",
  },
  applyRepeatRate: {
    better: "up",
    detail:
      "그날(KST) 'Harper와 지원하기'를 누른 사람 중 같은 날 다른 공고에도 눌러 두 개 이상 맡긴 사람의 비율입니다. 주로 묶으면 그 주의 날마다 센 사람을 더합니다.",
    label: "같은 날 두 번째 요청",
    unit: "percent",
  },
  landingStartRate: {
    better: "up",
    detail: `후보자 랜딩을 본 브라우저 중 하루 안에 시작 버튼(본문·헤더·푸터·/about, click_start)을 누른 비율입니다. 누르면 로그인 화면으로 갑니다. 본 지 하루가 안 된 방문은 지금까지 누른 것으로 셉니다. ${LANDING_MEMBERS}`,
    label: "랜딩→시작 클릭",
    unit: "percent",
  },
  loginScreens: {
    better: null,
    detail: `랜딩의 시작 버튼을 눌러 로그인 화면(12월 10일부터 /career/join)에 온 새 사람 수입니다. 누른 날로 셉니다. ${JOBS_NOT_LOGIN} ${LANDING_MEMBERS}`,
    label: "로그인 화면(랜딩)",
    unit: "count",
  },
  loginSignupRate: {
    better: "up",
    detail: `랜딩의 시작 버튼을 누른 새 사람 중 하루 안에 같은 브라우저로 계정을 만든 비율입니다. 하루가 안 된 사람은 지금까지 만든 것으로 셉니다. ${JOBS_NOT_LOGIN} ${LANDING_MEMBERS}`,
    label: "로그인 화면→가입(랜딩)",
    unit: "percent",
  },
  landingSignups: {
    better: null,
    detail: "랜딩으로 가입한 사람(가입 경로가 /jobs 공고도 Ashley도 아닌 사람) 수입니다. 가입한 날로 셉니다.",
    label: "랜딩 가입",
    unit: "count",
  },
  landingSignupOnboardedRate: {
    better: "up",
    detail: `랜딩으로 가입한 사람(가입 경로가 /jobs 공고도 Ashley도 아닌 사람) 중 3일 안에 온보딩을 마친 비율입니다. ${ONBOARDED} ${SINCE_SO_FAR}`,
    label: "랜딩 가입→온보딩 완료",
    unit: "percent",
  },
  jobsSignupOnboardedRate: {
    better: "up",
    detail: `/jobs 공고로 가입한 사람 중 3일 안에 온보딩을 마친 비율입니다. ${ONBOARDED} 공고 카드에서는 계정 확인(이메일 인증번호)이 대개 가입하기 바로 앞이라, 카드 배포 뒤 이 비율은 카드 때문에 저절로 100% 가까이로 오릅니다. 카드 전 기록(보드의 목표 jobs 83.5%→85%)과 견주려고만 남겨 둡니다. 카드 전후로 견줄 숫자는 '공고 방문→온보딩 완료'입니다. ${SINCE_SO_FAR}`,
    label: "공고 가입→온보딩 완료",
    unit: "percent",
  },
  jobsVisitors: {
    better: null,
    detail: `/jobs 공고 페이지를 처음 연 새 사람 수입니다. 처음 연 날로 셉니다. ${JOBS_VISIT}`,
    label: "공고 방문",
    unit: "count",
  },
  jobsVisitFinished: {
    better: "up",
    detail: `공고 방문 중 연 지 하루 안에 그 방문에서 만든 새 계정으로 온보딩을 마친 사람 수입니다. 공고를 처음 연 날로 셉니다. ${JOBS_FINISHED} 연 지 하루가 안 된 사람은 지금까지 마친 것으로 셉니다.`,
    label: "공고로 온보딩 완료",
    unit: "count",
  },
  jobsVisitFinishRate: {
    better: "up",
    detail: `공고 방문 중 연 지 하루 안에 그 방문에서 만든 새 계정으로 온보딩을 마친 비율입니다. 계산: 공고로 온보딩 완료 ÷ 공고 방문. ${JOBS_FINISHED} ${JOBS_VISIT} 연 지 하루가 안 된 사람은 지금까지 마친 것으로 셉니다.`,
    label: "공고 방문→온보딩 완료",
    unit: "percent",
  },
  jobsCardStarters: {
    better: "up",
    detail: `휴대폰에서 공고의 버튼으로 카드 화면을 열었거나(open), PC 카드에서 가입을 시작한(상자 열기, Google, 이메일 인증번호 받기, 이름·자료 입력 등) 사람입니다. /ops/jobs의 '가입 시작'과 같은 카드 단계이고, PC 카드를 보기만 한 사람은 세지 않습니다. ${JOBS_CARD_STEPS}`,
    label: "카드 가입 시작",
    unit: "count",
  },
  jobsCardVerified: {
    better: "up",
    detail: `카드에서 계정을 확인한 사람입니다: 이메일 인증번호를 맞혔거나(email_verified), Google로 로그인하고 돌아와 카드가 Google 이름을 받았습니다(name_done). 카드에서 가입을 시작한 사람은 카드가 이 단계를 남기지 못했어도(A/B 카드에서 가입하기를 마친 62명 중 4명, 11/25~12/10) 그 방문에서 새 계정이 생겼으면 셉니다. 카드는 인증번호나 Google 바로 뒤에 계정을 만듭니다. ${JOBS_CARD_STEP_SAME}`,
    label: "계정 확인",
    unit: "count",
  },
  jobsCardNamed: {
    better: "up",
    detail: `카드가 물은 이름을 넣은 사람입니다(name_done). 카드는 이메일로 가입할 때만 이름을 묻고 Google은 Google 이름을 쓰므로, 이메일로 가입하는 사람만 셉니다. ${JOBS_CARD_STEP_SAME}`,
    label: "이름 입력",
    unit: "count",
  },
  jobsCardMaterials: {
    better: "up",
    detail: `이력서를 올렸거나 LinkedIn 주소를 넣은 사람입니다(material_done). ${JOBS_CARD_STEP_SAME}`,
    label: "이력서·LinkedIn",
    unit: "count",
  },
  jobsCardFinishRate: {
    better: "up",
    detail: `카드 가입 시작 중 공고를 처음 연 지 하루 안에 온보딩을 마친(카드의 가입하기가 끝난) 비율입니다. 계산: 그중 공고로 온보딩 완료 ÷ 카드 가입 시작. ${JOBS_CARD_STEP_SAME}`,
    label: "카드 시작→온보딩 완료",
    unit: "percent",
  },
  landingChatThrice3d: {
    better: "up",
    detail: `랜딩으로 가입한 사람(가입 경로가 /jobs 공고도 Ashley도 아닌 사람) 중 가입 3일 안에 Harper에게 채팅을 3번 이상 보낸 비율입니다. 직접 쓴 말과 채팅 버튼(추천 더 받기, 연결 요청, 폼 답)을 셉니다. ${SINCE_SO_FAR}`,
    label: "3일 안 채팅 3번 이상(랜딩)",
    unit: "percent",
  },
  recurringTask3d: {
    better: "up",
    detail: `그날 가입한 사람 중 3일 안에 Harper에게 반복 작업을 맡긴 비율입니다. ${RECURRING_TASK} ${SINCE_SO_FAR}`,
    label: "3일 안 반복 작업 맡김",
    unit: "percent",
  },
  applyRequest3d: {
    better: "up",
    detail: `그날 가입한 사람 중 3일 안에 지원이나 연결을 부탁한 비율입니다. ${APPLY_OR_INTRO_REQUEST} ${SINCE_SO_FAR}`,
    label: "3일 안 지원·연결 요청",
    unit: "percent",
  },
  inAppNotices: {
    better: null,
    detail: `/jobs 가입 화면을 LinkedIn·Instagram 같은 앱 안 브라우저에서 처음 연 새 사람 수입니다. 처음 연 날로 셉니다. 가입 화면은 /jobs용 로그인 화면('Safari·Chrome으로 열어 주세요' 안내, 11월 12일부터 기록)이나 공고 카드(앱 안에서는 Google 대신 Safari·브라우저로 여는 길과 이메일 인증번호, 11월 25일부터 기록)입니다. 공고 카드 배포 뒤에는 공고에서 카드, 공고 목록의 Talk to Harper에서 로그인 화면입니다. ${SIGNUP_SCREEN_MEMBERS}`,
    label: "앱 안 가입 화면",
    unit: "count",
  },
  inAppOutsideRate: {
    better: "up",
    detail: `앱 안 가입 화면을 연 사람 중 하루 안에 같은 사람이 Safari·Chrome에서 가입 화면을 연 비율입니다. 로그인 화면은 같은 로그인 링크(lid)를 가진 화면, 카드는 카드가 넘겨 연 화면(Safari로 열기·브라우저로 열기·링크 복사, fromVisitor)으로 잇습니다. LinkedIn Android 앱의 ⋮ 메뉴로 연 브라우저는 공고 링크를 새로 열어 이을 기록이 없어 세지 못합니다. 카드는 앱 안에서도 이메일 인증번호로 가입할 수 있어, 넘어가지 않고 가입한 사람은 분자에 들지 않습니다. 하루가 안 된 사람은 지금까지 온 것으로 셉니다. ${SIGNUP_SCREEN_MEMBERS}`,
    label: "앱 안→Safari·Chrome",
    unit: "percent",
  },
  ashleyClickers: {
    better: null,
    detail: `Ashley 메일(첫 메일이나 후속 메일)의 링크를 처음 누른 주소 수입니다. 처음 누른 날로 셉니다. 테스트 사람과 직접 신청한 사람은 빼고, 메일이 가기 전부터 계정이 있던 사람도 뺍니다.`,
    label: "메일 링크 클릭",
    unit: "count",
  },
  ashleyClickCtaRate: {
    better: "up",
    detail: `Ashley 메일 링크를 누른 주소 중 누른 지 3일 안에 메일 페이지의 시작하기(본문 버튼, 위 막대의 시작하기·로그인, 푸터)를 누른 비율입니다. 첫 메일과 후속 메일 중 먼저 누른 때로 봅니다. 기록은 12월 9일 배포 뒤부터 있습니다. 누른 지 3일이 안 된 사람은 지금까지 누른 것으로 셉니다.`,
    label: "메일 링크 클릭→CTA 클릭",
    unit: "percent",
  },
  ashleyClickSignupRate: {
    better: "up",
    detail: `Ashley 메일 링크를 누른 주소 중 3일 안에 새 계정을 만든 비율입니다. 메일 링크로 만든 계정, 메일을 가져간 계정, 같은 주소의 계정 중 메일이 간 뒤 만든 것을 셉니다. 누른 지 3일이 안 된 사람은 지금까지 만든 것으로 셉니다.`,
    label: "메일 링크 클릭→가입",
    unit: "percent",
  },
  ashleyClickOnboardedRate: {
    better: "up",
    detail: `Ashley 메일 링크를 누른 주소 중 누른 지 3일 안에 그 주소로 만든 새 계정이 온보딩을 마친 비율입니다. 계정은 '메일 링크 클릭→가입'과 같은 기준으로 잇습니다. ${ONBOARDED} 누른 지 3일이 안 된 사람은 지금까지 마친 것으로 셉니다.`,
    label: "메일 링크 클릭→온보딩 완료",
    unit: "percent",
  },
  periodicRuns: {
    better: null,
    detail: `Harper의 기본 정기 실행이 돈 수입니다. ${PERIODIC_RUN}`,
    label: "정기 실행",
    unit: "count",
  },
  periodicMails: {
    better: null,
    detail: `정기 실행 중 메일을 보낸 수입니다. ${PERIODIC_RUN}`,
    label: "정기 메일",
    unit: "count",
  },
  periodicMailRate: {
    better: "up",
    detail: `정기 실행 중 메일을 보낸 비율입니다. 계산: 정기 메일 ÷ 정기 실행. 맞는 기회가 없거나 프로필이 비어 보내지 않은 실행도 분모에 들어갑니다. ${PERIODIC_RUN}`,
    label: "정기 실행 중 메일 발송",
    unit: "percent",
  },
  periodicMailDaytimeRate: {
    better: "up",
    detail: `정기 메일 중 받는 사람의 현지 시각으로 08~20시에 나간 비율입니다. 시간대는 지금 저장된 브라우저 시간대, 없으면 프로필 위치로 정하고, 둘 다 없으면 서울로 봅니다. 08~20시는 실행이 시작하는 시간이라, 20시 직전에 시작한 실행의 메일은 20시를 조금 넘길 수 있습니다. ${PERIODIC_RUN}`,
    label: "현지 08~20시 발송",
    unit: "percent",
  },
  periodicMailOpenRate: {
    better: "up",
    detail: `정기 메일 중 24시간 안에 열린 비율입니다(Resend 열람 기록). 메일 앱이 대신 연 것도 들어갈 수 있습니다. ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "24시간 안 열람",
    unit: "percent",
  },
  periodicMailVisitRate: {
    better: "up",
    detail: `정기 메일 중 받은 사람이 24시간 안에 Harper에 들어온 비율입니다. ${PERIODIC_VISIT} ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "24시간 안 방문",
    unit: "percent",
  },
  periodicMailReplyRate: {
    better: "up",
    detail: `정기 메일 중 받은 사람이 24시간 안에 Harper에게 메일로 답장한 비율입니다. '메일 선택지 버튼' 줄의 답장은 72시간 안에 그 메일에 온 것만 세어 값이 다릅니다. ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "24시간 안 답장",
    unit: "percent",
  },
  periodicMailReturnRate: {
    better: "up",
    detail: `정기 메일 중 받은 사람이 24시간 안에 Harper에 들어오거나 메일로 답장한 비율입니다. ${PERIODIC_VISIT} ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "메일 뒤 24시간 안 방문·답장",
    unit: "percent",
  },
  periodicRunVisitRate: {
    better: "up",
    detail: `정기 실행 중 그 사람이 24시간 안에 Harper에 들어온 비율입니다. ${PERIODIC_RUN_REACTION} ${PERIODIC_VISIT} ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "실행 대비 방문",
    unit: "percent",
  },
  periodicRunReplyRate: {
    better: "up",
    detail: `정기 실행 중 그 사람이 24시간 안에 Harper에게 메일로 답장한 비율입니다. ${PERIODIC_RUN_REACTION} ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "실행 대비 답장",
    unit: "percent",
  },
  periodicRunReturnRate: {
    better: "up",
    detail: `정기 실행 중 그 사람이 24시간 안에 Harper에 들어오거나 메일로 답장한 비율입니다. ${PERIODIC_RUN_REACTION} ${PERIODIC_VISIT} ${PERIODIC_MAIL_SO_FAR} ${PERIODIC_RUN}`,
    label: "실행 대비 방문·답장",
    unit: "percent",
  },
} as const satisfies Record<string, UpdateMetricDefinition>;

export type UpdateMetricKey = keyof typeof UPDATE_METRICS;

/** What an average metric is per ("명" when its definition doesn't say). */
export const updateMetricPer = (key: UpdateMetricKey) => (UPDATE_METRICS[key] as UpdateMetricDefinition).per;

/** One chart: bars on the left axis, lines on the right axis (the left when there are no bars). */
export type UpdateMetricChart = {
  bars?: UpdateMetricKey[];
  /** Bars that are parts of one whole are stacked; otherwise they stand side by side. */
  stackBars?: boolean;
  /** Bars that are the steps of one funnel, in order: one color, lighter step by step (updateMetricSeriesColors). */
  stepBars?: boolean;
  lines?: UpdateMetricKey[];
};

/** /ops/metrics (Talent 지표) charts a tracked change can be marked on. */
export type OpsTalentChartKey =
  | "activeTalents"
  | "applyDelegation"
  | "applySuccess"
  | "connections"
  | "dau"
  | "gmail"
  | "internalAcceptance"
  | "messages"
  | "recommendationFeedback"
  | "signups"
  | "wau";

/**
 * A later deploy read on a row that was already there (principle 8): its own date, words and PR, so the charts mark that
 * day and say what changed then.
 */
export type OpsTrackedRelease = {
  /** KST date (YYYY-MM-DD) it reached production. */
  deployedOn: string;
  /** What this deploy changed for users. */
  detail: string;
  links: Array<{ label: string; url: string }>;
  /** The metric whose before and after the folded row shows from this deploy on; the row's when omitted. */
  primary?: UpdateMetricKey;
  /** Talent 지표 charts this deploy moves; the row's when omitted. */
  talentCharts?: OpsTalentChartKey[];
  /** "solid" draws this deploy's mark as a solid line, where the user asked for it to stand out; dashed otherwise. */
  line?: "solid";
};

export type OpsTrackedChange = UpdateMetricChart & {
  /**
   * KST date (YYYY-MM-DD) the row's first deploy reached production. The charts draw a line there. null: not deployed
   * yet; the folded row shows the last 28 days as the baseline the change will be compared against.
   */
  deployedOn: string | null;
  /** What the first deploy changed for users, in a sentence or two. Shown under the date when hovering a marked chart. */
  detail: string;
  /** Later deploys read on this row, oldest first. */
  later?: OpsTrackedRelease[];
  key: string;
  /** Where to read the change itself (the PR that shipped it). */
  links: Array<{ label: string; url: string }>;
  /** The metric whose before and after show on the folded row. */
  primary: UpdateMetricKey;
  /** Talent 지표 charts this change really moves; only those mark it. */
  talentCharts: OpsTalentChartKey[];
  title: string;
  /** "solid" draws the first deploy's mark as a solid line, where the user asked for it to stand out; dashed otherwise. */
  line?: "solid";
};

const PR_648 = { label: "PR #648", url: "https://github.com/matchharper/harper_beta/pull/648" };
const PR_618 = { label: "PR #618", url: "https://github.com/matchharper/harper_beta/pull/618" };
const PR_617 = { label: "PR #617", url: "https://github.com/matchharper/harper_beta/pull/617" };
const PR_643 = { label: "PR #643", url: "https://github.com/matchharper/harper_beta/pull/643" };
const PR_516 = { label: "PR #516", url: "https://github.com/matchharper/harper_beta/pull/516" };
const PR_523 = { label: "PR #523", url: "https://github.com/matchharper/harper_beta/pull/523" };
const PR_479 = { label: "PR #479", url: "https://github.com/matchharper/harper_beta/pull/479" };
const PR_474 = { label: "PR #474", url: "https://github.com/matchharper/harper_beta/pull/474" };
const PR_436 = { label: "PR #436", url: "https://github.com/matchharper/harper_beta/pull/436" };
const PR_433 = { label: "PR #433", url: "https://github.com/matchharper/harper_beta/pull/433" };
const PR_400 = { label: "PR #400", url: "https://github.com/matchharper/harper_beta/pull/400" };
const PR_363 = { label: "PR #363", url: "https://github.com/matchharper/harper_beta/pull/363" };

/** 대신 지원 changes all read the same chart: confirmations, submissions among them, and the share submitted. */
const applySuccessChart = (): Pick<OpsTrackedChange, "bars" | "lines" | "primary" | "talentCharts"> => ({
  // Submitted is a part of confirmed, so stacking would count it twice; the bars stand side by side.
  bars: ["applyConfirmed", "applySubmitted"],
  lines: ["applySuccessRate"],
  primary: "applySuccessRate",
  talentCharts: ["applySuccess"],
});

/**
 * 화면별 반응 (2026-11-26): how many people click each of these places and then react. One folded row at the top of
 * the screen (2026-12-01), not tracked changes, because a place keeps being worth watching whatever deploy last
 * touched it.
 */
export const OPS_SURFACE_CHARTS: Array<UpdateMetricChart & { key: string; title: string }> = [
  { bars: ["actionItemClickers", "actionItemSenders"], key: "action-items", title: "할 일" },
  { bars: ["similarClickers", "similarFeedbackers"], key: "similar", title: "공고 아래 비슷한 기회" },
  { bars: ["companyJobClickers", "companyJobFeedbackers"], key: "company-jobs", title: "회사의 다른 공고" },
  {
    bars: ["reviewedOpeners", "reviewedClickers", "reviewedFeedbackers"],
    key: "reviewed",
    title: "검토한 전체 기회",
  },
];

/** The folded row holding OPS_SURFACE_CHARTS; its key opens it from ?change= like any row. */
export const OPS_SURFACE_ROW = { key: "surfaces", title: "화면별 반응" };

/**
 * 둘러보기 (2026-12-10): how many people pressed 시작하기 on a card and how many opened 전체 보기, one chart each. One
 * folded row under 화면별 반응, for the same reason; the open row ends with the 카드별 table (exploreCardTotals).
 */
export const OPS_EXPLORE_CHARTS: Array<UpdateMetricChart & { key: string; title: string }> = [
  { bars: ["exploreStarters"], key: "explore-starters", title: "시작하기를 누른 사람" },
  { bars: ["exploreAllViewers"], key: "explore-all-viewers", title: "전체 보기에 들어온 사람" },
];

export const OPS_EXPLORE_ROW = { key: "explore", title: "둘러보기" };

/**
 * How recommended companies and postings are reacted to (2026-12-01), company and posting on one axis. Drawn open under
 * 화면별 반응, for the same reason.
 */
export const OPS_RECOMMENDATION_CHARTS: Array<UpdateMetricChart & { key: string; title: string }> = [
  { key: "recommendation-likes", lines: ["companyLikeRate", "postingLikeRate"], title: "회사·공고 추천 좋아요" },
  {
    key: "recommendation-clicks",
    lines: ["companyJoinClickRate", "postingApplyClickRate"],
    title: "회사·공고 추천 지원 클릭",
  },
];

/** Metrics counted as people from UPDATE_METRICS_SURFACES_SQL; each row's `event` is one of these keys. */
export const SURFACE_PEOPLE_METRICS = [
  "actionItemClickers",
  "actionItemSenders",
  "similarClickers",
  "similarFeedbackers",
  "companyJobClickers",
  "companyJobFeedbackers",
  "reviewedOpeners",
  "reviewedClickers",
  "reviewedFeedbackers",
] as const satisfies readonly UpdateMetricKey[];

export type SurfacePeopleMetric = (typeof SURFACE_PEOPLE_METRICS)[number];

/** The one metric many changes move at once: signups, and how many of them talk to Harper within 3 days. */
export const OPS_HEADLINE_CHART: UpdateMetricChart & { primary: UpdateMetricKey } = {
  bars: ["signups"],
  lines: ["chatRate3d"],
  primary: "chatRate3d",
};

/** Signup funnel shown as a folded row below the headline, without a made-up deployment date. */
export const OPS_JOBS_WITH_ROLE_CHART = {
  bars: ["jobsWithRoleSignups"],
  key: "jobs-with-role",
  lines: ["jobsWithRoleRecommended", "jobsWithRoleConnectionRequested"],
  title: "/jobs 연결 공고 유입",
} satisfies UpdateMetricChart & { key: string; title: string };

/**
 * 추천 소요시간 줄이기 (local, 2026-11-30~12-01): a recommendation request ends in two or three steps
 * (docs/career-recommendation-fast-flow-ko.md, docs/career-recommendation-speed-design-ko.md). Set this to the KST
 * date it reaches production.
 */
const RECOMMENDATION_SPEED_DEPLOYED_ON: string | null = "2026-12-03";
const RECOMMENDATION_SPEED_DETAIL =
  "추천을 부탁하면 Harper가 남은 후보를 먼저 보고 필요할 때만 한 번 검색한 뒤, 다섯 개 안팎을 골라 한 번에 보여 주고 답을 끝냅니다. 기회 검색은 검색 전용 테이블을 쓰고, 한 답에는 회사 하나에 기회 하나만 담습니다.";
/**
 * 지원하기 소요시간 줄이기 (local, 2026-12-01): 'Harper와 지원하기' reads public application forms without a browser
 * (src/lib/career/applicationForms.ts, docs/agent-guidance/career-guidance-selection.md 12/1). Set this to the KST date
 * it reaches production.
 */
const APPLY_SPEED_DEPLOYED_ON: string | null = "2026-12-03";
const APPLY_SPEED_DETAIL =
  "'Harper와 지원하기'를 누르면 Ashby·Greenhouse·Lever처럼 지원 양식이 공개된 공고는 브라우저를 열지 않고 양식을 읽어 확인 폼을 더 빨리 보여 줍니다. 원티드·리멤버 같은 로그인 플랫폼 공고는 계정을 묻지 않고 직접 지원하도록 돕습니다.";
/**
 * 대신 지원 1~3차 (2026-12-10, docs/career-background-apply-and-resume-tailoring-design-ko.md 11~13절): one approval
 * form for the whole application, sign-in and approval in one place, the sign-in handed back to Harper. Read as a
 * later deploy on the apply rows (principle 8), drawn solid at the user's request (principle 9).
 */
const APPLY_ONE_FORM_DEPLOYED_ON = "2026-12-10";
const APPLY_ONE_FORM_DETAIL =
  "대신 지원에서 사람에게 묻는 곳을 승인 폼 하나로 모았습니다. 양식을 다 보지 못해도 준비 폼 대신 승인 폼을 먼저 보내고, 로그인이 필요한 사이트는 로그인과 승인을 한 자리에서 받아 로그인이 끝나면 Harper가 이어받아 승인한 답 그대로 제출합니다.";
const APPLY_ONE_FORM_LINKS = [{ label: "PR #637", url: "https://github.com/matchharper/harper_beta/pull/637" }];

/**
 * Userflow 개선안 (2026-12-08, deployed 2026-12-10 except the in-app browser row): the signup paths and the first conversation, drawn screen by screen on the
 * board with each step's tracking metric. One row per improvement; put the KST date in deployedOn when it ships.
 */
const USERFLOW_LINKS = [
  { label: "Userflow 개선안", url: "https://app.notion.com/p/Userflow-4307277d26df803ebd34e0aafcd74620" },
  { label: "개선안 판", url: "https://claude.ai/artifact/KrEGxjKYfCvaMK1VEi1PLk" },
];

/**
 * Google 채용 검색 노출 (deployed 2026-12-06): /jobs JobPosting markup follows Google job search rules
 * (src/lib/officialJobs/jobPosting.ts). The KST date it reached production.
 */
const GOOGLE_JOBS_MARKUP_DEPLOYED_ON: string | null = "2026-12-06";

/**
 * Gmail 카드 되살리기 (deployed 2026-12-07): Harper replies read the signup address again (the Gmail offer fact lost it
 * with 8057d38, deployed 12/3), and the first-conversation wording has Sonnet show the card once like GPT did. Read on
 * the 'Gmail 연결' row as a later deploy. The KST date it reached production.
 */
const GMAIL_OFFER_FIX_DEPLOYED_ON: string | null = "2026-12-07";

/**
 * Gmail 카드, 지원·소개로 시작한 사람에게도 (not deployed yet): the 12/10 04:00 release (#629) dropped the block that ended
 * early conversations, and with it the line that kept the card in a reply doing what they asked; Sonnet then left the card
 * out of replies that start an application or an introduction. Read on the 'Gmail 연결' row as a later deploy. The KST date
 * it reaches production goes here.
 */
const GMAIL_APPLY_FIRST_FIX_DEPLOYED_ON: string | null = null;

/**
 * /jobs 공고 카드 가입 (deployed 2026-12-10): every /jobs posting signs up on its card (OFFICIAL_JOBS_ONESCREEN_ROLLOUT),
 * instead of Talk to Harper, the /jobs login page and the sign-up form; the 11/25 A/B ends. The KST date it reached
 * production. The row reads the path from the posting visit (UPDATE_METRICS_JOBS_PATH_SQL): the card makes the
 * account (verifies the address) late, often just before its sign-up, so rates over /jobs accounts jump on that day
 * without anyone signing up better, and an account is not the same step before and after it.
 */
const JOBS_CARD_DEPLOYED_ON: string | null = "2026-12-10";

/**
 * Changes followed on /ops/update-metrics, by their most recent deploy, newest first (not yet deployed at the top). A
 * team member ends or resumes one on the screen (ops_tracked_changes); the definition stays here.
 */
export const OPS_TRACKED_CHANGES: OpsTrackedChange[] = [
  {
    bars: ["inAppNotices"],
    deployedOn: null,
    detail:
      "공고 링크가 LinkedIn·Instagram 같은 앱 안 브라우저로 열리면 iOS는 Safari, Android는 Chrome으로 바로 넘기고, 넘기지 못하면 지금 안내 화면을 보여 줍니다.",
    key: "userflow-in-app-browser",
    links: USERFLOW_LINKS,
    lines: ["inAppOutsideRate"],
    primary: "inAppOutsideRate",
    talentCharts: ["signups"],
    title: "Userflow 개선 · 앱 안 브라우저",
  },
  {
    // 정기 실행 개선 (#648): two changes of one deploy, a row each because their denominators differ. What matters is
    // whether people came back and replied (사용자 2026-12-16); how much was sent in the hours is one line beside it.
    bars: ["periodicMails"],
    deployedOn: "2026-12-11",
    detail:
      "정기 실행이 받는 사람의 현지 08~20시에만 시작합니다. 밤에 걸린 실행은 12시간 뒤로 옮겨 낮에 고르게 나갑니다.",
    key: "periodic-mail-hours",
    links: [PR_648],
    lines: ["periodicMailVisitRate", "periodicMailReplyRate", "periodicMailOpenRate", "periodicMailDaytimeRate"],
    primary: "periodicMailReturnRate",
    talentCharts: [],
    title: "정기 메일 · 낮에 보내기",
  },
  {
    // Read against runs, not mails: sending more only helps if more of all the people it ran for came back.
    // Mails are a part of runs, so the bars stand side by side like applySuccessChart.
    bars: ["periodicRuns", "periodicMails"],
    deployedOn: "2026-12-11",
    detail:
      "'지난 메일에 답이 없다'는 이유로 정기 메일을 거르게 하던 지침을 뺐습니다. Harper는 마지막으로 방문하고 반응한 때와 그 뒤 보낸 메일 수를 보고 정하고, 오래 반응이 없으면 메일로 먼저 알리고 주기를 바꿉니다.",
    key: "periodic-mail-sent",
    links: [PR_648],
    lines: ["periodicRunVisitRate", "periodicRunReplyRate", "periodicMailRate"],
    primary: "periodicRunReturnRate",
    talentCharts: ["activeTalents", "dau", "wau"],
    title: "정기 메일 · 답 없어도 보내기",
  },
  {
    // The /jobs path in one place (2026-12-10): no row fit it. 로그인 is the landing's login screen and 온보딩 the
    // sign-up form, neither of which /jobs uses once the card ships; their /jobs parts moved here.
    // 12/10 (Shaun): the card's steps as one funnel, from the visit to 온보딩 완료.
    bars: [
      "jobsVisitors",
      "jobsCardStarters",
      "jobsCardVerified",
      "jobsCardNamed",
      "jobsCardMaterials",
      "jobsVisitFinished",
    ],
    deployedOn: JOBS_CARD_DEPLOYED_ON,
    detail:
      "/jobs 공고에서 Talk to Harper·로그인 화면·가입 양식 대신 공고의 가입 카드 한 장으로 가입합니다. Google이나 이메일 인증번호로 계정을 확인하고 이름과 LinkedIn·이력서를 넣어 가입하기를 누르면 끝나고, 회사에는 아무것도 보내지 않습니다. 하퍼 자리가 열린 공고는 그 자리를, 묶음·멈춘·닫힌 공고는 비슷한 자리를 저장하고 Harper 첫 메시지에서 이어 갑니다.",
    key: "jobs-signup-card",
    links: [],
    // The board's /jobs onboarding rate stays as the third line, for its history before the card (12/10).
    lines: ["jobsVisitFinishRate", "jobsCardFinishRate", "jobsSignupOnboardedRate"],
    primary: "jobsVisitFinishRate",
    stepBars: true,
    talentCharts: ["signups"],
    title: "/jobs 공고 카드 가입",
  },
  {
    // 회사 CTA 기획 (2026-12-08, deployed 2026-12-10): the funnel per company recommendation, chat and run apart because run
    // recommendations are about three in four and are pressed far less. Replies are not read yet (UPDATE_METRICS_COMPANY_CONTACT_SQL).
    bars: ["companyRecommendationsChat", "companyRecommendationsRun"],
    deployedOn: "2026-12-10",
    detail:
      "회사 카드의 '합류 방법 찾기'를 '연락하기'로 바꾸고, 누르면 Harper가 그 회사의 CEO·CTO와 확인된 메일 주소를 보고 연락을 준비합니다.",
    key: "company-contact",
    links: [{ label: "회사 CTA 기획", url: "https://app.notion.com/p/42f7277d26df806e9005f6bd483bc7a3" }],
    lines: [
      "companyChatContactRate",
      "companyRunContactRate",
      "companyContactGmailRate",
      "companyContactMailRate",
      "companyMailRate",
    ],
    primary: "companyChatContactRate",
    stackBars: true,
    talentCharts: [],
    title: "회사 연락하기",
  },
  {
    bars: ["signups"],
    deployedOn: "2026-12-10",
    detail:
      "/career에 들어오면 가입 화면이 대신 보낸 첫말로 대화가 시작되고, Harper는 상황을 묻지 않고 이 사람에게 맞는 일 둘을 제안해 하나를 맡게 합니다. 온보딩에서 고른 일과 Ashley 메일의 회사는 첫 대화에서 바로 시작합니다.",
    key: "userflow-first-conversation",
    links: USERFLOW_LINKS,
    lines: ["landingChatThrice3d", "recurringTask3d", "applyRequest3d"],
    primary: "applyRequest3d",
    talentCharts: ["messages", "activeTalents", "applyDelegation"],
    title: "Userflow 개선 · 첫 메시지와 첫 대화",
  },
  {
    bars: ["landingVisitors"],
    deployedOn: "2026-12-10",
    detail: "랜딩·회사·채용 공고 페이지의 앱바, 푸터, 버튼을 하나로 맞추고 랜딩 첫 화면(히어로)을 바꿉니다.",
    key: "userflow-landing",
    links: USERFLOW_LINKS,
    lines: ["landingStartRate", "landingConversion"],
    primary: "landingStartRate",
    talentCharts: ["signups"],
    title: "Userflow 개선 · 랜딩",
  },
  {
    bars: ["loginScreens"],
    deployedOn: "2026-12-10",
    detail:
      "로그인 화면을 온보딩과 같은 틀로 바꾸고 이메일 인증번호와 Google만 둡니다. 비밀번호 없이 처음 보는 메일이면 가입, 있던 메일이면 로그인입니다.",
    key: "userflow-login",
    links: USERFLOW_LINKS,
    lines: ["loginSignupRate"],
    primary: "loginSignupRate",
    talentCharts: ["signups"],
    title: "Userflow 개선 · 로그인",
  },
  {
    // /jobs signs up on the posting card, not this form, once the card ships: its rate is read on that row, and the
    // bars are the line's own signups.
    bars: ["landingSignups"],
    deployedOn: "2026-12-10",
    detail:
      "온보딩을 이름·공유·자료 세 단계로 줄이고, 프로필을 읽는 동안 Harper에게 맡길 일을 고르게 합니다. Ashley 메일로 온 사람에게는 맡길 일 대신 메일의 회사를 보여 줍니다.",
    key: "userflow-onboarding",
    links: USERFLOW_LINKS,
    lines: ["landingSignupOnboardedRate"],
    primary: "landingSignupOnboardedRate",
    talentCharts: [],
    title: "Userflow 개선 · 온보딩",
  },
  {
    bars: ["ashleyClickers"],
    deployedOn: "2026-12-10",
    detail:
      "Ashley 메일 링크가 메일의 공고를 보여 주는 페이지로 열리고, 시작하기를 누르면 메일을 받은 주소로 바로 인증번호를 보냅니다. 로그인 뒤 메일 공고를 다시 보여 주던 화면은 뺍니다.",
    key: "userflow-ashley",
    links: USERFLOW_LINKS,
    lines: ["ashleyClickCtaRate", "ashleyClickSignupRate", "ashleyClickOnboardedRate"],
    primary: "ashleyClickSignupRate",
    talentCharts: ["signups"],
    title: "Userflow 개선 · Ashley 메일 진입",
  },
  {
    bars: ["applyRequests"],
    deployedOn: APPLY_SPEED_DEPLOYED_ON,
    detail: APPLY_SPEED_DETAIL,
    key: "apply-speed-form",
    later: [
      { deployedOn: APPLY_ONE_FORM_DEPLOYED_ON, detail: APPLY_ONE_FORM_DETAIL, line: "solid", links: APPLY_ONE_FORM_LINKS },
    ],
    links: [],
    lines: ["applyFormMinutes"],
    primary: "applyFormMinutes",
    talentCharts: [],
    title: "지원 소요시간 줄이기 · 폼까지",
  },
  {
    bars: ["applyRequests"],
    deployedOn: APPLY_SPEED_DEPLOYED_ON,
    detail: APPLY_SPEED_DETAIL,
    key: "apply-speed-submit",
    later: [
      { deployedOn: APPLY_ONE_FORM_DEPLOYED_ON, detail: APPLY_ONE_FORM_DETAIL, line: "solid", links: APPLY_ONE_FORM_LINKS },
    ],
    links: [],
    lines: ["applyRequestSubmitRate", "applyFormSubmitRate", "applyRepeatRate"],
    primary: "applyRequestSubmitRate",
    talentCharts: ["applySuccess"],
    title: "지원 소요시간 줄이기 · 제출",
  },
  {
    deployedOn: "2026-11-20",
    detail: "가입 후 대화에서 Harper가 Gmail 연결을 제안합니다.",
    key: "2026-11-20-gmail",
    later: [
      {
        deployedOn: "2026-12-02",
        detail:
          "Harper가 Gmail을 연결했는지와 연결할 수 있는 Google 메일인지를 알고, 말을 건 사람에게 공고가 없는 첫 답장에서 한 번 Gmail 읽기 연결을 제안합니다. 첫 메시지와 추천 메시지에는 넣지 않고, Google 메일이 아닌 주소에는 카드를 보여 주지 않습니다('Gmail 제안 (말 건 사람)'·'카드 본 뒤 24시간 안 연결' 선).",
        links: [PR_523],
      },
      ...(GMAIL_OFFER_FIX_DEPLOYED_ON
        ? [
            {
              deployedOn: GMAIL_OFFER_FIX_DEPLOYED_ON,
              detail:
                "Harper 답장이 가입 메일 주소를 다시 읽어, 12/3 배포 뒤 모두를 'Google 메일이 아닌 사람'으로 보고 카드를 빼던 문제를 고칩니다. 채팅 모델이 Sonnet이어도 말을 건 사람의 공고 없는 첫 답장에 질문과 함께 Gmail 읽기 연결 카드를 한 번 넣고, Google 메일이 아닌 사람에게는 Gmail 이야기를 먼저 꺼내지 않습니다('Gmail 제안 (말 건 사람)' 선).",
              links: [PR_617, PR_618],
            },
          ]
        : []),
      {
        deployedOn: APPLY_ONE_FORM_DEPLOYED_ON,
        detail:
          "Harper가 지원서를 읽거나 제출하는 동안 보여 주던 Gmail 연결 카드의 50:50 실험을 카드 쪽으로 끝내, 조건이 맞는 모든 사람에게 카드를 보여 줍니다(11/23~12/9 24시간 안 연결: 카드 15.8%, 없음 3.7%).",
        line: "solid",
        links: APPLY_ONE_FORM_LINKS,
      },
      ...(GMAIL_APPLY_FIRST_FIX_DEPLOYED_ON
        ? [
            {
              deployedOn: GMAIL_APPLY_FIRST_FIX_DEPLOYED_ON,
              detail:
                "첫 채팅으로 지원이나 소개를 부탁한 사람에게도, 그 일을 시작하는 답장에 Gmail 읽기 연결 카드를 한 번 넣습니다. 12/10 새벽 배포 뒤에는 이런 Gmail 사용자 11명 중 6명만 카드를 받았습니다(그 전 사흘 28명 중 28명, 'Gmail 제안 (말 건 사람)' 선).",
              links: [PR_643],
            },
          ]
        : []),
    ],
    links: [PR_400],
    lines: ["gmailProposedRate", "gmailProposedChatterRate", "gmailCardConnectRate", "gmailRate"],
    primary: "gmailRate",
    talentCharts: ["gmail"],
    title: "Gmail 연결",
  },
  {
    bars: ["googleJobsVisitors", "googleJobsSignups"],
    deployedOn: GOOGLE_JOBS_MARKUP_DEPLOYED_ON,
    detail:
      "공고 페이지의 구조화 데이터를 Google 채용 검색 규칙에 맞췄습니다. 진행 중인 Role에 연결되고 나라를 하나로 알 수 있는 공고만 채용 정보로 표시하고, 익명 회사는 confidential로 적습니다. 화면은 바뀌지 않습니다.",
    key: "google-jobs-markup",
    links: [],
    lines: ["googleJobsSignupRate"],
    primary: "googleJobsVisitors",
    talentCharts: [],
    title: "Google 채용 검색 노출",
  },
  {
    bars: ["recommendationTurns"],
    deployedOn: RECOMMENDATION_SPEED_DEPLOYED_ON,
    detail: RECOMMENDATION_SPEED_DETAIL,
    key: "recommendation-speed-time",
    links: [],
    lines: ["recommendationTurnMinutes"],
    primary: "recommendationTurnMinutes",
    talentCharts: [],
    title: "추천 소요시간 줄이기 · 걸린 시간",
  },
  {
    bars: ["recommendationLikers"],
    deployedOn: RECOMMENDATION_SPEED_DEPLOYED_ON,
    detail: RECOMMENDATION_SPEED_DETAIL,
    key: "recommendation-speed-likes",
    links: [],
    lines: ["recommendationLikeRate"],
    primary: "recommendationLikeRate",
    talentCharts: ["recommendationFeedback"],
    title: "추천 소요시간 줄이기 · 좋아요",
  },
  {
    // The rest of this deploy is read on rows that were already here, each as a `later` deploy (principle 8): the first
    // message and its recommendations on '가입 직후 첫 인사', signups finished by a reply on '양식 미완료 메일', the
    // day-after email on '메일 선택지 버튼' (and the headline's 3일 안 채팅).
    bars: ["waitingUpdates", "companyProfileViews"],
    deployedOn: "2026-12-01",
    detail:
      "연결 요청이 회사에 닿은 뒤 회사가 결정하지 않으면 한국 날짜로 3일째와 7일째에 Harper가 후보에게 진행 상황을 알립니다. 후보에게 전하는 회사 활동은 '회사가 프로필을 열어봤다'는 사실뿐이고, 기다리는 동안 회사가 프로필을 열면 후보의 '내 활동'에도 보입니다. 회사가 거절하거나 진행을 끝내면 사유 없이 늘 알립니다.",
    key: "2026-12-01-introduction-waiting",
    links: [PR_516],
    lines: ["waitingUpdateActionRate"],
    primary: "waitingUpdateActionRate",
    talentCharts: [],
    title: "연결 대기 소식",
  },
  {
    bars: ["signups"],
    deployedOn: "2026-11-24",
    detail:
      "가입하면 Harper가 바로 추천하지 않고 먼저 인사합니다. 낸 자료에서 이해한 점과 해 줄 수 있는 일을 말하고, 왜 왔는지와 지금 상황을 선택지 버튼으로 묻습니다.",
    key: "2026-11-24-first-greeting",
    later: [
      {
        deployedOn: "2026-12-01",
        detail:
          "첫 메시지가 검색을 기다리지 않고 바로 가고, 첫 검색 결과(추천)는 따로 한 통으로 갑니다. 말을 걸지 않은 사람도 첫날 추천을 받습니다('24시간 안 추천' 선).",
        links: [PR_516],
        primary: "recommendedRate24h",
        talentCharts: ["messages", "activeTalents", "dau", "recommendationFeedback"],
      },
    ],
    links: [PR_436],
    lines: ["chatRate24h", "recommendedRate24h"],
    primary: "chatRate24h",
    talentCharts: ["messages", "activeTalents", "dau"],
    title: "가입 직후 첫 인사",
  },
  {
    bars: ["jobsUnfinishedSignups", "replySignups"],
    deployedOn: "2026-11-27",
    detail:
      "공고로 가입하고 가입 양식을 끝내지 않은 사람에게 가는 메일이 들어온 공고에서 시작합니다. 메일 속 공고 링크는 하퍼 화면에서 열리고, 메일 서버가 구글인 학교·회사 주소에서는 선택 버튼이 답장 창을 엽니다.",
    key: "2026-11-27-jobs-unfinished-mail",
    later: [
      {
        deployedOn: "2026-12-01",
        detail:
          "가입 양식을 끝내지 않은 사람에게 가는 메일이 멈춘 단계에 맞춰 가고, 양식 대신 메일 답장으로 이력서·LinkedIn·하는 일 몇 줄을 보내도 가입이 끝납니다('답장으로 가입 완료' 막대).",
        links: [PR_516],
      },
    ],
    links: [PR_474],
    lines: ["jobsUnfinishedApplied7d", "jobsUnfinishedConnected7d"],
    primary: "jobsUnfinishedApplied7d",
    talentCharts: ["connections", "applyDelegation"],
    title: "양식 미완료 메일",
  },
  {
    bars: ["choiceEmails", "plainEmails"],
    deployedOn: "2026-11-24",
    detail:
      "Harper 메일에도 선택지 버튼이 들어갑니다. Gmail·Outlook·iCloud에서는 답장 창이 열리고, 다른 메일함에서는 채팅 입력창에 답이 채워집니다.",
    key: "2026-11-24-email-choice-buttons",
    later: [
      {
        deployedOn: "2026-12-01",
        detail:
          "가입 다음 날, 첫 메시지에 답하지 않은 사람에게 추천을 담은 메일이 한 번 갑니다. 답한 사람에게는 가지 않습니다.",
        links: [PR_516],
      },
    ],
    links: [PR_436],
    lines: ["choiceEmailReplyRate", "plainEmailReplyRate"],
    primary: "emailActionRate",
    stackBars: true,
    talentCharts: ["messages", "activeTalents", "dau"],
    title: "메일 선택지 버튼",
  },
  {
    ...applySuccessChart(),
    deployedOn: "2026-11-28",
    detail:
      "시작 확인 폼 한 장에서 공고, 맡길 범위, 공고별 이력서, 로그인 유지를 한 번에 묻고, 마감된 공고는 브라우저를 열기 전에 거릅니다. 준비할 때 아는 답으로 회사 양식을 끝까지 채우고(한 번에 5개까지) 새로 물을 것이 없으면 다시 검토하지 않고 제출하며, 진행 중에 채팅을 보내도 제출이 끊기지 않습니다. 채팅 입력창 위 패널에 지원마다 제출까지의 단계를 보여 주고, 답하지 않고 떠난 지원 질문은 메일로 한 번 알립니다.",
    key: "2026-11-28-apply-confirm-progress",
    links: [PR_479],
    title: "지원 확인폼·패널",
  },
  {
    bars: ["jobsWithoutRoleSignups"],
    deployedOn: "2026-11-27",
    detail:
      "하퍼 자리가 없는 /jobs 공고로 가입한 사람에게, 첫 메시지부터 그 공고에 맞춰 매일 미리 골라 둔 하퍼 자리(추천받기)와 비슷한 공개 공고(대신 지원)를 제안합니다.",
    key: "2026-11-27-jobs-entry-connection",
    links: [PR_474],
    lines: ["jobsWithoutRoleApplied7d", "jobsWithoutRoleConnected7d"],
    primary: "jobsWithoutRoleApplied7d",
    talentCharts: ["connections", "applyDelegation"],
    title: "미연결 공고 첫 제안",
  },
  {
    bars: ["unseenReviewed", "unseenEmailed"],
    deployedOn: "2026-11-24",
    detail:
      "답장을 5분 동안 보지 않고 떠나면 Harper가 메일로도 전할지 정합니다. 그사이 돌아와 보면 보내지 않습니다.",
    key: "2026-11-24-unseen-reply-email",
    links: [PR_436],
    lines: ["unseenEmailActionRate"],
    primary: "unseenEmailActionRate",
    talentCharts: ["activeTalents", "dau", "wau"],
    title: "보지 못한 답장은 메일로",
  },
  {
    ...applySuccessChart(),
    // main merge of PR #433: 2026-11-23 22:36 KST.
    deployedOn: "2026-11-23",
    detail:
      "여러 지원을 먼저 모두 준비한 뒤 한 번에 승인하고, 서로 다른 지원의 준비는 동시에 돌립니다. 확인 폼은 필수 칸을 표시하고 아는 내용은 미리 채우며, 제출 안 됨으로 끝난 지원은 다시 제출할 수 있고, 준비를 기다리는 동안 절반의 사람에게(A/B) Gmail 연결 카드를 보여 줍니다.",
    key: "2026-11-23-apply-batch",
    links: [PR_433],
    title: "지원 한번에 승인",
  },
  {
    bars: ["landingVisitors"],
    deployedOn: "2026-11-20",
    detail: "후보자 랜딩 /를 새 디자인으로 바꿨습니다.",
    key: "2026-11-20-landing",
    links: [PR_400],
    lines: ["landingConversion", "landingOnboardedConversion"],
    primary: "landingConversion",
    talentCharts: ["signups"],
    title: "새 랜딩",
  },
  {
    bars: ["recommendationRecipients"],
    deployedOn: "2026-11-20",
    detail: "Career 노트와 회사 탐색으로 가입 후 첫 추천을 고릅니다.",
    key: "2026-11-20-first-recommendations",
    links: [PR_400],
    lines: ["recipientLikeRate", "applyWithHarperRate"],
    primary: "recipientLikeRate",
    talentCharts: ["recommendationFeedback", "applyDelegation"],
    title: "첫 3일 추천",
  },
  {
    bars: ["signups"],
    deployedOn: "2026-11-20",
    detail: "이력서·LinkedIn 없이도 온보딩을 마치고 채팅을 시작할 수 있습니다.",
    key: "2026-11-20-without-materials",
    links: [PR_400],
    lines: ["startedWithoutMaterials"],
    primary: "startedWithoutMaterials",
    talentCharts: ["signups", "messages"],
    title: "자료 없이 시작",
  },
  {
    bars: ["jobsWithoutRoleSignups"],
    deployedOn: "2026-11-20",
    detail: "내부 Role이 없는 /jobs 공고로 들어온 사람에게도 다른 기회를 추천합니다.",
    key: "2026-11-20-jobs-without-role",
    links: [PR_400],
    lines: ["jobsWithoutRoleRecommended"],
    primary: "jobsWithoutRoleRecommended",
    talentCharts: ["recommendationFeedback"],
    title: "/jobs 미연결 공고 유입",
  },
  {
    ...applySuccessChart(),
    // main merge of PR #363: 2026-11-18 18:15 KST.
    deployedOn: "2026-11-18",
    detail:
      "사이트가 보내는 인증 코드를 Harper가 직접 받아 같은 브라우저에 넣고, 로그인은 Harper 브라우저에서 맞는 로그인 입구까지 가서 합니다. 사람이 동의하면 사이트 로그인을 저장해 다음 지원부터 다시 로그인하지 않습니다.",
    key: "2026-11-18-apply-login-code",
    links: [PR_363],
    title: "지원 코드·로그인",
  },
];

export const OPS_TRACKED_CHANGE_KEYS = new Set(OPS_TRACKED_CHANGES.map((change) => change.key));

/**
 * One mark per deploy of a row: the first, then each later one with its own date, words, PR and charts. Marks open the
 * row they belong to (same key).
 */
export function trackedChangeDeploys(change: OpsTrackedChange): OpsTrackedChange[] {
  const { later = [], ...first } = change;
  return [
    first,
    ...later.map((release) => ({
      ...first,
      deployedOn: release.deployedOn,
      detail: release.detail,
      links: release.links,
      primary: release.primary ?? first.primary,
      talentCharts: release.talentCharts ?? first.talentCharts,
      // Each deploy draws its own line; a solid first deploy does not make the later ones solid.
      line: release.line,
    })),
  ];
}

/** The row's most recent deploy: its folded row compares around it, and rows sort by it. */
export function latestTrackedDeploy(change: OpsTrackedChange): Pick<OpsTrackedChange, "deployedOn" | "primary"> {
  const last = change.later?.at(-1);
  return last ? { deployedOn: last.deployedOn, primary: last.primary ?? change.primary } : change;
}

/**
 * Which chart a mark belongs to: a Talent 지표 chart, this screen's headline (every tracked change), or one tracked
 * change's own chart (that change only).
 */
export type OpsChangeChart = OpsTalentChartKey | "headline" | { change: string };

export function changeMovesChart(change: OpsTrackedChange, chart: OpsChangeChart) {
  if (chart === "headline") return true;
  if (typeof chart === "object") return change.key === chart.change;
  return change.talentCharts.includes(chart);
}

export type OpsUpdateMetricsResponse = {
  /** KST dates covered, oldest first. Starts before the chosen range when a deploy needs its 28 days before. */
  days: string[];
  generatedAt: string;
  /** One value per day in `days`. A key can be missing in a result saved by an older build. */
  metrics: Partial<Record<UpdateMetricKey, UpdateMetricValue[]>>;
  /** 둘러보기 per card, for the 카드별 table (exploreCardTotals). Missing in a result saved by an older build. */
  exploreCards?: OpsExploreCard[];
};

/**
 * One 둘러보기 card's days with anything, as this response's person numbers. Each rate's numerator list is within its
 * denominator list on the same day: openedHome within shownHome, openedHanded within opened.
 */
export type OpsExploreCard = {
  days: Array<{
    day: string;
    handed: number[];
    hid: number[];
    opened: number[];
    openedHanded: number[];
    openedHome: number[];
    shownHome: number[];
  }>;
  id: string;
  status: string;
  title: string;
};

export type UpdateMetricsSignupRow = {
  applyWithHarperAt: Date | string | null;
  disliked3d: number;
  firstChatAt: Date | string | null;
  gmailAt: Date | string | null;
  /** First Harper reply that showed the Gmail connection card. */
  gmailProposedAt: Date | string | null;
  hasMaterials: boolean;
  liked3d: number;
  /** First recommendation made in their first 3 days (test-only Roles left out). */
  firstRecommendedAt?: Date | string | null;
  onboardingSubmittedAt: Date | string | null;
  /** First connection (a submitted 대신 지원 or a delivered introduction), at any time. */
  connectedAt?: Date | string | null;
  /** First application: a connection, a 맡김 (the /ops/metrics rule) or their own '직접 지원했어요', at any time. */
  appliedAt?: Date | string | null;
  recommendations3d: number;
  signedUpAt: Date | string;
  userId: string;
  /** Chat turns in the first 3 days. */
  chats3d?: number;
  /** Onboarding finished: the earlier of the submission log and the profile_submit turn (/ops/metrics/funnel). */
  onboardedAt?: Date | string | null;
  /** First recurring task left with Harper: a schedule they asked for, a company follow or a Gmail connection. */
  recurringTaskAt?: Date | string | null;
  /** First application or introduction request, including an application form shown for one asked in chat. */
  applyRequestAt?: Date | string | null;
};

/** One attributed signup, with outcomes for the internal Role linked to their entry job only. */
export type UpdateMetricsJobRoleRow = {
  connectionRequested3d: boolean;
  recommended3d: boolean;
  userId: string;
};

/** Companies and postings Harper recommended on a KST day, and how many of each were liked or clicked so far. */
export type UpdateMetricsRecommendationRow = {
  companies: number;
  companiesClicked: number;
  companiesLiked: number;
  day: string;
  postings: number;
  postingsClicked: number;
  postingsLiked: number;
};

/**
 * Companies Harper recommended on a KST day, in chat or in a run without the person, and what came of them so far
 * (UPDATE_METRICS_COMPANY_CONTACT_SQL). Each count is a part of the recommendations its rate reads it against.
 */
export type UpdateMetricsCompanyContactRow = {
  chat: number;
  chatClicked: number;
  /** Pressed, and the person had connected Gmail by a day after the first press. */
  clickedGmail: number;
  /** Pressed, and mail went to the company after the first press. */
  clickedMailed: number;
  day: string;
  /** Mail went to the company after the recommendation. */
  mailed: number;
  run: number;
  runClicked: number;
};

export type UpdateMetricsLandingRow = {
  at: Date | string;
  /** First start button pressed on the landing after the visit; it leads to the login screen. */
  startedAt?: Date | string | null;
  /** When the browser's signup finished onboarding (the /ops/metrics/funnel '온보딩 완료' rule). */
  onboardedAt?: Date | string | null;
  signedUpAt: Date | string | null;
};

/**
 * A new person's first /jobs posting view, when a new account made from it finished, and when the person first did each
 * of the card's steps after the view (UPDATE_METRICS_JOBS_PATH_SQL).
 */
export type UpdateMetricsJobsVisitRow = {
  at: Date | string;
  cardStartedAt?: Date | string | null;
  finishedAt: Date | string | null;
  materialAt?: Date | string | null;
  namedAt?: Date | string | null;
  verifiedAt?: Date | string | null;
};

/**
 * A new person whose first /jobs sign-up screen (login page or posting card) opened in an in-app browser, and when the
 * same person opened one in Safari·Chrome (UPDATE_METRICS_JOBS_IN_APP_SQL).
 */
export type UpdateMetricsJobsInAppRow = {
  at: Date | string;
  outsideAt: Date | string | null;
};

/** An address's first click on an Ashley mail link (UPDATE_METRICS_ASHLEY_CLICKS_SQL). */
export type UpdateMetricsAshleyClickRow = {
  at: Date | string;
  /** When the mail page's start button (to /career/join) was first pressed. */
  ctaAt?: Date | string | null;
  onboardedAt?: Date | string | null;
  signedUpAt: Date | string | null;
};

export type UpdateMetricsEmailRow = {
  choiceActed: number;
  choiceEmails: number;
  /** Emails with buttons the person answered by email within 72 hours. */
  choiceReplied: number;
  day: string;
  plainActed: number;
  plainEmails: number;
  /** Emails without buttons the person answered by email within 72 hours. */
  plainReplied: number;
};

/** Harper's default runs of one KST day and the mails they sent (fetchPeriodicMailDays). */
export type UpdateMetricsPeriodicMailRow = {
  day: string;
  /** Runs that were not cancelled. */
  ran: number;
  mailed: number;
  /** Mails sent inside CONTACT_HOURS in the recipient's own time. */
  inHours: number;
  /** Mails opened within 24 hours. */
  opened: number;
  /** Mails whose recipient came to Harper, replied, or did either, within 24 hours. */
  mailVisited: number;
  mailReplied: number;
  mailReturned: number;
  /** The same over every run, mailed or not. */
  runVisited: number;
  runReplied: number;
  runReturned: number;
};

export type UpdateMetricsUnseenReplyRow = {
  acted: number;
  day: string;
  emailed: number;
  reviewed: number;
};

/** One person who did `event` on a KST day; the SQL returns each (day, event, person) once. */
export type UpdateMetricsSurfaceRow = {
  day: string;
  event: SurfacePeopleMetric;
  userId: string;
};

/** What one person did with one 둘러보기 card on a KST day (UPDATE_METRICS_EXPLORE_CARDS_SQL). */
export type UpdateMetricsExploreCardRow = {
  cardId: string;
  day: string;
  handed: boolean;
  hid: boolean;
  opened: boolean;
  openedHome: boolean;
  shownHome: boolean;
  userId: string;
};

/** What one person did in 둘러보기 on a KST day (UPDATE_METRICS_EXPLORE_SQL). */
export type UpdateMetricsExploreRow = {
  day: string;
  started: boolean;
  userId: string;
  viewedAll: boolean;
};

/** 대신 지원 confirmed on a KST day, and how many of them were submitted. */
export type UpdateMetricsApplicationRow = {
  confirmed: number;
  day: string;
  submitted: number;
};

/**
 * On a KST day: signups finished by a reply instead of the form, updates on an introduction waiting for the company
 * (and how many were acted on within 72 hours), and company profile views shown to the candidate.
 */
export type UpdateMetricsEventRow = {
  day: string;
  profileViews: number;
  replySignups: number;
  waitingActed: number;
  waitingUpdates: number;
};

/** One chat reply that carried recommendations, on the KST day of the person's message. */
export type UpdateMetricsRecommendationTurnRow = {
  day: string;
  /** Liked now, of `recommendations`. */
  liked: number;
  /** From the person's message until the reply ended. */
  minutes: number;
  recommendations: number;
  userId: string;
};

/** One 'Harper와 지원하기' on a posting, on the KST day of its first click. */
export type UpdateMetricsApplyRequestRow = {
  day: string;
  /** Until the posting's form showed; null when it did not show within APPLY_FORM_WINDOW_MINUTES. */
  formMinutes: number | null;
  submitted: boolean;
  userId: string;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function kstDateOnly(ms: number) {
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** KST midnight of a YYYY-MM-DD date, as epoch ms. */
export function kstMidnightMs(date: string) {
  if (!DATE_ONLY.test(date)) throw new Error("날짜가 올바르지 않습니다.");
  const ms = Date.parse(`${date}T00:00:00+09:00`);
  if (!Number.isFinite(ms)) throw new Error("날짜가 올바르지 않습니다.");
  return ms;
}

export function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Every KST date from start to end, inclusive. */
export function daysBetween(start: string, end: string) {
  const days: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}

/**
 * The days the server reads for a chosen range: from the range start, or 28 days before the earliest tracked deploy
 * when that is earlier, so every folded row has its before period.
 */
export function updateMetricsWindow(range: { from: string; to: string }) {
  const earliestBefore = OPS_TRACKED_CHANGES.reduce(
    (min, change) => {
      if (change.deployedOn === null) return min;
      const start = addDays(change.deployedOn, -UPDATE_METRICS_BEFORE_DAYS);
      return start < min ? start : min;
    },
    range.from
  );
  return { from: earliestBefore, to: range.to };
}

const toMs = (value: Date | string | null | undefined) =>
  value === null || value === undefined ? null : new Date(value).getTime();

const within = (at: Date | string | null, fromMs: number, days: number) => {
  const ms = toMs(at);
  return ms !== null && ms >= fromMs && ms < fromMs + days * DAY_MS;
};

export const rate = (numerator: number, denominator: number): UpdateMetricValue => ({
  denominator,
  kind: "rate",
  numerator,
});

export const average = (total: number, denominator: number): UpdateMetricValue => ({
  denominator,
  kind: "average",
  total,
});

/** Adds values of one metric: rates and averages over all their rows, counts over all their days. */
export function sumValues(values: UpdateMetricValue[]): UpdateMetricValue | null {
  const first = values[0];
  if (!first) return null;
  if (first.kind === "rate") {
    let numerator = 0;
    let denominator = 0;
    for (const value of values) {
      if (value.kind !== "rate") continue;
      numerator += value.numerator;
      denominator += value.denominator;
    }
    return rate(numerator, denominator);
  }
  if (first.kind === "average") {
    let total = 0;
    let denominator = 0;
    for (const value of values) {
      if (value.kind !== "average") continue;
      total += value.total;
      denominator += value.denominator;
    }
    return average(total, denominator);
  }
  if (first.kind === "people") {
    const ids = new Set<number>();
    let days = 0;
    let personDays = 0;
    for (const value of values) {
      if (value.kind !== "people") continue;
      for (const id of value.ids) ids.add(id);
      days += value.days;
      personDays += value.personDays;
    }
    return { days, ids: [...ids], kind: "people", personDays };
  }
  let value = 0;
  let days = 0;
  for (const item of values) {
    if (item.kind !== "count") continue;
    value += item.value;
    days += item.days;
  }
  return { days, kind: "count", value };
}

/** What a chart point shows: a rate (0–1), a per-person average, or the count itself. */
export function updateMetricChartValue(value: UpdateMetricValue | null | undefined) {
  if (!value) return null;
  if (value.kind === "rate") return value.denominator > 0 ? value.numerator / value.denominator : null;
  if (value.kind === "average") return value.denominator > 0 ? value.total / value.denominator : null;
  if (value.kind === "people") return value.ids.length;
  return value.value;
}

/** What a before/after comparison shows: like the chart, but a count is per day so periods of any length compare. */
export function updateMetricPeriodValue(value: UpdateMetricValue | null | undefined) {
  if (value?.kind === "count") return value.days > 0 ? value.value / value.days : null;
  if (value?.kind === "people") return value.days > 0 ? value.personDays / value.days : null;
  return updateMetricChartValue(value);
}

/** The pooled value of `key` over KST days [start, end]; null when no day of it is in the data. */
export function updateMetricBetween(
  response: OpsUpdateMetricsResponse,
  key: UpdateMetricKey,
  start: string,
  end: string
) {
  const values = response.metrics[key] ?? [];
  return sumValues(
    response.days.flatMap((day, index) =>
      day >= start && day <= end && values[index] ? [values[index]] : []
    )
  );
}

/**
 * The days since the deploy against the 28 days before it, for a change's primary metric. A change not deployed yet
 * has only its before: the last 28 days read.
 */
export function trackedChangeComparison(
  response: OpsUpdateMetricsResponse,
  change: { deployedOn: string | null; primary: UpdateMetricKey }
) {
  const lastDay = response.days.at(-1);
  if (change.deployedOn === null) {
    return {
      after: null,
      before: lastDay
        ? updateMetricBetween(response, change.primary, addDays(lastDay, 1 - UPDATE_METRICS_BEFORE_DAYS), lastDay)
        : null,
    };
  }
  const end = lastDay ?? change.deployedOn;
  return {
    after:
      end >= change.deployedOn
        ? updateMetricBetween(response, change.primary, change.deployedOn, end)
        : null,
    before: updateMetricBetween(
      response,
      change.primary,
      addDays(change.deployedOn, -UPDATE_METRICS_BEFORE_DAYS),
      addDays(change.deployedOn, -1)
    ),
  };
}

export function buildOpsUpdateMetrics(args: {
  applications: UpdateMetricsApplicationRow[];
  applyRequests?: UpdateMetricsApplyRequestRow[];
  ashleyClicks?: UpdateMetricsAshleyClickRow[];
  companyContacts?: UpdateMetricsCompanyContactRow[];
  emails: UpdateMetricsEmailRow[];
  events?: UpdateMetricsEventRow[];
  explore?: UpdateMetricsExploreRow[];
  exploreCardRows?: UpdateMetricsExploreCardRow[];
  /** Every 둘러보기 card in the list's order (UPDATE_METRICS_EXPLORE_CARD_LIST_SQL). */
  exploreCardList?: Array<{ id: string; status: string; title: string }>;
  /** KST dates [from, to] the rows were read for. */
  from: string;
  /** Signups attributed to a /jobs posting with no internal Role behind it. */
  jobsWithoutRoleUserIds: Set<string>;
  jobsWithRole: UpdateMetricsJobRoleRow[];
  /** Signups attributed to any /jobs posting. */
  jobsUserIds?: Set<string>;
  jobsInApp?: UpdateMetricsJobsInAppRow[];
  jobsVisits?: UpdateMetricsJobsVisitRow[];
  /** KST day the card's steps count from (JOBS_CARD_DEPLOYED_ON when left out); none counted while null. */
  jobsCardSince?: string | null;
  landing: UpdateMetricsLandingRow[];
  /** Signups attributed to neither a /jobs posting nor Ashley. */
  landingUserIds?: Set<string>;
  /** Browsers that came to a /jobs posting from Google job search (UPDATE_METRICS_GOOGLE_JOBS_SQL). */
  googleJobs?: UpdateMetricsLandingRow[];
  nowMs: number;
  periodicMail?: UpdateMetricsPeriodicMailRow[];
  recommendations: UpdateMetricsRecommendationRow[];
  recommendationTurns?: UpdateMetricsRecommendationTurnRow[];
  signups: UpdateMetricsSignupRow[];
  surfaces: UpdateMetricsSurfaceRow[];
  to: string;
  unseenReplies: UpdateMetricsUnseenReplyRow[];
}): OpsUpdateMetricsResponse {
  const today = kstDateOnly(args.nowMs);
  const days = daysBetween(args.from, args.to < today ? args.to : today);
  const indexOf = new Map(days.map((day, index) => [day, index]));
  // The running day counts as the part of it that has passed, so per-day averages stay fair.
  const dayLength = days.map((day) =>
    day === today ? Math.max(0, (args.nowMs - kstMidnightMs(day)) / DAY_MS) : 1
  );
  const byDay = <T>(rows: T[], dayOf: (row: T) => string) => {
    const grouped = days.map(() => [] as T[]);
    for (const row of rows) {
      const index = indexOf.get(dayOf(row));
      if (index !== undefined) grouped[index]?.push(row);
    }
    return grouped;
  };
  const count = (values: number[]): UpdateMetricValue[] =>
    values.map((value, index) => ({ days: dayLength[index] ?? 1, kind: "count", value }));

  const signedUpMs = (row: UpdateMetricsSignupRow) => new Date(row.signedUpAt).getTime();
  const signups = byDay(args.signups, (row) => kstDateOnly(signedUpMs(row)));
  const chattedWithin = (row: UpdateMetricsSignupRow, daysAfter: number) =>
    within(row.firstChatAt, signedUpMs(row), daysAfter);
  const started = (row: UpdateMetricsSignupRow) =>
    chattedWithin(row, COHORT_DAYS) || within(row.onboardingSubmittedAt, signedUpMs(row), COHORT_DAYS);
  const share = (rows: UpdateMetricsSignupRow[], test: (row: UpdateMetricsSignupRow) => boolean) =>
    rate(rows.filter(test).length, rows.length);
  const recipients = signups.map((rows) => rows.filter((row) => row.recommendations3d > 0));
  const jobsSignups = signups.map((rows) => rows.filter((row) => args.jobsWithoutRoleUserIds.has(row.userId)));
  const jobRoleByUser = new Map(args.jobsWithRole.map((row) => [row.userId, row]));
  const linkedJobsSignups = signups.map((rows) => rows.filter((row) => jobRoleByUser.has(row.userId)));
  const connectedWithin7d = (row: UpdateMetricsSignupRow) => within(row.connectedAt ?? null, signedUpMs(row), 7);
  const appliedWithin7d = (row: UpdateMetricsSignupRow) => within(row.appliedAt ?? null, signedUpMs(row), 7);
  // Signed up from a posting and had not finished the signup form 3 days later.
  const jobsUnfinished = signups.map((rows) =>
    rows.filter((row) =>
      args.jobsUserIds?.has(row.userId) && !within(row.onboardingSubmittedAt, signedUpMs(row), COHORT_DAYS)
    )
  );

  const landedWithin = (row: UpdateMetricsLandingRow, reachedAt: Date | string | null | undefined) =>
    within(reachedAt ?? null, new Date(row.at).getTime(), LANDING_CONVERSION_DAYS);
  const landing = byDay(args.landing, (row) => kstDateOnly(new Date(row.at).getTime())).map((rows) => ({
    converted: rows.filter((row) => landedWithin(row, row.signedUpAt)).length,
    onboarded: rows.filter((row) => landedWithin(row, row.onboardedAt)).length,
    started: rows.filter((row) => landedWithin(row, row.startedAt)).length,
    visitors: rows.length,
  }));
  const googleJobs = byDay(args.googleJobs ?? [], (row) => kstDateOnly(new Date(row.at).getTime())).map((rows) => ({
    converted: rows.filter((row) => landedWithin(row, row.signedUpAt)).length,
    visitors: rows.length,
  }));

  // The landing's login screen: a landing start click (it leads there), on the day it was pressed. /jobs never used
  // this screen (its own login page before the posting card, the card after), so it is read on the card's row.
  const loginScreens = byDay(
    args.landing.flatMap((row) => (row.startedAt ? [{ at: row.startedAt, signedUpAt: row.signedUpAt }] : [])),
    (row) => kstDateOnly(new Date(row.at).getTime())
  );
  const reachedWithin = (row: { at: Date | string }, reachedAt: Date | string | null | undefined, daysAfter: number) =>
    within(reachedAt ?? null, new Date(row.at).getTime(), daysAfter);
  const inAppNotices = byDay(args.jobsInApp ?? [], (row) => kstDateOnly(new Date(row.at).getTime()));
  // The /jobs path from the posting visit, the step the login page and the card share, and the card's steps on the way:
  // each within a day of the visit, each person once on the day of the visit.
  const visitReached = (row: UpdateMetricsJobsVisitRow, reachedAt: Date | string | null | undefined) =>
    reachedWithin(row, reachedAt, JOBS_VISIT_FINISH_DAYS);
  const jobsVisits = byDay(args.jobsVisits ?? [], (row) => kstDateOnly(new Date(row.at).getTime())).map((rows) => {
    const cardStarters = rows.filter((row) => visitReached(row, row.cardStartedAt));
    return {
      finished: rows.filter((row) => visitReached(row, row.finishedAt)).length,
      materials: rows.filter((row) => visitReached(row, row.materialAt)).length,
      named: rows.filter((row) => visitReached(row, row.namedAt)).length,
      started: cardStarters.length,
      startedFinished: cardStarters.filter((row) => visitReached(row, row.finishedAt)).length,
      verified: rows.filter((row) => visitReached(row, row.verifiedAt)).length,
      visitors: rows.length,
    };
  });
  // The card's steps count from its deploy day: the A/B card before it was another card on some postings. The days
  // before are left out (blank), not 0.
  const cardSince = args.jobsCardSince === undefined ? JOBS_CARD_DEPLOYED_ON : args.jobsCardSince;
  const fromCardDay = (values: UpdateMetricValue[]) => {
    const kept: UpdateMetricValue[] = [];
    if (cardSince) days.forEach((day, index) => {
      if (day >= cardSince && values[index]) kept[index] = values[index];
    });
    return kept;
  };
  const ashleyClicks = byDay(args.ashleyClicks ?? [], (row) => kstDateOnly(new Date(row.at).getTime()));
  const inSet = (ids: Set<string> | undefined) =>
    signups.map((rows) => rows.filter((row) => ids?.has(row.userId) === true));
  const landingSignups = inSet(args.landingUserIds);
  const jobsAllSignups = inSet(args.jobsUserIds);
  const onboardedWithin3d = (row: UpdateMetricsSignupRow) =>
    within(row.onboardedAt ?? row.onboardingSubmittedAt, signedUpMs(row), COHORT_DAYS);
  const requestedWithin3d = (row: UpdateMetricsSignupRow) =>
    within(row.applyRequestAt ?? null, signedUpMs(row), COHORT_DAYS);

  const emails = byDay(args.emails, (row) => row.day).map((rows) =>
    rows.reduce(
      (sum, row) => ({
        choiceActed: sum.choiceActed + row.choiceActed,
        choiceEmails: sum.choiceEmails + row.choiceEmails,
        plainActed: sum.plainActed + row.plainActed,
        plainEmails: sum.plainEmails + row.plainEmails,
        choiceReplied: sum.choiceReplied + row.choiceReplied,
        plainReplied: sum.plainReplied + row.plainReplied,
      }),
      { choiceActed: 0, choiceEmails: 0, choiceReplied: 0, plainActed: 0, plainEmails: 0, plainReplied: 0 }
    )
  );

  const unseen = byDay(args.unseenReplies, (row) => row.day).map((rows) =>
    rows.reduce(
      (sum, row) => ({
        acted: sum.acted + row.acted,
        emailed: sum.emailed + row.emailed,
        reviewed: sum.reviewed + row.reviewed,
      }),
      { acted: 0, emailed: 0, reviewed: 0 }
    )
  );

  // People get a number within this response, so the screen can join days without user ids.
  const personNumbers = new Map<string, number>();
  const personNumber = (userId: string) => {
    if (!personNumbers.has(userId)) personNumbers.set(userId, personNumbers.size);
    return personNumbers.get(userId) ?? 0;
  };
  const surfacePeople = new Map(
    SURFACE_PEOPLE_METRICS.map((key) => [key, days.map(() => new Set<number>())] as const)
  );
  for (const row of args.surfaces) {
    const index = indexOf.get(row.day);
    if (index !== undefined) surfacePeople.get(row.event)?.[index]?.add(personNumber(row.userId));
  }
  const peopleByDay = (groups: Array<Set<number>>): UpdateMetricValue[] =>
    groups.map((ids, index) => ({
      days: dayLength[index] ?? 1,
      ids: [...ids],
      kind: "people",
      personDays: ids.size,
    }));
  const people = (key: SurfacePeopleMetric) => peopleByDay(surfacePeople.get(key) ?? []);

  // 둘러보기: people who pressed 시작하기 and people who opened 전체 보기, each day.
  const explore = byDay(args.explore ?? [], (row) => row.day);
  const explorePeople = (test: (row: UpdateMetricsExploreRow) => boolean) =>
    peopleByDay(explore.map((rows) => new Set(rows.filter(test).map((row) => personNumber(row.userId)))));
  const exploreCardDays = new Map<string, Map<string, UpdateMetricsExploreCardRow[]>>();
  for (const row of args.exploreCardRows ?? []) {
    if (!indexOf.has(row.day)) continue;
    const byCardDay = exploreCardDays.get(row.cardId) ?? new Map<string, UpdateMetricsExploreCardRow[]>();
    byCardDay.set(row.day, [...(byCardDay.get(row.day) ?? []), row]);
    exploreCardDays.set(row.cardId, byCardDay);
  }
  const ids = (rows: UpdateMetricsExploreCardRow[], test: (row: UpdateMetricsExploreCardRow) => boolean) =>
    rows.filter(test).map((row) => personNumber(row.userId));
  const exploreCards: OpsExploreCard[] = (args.exploreCardList ?? []).map((card) => ({
    days: [...(exploreCardDays.get(card.id) ?? new Map<string, UpdateMetricsExploreCardRow[]>())].map(([day, rows]) => ({
      day,
      handed: ids(rows, (row) => row.handed),
      hid: ids(rows, (row) => row.hid),
      opened: ids(rows, (row) => row.opened),
      openedHanded: ids(rows, (row) => row.opened && row.handed),
      openedHome: ids(rows, (row) => row.shownHome && row.openedHome),
      shownHome: ids(rows, (row) => row.shownHome),
    })),
    id: card.id,
    status: card.status,
    title: card.title,
  }));

  const recommendationTurns = byDay(args.recommendationTurns ?? [], (row) => row.day);
  const applyRequests = byDay(args.applyRequests ?? [], (row) => row.day);
  const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + Number(value(row) ?? 0), 0);
  const formShown = (rows: UpdateMetricsApplyRequestRow[]) =>
    rows.filter((row) => row.formMinutes !== null && row.formMinutes !== undefined);
  // People with a second posting the same day, out of those who asked for one.
  const repeatRate = (rows: UpdateMetricsApplyRequestRow[]) => {
    const perPerson = new Map<string, number>();
    for (const row of rows) perPerson.set(row.userId, (perPerson.get(row.userId) ?? 0) + 1);
    return rate([...perPerson.values()].filter((requests) => requests >= 2).length, perPerson.size);
  };
  const applications = byDay(args.applications, (row) => row.day).map((rows) =>
    rows.reduce(
      (sum, row) => ({
        confirmed: sum.confirmed + row.confirmed,
        submitted: sum.submitted + row.submitted,
      }),
      { confirmed: 0, submitted: 0 }
    )
  );

  // The SQL returns one row per day; summing keeps a repeated day harmless.
  const daily = <T extends { day: string }, K extends keyof T>(rows: T[] | undefined, keys: K[]) =>
    byDay(rows ?? [], (row) => row.day).map((items) =>
      Object.fromEntries(keys.map((key) => [key, items.reduce((sum, row) => sum + Number(row[key] ?? 0), 0)])) as Record<K, number>
    );
  const recommendations = daily(args.recommendations, [
    "companies",
    "companiesClicked",
    "companiesLiked",
    "postings",
    "postingsClicked",
    "postingsLiked",
  ]);
  const companyContacts = daily(args.companyContacts, [
    "chat",
    "chatClicked",
    "clickedGmail",
    "clickedMailed",
    "mailed",
    "run",
    "runClicked",
  ]);
  const events = daily(args.events, ["profileViews", "replySignups", "waitingActed", "waitingUpdates"]);

  const periodicMail = daily(args.periodicMail, [
    "inHours",
    "mailed",
    "mailReplied",
    "mailReturned",
    "mailVisited",
    "opened",
    "ran",
    "runReplied",
    "runReturned",
    "runVisited",
  ]);

  const metrics: Record<UpdateMetricKey, UpdateMetricValue[]> = {
    periodicRuns: count(periodicMail.map((item) => item.ran)),
    periodicMails: count(periodicMail.map((item) => item.mailed)),
    periodicMailRate: periodicMail.map((item) => rate(item.mailed, item.ran)),
    periodicMailDaytimeRate: periodicMail.map((item) => rate(item.inHours, item.mailed)),
    periodicMailOpenRate: periodicMail.map((item) => rate(item.opened, item.mailed)),
    periodicMailVisitRate: periodicMail.map((item) => rate(item.mailVisited, item.mailed)),
    periodicMailReplyRate: periodicMail.map((item) => rate(item.mailReplied, item.mailed)),
    periodicMailReturnRate: periodicMail.map((item) => rate(item.mailReturned, item.mailed)),
    periodicRunVisitRate: periodicMail.map((item) => rate(item.runVisited, item.ran)),
    periodicRunReplyRate: periodicMail.map((item) => rate(item.runReplied, item.ran)),
    periodicRunReturnRate: periodicMail.map((item) => rate(item.runReturned, item.ran)),
    recommendationTurns: count(recommendationTurns.map((rows) => rows.length)),
    recommendationTurnMinutes: recommendationTurns.map((rows) => average(sum(rows, (row) => row.minutes), rows.length)),
    recommendationLikeRate: recommendationTurns.map((rows) =>
      rate(sum(rows, (row) => row.liked), sum(rows, (row) => row.recommendations))
    ),
    recommendationLikers: peopleByDay(
      recommendationTurns.map(
        (rows) => new Set(rows.filter((row) => Number(row.liked) > 0).map((row) => personNumber(row.userId)))
      )
    ),
    applyRequests: count(applyRequests.map((rows) => rows.length)),
    applyFormMinutes: applyRequests.map((rows) => {
      const shown = formShown(rows);
      return average(sum(shown, (row) => row.formMinutes ?? 0), shown.length);
    }),
    applyRequestSubmitRate: applyRequests.map((rows) => rate(rows.filter((row) => row.submitted).length, rows.length)),
    applyFormSubmitRate: applyRequests.map((rows) => {
      const shown = formShown(rows);
      return rate(shown.filter((row) => row.submitted).length, shown.length);
    }),
    applyRepeatRate: applyRequests.map(repeatRate),
    replySignups: count(events.map((item) => item.replySignups)),
    waitingUpdates: count(events.map((item) => item.waitingUpdates)),
    waitingUpdateActionRate: events.map((item) => rate(item.waitingActed, item.waitingUpdates)),
    companyProfileViews: count(events.map((item) => item.profileViews)),
    actionItemClickers: people("actionItemClickers"),
    actionItemSenders: people("actionItemSenders"),
    similarClickers: people("similarClickers"),
    similarFeedbackers: people("similarFeedbackers"),
    companyJobClickers: people("companyJobClickers"),
    companyJobFeedbackers: people("companyJobFeedbackers"),
    reviewedOpeners: people("reviewedOpeners"),
    reviewedClickers: people("reviewedClickers"),
    reviewedFeedbackers: people("reviewedFeedbackers"),
    exploreStarters: explorePeople((row) => row.started),
    exploreAllViewers: explorePeople((row) => row.viewedAll),
    signups: count(signups.map((rows) => rows.length)),
    chatRate24h: signups.map((rows) => share(rows, (row) => chattedWithin(row, 1))),
    chatRate3d: signups.map((rows) => share(rows, (row) => chattedWithin(row, COHORT_DAYS))),
    recommendedRate24h: signups.map((rows) =>
      share(rows, (row) => within(row.firstRecommendedAt ?? null, signedUpMs(row), 1))
    ),
    startedWithoutMaterials: signups.map((rows) => share(rows, (row) => started(row) && !row.hasMaterials)),
    companyLikeRate: recommendations.map((item) => rate(item.companiesLiked, item.companies)),
    postingLikeRate: recommendations.map((item) => rate(item.postingsLiked, item.postings)),
    companyJoinClickRate: recommendations.map((item) => rate(item.companiesClicked, item.companies)),
    postingApplyClickRate: recommendations.map((item) => rate(item.postingsClicked, item.postings)),
    companyRecommendationsChat: count(companyContacts.map((item) => item.chat)),
    companyRecommendationsRun: count(companyContacts.map((item) => item.run)),
    companyChatContactRate: companyContacts.map((item) => rate(item.chatClicked, item.chat)),
    companyRunContactRate: companyContacts.map((item) => rate(item.runClicked, item.run)),
    companyContactGmailRate: companyContacts.map((item) =>
      rate(item.clickedGmail, item.chatClicked + item.runClicked)
    ),
    companyContactMailRate: companyContacts.map((item) =>
      rate(item.clickedMailed, item.chatClicked + item.runClicked)
    ),
    companyMailRate: companyContacts.map((item) => rate(item.mailed, item.chat + item.run)),
    recommendationRecipients: count(recipients.map((rows) => rows.length)),
    recipientLikeRate: recipients.map((rows) => share(rows, (row) => row.liked3d > 0)),
    applyWithHarperRate: recipients.map((rows) =>
      share(rows, (row) => within(row.applyWithHarperAt, signedUpMs(row), COHORT_DAYS))
    ),
    gmailProposedRate: signups.map((rows) =>
      share(rows, (row) => within(row.gmailProposedAt, signedUpMs(row), COHORT_DAYS))
    ),
    gmailProposedChatterRate: signups.map((rows) => share(
      rows.filter((row) => chattedWithin(row, COHORT_DAYS)),
      (row) => within(row.gmailProposedAt, signedUpMs(row), COHORT_DAYS),
    )),
    gmailCardConnectRate: signups.map((rows) => share(
      rows.filter((row) => within(row.gmailProposedAt, signedUpMs(row), COHORT_DAYS)),
      (row) => within(row.gmailAt, toMs(row.gmailProposedAt) ?? 0, 1),
    )),
    gmailRate: signups.map((rows) => share(rows, (row) => within(row.gmailAt, signedUpMs(row), COHORT_DAYS))),
    landingVisitors: count(landing.map((item) => item.visitors)),
    landingConversion: landing.map((item) => rate(item.converted, item.visitors)),
    landingOnboardedConversion: landing.map((item) => rate(item.onboarded, item.visitors)),
    googleJobsVisitors: count(googleJobs.map((item) => item.visitors)),
    googleJobsSignups: count(googleJobs.map((item) => item.converted)),
    googleJobsSignupRate: googleJobs.map((item) => rate(item.converted, item.visitors)),
    jobsWithoutRoleSignups: count(jobsSignups.map((rows) => rows.length)),
    jobsWithoutRoleRecommended: jobsSignups.map((rows) => share(rows, (row) => row.recommendations3d > 0)),
    jobsWithRoleSignups: count(linkedJobsSignups.map((rows) => rows.length)),
    jobsWithRoleRecommended: linkedJobsSignups.map((rows) =>
      share(rows, (row) => jobRoleByUser.get(row.userId)?.recommended3d === true)
    ),
    jobsWithRoleConnectionRequested: linkedJobsSignups.map((rows) =>
      share(rows, (row) => jobRoleByUser.get(row.userId)?.connectionRequested3d === true)
    ),
    jobsWithoutRoleApplied7d: jobsSignups.map((rows) => share(rows, appliedWithin7d)),
    jobsWithoutRoleConnected7d: jobsSignups.map((rows) => share(rows, connectedWithin7d)),
    jobsUnfinishedSignups: count(jobsUnfinished.map((rows) => rows.length)),
    jobsUnfinishedApplied7d: jobsUnfinished.map((rows) => share(rows, appliedWithin7d)),
    jobsUnfinishedConnected7d: jobsUnfinished.map((rows) => share(rows, connectedWithin7d)),
    choiceEmails: count(emails.map((item) => item.choiceEmails)),
    plainEmails: count(emails.map((item) => item.plainEmails)),
    emailActionRate: emails.map((item) =>
      rate(item.choiceActed + item.plainActed, item.choiceEmails + item.plainEmails)
    ),
    choiceEmailActionRate: emails.map((item) => rate(item.choiceActed, item.choiceEmails)),
    plainEmailActionRate: emails.map((item) => rate(item.plainActed, item.plainEmails)),
    choiceEmailReplyRate: emails.map((item) => rate(item.choiceReplied, item.choiceEmails)),
    plainEmailReplyRate: emails.map((item) => rate(item.plainReplied, item.plainEmails)),
    unseenReviewed: count(unseen.map((item) => item.reviewed)),
    unseenEmailed: count(unseen.map((item) => item.emailed)),
    unseenEmailActionRate: unseen.map((item) => rate(item.acted, item.emailed)),
    applyConfirmed: count(applications.map((item) => item.confirmed)),
    applySubmitted: count(applications.map((item) => item.submitted)),
    applySuccessRate: applications.map((item) => rate(item.submitted, item.confirmed)),
    landingStartRate: landing.map((item) => rate(item.started, item.visitors)),
    loginScreens: count(loginScreens.map((rows) => rows.length)),
    loginSignupRate: loginScreens.map((rows) =>
      rate(rows.filter((row) => reachedWithin(row, row.signedUpAt, 1)).length, rows.length)
    ),
    landingSignups: count(landingSignups.map((rows) => rows.length)),
    landingSignupOnboardedRate: landingSignups.map((rows) => share(rows, onboardedWithin3d)),
    jobsSignupOnboardedRate: jobsAllSignups.map((rows) => share(rows, onboardedWithin3d)),
    jobsVisitors: count(jobsVisits.map((item) => item.visitors)),
    jobsVisitFinished: count(jobsVisits.map((item) => item.finished)),
    jobsVisitFinishRate: jobsVisits.map((item) => rate(item.finished, item.visitors)),
    jobsCardStarters: fromCardDay(count(jobsVisits.map((item) => item.started))),
    jobsCardVerified: fromCardDay(count(jobsVisits.map((item) => item.verified))),
    jobsCardNamed: fromCardDay(count(jobsVisits.map((item) => item.named))),
    jobsCardMaterials: fromCardDay(count(jobsVisits.map((item) => item.materials))),
    jobsCardFinishRate: fromCardDay(jobsVisits.map((item) => rate(item.startedFinished, item.started))),
    landingChatThrice3d: landingSignups.map((rows) => share(rows, (row) => (row.chats3d ?? 0) >= 3)),
    recurringTask3d: signups.map((rows) =>
      share(rows, (row) => within(row.recurringTaskAt ?? null, signedUpMs(row), COHORT_DAYS))
    ),
    applyRequest3d: signups.map((rows) => share(rows, requestedWithin3d)),
    inAppNotices: count(inAppNotices.map((rows) => rows.length)),
    inAppOutsideRate: inAppNotices.map((rows) =>
      rate(rows.filter((row) => reachedWithin(row, row.outsideAt, 1)).length, rows.length)
    ),
    ashleyClickers: count(ashleyClicks.map((rows) => rows.length)),
    ashleyClickCtaRate: ashleyClicks.map((rows) =>
      rate(rows.filter((row) => reachedWithin(row, row.ctaAt, COHORT_DAYS)).length, rows.length)
    ),
    ashleyClickSignupRate: ashleyClicks.map((rows) =>
      rate(rows.filter((row) => reachedWithin(row, row.signedUpAt, COHORT_DAYS)).length, rows.length)
    ),
    ashleyClickOnboardedRate: ashleyClicks.map((rows) =>
      rate(rows.filter((row) => reachedWithin(row, row.onboardedAt, COHORT_DAYS)).length, rows.length)
    ),
  };

  return { days, exploreCards, generatedAt: new Date(args.nowMs).toISOString(), metrics };
}

/** One row of the 둘러보기 카드별 table: people over the chosen days, each counted once. */
export type ExploreCardTotals = {
  handed: number;
  hid: number;
  /** Of the people the card was on the home for, those who opened it there on such a day. */
  homeOpenRate: UpdateMetricValue;
  id: string;
  /** Of the people who opened it, those who handed it over the day they opened it. */
  openHandRate: UpdateMetricValue;
  opened: number;
  shownHome: number;
  status: string;
  title: string;
};

/**
 * The 카드별 table over KST days [from, to]: active cards, and others only when someone did something with them. Most
 * handed over first, then most opened, then the list's order.
 */
export function exploreCardTotals(response: OpsUpdateMetricsResponse, from: string, to: string): ExploreCardTotals[] {
  return (response.exploreCards ?? [])
    .map((card) => {
      const days = card.days.filter((item) => item.day >= from && item.day <= to);
      const people = (key: Exclude<keyof OpsExploreCard["days"][number], "day">) =>
        new Set(days.flatMap((item) => item[key])).size;
      return {
        handed: people("handed"),
        hid: people("hid"),
        homeOpenRate: rate(people("openedHome"), people("shownHome")),
        id: card.id,
        openHandRate: rate(people("openedHanded"), people("opened")),
        opened: people("opened"),
        shownHome: people("shownHome"),
        status: card.status,
        title: card.title,
      };
    })
    .filter((card) => card.status === "active" || card.shownHome + card.opened + card.handed + card.hid > 0)
    .map((card, order) => ({ card, order }))
    .sort((a, b) => b.card.handed - a.card.handed || b.card.opened - a.card.opened || a.order - b.order)
    .map(({ card }) => card);
}
