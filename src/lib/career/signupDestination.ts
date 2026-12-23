/**
 * Where someone who has an account but hasn't finished signing up goes (12/10: the 5-step form at /career/onboarding
 * is gone; Shaun). One rule for /career and for old links to /career/onboarding:
 *
 * - From /jobs (a posting in the address, a /jobs source, or a first signup from /jobs): back to the posting's card,
 *   where /jobs signs up (the posting page sends a posting without a card on to /career/join). Without a known posting,
 *   /career/join with the /jobs source.
 * - Everyone else: /career/join, carrying what the address says they came for (a Harper mail, an invite, a reply choice
 *   from a Harper email, a call, an email onboarding link), which join passes on to /career.
 *
 * join reopens where they stopped (past the name, at 자료).
 */
import { OFFICIAL_JOBS_LANDING_SOURCE } from "@/lib/officialJobs/landingLogs";

/** What join carries on (join.tsx JOIN_KEPT_QUERY), taken from the address as given. */
export const SIGNUP_KEPT_QUERY = [
  "gtm", "invite", "source", "lid", "ab", "next", "posting", "question", "utm_source", "utm_medium", "utm_campaign",
  "job", "job_company", "job_slug", "job_role_id", "start", "emailReply", "emailReplySig", "email_onboarding", "mail",
  // The room (/career/rooms/<room>) an invite link opened, which is where they go once signed up.
  "room",
] as const;

/** What the posting page keeps for its card (attribution only: the card knows its posting). */
const CARD_KEPT_QUERY = ["lid", "ab", "utm_source", "utm_medium", "utm_campaign"] as const;

export type SignupDestination = { pathname: string; query: Record<string, string> };

const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() || "";

/**
 * Where a /jobs sign-up finishes: its posting's card, full page (?onescreen=1), with the visit's attribution. The
 * posting page forwards to /career/join with the posting when the posting has come down or shows no card. Harper's
 * signup email to someone who left the card links here too (signupMails.server.ts).
 */
export function postingCardDestination(slug: string, attribution: Record<string, string> = {}): SignupDestination {
  return { pathname: `/jobs/${encodeURIComponent(slug)}`, query: { onescreen: "1", ...attribution } };
}

export function signupDestination(args: {
  query: Record<string, string | string[] | undefined>;
  /** From the status API: their first signup came from /jobs, and the posting when its page was the landing. */
  signedUpFromJobs?: boolean;
  signupJobSlug?: string | null;
}): SignupDestination {
  const kept: Record<string, string> = {};
  for (const key of SIGNUP_KEPT_QUERY) {
    const value = single(args.query[key]);
    if (value) kept[key] = value;
  }
  const fromJobs = Boolean(
    args.signedUpFromJobs || kept.source === OFFICIAL_JOBS_LANDING_SOURCE || kept.job || kept.job_company ||
      kept.job_slug || kept.job_role_id
  );
  // A link that came to do something (a Harper mail, a reply choice or a call from a Harper email, an email
  // onboarding link, an invite) goes to join, which carries it on to /career, even for someone who once came from
  // /jobs: the posting card would drop it.
  const carriesAction = Boolean(
    kept.gtm || kept.emailReply || kept.emailReplySig || kept.start || kept.email_onboarding || kept.mail || kept.invite || kept.room
  );
  if (fromJobs && !carriesAction) {
    const slug = kept.job_slug || args.signupJobSlug?.trim() || "";
    if (slug) {
      const attribution: Record<string, string> = {};
      for (const key of CARD_KEPT_QUERY) if (kept[key]) attribution[key] = kept[key];
      return postingCardDestination(slug, attribution);
    }
    return { pathname: "/career/join", query: { ...kept, source: OFFICIAL_JOBS_LANDING_SOURCE } };
  }
  return { pathname: "/career/join", query: kept };
}
