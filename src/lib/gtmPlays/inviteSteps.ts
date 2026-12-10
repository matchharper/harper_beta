/**
 * A candidate mail's page (/jobs/invite/<mail id>) and the sign-in after it, step by step (12/9): what the page and the
 * sign-in report for the mail (logs 'gtm_invite_step', /api/gtm/invite-step), so where people stop between the mail's
 * button and an account can be read per mail. Pure: the page, the sign-in pages and the route share it.
 */
import { signupNextQuery, signupRoleRef, type SignupNext } from "./agent/signupMove";

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const INVITE_STEP_LOG = "gtm_invite_step";

/**
 * list_cta: the list's one button ("가입하고 공고 보기" since 12/10); detail_open: one posting opened from the list;
 * detail_cta: its "지원하기" ("이 공고 Harper에 맡기기" until 12/10); original_click: a posting's original link; cta: the one-posting page's button; login_reached: the
 * sign-in page reached from the mail; google_start / google_fail: Google sign-in started from it, or it came back
 * without an account.
 */
export const INVITE_STEPS = [
  "list_cta", "detail_open", "detail_cta", "original_click", "cta", "login_reached", "google_start", "google_fail",
] as const;
export type InviteStep = (typeof INVITE_STEPS)[number];

export function isInviteStep(value: unknown): value is InviteStep {
  return typeof value === "string" && (INVITE_STEPS as readonly string[]).includes(value);
}

/** A posting's own link only when it is a web address (http or https), else null. */
export function webLink(url: string | null | undefined): string | null {
  const text = String(url ?? "").trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** The posting number asked for on the page (?item=<n>, 1 = the first), or null. */
export function inviteItemOf(value: unknown): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== "string" || !/^\d{1,2}$/.test(text.trim())) return null;
  const item = Number(text.trim());
  return item >= 1 ? item : null;
}

/**
 * The next step a posting's "지원하기" (its page opened from a mail's list) carries on to sign-up (agent/signupMove.ts),
 * so Harper asks them to approve applying to that posting: an outside posting is one Harper applies to for them
 * (apply_on_behalf, named by its link, as Ashley's links do); a customer's own Role has no outside link, so it is named
 * by its id (connect_request, role:<id>; 12/10). Without either, the link's own step (if any) stays.
 */
export function detailSignupQuery(
  posting: { kind: "customer" | "external"; url: string | null; roleId?: string | null }, linkNext: SignupNext,
): string {
  const url = webLink(posting.url);
  if (posting.kind === "external" && url) {
    return signupNextQuery({ step: "apply_on_behalf", posting: posting.url, question: null });
  }
  if (posting.kind === "customer" && posting.roleId && UUID_TEXT.test(posting.roleId)) {
    return signupNextQuery({ step: "connect_request", posting: signupRoleRef(posting.roleId), question: null });
  }
  return signupNextQuery(linkNext);
}
