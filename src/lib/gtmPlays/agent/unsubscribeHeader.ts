/**
 * The List-Unsubscribe headers an Ashley cold mail carries (Shaun 12/15). Seed checks 12/15: the plain mail with the
 * full headers (`<https>, <mailto>` + List-Unsubscribe-Post one-click) landed 5–6 of 6 personal-Gmail seeds in
 * Promotions on every mailbox; the same mail without them, 6 of 6 in the inbox. So the form is one switch, read by every
 * agent cold send (agent/send.server.ts first mails, follow-ups, other first-mail forms and job-page request mails;
 * agent/companyMail.server.ts company mails) and by the seed checks' "control" arm (agent/seedChecks.ts), so control
 * always tests the real mail. The body opt-out line and its link stay whatever the form. Ashley's replies keep their
 * own headers (agent/ashleyMail.ts listUnsubscribeHeaders).
 * - full: the web link and the mailto, plus one-click (RFC 8058) — the form before 12/15.
 * - none: no List-Unsubscribe headers.
 * - mailto_only: List-Unsubscribe with the mailto only, no one-click.
 * - web_only: List-Unsubscribe with the web link only, no one-click.
 */
export type UnsubscribeHeaderForm = "full" | "none" | "mailto_only" | "web_only";

/** The real mail's form. Flip this one line to the form the 12/15–12/16 seed checks pick. */
export const REAL_MAIL_UNSUBSCRIBE_HEADER: UnsubscribeHeaderForm = "none";

/**
 * When the real mail (and so the seed checks' control arm) last changed form: "none" went live 12/15 18:00 KST. A
 * control check from before tested another mail, so 조기 감속 (agent/coldPlan.ts seedSlowdownStep) does not count it.
 * Move it with the form.
 */
export const REAL_MAIL_FORM_SINCE = "2026-12-15T09:00:00.000Z";

/** The headers of a form, for a mail with this opt-out page and From address. */
export function unsubscribeHeaders(form: UnsubscribeHeaderForm, unsubscribeUrl: string, fromEmail: string): Record<string, string> {
  const mailto = `<mailto:${fromEmail}?subject=unsubscribe>`;
  if (form === "none") return {};
  if (form === "mailto_only") return { "List-Unsubscribe": mailto };
  if (form === "web_only") return { "List-Unsubscribe": `<${unsubscribeUrl}>` };
  return { "List-Unsubscribe": `<${unsubscribeUrl}>, ${mailto}`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

/** The headers an Ashley cold mail goes out with now (REAL_MAIL_UNSUBSCRIBE_HEADER). */
export function realMailUnsubscribeHeaders(unsubscribeUrl: string, fromEmail: string, form: UnsubscribeHeaderForm = REAL_MAIL_UNSUBSCRIBE_HEADER): Record<string, string> {
  return unsubscribeHeaders(form, unsubscribeUrl, fromEmail);
}
