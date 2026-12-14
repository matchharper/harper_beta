import { applicantListCompany } from "@/lib/gtmPlays/agent/applicantList";
import { AGENT_CHANNELS, CHANNEL_LABELS, type AgentChannelKey, type ChannelSettings } from "@/lib/gtmPlays/agent/channels";
import { REQUEST_SOURCE } from "@/lib/gtmPlays/agent/request";
import { CUSTOMER_SCREEN_BY } from "@/lib/gtmPlays/agent/customerRoles";
import { EXPLORE_SOURCE, signalSourceInfo } from "@/lib/gtmPlays/agent/signals";
import { excludeBucket, type AgentExcludeBucket, type FunnelColumn } from "@/lib/gtmPlays/agent/funnel";
import {
  contactOutcome, stageOf, type AgentReached, type AgentStage, type ContactOutcome, type LogAfterFilter,
} from "@/lib/gtmPlays/agent/stage";
import { isGiver } from "@/lib/gtmPlays/agent/funnel";
import type { SourcingWay } from "@/lib/gtmPlays/agent/companyNumbers";
import type { ChannelBrake } from "@/lib/gtmPlays/agent/store.server";
import type {
  AgentEventKind, AgentExcludeReason, AgentGiverKind, AgentMethod, AgentPerson, AgentPostingKind, AgentStatus,
} from "@/lib/gtmPlays/agent/types";

import { CUSTOMER_PROFILE_SOURCE } from "@/lib/gtmPlays/agent/customerRoles";

/** Words on the agent screen (plain Korean, no code terms). */

/** Where the person was found: the source's own name (링크드인, OKKY, 네이버 블로그 …), else its domain. */
export function sourceLabel(source: string): string {
  if (source === EXPLORE_SOURCE) return "열린 웹";
  // Rows from before the per-domain sources (local tests): a Harper member, or a page on no known platform.
  if (source === "harper") return "하퍼 회원";
  if (source === "other") return "기타";
  // People from a bought list (dbSource.server.ts), and its people with no address on file whom the customer Roles'
  // LinkedIn profile path looks up (agent/customerRoles.ts).
  if (source === "db") return "구매 DB";
  if (source === CUSTOMER_PROFILE_SOURCE) return "구매 DB · 주소 찾기";
  // People who asked on Harper's job page for similar postings (agent/request.ts REQUEST_SOURCE).
  if (source === REQUEST_SOURCE) return "공고 페이지";
  const list = applicantListCompany(source);
  if (list) return `${list} 지원자`;
  try {
    return signalSourceInfo(source).label;
  } catch {
    return source;
  }
}

/** How the agent got to the person. */
export const METHOD_LABEL: Record<AgentMethod, string> = {
  applicant: "링크드인 지원 시작",
  open_to_work_profile: "구직 중 프로필",
  signal_post: "구직 글",
  layoff_company: "구조조정 회사 출신",
  db: "구매 DB",
  request: "공고 페이지 요청",
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  found: "찾음",
  excluded: "제외",
  no_fit: "맞는 회사 없음",
  matched: "공고 고름",
  drafted: "메일 씀",
  approved: "보낼 차례 기다림",
  sent: "연락함",
  skipped: "건너뜀",
  replied: "답장 옴",
  ended: "끝남",
  failed: "실패",
};

export const EXCLUDE_LABEL: Record<AgentExcludeReason, string> = {
  member: "이미 하퍼 회원",
  recent_contact: "30일 안에 연락함",
  quiet_after_end: "끝난 뒤 쉬는 기간",
  suppressed: "수신 거부·반송·탈퇴",
  internal: "하퍼 직원·테스트 주소",
  duplicate: "같은 사람 중복",
  stale_signal: "30일 지난 글",
  not_job_seeking: "이직 의사가 분명하지 않음",
  blocked_company: "막은 회사 (채용 플랫폼·서치펌 등)",
  // No address the agent may mail, and why (agent/emailLookup.ts noEmailReason).
  no_lookup_source: "찾을 곳 없음",
  lookup_not_found: "찾아도 없음",
  lookup_other_person: "다른 사람 메일",
  lookup_skipped: "찾지 않음 (구직 신호 약함)",
  no_email: "이메일 없음",
  no_mx: "메일을 받지 않는 주소",
  giver: "돕는 쪽 (회사 쪽에 씀)",
};

/** Why a person is in 제외 on the numbers: the rule, or no fitting companies, left out by Ops, a failed send. */
export const EXCLUDE_BUCKET_LABEL: Record<AgentExcludeBucket, string> = {
  ...EXCLUDE_LABEL,
  no_fit: "맞는 회사가 없음",
  skipped: "직접 뺌",
  failed: "보내다 오류",
};

