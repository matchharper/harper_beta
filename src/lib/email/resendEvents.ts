import { normalizeAddressList, normalizeEmailAddress } from "./parse";

/**
 * Every Resend mail's sent · bounced · complained, one row per mail and kind (public.resend_email_events), so /ops
 * 메일 현황 counts bounces and spam reports over all mail the Resend account sends, the way Resend's own limits do
 * (account-wide bounce under 4%, spam reports under 0.08%). Written by the Resend webhook (every product: harper_beta,
 * harper_worker, GTM mailboxes, CRM broadcasts) and, for the 30 days Resend keeps, by a backfill from Resend's email
 * list. The recipient's address is not kept, only its domain. Pure here; the write is resendEvents.server.ts.
 */

export type ResendEmailEventType = "sent" | "bounced" | "complained";

export type ResendEmailEventRow = {
  email_id: string;
  type: ResendEmailEventType;
  /** The sender's address, lower case, no display name. */
  from_email: string | null;
  /** The first recipient's domain, lower case (gmail.com, outlook.com, …). */
  to_domain: string | null;
  occurred_at: string;
  /** A bounce's kind and reason, short. */
  detail: string | null;
  source: "webhook" | "backfill";
  /**
   * The `mail_kind` tag the send carried (feedbackId.ts), or null: sent without one (before 12/7, or a keyed send with
   * no kind) or not in the event. scripts/email/backfill-resend-mail-kind.sql fills the null rows from the send logs.
   */
  mail_kind: string | null;
};

const EVENT_TYPES: Record<string, ResendEmailEventType> = {
  "email.sent": "sent",
  "email.bounced": "bounced",
  "email.complained": "complained",
};

/** Resend's email list names an email's newest event; these two mean it bounced or was reported. */
const LAST_EVENT_TYPES: Record<string, ResendEmailEventType> = { bounced: "bounced", complained: "complained" };

const DETAIL_MAX = 300;

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Whether the webhook keeps this event type in resend_email_events. */
export function isRecordedResendEventType(value: unknown): boolean {
  return typeof value === "string" && value in EVENT_TYPES;
}

/** The domain of the first recipient, or null. */
export function recipientDomain(to: unknown): string | null {
  for (const item of normalizeAddressList(to)) {
    const email = normalizeEmailAddress(item);
    const domain = email?.split("@")[1]?.trim();
    if (domain) return domain;
  }
  return null;
}

function isoOrNull(...values: unknown[]): string | null {
  for (const value of values) {
    const at = Date.parse(text(value));
    if (Number.isFinite(at)) return new Date(at).toISOString();
  }
  return null;
}

/** The `mail_kind` tag from an event's tags (an object, or Resend's `[{ name, value }]` list), or null. */
export function mailKindTag(tags: unknown): string | null {
  const value = Array.isArray(tags)
    ? (tags.map(asObject).find((tag) => text(tag.name) === "mail_kind")?.value)
    : asObject(tags).mail_kind;
  const kind = text(value).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(kind) ? kind : null;
}

function bounceDetail(bounce: unknown): string | null {
  const b = asObject(bounce);
  const parts = [text(b.type), text(b.subType), text(b.message)].filter(Boolean);
  return parts.length ? parts.join(" · ").slice(0, DETAIL_MAX) : null;
}

/** The row a Resend webhook event (`{ type, created_at, data }`) records, or null when it is not one we keep. */
export function resendWebhookEventRow(event: unknown, now: Date = new Date()): ResendEmailEventRow | null {
  const payload = asObject(event);
  const type = EVENT_TYPES[text(payload.type)];
  if (!type) return null;
  const data = asObject(payload.data);
  const emailId = text(data.email_id);
  if (!emailId) return null;
  return {
    email_id: emailId,
    type,
    from_email: normalizeEmailAddress(text(data.from)) ?? null,
    to_domain: recipientDomain(data.to),
    occurred_at: isoOrNull(data.created_at, payload.created_at) ?? now.toISOString(),
    detail: type === "bounced" ? bounceDetail(data.bounce) : null,
    source: "webhook",
    mail_kind: mailKindTag(data.tags),
  };
}

/**
 * The rows one email of Resend's email list (GET /emails) gives the backfill: its sent row, and a bounced or
 * complained row when that is its newest event (the list keeps only the newest; that is how a bounce or a spam report
 * shows). Its own time stands for both, as the screen counts them on the day the mail went out.
 */
export function resendListedEmailRows(email: unknown): ResendEmailEventRow[] {
  const item = asObject(email);
  const emailId = text(item.id);
  const occurredAt = isoOrNull(item.created_at);
  if (!emailId || !occurredAt) return [];
  const base = {
    email_id: emailId,
    from_email: normalizeEmailAddress(text(item.from)) ?? null,
    to_domain: recipientDomain(item.to),
    occurred_at: occurredAt,
    detail: null,
    source: "backfill" as const,
    mail_kind: mailKindTag(item.tags),
  };
  const rows: ResendEmailEventRow[] = [{ ...base, type: "sent" }];
  const last = LAST_EVENT_TYPES[text(item.last_event)];
  if (last) rows.push({ ...base, type: last });
  return rows;
}
