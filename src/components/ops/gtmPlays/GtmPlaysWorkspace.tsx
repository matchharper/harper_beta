import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { useCanFetchInternal } from "@/components/ops/debugging/shared";
import { cx, opsTheme } from "@/components/ops/theme";
import AgentTab from "./AgentTab";
import { gtmCall } from "./api";
import FunnelTab from "./FunnelTab";
import LinkedinBoardTab from "./LinkedinBoardTab";
import MailStatusTab from "./MailStatusTab";
import NetworkTab from "./NetworkTab";
import { Badge } from "./ui";

type Behind = { button: string; does: string; cost: string };

/** Each play: what it is for, the order Chris works through it, and what runs behind each button. */
const TABS = [
  {
    id: "1",
    label: "후보자 링크",
    subtitle: "대신 지원서 → 회사가 열고 가입하는지",
    unfinished: false,
    purpose: "하퍼가 후보 대신 보낸 지원서에 후보 요약 링크를 넣고, 회사가 링크를 열어보고 → 버튼을 누르고 → 가입해서 그 후보를 받는지 회사별로 봐요.",
    steps: ["후보가 지원서 승인 때 'Harper 후보 요약 링크 넣기' 체크", "하퍼가 지원 메일 끝에 링크를 붙여 보냄", "회사가 후보 요약 열기(가입 없이)", "질문·일정 잡기·후보 더 검토하기 → 가입", "그 공고로 채용 포지션이 생기고 후보가 '연결을 요청할 후보'에"],
    note: "링크 1개 = 후보 1명 · 회사 1곳 · 공고 1개(90일). 보여 주는 내용은 링크를 만들 때 고정돼요. 지금은 메일 지원만 링크가 들어가요(회사 사이트 지원서는 아직).",
    behind: [
      { button: "화면 열기 · 기간", does: "회사별 보낸 지원서 수를 세요: 회사 사이트로 = 하퍼 브라우저가 후보 승인을 받아 실제로 낸 지원서(후보·공고 1쌍에 1건, 실행 보고의 제출 확인이나 후보 기회 '지원함'으로 판단, 멈춘 시도는 빼요), 회사 메일로 = 후보 Gmail로 회사 도메인 주소에 보낸 지원 메일(첨부 파일이 있거나 후보 요약 링크를 넣은 것, 메일 1통은 회사 1곳에만). 그중 지원서에 들어간 후보 요약 링크 수와, 회사가 그 링크를 연·버튼을 누른·가입해서 받은 링크 수도 세요(링크 1개 = 후보 1명 · 공고 1개, 가입률 = 가입 ÷ 링크 넣음). 지원서와 링크는 같은 기간으로 세고, 기간 시작이 첫 링크가 생긴 날보다 앞이면 그날부터 세요. 링크 넣음이 많은 회사부터 보여요. 하퍼 직원·테스트 계정은 빼요.", cost: "읽기만" },
      { button: "(후보가) 지원서 승인", does: "공고에 지원하는 메일을 회사 주소로 보낼 때 후보의 지원서 확인 화면에 'Harper 후보 요약 링크 넣기'가 같이 나와요. 체크하면 그 후보·회사·공고로 링크를 찾거나 만들어(새로 만들 때 '회사가 지금 필요한 것 → 후보의 이 경험 → 그래서 맞음' 틀로 한 문장과 맞는 이유를 써서 고정, 희망 연봉은 빼요) 메일 끝에 붙여요. 후보가 차단한 회사, 개인 메일 주소로는 안 붙여요.", cost: "새 링크면 AI 1회" },
      { button: "(회사가) 후보 요약 열기", does: "후보 요약 페이지에서 가입 없이 후보 요약을 봐요(검색 엔진에는 안 나와요). 1초 넘게 열려 있으면 '열어봄'으로 세요. 기간이 지났거나 후보가 탈퇴하면 '볼 수 없는 링크'예요.", cost: "읽기만" },
      { button: "(회사가) 버튼 → 가입", does: "질문·일정 잡기·후보 더 검토하기 중 하나를 누르면 가입 창이 떠요. 구글로 가입·로그인하면 회사 화면으로 가서: 그 공고로 채용 포지션을 만들고(회사가 직접 만들 때와 같은 방식으로 찾는 사람·기준까지 써서 켜요) 그 후보를 '연결을 요청할 후보'에 바로 올려요(평가 없이, '후보가 관심 표현'). 누른 질문은 채팅 입력창에 채워져 있어요. 같은 회사가 이미 같은 공고로 포지션을 만들었으면 거기에 붙여요. 다른 회사 계정이 먼저 받은 링크는 안 돼요. 연결 요청을 누르면 소개 메일 없이, 후보에게 다시 묻지 않고 바로 연결돼요.", cost: "회사 쪽에서 AI 1회" },
      { button: "회사 누르기 · 후보 누르기", does: "그 회사에 보낸 지원서 목록(최근 100건)과 후보 프로필(경력·학력)을 읽어요.", cost: "읽기만" },
    ],
  },
  {
    id: "5",
    label: "GTM Agent",
    subtitle: "에이전트가 하퍼 밖에서 후보자와 회사를 찾아 연락",
    unfinished: false,
    purpose: "에이전트가 하퍼 밖에서 후보자와 회사를 찾아 이메일로 연락하고 하퍼 가입까지 데려와요. 후보자 쪽은 매일 이직하려는 사람을 찾아(링크드인 지원자 파일, 여러 SNS·커뮤니티·블로그의 구직 글과 프로필, LinkedIn 상담·이벤트 글과 댓글, GitHub 구직 표시, 구매 DB, 그 밖의 웹) 사람마다 맞는 것을 하나 제안해요: 맞는 공고 2~3개, 하퍼에서 커리어·레쥬메 상담, 또는 맞는 공고와 행사를 함께. 그렇게 이메일로 연락하고 하퍼 가입과 회사 연결까지 데려와요. 회사 쪽은 채용 글을 올린 회사를 찾아 그 회사의 대표·리더에게 회사 메일을 보내요. 누구에게 언제 어떤 메일을 왜 보냈는지와 메일을 받은 사람의 반응을 사람마다 모두 기록해요.",
    steps: [
      "사람 찾기(지원자 파일 · 기본으로 찾는 곳의 최근 구직 글·프로필 · LinkedIn 상담·이벤트 글과 댓글 · GitHub 구직 표시 · 구매 DB · 그 밖의 웹)",
      "제외 확인(하퍼 회원, 30일 안 연락, 수신 거부 등)", "개인 이메일이 없으면 이메일 찾기(개인 주소 먼저, 설정이 켜져 있으면 지금 회사 주소도 · 못 찾으면 제외)",
      "제안 고르기(구직 글이면 맞는 공고 2~3개, 없으면 제외 · 상담 글이면 커리어·레쥬메 상담 · 이벤트 글과 구매 DB면 공고와 행사 함께)",
      "메일 자동 발송(평일 낮에 나눠서 · 새 채널은 채널마다 하루 최대까지)", "클릭 → 가입 → 회사 연결",
      "회사 쪽: 채용 글을 올린 회사의 대표·리더에게 회사 메일 → 가입 → 후보에게 연결 요청",
    ],
    note: "후보에게는 이메일로만 연락해요. 개인 메일을 먼저 쓰고, 설정의 '지금 회사 메일 주소로도 보내기'가 켜져 있으면 LinkedIn에 적힌 지금 회사 주소로도 보내요.",
    behind: [
      { button: "켜기 / 끄기", does: "켜면 몇 분마다 에이전트가 이어서 일해요: 하루에 한 번 체크한 곳마다 사람을 찾고(검색 예산 중 정한 비율은 그 밖의 웹), 찾은 사람마다 제외 확인 → (개인 이메일이 없으면 이메일 찾기, 몇 분) → 제안 고르기(공고·상담·일반) → 메일 쓰기 → 보내기를 해요. 메일함마다 하루 최대·비용 상한·보내는 시간, 새 채널과 회사 소싱은 채널마다 하루 최대를 넘지 않아요. 한 채널의 반송·스팸 신고가 많으면 그 채널만 꺼요(설정에서 다시 켜요). 끄면 바로 멈춰요(이미 나간 메일은 그대로).", cost: "검색 한 곳당 약 $0.05~1 · 이메일 찾기 1명 약 $0.12 · 공고 고르기·메일 쓰기 1명 약 $0.01~0.02" },
      { button: "링크드인 지원자 파일", does: "Recruiter → 공고 → Apply starters → Export all to XLSX로 받은 파일을 올려요. 이미 들어온 사람은 건너뛰고 새 사람만 에이전트가 처리해요.", cost: "저장" },
      { button: "설정", does: "맨 위에서 펼쳐요. 보내는 메일함(메일함마다 하루 최대), 비용 상한, 보내는 요일·시간, 후속 메일 날짜, 끝난 뒤 쉬는 기간, 채널(켜기·끄기, 새 채널과 회사 소싱은 하루 최대), 검색 예산 나누기, 기본으로 찾는 곳(직접 추가 가능), 막을 도메인을 저장해요. 저장할 때마다 설정 버전이 올라가고, 찾은 사람마다 어느 버전으로 찾았는지 남아요.", cost: "저장" },
      { button: "수치", does: "고른 기간에 찾은 사람을 찾은 곳(또는 날짜·검색어·채널)마다 세요(맨 위는 합계): 찾음 → 제외 → 연락 → 클릭 → 가입(가입률 = 가입 ÷ 연락) → 관심·지원 → 회사 연결, 답장, 비용. 최근 며칠 비용과 오늘 비용(한도와 함께)도 보여요. 돕는 쪽으로 기록한 사람(채용하는 대표·리더, 리크루터, 코치·멘토, 행사 주최)은 후보 숫자에 넣지 않고 따로 세요. 수치 · 회사 맨 위 회사 소싱은 채용 글로 찾은 회사를 회사 수로 세요.", cost: "읽기만" },
      { button: "로그", does: "사람: 찾은 모든 사람 한 줄씩(찾은 곳·단계·찾은 글·제외 이유, 연락한 사람은 메일 제목·제안(공고 · 상담 · 일반이면 공고와 행사)·본문과 메일 반응). 수치의 숫자를 누르면 그 숫자의 사람만 보여요. 검색: 검색 한 번·지원자 파일 한 번에 한 줄씩(어디서 무엇을 찾았고 몇 명이 나왔고 얼마 썼는지). 줄을 누르면 오른쪽에 전체 기록이 열려요.", cost: "읽기만" },
      { button: "답장 옴", does: "보낸 사람 기록에서 받은 답장을 붙여 넣으면 후속 메일은 보내지 않아요. '연락 그만'이면 수신 거부 목록에 넣어요.", cost: "저장" },
    ],
  },
  {
    id: "7",
    label: "메일 현황",
    subtitle: "반송·스팸 신고·수신거부가 기준 안에 있는지",
    unfinished: false,
    purpose: "하퍼가 보내는 모든 메일(matchharper.com의 서비스 메일과 GTM 메일함, talentharper.com)이 메일을 막는 기준 안에 있는지 봐요. 보내는 곳마다 반송률, Gmail 스팸 신고율, Outlook·Yahoo 스팸 신고율, 수신거부율을 기준과 함께 보여 주고, 날짜별로 Gmail 스팸 신고율과 반송률이 어떻게 움직였는지 그래프와 표로 봐요.",
    steps: ["기간 고르기(최근 7일 · 최근 30일 · 기간 선택)", "기준 점검에서 넘음인 칸 찾기", "날짜별 추이에서 그날이 언제였는지 보기"],
    note: "Gmail 스팸 신고율은 Google이 도메인마다 하루 한 번, 1~2일 늦게 줘요(양이 적으면 값이 없어요). 반송·신고·수신거부는 들어오는 대로 쌓여요. 기준: Resend 계정 전체 반송 4%·신고 0.08% 미만, Google 하루 0.3% 미만, 하퍼 GTM 메일함 7일 반송 3%·신고 2건 미만(넘으면 그 메일함이 자동으로 멈춤).",
    behind: [
      { button: "화면 열기 · 기간", does: "Resend 메일 기록(보냄·반송·스팸 신고, 반송과 신고는 보낸 날로 셈), GTM 메일함 메일, 서비스 메일 수신거부, Google Postmaster의 도메인별 Gmail 스팸 신고율을 그 기간으로 읽어 보여 줘요.", cost: "읽기만" },
      { button: "(Resend 웹후크) 메일이 나갈 때마다", does: "Resend로 나가는 모든 메일의 보냄·반송·스팸 신고를 한 줄씩 저장해요(받는 주소는 도메인만).", cost: "저장" },
      { button: "지난 30일 채우기", does: "Resend 웹후크에 '보냄(email.sent)'이 꺼져 있으면 켜고, Resend가 보관한 지난 30일 메일 목록을 읽어 기록을 채워요. 이미 있는 기록은 그대로 둬요. 기록이 30일 치가 안 될 때만 보여요.", cost: "저장" },
    ],
  },
  {
    id: "6",
    label: "링크드인 공고 현황",
    subtitle: "링크드인 조회 → Harper 페이지 도착 → 가입 → 맡김",
    unfinished: false,
    purpose: "링크드인 Recruiter에 올린 공고(프로젝트 한 줄)마다 조회·지원 클릭한 횟수와, 그 공고의 Harper 페이지에 도착·가입·맡김까지를 날짜별로 이어 봐요. 다시 올림·표현 수정·다른 공고로 바뀜과 그때의 직함·본문도 남아요. 맨 위 TL;DR은 업데이트 하기를 누를 때 그 숫자로 지금 해 볼 것을 새로 적어요.",
    steps: [
      "업데이트 하기를 누르거나, 자동 업데이트를 켠 Chrome이 아침·저녁 9시 무렵 스스로 업데이트",
      "기간·일별/주별을 골라 합계와 그룹별 숫자 보기",
      "공고를 눌러 히스토리·차트·Harper 숫자 보기",
      "TL;DR에서 손볼 공고를 눌러 바로 상세로",
    ],
    note: "링크드인 숫자는 Recruiter 프로젝트 리포트, Harper 숫자는 그 시각까지의 Harper 기록이에요. 리포트에 빠진 날은 누적 조회의 차이로 조회를 채워요. Recruiter에서 닫힌 프로젝트는 '닫힌 공고'로 옮겨 기록을 남겨요.",
    behind: [
      { button: "화면 열기 · 기간 · 공고 누르기", does: "마지막 업데이트 때 저장한 링크드인 숫자와 Harper 숫자를 읽어 화면에서 계산해요. 화면을 열 때 DB를 다시 세지 않아요.", cost: "읽기만" },
      { button: "업데이트 하기 · 자동 업데이트", does: "이 Chrome의 확장이 Recruiter의 열린 공고·칸 수·모든 프로젝트 리포트·모든 공고 직함과 본문을 읽어 저장하고, 그 시각까지의 Harper 도착·가입·맡김을 처음부터 다시 세요. 버튼과 자동 업데이트가 읽는 범위는 같아요. 목록에서 빠진 프로젝트는 리포트에 적힌 닫은 날로 닫힌 공고에 옮겨요. 링크드인에서는 읽기만 해요.", cost: "저장" },
      { button: "업데이트 하기 (TL;DR)", does: "버튼을 누르면 숫자를 저장한 뒤, 저장된 숫자(화면의 '처음부터'와 같은 숫자, 하루 평균은 집계가 끝난 날만)로 TL;DR을 새로 써요. 자동 업데이트는 TL;DR을 쓰지 않아서, 그 뒤 숫자가 바뀌면 TL;DR 옆에 반영 전이라고 보여요.", cost: "AI 1회" },
    ],
  },
  {
    id: "8",
    label: "Part-time 테스트",
    subtitle: "사람 찾는 글에 Harper가 연락 → /network 요청",
    unfinished: false,
    purpose: "정규직이 아닌 인력 요청 페이지(/network)의 시험이에요. 사람을 찾는다고 올린 LinkedIn 글의 글쓴이에게 /network의 Harper(AI)가 메일을 보내고, 열람·링크 방문·버튼·제출·답장까지 어디서 멈추는지 봐요.",
    steps: ["보낼 곳에서 LinkedIn 글 검색", "글을 눌러 받는 주소 정하기", "메일 쓰기 → 읽고 고쳐서 보내기", "보낸 연락에서 어디까지 갔는지 보기", "답장·제출이 오면 Harper가 바로 답함"],
    note: "메일은 Harper <hello@matchharper.com>으로 나가고, 답장은 대화마다 다른 주소(network+…@reply.matchharper.com)로 돌아와요. 모든 기록은 Slack #C0CR3R23F8V에 대화별 글타래로 남아요.",
    behind: [
      { button: "보낸 연락 · 줄 누르기", does: "대화마다 처음 보낸 때·메일을 연 때·메일 속 링크로 들어온 때·요청 버튼을 누른 때·요청을 제출한 때·답장한 때를 읽어요. 줄을 누르면 오른쪽에 Harper의 메모와 오간 메일·제출이 시간순으로 보여요. /network에서 스스로 요청한 사람도 여기 보여요(직접 요청).", cost: "읽기만" },
      { button: "검색", does: "treg로 LinkedIn 글을 검색해 처음 보는 글만 저장하고, 글마다 모델이 읽어 사람을 찾는 글인지·구분(파트타임·외주·기타·풀타임)·올린 쪽·조직·찾는 사람·한국 관련을 붙여요. 목록에는 사람을 찾는 글만 보여요. 글에 적힌 메일 주소는 같이 저장해요.", cost: "검색 1번 약 $0.004 · 글 읽기 AI 글마다 1회" },
      { button: "찾기", does: "글쓴이가 사람일 때 그 사람의 메일을 treg로 찾아요(회사 메일 먼저, 없으면 개인 메일). 회사 페이지가 올린 글은 주소를 직접 적어요.", cost: "최대 $0.17" },
      { button: "메일 쓰기", does: "/network의 Harper(gpt-6.1-terra, low)가 글을 읽고 첫 메일과, 메일 속 링크로 열릴 요청 초안을 써요. AI라는 것과 하는 일을 먼저 밝혀요. 아직 저장하거나 보내지 않아요.", cost: "AI 1회" },
      { button: "보내기", does: "읽고 고친 메일을 보내고 대화를 만들어요. 같은 글로 같은 주소에 두 번 보내지 않고, 그만 받겠다고 했거나 반송된 주소에는 보내지 않아요.", cost: "메일 1통" },
      { button: "(상대가) 답장 · /network 제출", does: "답장이나 제출이 오면 Harper가 이전 대화까지 읽고 바로 답해요. 좋은 연결에 꼭 필요한 것(수준, 예시 프로필, 비용 등)이 빠졌으면 이유와 함께 물어요. 그만 보내 달라고 하면 답하지 않고 대화를 닫아요.", cost: "AI 1회 · 메일 1통" },
      { button: "다시 답하기", does: "오류로 Harper가 답하지 못한 메일·제출이 있을 때만 보여요. 같은 대화를 다시 읽고 답해요.", cost: "AI 1회 · 메일 1통" },
    ],
  },
] as const satisfies ReadonlyArray<{
  id: string; label: string; subtitle: string; unfinished: boolean; purpose: string; steps: readonly string[]; note: string | null;
  behind: readonly Behind[];
}>;

