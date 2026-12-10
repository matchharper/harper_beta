/**
 * Onboarding for someone who came from a #4 후보 메일: the LinkedIn profile we mailed them from (an external search
 * result or a scraped profile) fills 프로필 연결, so they only confirm it. Pure rules, shared by the server and
 * tests: which URLs count, and who may see the value.
 */
import { gtmMailWentOut } from "./shared";

/**
 * A LinkedIn member profile (linkedin.com/in/<id>, any country subdomain) as "https://www.linkedin.com/in/<id>";
 * null for anything else (company pages, search, other sites, broken values).
 */
export function linkedinProfileUrl(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!/^https?:$/.test(url.protocol) || !(host === "linkedin.com" || /^[a-z]{2,3}\.linkedin\.com$/.test(host))) return null;
  const [first, id] = url.pathname.split("/").filter(Boolean);
  if (first?.toLowerCase() !== "in" || !id || !/^[\p{L}\p{N}_%.-]{2,100}$/u.test(id)) return null;
  return `https://www.linkedin.com/in/${id}`;
}

/** The first LinkedIn member profile written in a text (a mail: "my profile: linkedin.com/in/jane-doe"), or null. */
export function linkedinLinkIn(text: string | null | undefined): string | null {
  for (const match of String(text ?? "").matchAll(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[^\s<>()"'“”,;]+/gi)) {
    const url = linkedinProfileUrl(match[0].replace(/[.,!?)\]]+$/, ""));
    if (url) return url;
  }
  return null;
}

export type GtmInvitePrefillMail = {
  audience: string;
  status: string;
  /** Known once the provider accepted the mail ("sending" with an id counts as sent: shared.ts gtmMailWentOut). */
  provider_message_id?: string | null;
  created_at: string;
  claimed_talent_id: string | null;
};

/**
 * Whether a signed-in viewer may get the mail's prefill: a sent candidate mail still within its link's
 * validity, not yet claimed by someone else (unclaimed, or claimed by this same viewer). Never for signed-out
 * requests.
 */
export function canSeeGtmInvitePrefill(args: {
  viewerId: string | null | undefined; mail: GtmInvitePrefillMail | null; now: number; validMs: number;
}) {
  const { viewerId, mail } = args;
  if (!viewerId || !mail) return false;
  if (mail.audience !== "candidate" || !gtmMailWentOut(mail)) return false;
  const sentAt = Date.parse(mail.created_at);
  if (!Number.isFinite(sentAt) || args.now - sentAt > args.validMs) return false;
  return mail.claimed_talent_id === null || mail.claimed_talent_id === viewerId;
}

/**
 * The name to start /career/join's 이름 step with, from the name Ashley's record has for them (a LinkedIn or
 * applicant name), or null when it is not a name: an @handle, nothing left. Credentials after a comma ("Jane Doe,
 * PhD") and symbols are left out. A Korean name in brackets ("Minji (김민지) Kim") is used for a Korean screen; on
 * other screens the bracket is left out. They can still change it on the screen.
 */
export function joinNameFromMail(value: string | null | undefined, language: "ko" | "en"): string | null {
  const text = String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!text || text.startsWith("@")) return null;
  const bracket = text.match(/[(（]\s*([가-힣]{2,5})\s*[)）]/);
  if (language === "ko" && bracket) return bracket[1];
  const name = text
    .replace(/[(（][^)）]*[)）]/g, " ")
    .split(",")[0]
    .replace(/[^\p{L}\p{M}\s.'’-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name && name.length <= 60 ? name : null;
}