/** Which kind of giver (gtm_agent_people.giver_kind): kept for the company side, never sent a candidate's mail. */
export const GIVER_KIND_LABEL: Record<AgentGiverKind, string> = {
  hiring_leader: "채용하는 대표·리더", recruiter: "리크루터", coach: "코치·멘토", event_host: "행사 주최",
};

/** 수치 · 회사's 회사 소싱 rows: how the company was found (agent/companyNumbers.ts sourcingWayOf). */
export const SOURCING_WAY_LABEL: Record<SourcingWay, string> = {
  company_search: "LinkedIn 채용 글", candidate_search: "후보 검색에서 찾은 대표",
};

/** The channels the brake turned off that are still off, with why (the red lines above the settings, and each row). */
export function brakedChannels(channels: ChannelSettings, brakes: Partial<Record<AgentChannelKey, ChannelBrake>>) {
  return AGENT_CHANNELS.flatMap((key) => {
    const brake = brakes[key];
    return !channels[key]?.enabled && brake?.reason ? [{ channel: key, label: CHANNEL_LABELS[key], reason: brake.reason, at: brake.at }] : [];
  });
}

/** The stage words, the same as the numbers' columns (찾음 − 제외 − 연락 = 처리 중). */
export const STAGE_LABEL: Record<AgentStage, string> = {
  working: "처리 중", excluded: "제외", contacted: "연락", replied: "답장",
};

/** How far a mailed person got, in the numbers' words (회사 연결, 관심·지원, 가입, 페이지 방문). */
export const CONTACT_OUTCOME_LABEL: Record<ContactOutcome, string> = {
  connected: "회사 연결",
  interested: "관심·지원",
  signed_up: "가입함",
  unsubscribed: "수신 거부함",
  bounced: "반송됨",
  clicked: "페이지 방문함",
  ended: "후속 메일까지 보냄, 반응 없음",
  sent: "반응 없음",
};

/**
 * Each number column's header word (수치 · 후보, Shaun 11/17: the same words everywhere for the same thing); the log's
 * 상태 filter lists them and applies stage.ts filtersForColumn, so a word picks the people its number counts. 가입's
 * header adds "(가입률)" for the rate in its cells.
 */
export const COLUMN_LABEL: Record<FunnelColumn, string> = {
  found: "찾음", excluded: "제외", contacted: "연락", clicked: "페이지 방문", signedUp: "가입", interested: "관심·지원",
  connected: "회사 연결", bounced: "반송", complained: "스팸 신고", unsubscribed: "수신 거부", replied: "답장",
  ashleyReplied: "Ashley 답함", noReply: "답 안 함", handedOff: "사람에게 넘김", signedUpAfterReply: "답장 후 가입",
  lookupTried: "이메일 찾기", withAddress: "연락 가능",
};

/** The 메일 반응 filter: the numbers' column names, plus 반응 없음 · 수신 거부 · 반송. */
export const AFTER_FILTER_LABEL: Record<LogAfterFilter, string> = {
  none: "반응 없음", clicked: "페이지 방문", signed_up: "가입", interested: "관심·지원", connected: "회사 연결",
  replied: "답장", ashley_replied: "Ashley 답함", no_reply: "답 안 함", handed_off: "사람에게 넘김",
  signed_up_after_reply: "답장 후 가입", unsubscribed: "수신 거부", bounced: "반송", complained: "스팸 신고",
};

/** A handle from a profile link when the page shows one (/in/<id>, /@<id>, <id>.tistory.com, blog.naver.com/<id>). */
function handleOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.startsWith("http") ? url : `https://${url}`);
    const host = parsed.hostname.replace(/^www\./, "");
    const parts = parsed.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    const at = parts.find((part) => part.startsWith("@"));
    if (at) return at;
    if (host.endsWith("linkedin.com") && parts[0] === "in" && parts[1]) return parts[1];
    if (["x.com", "twitter.com", "github.com", "blog.naver.com"].includes(host) && parts[0]) return parts[0];
    if (host.endsWith(".tistory.com")) return host.slice(0, -".tistory.com".length);
    return null;
  } catch {
    return null;
  }
}

/** Who a log line is about: the name, else the handle on their page, else the post's title (the headline). */
export function personName(person: { name?: string | null; profileUrl?: string | null; headline?: string | null }): {
  name: string; intro: string | null;
} {
  const headline = person.headline?.trim() || null;
  if (person.name?.trim()) return { name: person.name.trim(), intro: headline };
  const handle = handleOf(person.profileUrl);
  if (handle) return { name: handle, intro: headline };
  if (headline) return { name: headline, intro: null };
  return { name: "이름 없음", intro: null };
}

