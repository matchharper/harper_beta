import { networkRequestKind, type NetworkRequestKind } from "@/lib/network/requests";

/**
 * /network 시험의 대화 기록(network_posts · network_threads · network_events)을 코드가 읽는 모양.
 * 서버와 /ops 화면이 함께 쓴다. 저장 구조는 supabase/migrations/20261210130000_network_outreach.sql.
 */

/** 모델이 글을 읽고 붙인 구분. 2026-12-09 수집 때와 같은 다섯 가지다. */
export const POST_CATEGORIES = ["파트타임", "외주", "기타", "풀타임", "해당없음"] as const;
export type PostCategory = (typeof POST_CATEGORIES)[number];

export const POST_POSTERS = [
  "회사 직접", "회사 구성원", "채용대행·헤드헌터", "잡보드·채용 모음", "공공·학교·비영리", "개인", "구직자", "기타",
] as const;
export type PostPoster = (typeof POST_POSTERS)[number];

export type NetworkPost = {
  id: string;
  url: string;
  authorName: string | null;
  authorHeadline: string | null;
  authorUrl: string | null;
  content: string;
  postedAt: string | null;
  searchQuery: string | null;
  seeksPeople: boolean | null;
  category: string | null;
  poster: string | null;
  organization: string | null;
  roles: string | null;
  location: string | null;
  korea: boolean | null;
  summary: string | null;
  emails: string[];
  createdAt: string;
};

/** 메일 속 링크(/network?d=<코드>)로 열리는 요청 초안. src/lib/network/drafts.ts의 NetworkRequestDraft와 같은 모양이다. */
export type ThreadDraft = {
  company: string;
  postUrl: string;
  postLabel: string;
  kind: NetworkRequestKind;
  subject: string;
  body: string;
};

/** 저장된 초안(jsonb)을 읽는다. 종류나 본문이 없으면 초안이 아니다. */
export function readThreadDraft(value: unknown): ThreadDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const draft = value as Record<string, unknown>;
  const kind = networkRequestKind(draft.kind);
  if (!kind || typeof draft.body !== "string") return null;
  const text = (field: unknown) => (typeof field === "string" ? field : "");
  return { company: text(draft.company), postUrl: text(draft.postUrl), postLabel: text(draft.postLabel), kind: kind.id, subject: text(draft.subject), body: draft.body };
}

/** outreach: Harper가 글을 보고 먼저 보냄. request: 상대가 /network에서 먼저 보냄. */
export type ThreadOrigin = "outreach" | "request";

export type NetworkThread = {
  id: string;
  email: string;
  name: string | null;
  company: string | null;
  origin: ThreadOrigin;
  postId: string | null;
  code: string | null;
  draft: ThreadDraft | null;
  replyToken: string;
  /** active, 또는 상대가 그만 받겠다고 한 stopped. */
  status: string;
  /** Harper가 팀에게 남기는 요약(무엇을 찾는지, 조건, 아직 모르는 것). */
  note: string | null;
  /** Harper가 팀에게 넘긴 다음 일. 값이 있으면 팀이 답할 차례다. teamNextAt은 그렇게 된 때. */
  teamNext: string | null;
  teamNextAt: string | null;
  slackTs: string | null;
  firstSentAt: string | null;
  openedAt: string | null;
  visitedAt: string | null;
  ctaAt: string | null;
  submittedAt: string | null;
  repliedAt: string | null;
  stoppedAt: string | null;
  lastEventAt: string;
  createdAt: string;
};

export const EVENT_TYPES = ["mail_out", "mail_in", "form", "open", "visit", "cta", "bounce", "stop", "error"] as const;
export type NetworkEventType = (typeof EVENT_TYPES)[number];

export type NetworkEvent = {
  id: string;
  threadId: string;
  type: NetworkEventType;
  subject: string | null;
  body: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
};

/** 대화에서 모델이 읽는 줄: 메일과 /network 제출만. 열람·방문 같은 추적 기록은 모델에 주지 않는다. */
export const CONVERSATION_TYPES: readonly NetworkEventType[] = ["mail_out", "mail_in", "form"];

/** 상대가 보낸 것. */
export const INBOUND_TYPES: readonly NetworkEventType[] = ["mail_in", "form"];

/** 보낸 메일의 상태(meta.state). sending은 발송을 시작했지만 결과를 아직 적지 못한 것. */
export type MailOutState = "sending" | "sent" | "failed";

export function mailOutState(event: Pick<NetworkEvent, "type" | "meta">): MailOutState | null {
  if (event.type !== "mail_out") return null;
  const state = event.meta.state;
  return state === "sending" || state === "failed" ? state : "sent";
}

/** '보내는 중'인 메일을 다른 실행이 아직 보내고 있다고 보는 시간. 지나면 끊긴 것으로 보고 같은 글을 다시 보낸다. */
export const SENDING_FRESH_MS = 120_000;

/** 상대에게 간 메일, 또는 지금 가고 있는 메일. 실패했거나 보내다 끊긴 메일은 아니다. */
export function mailOutLive(event: Pick<NetworkEvent, "type" | "meta" | "createdAt">, now = Date.now()): boolean {
  const state = mailOutState(event);
  return state === "sent" || (state === "sending" && now - Date.parse(event.createdAt) < SENDING_FRESH_MS);
}

/**
 * 아직 답하지 않은 상대의 메일·제출(시간순). 답한 것은 그 글을 읽고 쓴 메일이 간 것(meta.covers에 그 줄의 id)이고,
 * Harper가 읽고 답하지 않기로 한 것(meta.noReply: 감사 인사, 자동 응답, 그만 보내 달라는 말)도 뺀다.
 * 적힌 순서로 따지지 않는다: 답장을 쓰는 사이에 도착한 메일은 그 답장이 읽지 않았으니 아직 답하지 않은 것이다.
 */
export function unansweredInbound(events: readonly NetworkEvent[], now = Date.now()): NetworkEvent[] {
  const covered = new Set<string>();
  for (const event of events) {
    if (!mailOutLive(event, now) || !Array.isArray(event.meta.covers)) continue;
    for (const id of event.meta.covers) if (typeof id === "string") covered.add(id);
  }
  return events.filter((event) => INBOUND_TYPES.includes(event.type) && !covered.has(event.id) && event.meta.noReply !== true);
}
