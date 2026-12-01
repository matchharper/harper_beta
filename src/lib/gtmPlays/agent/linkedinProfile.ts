/**
 * #5 LinkedIn 프로필 읽기 (12/1, Shaun: "유료 주소 찾기 전에 treg로 LinkedIn 프로필 읽기"): before the paid lookups
 * (treg's email find, then Exa), a matched person's LinkedIn profile is read once through treg
 * (treg.linkedin.user.profile, about $0.001 a profile). From 11/18 to 12/1 about a third of the addresses Exa found
 * (25 of 79) were on the person's own LinkedIn page, past the excerpt the search had kept, at $0.10-0.12 a run. An
 * address there is the person's own, so it is used under the own-page rule (profileRead.ts ownPageAddress): written on
 * the page, theirs, and one the agent may mail. Not for the people treg is never asked about (vendorEmail.ts
 * vendorSkip). Pure, so the run and the tests agree; the call is linkedinProfile.server.ts.
 */
import { ownPageAddress, type ProfileReadPerson } from "./profileRead";

export const LINKEDIN_PROFILE_TOOL = "treg.linkedin.user.profile";
/** The most one read may cost (X-Treg-Route-Max-Cost); treg's catalog has it at $0.0009 a profile (12/1). */
export const LINKEDIN_PROFILE_MAX_USD = 0.01;
/** What a read is expected to cost, kept aside from today's cap. */
export const LINKEDIN_PROFILE_ESTIMATE_USD = 0.002;
/** How much of the profile's text is kept for the address check. */
export const LINKEDIN_PROFILE_TEXT_CHARS = 20_000;

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/**
 * The profile treg answered as plain text: every string in its output, one per line, in the order the answer gives them
 * (a profile's name and headline come before its about and experience), cut at LINKEDIN_PROFILE_TEXT_CHARS. treg's own
 * metadata (_treg) is left out.
 */
export function linkedinProfileText(body: unknown): string {
  const record = asRecord(body);
  const output = "output" in record ? record.output : body;
  const lines: string[] = [];
  let size = 0;
  const walk = (value: unknown, depth: number): void => {
    if (size >= LINKEDIN_PROFILE_TEXT_CHARS || depth > 8) return;
    if (typeof value === "string") {
      const text = value.replace(/\s+/g, " ").trim();
      if (text) {
        lines.push(text);
        size += text.length + 1;
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) if (key !== "_treg") walk(item, depth + 1);
    }
  };
  walk(output, 0);
  return lines.join("\n").slice(0, LINKEDIN_PROFILE_TEXT_CHARS);
}

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

/**
 * The person's own address on their LinkedIn profile as treg read it, when the agent may use it, or null: the first
 * address on the page that passes the own-page rule (profileRead.ts ownPageAddress).
 */
export function linkedinProfileAddress(person: ProfileReadPerson, profileUrl: string, text: string): string | null {
  for (const candidate of new Set(text.match(EMAIL_IN_TEXT) ?? [])) {
    const email = ownPageAddress(person, candidate, { id: "linkedin", url: profileUrl, text });
    if (email) return email;
  }
  return null;
}

/** What treg charged for a read: its cost header, else what its answer says it charged (micro-dollars). */
export function linkedinProfileCostUsd(body: unknown, costMicroHeader: string | null | undefined): number {
  const header = Number(String(costMicroHeader ?? "").trim());
  if (String(costMicroHeader ?? "").trim() && Number.isFinite(header)) return Math.max(0, header) / 1_000_000;
  const charged = Number(asRecord(asRecord(body)._treg).charged_micro ?? 0);
  return Number.isFinite(charged) ? Math.max(0, charged) / 1_000_000 : 0;
}

/** The timeline line for a read. */
export function linkedinProfileNote(read: { email: string | null; costUsd: number; httpStatus: number | null }): string {
  const cost = read.costUsd > 0 ? ` · $${read.costUsd.toFixed(4)}` : "";
  if (read.email) return `LinkedIn 프로필에서 본인이 적은 주소를 찾았어요${cost}`;
  if (read.httpStatus) return `LinkedIn 프로필을 읽지 못했어요 (${read.httpStatus})${cost}`;
  return `LinkedIn 프로필에 쓸 수 있는 주소가 없어요${cost}`;
}
