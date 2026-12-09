import type { Locale } from "@/i18n/useMessage";

/**
 * 랜딩의 탭 제목과 검색 결과·공유 카드 설명. 화면 문구는 각 섹션 컴포넌트에 있다. Ashley 메일 공고 페이지도 같은 탭 제목을 쓴다.
 */
export const LANDING_META = {
  ko: {
    title: "Harper(하퍼) - 나만의 AI 커리어 에이전트",
    description:
      "Harper(하퍼)는 AI 커리어 에이전트입니다. 원하는 방향을 한 번 말하면 맞는 기회를 찾아 대신 지원하고, 채용 공고가 없는 회사는 대표에게 메일을 보냅니다. 회원님이 승인하기 전에는 아무것도 보내지 않습니다.",
  },
  en: {
    title: "Harper - Your AI Career Agent",
    description:
      "Harper is an AI career agent. Say what you want once: it finds roles, applies for you, and emails founders when there’s no posting. Nothing is sent without your approval.",
  },
} satisfies Record<Locale, { title: string; description: string }>;
