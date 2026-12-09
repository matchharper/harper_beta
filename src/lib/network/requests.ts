/**
 * /network 요청 화면과 요청 API가 함께 쓰는 값.
 * 요청 종류는 회사가 무엇을 원하는지 처음에 고르게 하는 출발점일 뿐이고, 실제 내용은 메일 본문에 쓴다.
 */

export const NETWORK_REQUEST_KINDS = [
  {
    id: "advice",
    label: "자문·통화",
    description: "한두 시간 이야기를 들을 사람",
    subject: "한 시간 이야기를 들을 분을 찾습니다",
  },
  {
    id: "project",
    label: "외주·프로젝트",
    description: "몇 주에서 몇 달짜리 일을 맡을 사람",
    subject: "프로젝트를 함께할 분을 찾습니다",
  },
  {
    id: "parttime",
    label: "파트타임·계약직",
    description: "주 며칠, 몇 달 동안 함께할 사람",
    subject: "파트타임으로 함께할 분을 찾습니다",
  },
  {
    id: "task",
    label: "단건 작업",
    description: "번역·편집·검수처럼 한 번에 끝나는 일",
    subject: "한 번 맡길 작업이 있습니다",
  },
  {
    id: "speaker",
    label: "연사·심사·멘토",
    description: "행사, 해커톤, 사내 세션에 올 사람",
    subject: "행사에 모실 분을 찾습니다",
  },
  {
    id: "research",
    label: "인터뷰·조사 참여자",
    description: "사용자 인터뷰나 설문에 응할 사람",
    subject: "인터뷰에 참여해 주실 분을 찾습니다",
  },
  {
    id: "fulltime",
    label: "합류할 사람",
    description: "정규직으로 팀에 들어올 사람",
    subject: "팀에 합류할 분을 찾습니다",
  },
  {
    id: "other",
    label: "그 밖의 요청",
    description: "어디에도 맞지 않는 무엇이든",
    subject: "",
  },
] as const;

export type NetworkRequestKind = (typeof NETWORK_REQUEST_KINDS)[number]["id"];

export function networkRequestKind(id: unknown) {
  return NETWORK_REQUEST_KINDS.find((kind) => kind.id === id) ?? null;
}

export type NetworkRequestPayload = {
  kind: NetworkRequestKind;
  email: string;
  subject: string;
  body: string;
  /** LinkedIn 글을 보고 보낸 메일의 링크로 들어온 경우 그 초안의 코드. */
  draft?: string | null;
  pagePath?: string;
};