/**
 * Where a person stands: the stage word (the numbers' sets) and the step inside it ("처리 중 · 이메일 찾는 중",
 * "제외 · 맞는 회사가 2곳이 안 됨", "연락 · 페이지 방문함", "답장 · 답장 옴", "답장 · 연락 그만 요청"); a giver, who is in no
 * candidate number, "돕는 쪽 · 리크루터".
 */
export function personStage(person: Pick<AgentPerson, "status" | "excludeReason" | "emailLookup" | "email" | "events" | "sentAt" | "repliedAt"> & {
  giverKind?: AgentGiverKind | null; reached?: AgentReached | null;
}): { stage: AgentStage; label: string; detail: string | null } {
  const stage = stageOf(person);
  if (isGiver(person)) return { stage, label: "돕는 쪽", detail: person.giverKind ? GIVER_KIND_LABEL[person.giverKind] : null };
  const detail = ((): string | null => {
    // A reply that asked not to be contacted again (by Ops' button or found in the reply): the address is opted out.
    if (stage === "replied") return person.events.some((event) => event.kind === "unsubscribed") ? "연락 그만 요청" : "답장 옴";
    if (stage === "contacted") {
      return CONTACT_OUTCOME_LABEL[contactOutcome({ status: person.status, eventKinds: person.events.map((event) => event.kind), reached: person.reached })];
    }
    if (stage === "excluded") {
      const bucket = excludeBucket({ status: person.status, excludeReason: person.excludeReason, sentAt: null });
      return bucket ? EXCLUDE_BUCKET_LABEL[bucket] : null;
    }
    if (person.status === "drafted" || person.status === "approved") return "보낼 차례 기다림";
    // The paid lookup runs only for a matched person (2+ fitting postings); an older found one may still have one.
    if (person.status === "matched") return person.emailLookup?.state === "running" || !person.email ? "맞는 공고가 있어 이메일 찾는 중" : "공고 고르는 중";
    return person.emailLookup?.state === "running" ? "이메일 찾는 중" : "공고 고르는 중";
  })();
  return { stage, label: STAGE_LABEL[stage], detail };
}

export const POSTING_KIND_LABEL: Record<AgentPostingKind, string> = {
  external: "외부 공고",
  customer: "하퍼 고객사",
};

export const EVENT_LABEL: Record<AgentEventKind, string> = {
  found: "찾음",
  excluded: "제외",
  no_fit: "맞는 회사 없음",
  matched: "공고 고름",
  drafted: "초안 씀",
  approved: "보낼 준비",
  rejected: "보내지 않기로 함",
  sent: "메일 보냄",
  skipped: "건너뜀",
  expired: "기한 지남",
  clicked: "페이지 방문",
  signed_up: "가입",
  replied: "답장 옴",
  unsubscribed: "연락 그만",
  bounced: "반송",
  followup_sent: "후속 메일 보냄",
  ended: "끝남",
  failed: "실패",
  note: "메모",
  email_lookup: "이메일 찾기",
  profile: "프로필 읽기",
};

/** Korea-time weekdays (0 = Sunday) in the screen's order, Monday first. */
export const WEEKDAYS: ReadonlyArray<{ day: number; label: string }> = [
  { day: 1, label: "월" }, { day: 2, label: "화" }, { day: 3, label: "수" }, { day: 4, label: "목" },
  { day: 5, label: "금" }, { day: 6, label: "토" }, { day: 0, label: "일" },
];

/** The sending days in words: 평일, 매일, 주말, or the days (월·수·금). */
export function weekdaysLabel(days: readonly number[]): string {
  const set = new Set(days);
  if (set.size === 7) return "매일";
  if (set.size === 5 && [1, 2, 3, 4, 5].every((day) => set.has(day))) return "평일";
  if (set.size === 2 && set.has(0) && set.has(6)) return "주말";
  return WEEKDAYS.filter((item) => set.has(item.day)).map((item) => item.label).join("·") || "요일 없음";
}

/**
 * "에이전트" for the agent (and its steps that sign their own lines, e.g. 고객사 공고's screen: customerRoles.ts
 * CUSTOMER_SCREEN_BY), "운영팀" for a person (the timeline keeps the user id).
 */
export const byLabel = (by: string) => (by === "agent" || by === CUSTOMER_SCREEN_BY ? "에이전트" : "운영팀");

export const usd = (value: number) => `$${(Math.round(value * 100) / 100).toFixed(2)}`;
