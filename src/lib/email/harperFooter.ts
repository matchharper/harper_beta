import { renderEmailBodyHtml } from "@/lib/email/bodyFormat";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";

/** The recipient's email language (emailLocale in email/runtime/store.ts). */
export type HarperEmailLocale = "ko" | "en";

/** Every footer opens with a way back to Harper, above the divider, styled like a body link. */
const HARPER_CAREER_URL = new URL("/career", getConfiguredPublicSiteUrl()).href;
const HARPER_LINK_LABEL: Record<HarperEmailLocale, string> = { ko: "Harper로 이동", en: "Go to Harper" };

const HARPER_EMAIL_FOOTER_NOTICE = `If you have any issues, feedback or want to talk to a human email chris@matchharper.com. Keep in mind that Harper is still learning, can make mistakes, and "hallucinate".

If you would like to change how often Harper emails you or stop receiving emails from him entirely, just let him know via email.`;

/** Where the footer can also offer the recipient's own one-click unsubscribe (career agent emails). */
export type HarperEmailFooterOptions = { unsubscribeUrl?: string };

const escapeAttribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The plain-text part has no links, so the label carries its address; mail apps that render HTML show the linked label.
 * The recipient's unsubscribe link follows the "let him know" line, when there is one.
 */
export function harperEmailFooterText(locale: HarperEmailLocale, options: HarperEmailFooterOptions = {}) {
  const text = `${HARPER_LINK_LABEL[locale]}: ${HARPER_CAREER_URL}

${HARPER_EMAIL_FOOTER_NOTICE}`;
  return options.unsubscribeUrl ? `${text}\nOr unsubscribe: ${options.unsubscribeUrl}` : text;
}

const HARPER_EMAIL_FOOTER_MARKER =
  "If you have any issues, feedback or want to talk to a human email";

export function buildHarperEmailFooterHtml(locale: HarperEmailLocale, options: HarperEmailFooterOptions = {}) {
  const stopLine = options.unsubscribeUrl
    ? `<p>If you would like to change how often Harper emails you or stop receiving emails from him entirely, just let him know via email, or <a href="${escapeAttribute(options.unsubscribeUrl)}" style="color:#6b7280;">unsubscribe</a>.</p>`
    : "<p>If you would like to change how often Harper emails you or stop receiving emails from him entirely, just let him know via email.</p>";
  return [
    `<p style="margin:16px 0 0 0;"><a href="${HARPER_CAREER_URL}" style="color:#2563eb;text-decoration:underline;">${HARPER_LINK_LABEL[locale]}</a></p>`,
    '<div class="harper-email-footer" style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.6;color:#6b7280;">',
    '<p>If you have any issues, feedback or want to talk to a human email <a href="mailto:chris@matchharper.com" style="color:#6b7280;">chris@matchharper.com</a>. Keep in mind that Harper is still learning, can make mistakes, and &quot;hallucinate&quot;.</p>',
    stopLine,
    "</div>",
  ].join("");
}

export function appendHarperEmailFooterText(content: string, locale: HarperEmailLocale) {
  const trimmed = content.trim();
  if (!trimmed) return harperEmailFooterText(locale);
  if (trimmed.includes(HARPER_EMAIL_FOOTER_MARKER)) return trimmed;
  return `${trimmed}\n\n\n${harperEmailFooterText(locale)}`;
}

export function renderEmailBodyHtmlWithHarperFooter(content: string, locale: HarperEmailLocale) {
  const trimmed = content.trim();
  if (trimmed.includes(HARPER_EMAIL_FOOTER_MARKER)) {
    return renderEmailBodyHtml(trimmed);
  }

  const bodyHtml = trimmed ? renderEmailBodyHtml(trimmed) : "";
  return `${bodyHtml}${buildHarperEmailFooterHtml(locale)}`;
}
