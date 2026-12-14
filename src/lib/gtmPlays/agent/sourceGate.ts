/**
 * 주소 출처 점검 (I, Shaun 12/14): where an address came from decides how far it is trusted, by how that source's
 * addresses bounced. Bounces are what a mailbox provider reads first (a sender that mails dead addresses is a list
 * buyer), so a source that bounces is held back before it costs the domain its inbox.
 *
 * Sources (gtm_agent_people.email_source, the file's split by what the file was):
 *   treg 이메일 찾기 (vendor) · 본인 페이지 (post) · Exa 이메일 찾기 (lookup) · 지원자 파일 (import, applicant) ·
 *   구매 DB (import, db). 요청 메일's typed-in addresses (self) have their own brake and are not judged here.
 * The rule, over each source's first mails of the last 30 days, judged from 50 of them:
 *   - bounces over 1%: only addresses treg's mailbox check called deliverable go (verdict ok: valid, deliverable, ok).
 *     treg's own finds passed that check when found (vendorEmail.ts TAKES_MAIL); the others get the check before the
 *     mail is written (vendorEmail.ts applicantAddressCheck), and an unclear or missing answer is not mailed.
 *   - bounces over 3%: no address from the source goes, and Slack is told (once a day while it lasts).
 * It lifts itself as the 30 days move on (the numbers are counted afresh each time).
 * Both are applied when the mail is written (run.server.ts handleMatched) and again right before it goes (readyToSend):
 * a mail written before the source turned bad does not go either.
 *
 * Pure: the tick (sourceGate.server.ts) and the tests share it.
 */
import type { AgentPerson } from "./types";

export const SOURCE_GATE_DAYS = 30;
export const SOURCE_GATE_MIN_SENT = 50;
export const SOURCE_VERIFIED_ONLY_RATE = 0.01;
export const SOURCE_BLOCK_RATE = 0.03;

export type AddressSource = "vendor" | "post" | "lookup" | "applicant_file" | "purchased_db";
export const ADDRESS_SOURCES: readonly AddressSource[] = ["vendor", "post", "lookup", "applicant_file", "purchased_db"];
export const ADDRESS_SOURCE_LABELS: Record<AddressSource, string> = {
  vendor: "treg 이메일 찾기",
  post: "본인 페이지",
  lookup: "Exa 이메일 찾기",
  applicant_file: "지원자 파일",
  purchased_db: "구매 DB",
};

/** The source of the person's address, or null when it is not judged (요청 메일's own address, no address). */
export function addressSourceOf(person: Pick<AgentPerson, "emailSource" | "method">): AddressSource | null {
  switch (person.emailSource) {
    case "vendor": case "post": case "lookup": return person.emailSource;
    case "import": return person.method === "applicant" ? "applicant_file" : person.method === "db" ? "purchased_db" : null;
    default: return null;
  }
}

export type SourceGateMode = "open" | "verified_only" | "blocked";
export type SourceBounce = { sent: number; bounced: number };

export function sourceGateMode(stats: SourceBounce | undefined): SourceGateMode {
  if (!stats || stats.sent < SOURCE_GATE_MIN_SENT) return "open";
  const rate = stats.bounced / stats.sent;
  return rate > SOURCE_BLOCK_RATE ? "blocked" : rate > SOURCE_VERIFIED_ONLY_RATE ? "verified_only" : "open";
}

const share = (stats: SourceBounce) => `${stats.bounced}/${stats.sent}통(${Math.round((stats.bounced / stats.sent) * 1000) / 10}%)`;

/** The Slack line when a source is blocked. */
export function sourceBlockedText(source: AddressSource, stats: SourceBounce): string {
  return `${ADDRESS_SOURCE_LABELS[source]}: 최근 ${SOURCE_GATE_DAYS}일 첫 메일 반송이 ${share(stats)}로 3%를 넘어 이 출처 주소로는 보내지 않아요. `
    + `반송 주소를 확인해 주세요 (${SOURCE_GATE_DAYS}일이 지나 3% 아래로 내려가면 다시 보내요)`;
}

/** treg's check said the mailbox takes mail. */
const verifiedOk = (person: Pick<AgentPerson, "emailLookup">) => person.emailLookup?.check?.verdict === "ok";

/**
 * Why a mail to this person does not go under its source's gate, or null: blocked, or 확인된 주소만 and the address
 * not checked ok (treg's own finds count as checked).
 */
export function sourceHold(person: Pick<AgentPerson, "emailSource" | "method" | "emailLookup">, mode: SourceGateMode): string | null {
  const source = addressSourceOf(person);
  if (!source || mode === "open") return null;
  const label = ADDRESS_SOURCE_LABELS[source];
  if (mode === "blocked") return `주소 출처(${label})의 최근 ${SOURCE_GATE_DAYS}일 반송이 3%를 넘어 이 출처 주소로는 보내지 않아요`;
  if (source === "vendor" || verifiedOk(person)) return null;
  return `주소 출처(${label})의 최근 ${SOURCE_GATE_DAYS}일 반송이 1%를 넘어 treg 확인을 통과한 주소만 보내요 · 이 주소는 통과하지 못했어요`;
}

/** Whether the address needs treg's check before the mail because of its source's gate (확인된 주소만, not checked yet). */
export function sourceNeedsCheck(person: Pick<AgentPerson, "emailSource" | "method" | "emailLookup" | "email">, mode: SourceGateMode): boolean {
  const source = addressSourceOf(person);
  return mode === "verified_only" && source !== null && source !== "vendor" && Boolean(person.email) && !person.emailLookup?.check;
}

const MODE_WORD: Record<SourceGateMode, string> = { open: "그대로 보내요", verified_only: "treg 확인을 통과한 주소만 보내요", blocked: "보내지 않아요" };

/** /ops: one line per source, its numbers and what the gate does (표본 부족 under 50 mails). */
export function sourceGateLine(source: AddressSource, stats: SourceBounce | undefined): string {
  const label = ADDRESS_SOURCE_LABELS[source];
  const s = stats ?? { sent: 0, bounced: 0 };
  if (s.sent < SOURCE_GATE_MIN_SENT) return `${label}: 표본 부족 (최근 ${SOURCE_GATE_DAYS}일 첫 메일 ${s.sent}/${SOURCE_GATE_MIN_SENT}통) · 그대로 보내요`;
  return `${label}: 최근 ${SOURCE_GATE_DAYS}일 반송 ${share(s)} · ${MODE_WORD[sourceGateMode(s)]}`;
}
