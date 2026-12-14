/**
 * #5 links on the sending mailbox's own domain (G, Shaun 12/14 "(나)로 진행"): a mail from a talentharper.com mailbox
 * carries links on https://jobs.talentharper.com, so the mail's From domain and its link domain are the same (Gmail read
 * the matchharper.com links in talentharper.com mails as the two domains vouching for each other). Pure: the sender,
 * the tests and next.config's host rules (config/talentLinkHost.mjs) share it.
 *
 * - The page link: /i/<mail id> on the link host, redirected (next.config) to the mail's page on matchharper.com
 *   (/jobs/invite/<mail id>, query kept), which records the visit as before.
 * - The opt-out link and the List-Unsubscribe header: /u/<mail id>/<token> on the link host, served (rewritten) by the
 *   same opt-out endpoint as before: a confirmation page on GET, the one-click opt-out on POST (RFC 8058).
 * - A matchharper.com mailbox (Resend) keeps matchharper.com links; so does every mail while links point at a local
 *   server (GTM_MAIL_LINK_ORIGIN, shared.ts gtmMailLinkOrigin), where the link host does not exist.
 */
import { GTM_HARPER_ORIGIN } from "../shared";

export const TALENT_LINK_ORIGIN = "https://jobs.talentharper.com";

/** The sending domains whose mails carry links on their own host. */
const LINK_ORIGINS: Readonly<Record<string, string>> = { "talentharper.com": TALENT_LINK_ORIGIN };

/** The link host for a mailbox's mails: its domain's own, or null (Harper's origin as before). */
export function mailLinkOriginFor(fromEmail: string | null | undefined, origin: string = GTM_HARPER_ORIGIN): string | null {
  if (origin !== GTM_HARPER_ORIGIN) return null;
  const domain = String(fromEmail ?? "").trim().toLowerCase().split("@")[1] ?? "";
  return LINK_ORIGINS[domain] ?? null;
}

/** The page link and the opt-out link of a #5 mail sent from `fromEmail`, with the opt-out's token (mailSend.server.ts). */
export function agentMailLinkUrls(args: {
  mailId: string; token: string; fromEmail: string | null | undefined; origin?: string;
}): { harperUrl: string; unsubscribeUrl: string } {
  const origin = args.origin ?? GTM_HARPER_ORIGIN;
  const own = mailLinkOriginFor(args.fromEmail, origin);
  const id = encodeURIComponent(args.mailId);
  if (own) {
    return {
      harperUrl: new URL(`/i/${id}`, own).toString(),
      unsubscribeUrl: new URL(`/u/${id}/${encodeURIComponent(args.token)}`, own).toString(),
    };
  }
  const unsubscribe = new URL("/api/email/gtm-unsubscribe", origin);
  unsubscribe.searchParams.set("m", args.mailId);
  unsubscribe.searchParams.set("t", args.token);
  return { harperUrl: new URL(`/jobs/invite/${args.mailId}`, origin).toString(), unsubscribeUrl: unsubscribe.toString() };
}
