// /ops/metrics/periodic-contact "메일 갈래": Harper가 실행 중에 보낸 Career 메일(career_agent, metadata.discoveryRunId)
// 한 통마다 왜 보냈는지(실행을 깨운 사건)와 무엇을 담았는지(그 실행이 메일 전까지 올린 추천)를 붙인다. 한 메일이
// 여러 갈래에 들 수 있으므로 갈래별 합은 메일 수보다 크다. 화면은 갈래별 합과, 갈래 조합별 메일 수로 겹침을 보여 준다.

export const PERIODIC_CONTACT_MIX_PRESET_DAYS = [7, 28, 56, 112] as const;
export type PeriodicContactMixPresetDays = (typeof PERIODIC_CONTACT_MIX_PRESET_DAYS)[number];

/** 한 KST 날짜에, 같은 깨움·내용 조합으로 나간 메일 수. */
export type PeriodicContactMixRow = {
  /** 메일이 나간 KST 날짜. */
  day: string;
  /** 실행을 깨운 원래 이름(예약 키·사건 종류, 사건이 없으면 실행 trigger). 정렬돼 있다. */
  wake: string[];
  /** 실행이 메일 전까지 올린 추천의 opportunity_type. 없으면 빈 배열. 정렬돼 있다. */
  content: string[];
  mails: number;
};

export type PeriodicContactMixResponse = {
  rows: PeriodicContactMixRow[];
  filters: { from: string; to: string };
};

export type MixTag = { key: string; label: string; detail: string };

/** 깨움의 원래 이름 → 화면 갈래. 모르는 이름은 그 이름 그대로 한 갈래가 된다. */
const WAKE_GROUPS: Array<MixTag & { kinds: Record<string, string> }> = [
  {
    key: "periodic",
    label: "기본 주기",
    detail: "Harper가 N일마다 도는 기본 실행(career_check_in)",
    kinds: { career_check_in: "기본 주기" },
  },
  {
    key: "schedule",
    label: "부탁한 예약",
    detail: "사용자가 부탁해 만든 예약(talent_agent_schedules)",
    kinds: { schedule: "부탁한 예약" },
  },
  {
    key: "progress",
    label: "진행 소식",
    detail: "진행 중인 기회의 소식: 소개 뒤 회사 결정 대기, 진행 종료, 공고 마감, 미팅 전날·당일, 회사가 걸어 둔 후속",
    kinds: {
      appointment: "미팅",
      company_followup: "회사 후속",
      introduction_waiting: "소개 대기",
      process_closure: "진행 종료",
      role_closure: "공고 마감",
    },
  },
  {
    key: "company",
    label: "회사 쪽 신호",
    detail: "회사가 먼저 연락했거나(agent_contact) 내부 매칭이 이 사람을 고른 경우(talent_selection), 회사 소개 요청",
    kinds: {
      agent_contact: "회사 연락",
      agent_contact_received: "회사 연락",
      company_follow: "팔로우 회사",
      company_intro: "회사 소개 요청",
      talent_selection: "내부 매칭",
    },
  },
  {
    key: "signup",
    label: "가입 직후",
    detail: "가입 뒤 첫 메시지(conversation_completed)와 첫 추천(career_first_recommendations)",
    kinds: { career_first_recommendations: "첫 추천", conversation_completed: "첫 메시지" },
  },
  {
    key: "unseen",
    label: "못 본 대화",
    detail: "채팅 답장을 보지 않고 떠났거나(career_reply_unseen) 보낸 폼에 답하지 않은 경우(career_form_unanswered)",
    kinds: { career_form_unanswered: "답 없는 폼", career_reply_unseen: "못 본 답장" },
  },
];

const CONTENT_TAGS: Record<string, MixTag> = {
  external_jd: { key: "external_jd", label: "외부 공고", detail: "외부 채용 공고 추천(opportunity_type external_jd)" },
  company: { key: "company", label: "회사", detail: "공고 없이 회사를 추천(opportunity_type company)" },
  internal_recommendation: {
    key: "internal_recommendation",
    label: "내부 기회",
    detail: "Harper와 연결된 회사의 기회 추천(opportunity_type internal_recommendation)",
  },
};
export const NO_RECOMMENDATION_TAG: MixTag = {
  key: "none",
  label: "추천 없음",
  detail: "실행이 메일 전까지 올린 추천이 없음",
};

const WAKE_GROUP_OF = new Map(
  WAKE_GROUPS.flatMap((group) => Object.keys(group.kinds).map((kind) => [kind, group] as const))
);

export function wakeTag(kind: string): MixTag {
  const group = WAKE_GROUP_OF.get(kind);
  return group ? { key: group.key, label: group.label, detail: group.detail } : { key: kind, label: kind, detail: kind };
}

/** 원래 이름의 짧은 한국어 이름(갈래 안 세부). */
export function wakeKindLabel(kind: string) {
  return WAKE_GROUP_OF.get(kind)?.kinds[kind] ?? kind;
}

export function contentTag(type: string): MixTag {
  return CONTENT_TAGS[type] ?? { key: type, label: type, detail: type };
}

/** 화면 갈래의 기본 순서. 모르는 갈래는 메일 수 순서로 뒤에 붙는다. */
export const WAKE_ORDER = WAKE_GROUPS.map((group) => group.key);
export const CONTENT_ORDER = [...Object.keys(CONTENT_TAGS), NO_RECOMMENDATION_TAG.key];

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

/** 오늘(KST)까지 최근 N일. */
export function periodicContactMixRange(days: number, nowMs = Date.now()) {
  const today = new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return { from, to: today };
}
