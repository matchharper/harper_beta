// Email out, through Resend, the way Harper's other mail goes: from hello@, with the reply
// address of this thread (hh+<token>@ the reply domain, which the web app routes back to the
// desk), the kind tags the deliverability reports count by, and the ids that keep a mail
// program's thread together. The message id is the idempotency key, so a retried send is
// one email.
import { mailMarks, type MailKind } from "../../../src/lib/email/feedbackId.js";
import { resendApiUrl } from "../../../src/lib/email/transport.js";

export const HARPER_FROM = "Harper <hello@matchharper.com>";
export const REPLY_PREFIX = "hh+";
const UNSUBSCRIBE_SUBJECT = "unsubscribe";

// Addresses that never receive mail (test fixtures); the same list as the web app's.
const RESERVED_TLDS = ["test", "invalid", "example", "localhost"];
export const undeliverable = (email: string) => RESERVED_TLDS.includes(email.trim().toLowerCase().split("@")[1]?.split(".").pop() ?? "");

export function replyDomain() {
  return process.env.EMAIL_REPLY_DOMAIN?.trim() || "reply.matchharper.com";
}
export function replyAddress(token: string) {
  return `${REPLY_PREFIX}${token}@${replyDomain()}`;
}
export function unsubscribeUrl(token: string) {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://matchharper.com";
  const url = new URL("/api/email/headhunter-unsubscribe", site);
  url.searchParams.set("t", token);
  return url.toString();
}

const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const URL_IN_TEXT = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;

// Plain text as a plain-looking email: paragraphs, line breaks and links, nothing else.
export function mailHtml(text: string) {
  const linkify = (part: string) => {
    let out = "";
    let last = 0;
    for (const m of part.matchAll(URL_IN_TEXT)) {
      const url = m[0].replace(/[.,;:!?)\]'"]+$/, "");
      out += `${escapeHtml(part.slice(last, m.index))}<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
      last = (m.index ?? 0) + url.length;
    }
    return out + escapeHtml(part.slice(last));
  };
  return text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${linkify(p).replace(/\n/g, "<br>")}</p>`).join("");
}

export type OutMail = {
  id: string; // the message row id
  to: string[];
  subject: string;
  text: string;
  replyToken: string;
  kind: MailKind;
  inReplyTo?: string;
  references?: string[];
  unsubscribe?: boolean; // mail the recipient did not ask for carries the mail program's unsubscribe button
  // An introduction: replying reaches the other side as well as Harper.
  replyAlso?: string[];
  // A talk whose time is set with this mail: it carries a calendar entry every recipient can accept.
  meeting?: { at: string; minutes: number; link: string };
};

const icsTime = (at: Date) => at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([;,])/g, "\\$1");
// One content line, folded at 75 octets as calendars expect.
function folded(line: string) {
  const parts: string[] = [];
  let part = "";
  for (const char of line) {
    if (Buffer.byteLength(part + char, "utf8") > (parts.length ? 74 : 75)) {
      parts.push(part);
      part = "";
    }
    part += char;
  }
  return [...parts, part].join("\r\n ");
}

// The calendar file of a talk set with an introduction: one event with every recipient as an attendee, as the invitation
// between two members is (src/lib/connections/meetings.ts). Harper's account may open Meet rooms and may not write to a
// calendar, so the entry travels with the mail.
export function meetingInvite(mail: Pick<OutMail, "id" | "to" | "subject"> & { meeting: NonNullable<OutMail["meeting"]> }, now: Date): string {
  const start = new Date(mail.meeting.at);
  return [
    "BEGIN:VCALENDAR", "PRODID:-//Harper//Headhunter//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:headhunter-${mail.id}@matchharper.com`,
    "SEQUENCE:0",
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(start)}`,
    `DTEND:${icsTime(new Date(start.getTime() + mail.meeting.minutes * 60_000))}`,
    `SUMMARY:${icsText(mail.subject)}`,
    `DESCRIPTION:${icsText(`Google Meet: ${mail.meeting.link}`)}`,
    `LOCATION:${icsText(mail.meeting.link)}`,
    "ORGANIZER;CN=Harper:mailto:hello@matchharper.com",
    ...mail.to.map((email) => `ATTENDEE;CN=${icsText(email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${email}`),
    "STATUS:CONFIRMED",
    "END:VEVENT", "END:VCALENDAR",
  ].map(folded).join("\r\n") + "\r\n";
}

export async function sendMail(mail: OutMail): Promise<{ providerId: string; rfcMessageId?: string }> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const blocked = mail.to.filter(undeliverable);
  if (blocked.length && process.env.HARPER_LOCAL_E2E !== "1") throw new Error(`${blocked.join(", ")} is a reserved test address`);
  const replyTo = replyAddress(mail.replyToken);
  const headers: Record<string, string> = {};
  if (mail.inReplyTo) headers["In-Reply-To"] = mail.inReplyTo;
  if (mail.references?.length) headers.References = mail.references.join(" ");
  if (mail.unsubscribe) {
    headers["List-Unsubscribe"] = `<${unsubscribeUrl(mail.replyToken)}>, <mailto:${replyTo}?subject=${UNSUBSCRIBE_SUBJECT}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  const marks = mailMarks({ mailKind: mail.kind, from: HARPER_FROM, idempotencyKey: `headhunter-mail:${mail.id}`, headers });
  const allHeaders = { ...(marks?.headers ?? {}), ...headers };
  const body = {
    from: HARPER_FROM,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mailHtml(mail.text),
    reply_to: mail.replyAlso?.length ? [...mail.replyAlso, replyTo] : replyTo,
    ...(Object.keys(allHeaders).length ? { headers: allHeaders } : {}),
    ...(marks?.tags.length ? { tags: marks.tags } : {}),
    ...(mail.meeting
      ? { attachments: [{ filename: "invite.ics", content: Buffer.from(meetingInvite({ ...mail, meeting: mail.meeting }, new Date()), "utf8").toString("base64"), content_type: "text/calendar; charset=utf-8; method=REQUEST" }] }
      : {}),
  };
  const response = await fetch(resendApiUrl("/emails"), {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `headhunter-mail:${mail.id}`, "User-Agent": "harper-headhunter/0.1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await response.json().catch(() => ({}))) as { id?: string; message_id?: string };
  if (!response.ok || !data.id) throw new Error(`Resend answered ${response.status}: ${JSON.stringify(data).slice(0, 300)}`);
  // The Message-ID ties later mail to this one; the mail has gone out even if it cannot be read.
  let rfc = data.message_id?.trim();
  if (!rfc) {
    rfc = await fetch(resendApiUrl(`/emails/${data.id}`), { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) })
      .then((r) => r.json() as Promise<{ message_id?: string }>)
      .then((e) => e.message_id?.trim())
      .catch(() => undefined);
  }
  return { providerId: data.id, rfcMessageId: rfc };
}