/** What each button runs behind the screen: reads only, AI calls, paid runs, or saves. */
function BehindTable({ rows }: { rows: readonly Behind[] }) {
  return (
    <div className="mt-3">
      <p className="text-[12px] font-medium text-neutral-muted">버튼을 누르면 뒤에서 하는 일</p>
      <table className="mt-1 w-full text-[12px] leading-5">
        <tbody className={cx("divide-y", opsTheme.divider)}>
          {rows.map((row) => (
            <tr key={row.button} className="align-top">
              <td className="whitespace-nowrap py-1.5 pr-4 font-medium text-neutral-primary">{row.button}</td>
              <td className="py-1.5 pr-4 text-neutral-muted">{row.does}</td>
              <td className="whitespace-nowrap py-1.5 text-right text-neutral-muted">{row.cost}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type TabId = (typeof TABS)[number]["id"];

export default function GtmPlaysWorkspace() {
  const router = useRouter();
  const queryTab = typeof router.query.tab === "string" ? router.query.tab : "";
  // #5 is the default: no ?tab=, or an old play's id (#2 · #3 · #4 are gone), opens it.
  const tab: TabId = (TABS.find((item) => item.id === queryTab)?.id ?? "5");
  const active = TABS.find((item) => item.id === tab) ?? TABS[TABS.length - 1];
  const canFetch = useCanFetchInternal();
  const [writes, setWrites] = useState<boolean | null>(null);
  useEffect(() => {
    if (!canFetch) return;
    gtmCall<{ writes: boolean }>("config").then((config) => setWrites(config.writes)).catch(() => setWrites(false));
  }, [canFetch]);
  const select = (id: TabId) => {
    void router.replace({ pathname: router.pathname, query: { ...router.query, tab: id } }, undefined, { shallow: true });
  };
  return (
    <div className="px-1 py-2">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className={opsTheme.titleSm}>GTM 플레이</h1>
        {writes === false ? <Badge tone="critical" title="이 서버에서는 보기만 돼요. 저장·발송·검색은 운영 서버에서만 돼요.">쓰기 꺼짐</Badge> : null}
      </div>
      <div className="mb-6 border-b border-neutral-1000-a10 pb-5">
        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => select(item.id)}
              className={cx(
                "relative overflow-hidden rounded-lg border px-4 py-2.5 text-left shadow-sm transition-colors",
                tab === item.id
                  ? "border-transparent bg-surface-inverse text-neutral-00"
                  : "border-neutral-1000-a10 bg-bg-default hover:border-neutral-400 hover:bg-bg-weak",
              )}
            >
              {/* Not finished yet: a red line corner to corner, under the words. */}
              {item.unfinished ? (
                <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <line x1="0" y1="100" x2="100" y2="0" className="stroke-critical" strokeWidth="1.5" strokeOpacity="0.75" vectorEffect="non-scaling-stroke" />
                </svg>
              ) : null}
              <span className="relative flex items-center gap-1.5 text-sm font-medium">
                {item.label}
                {item.unfinished ? (
                  <span className="rounded bg-critical-faded px-1.5 py-px text-[11px] font-medium text-critical">미완성</span>
                ) : null}
              </span>
              <span className={cx("relative block text-[12px]", tab === item.id ? "opacity-70" : "text-neutral-muted")}>{item.subtitle}</span>
            </button>
          ))}
        </div>
        <details className={cx(opsTheme.panelMuted, "group px-4 py-3")}>
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-medium text-neutral-primary">
              {active.unfinished ? <><Badge tone="critical">미완성!</Badge>{" "}</> : null}{active.purpose}
            </span>
            <span className="text-[12px] text-neutral-muted underline group-open:hidden">사용법 · 뒤에서 하는 일 보기</span>
            <span className="hidden text-[12px] text-neutral-muted underline group-open:inline">접기</span>
          </summary>
          <p className="mt-2 text-[12px] text-neutral-muted">{active.steps.join(" → ")}</p>
          {active.note ? <p className="mt-1 text-[12px] text-neutral-muted">{active.note}</p> : null}
          <BehindTable rows={active.behind} />
        </details>
      </div>
      {!canFetch || writes === null ? null : <>
      {tab === "1" ? <FunnelTab /> : null}
      {tab === "5" ? <AgentTab writes={Boolean(writes)} /> : null}
      {tab === "7" ? <MailStatusTab writes={Boolean(writes)} /> : null}
      {tab === "6" ? <LinkedinBoardTab writes={Boolean(writes)} /> : null}
      {tab === "8" ? <NetworkTab writes={Boolean(writes)} /> : null}
      </>}
    </div>
  );
}
