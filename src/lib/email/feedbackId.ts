/**
 * Which kind of mail a send is, so a Gmail spam question can be answered per kind (Shaun 12/7).
 *
 * Gmail reports spam only as one daily rate per sending domain (Postmaster Tools), so a red day cannot say which mail
 * drew the reports. Two marks tell the kinds apart:
 * - the Resend tags `mail_kind` / `mail_stream` (and `mail_campaign` for a CRM broadcast), always: the Resend webhook
 *   stores the kind on resend_email_events (resendEvents.ts), and gmail_daily_by_kind() counts each kind's Gmail mail
 *   per Google day (docs/agent-guidance/mail-deliverability.md);
 * - the `Feedback-ID` header (support.google.com/mail/answer/6254652, `a:b:c:SenderId`), only on the paths
 *   EMAIL_FEEDBACK_ID_HEADER names: `resend` (Harper's mail and Ashley's Resend mailboxes), `gmail` (Ashley's Gmail API
 *   mailboxes), or `on` for both. Postmaster's Feedback Loop then gives a spam rate per value, when a value has enough
 *   mail and reports. Each path stays off until one mail shows the header arrives as ours and inside the domain's DKIM
 *   signature (scripts/email/feedbackIdCheck.ts): Resend sends through Amazon SES, which adds a Feedback-ID of its own,
 *   and Workspace signs only some headers; no document says what happens to ours.
 *   Resend, checked 2026-12-07: the mail arrived with SES's Feedback-ID only (ours was replaced), and the
 *   matchharper.com signature (s=resend) covers From, To, Subject, Message-ID, Date, MIME-Version and Content-Type, not
 *   Feedback-ID. So `resend` stays off: Google gives no per-kind value for Resend mail. Gmail API: not checked yet.
 *
 * The header is `[campaign:]kind:stream:harper`. Gmail aggregates each field apart, from the right: `harper` (all our
 * mail), the stream (career, reply, crm, gtm, …), the kind (career-periodic, gtm-followup, …) and, for a broadcast,
 * the campaign. Values are lower-case ASCII and dashes, never per message or per person (Google's rule), and each
 * value names one field only (a kind starts with its stream, a campaign with `crm-`).
 */

/** Our SenderId: Google asks for one 5–15 character value kept the same on all our mail. */
export const FEEDBACK_SENDER_ID = "harper";

export const MAIL_KINDS = {
  // Harper's career agent mail, by the run's contact scope (background/delivery.ts).
  "career-periodic": { stream: "career", label: "정기 실행" },
  "career-recommend": { stream: "career", label: "공고 추천" },
  "career-checkin": { stream: "career", label: "체크인" },
  "career-matching": { stream: "career", label: "매칭 후속" },
  "career-delegated": { stream: "career", label: "맡긴 일 결과" },
  "career-unseen": { stream: "career", label: "못 본 답변" },
  "career-other": { stream: "career", label: "그 밖의 에이전트 메일" },
  // Answers to a person's own mail.
  "reply-auto": { stream: "reply", label: "메일 답장" },
  "reply-company-request": { stream: "reply", label: "회사 요청 스레드 답장" },
  // /network: Harper's answers to a company's request or reply (network/outreach/turn.server.ts).
  "reply-network": { stream: "reply", label: "/network 답장" },
  // AI headhunter (headhunter/): Harper's mail on the thread of a company that asked for a search.
  "reply-headhunter": { stream: "reply", label: "헤드헌터 회사 스레드" },
  // The contact queue's notices (runtime/contact.ts) and other service mail.
  "service-onboarding": { stream: "service", label: "온보딩" },
  "service-company-request": { stream: "service", label: "회사 요청 전달" },
  "service-notice": { stream: "service", label: "연결·일정 안내" },
  "service-other": { stream: "service", label: "그 밖의 서비스 메일" },
  // AI headhunter: the email that introduces a candidate and a company to each other.
  "service-headhunter-intro": { stream: "service", label: "헤드헌터 소개 메일" },
  // Ops-written mail to many people.
  "crm-broadcast": { stream: "crm", label: "단체 메일" },
  // GTM agent (Ashley).
  "gtm-first": { stream: "gtm", label: "GTM 첫 메일" },
  "gtm-followup": { stream: "gtm", label: "GTM 후속 메일" },
  "gtm-company": { stream: "gtm", label: "GTM 회사 메일" },
  "gtm-reply": { stream: "gtm", label: "GTM 답장" },
  "gtm-other": { stream: "gtm", label: "그 밖의 GTM 메일" },
  // /network: Harper's first mail to the author of a LinkedIn post that looks for a person.
  "gtm-network": { stream: "gtm", label: "/network 첫 메일" },
  // AI headhunter: Harper's mail to a candidate, and to a company the Harper team pointed it at.
  "gtm-headhunter": { stream: "gtm", label: "헤드헌터 후보 메일" },
  "gtm-headhunter-company": { stream: "gtm", label: "헤드헌터 회사 첫 연락" },
  // Sign-in and address codes.
  "auth-code": { stream: "auth", label: "인증 코드" },
  // AI headhunter: the link that confirms a company's address before its request opens a search.
  "auth-headhunter-intake": { stream: "auth", label: "헤드헌터 요청 확인" },
  // AI headhunter: the link that opens a shared document on another device of the person it was sent to.
  "auth-headhunter-doc": { stream: "auth", label: "헤드헌터 문서 열기" },
} as const;

export type MailKind = keyof typeof MAIL_KINDS;
export type MailStream = (typeof MAIL_KINDS)[MailKind]["stream"];

const VALUE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isMailKind(value: unknown): value is MailKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(MAIL_KINDS, value);
}

export function mailStreamOf(kind: MailKind): MailStream {
  return MAIL_KINDS[kind].stream;
}

/** The two ways mail leaves: Resend (sendResendEmail) and Ashley's Gmail API mailboxes (gtmPlays/agent). */
export type FeedbackIdPath = "resend" | "gmail";

type Env = Record<string, string | undefined>;

/**
 * Whether mail on this path carries the Feedback-ID header: EMAIL_FEEDBACK_ID_HEADER is `on` (both paths) or names the
 * path (`resend`, `gmail`, or both with a comma). Off by default: see the file comment.
 */
export function feedbackIdHeaderOn(path: FeedbackIdPath, env: Env = process.env): boolean {
  const values = String(env.EMAIL_FEEDBACK_ID_HEADER ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  return values.includes("on") || values.includes(path);
}

/** Whether any path carries the header (the Postmaster sync then reads our values' spam rates). */
export function feedbackIdHeaderOnAnyPath(env: Env = process.env): boolean {
  return feedbackIdHeaderOn("resend", env) || feedbackIdHeaderOn("gmail", env);
}

/**
 * A CRM broadcast's campaign value (`crm-` and the broadcast id's first 12 letters and digits), or null when there is
 * no usable id. Campaign values stay per broadcast, never per recipient.
 */
export function crmCampaign(broadcastId: unknown): string | null {
  const compact = String(broadcastId ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  return compact ? `crm-${compact}` : null;
}

function campaignValue(campaign: string | null | undefined): string | null {
  const value = String(campaign ?? "").trim().toLowerCase();
  return VALUE.test(value) && !isMailKind(value) ? value : null;
}

/** The `Feedback-ID` header value: `[campaign:]kind:stream:harper`. */
export function feedbackIdValue(kind: MailKind, campaign?: string | null): string {
  const fields = [campaignValue(campaign), kind, mailStreamOf(kind), FEEDBACK_SENDER_ID].filter(Boolean);
  return fields.join(":");
}

/** `{ "Feedback-ID": … }` while the header is on for the path, else none. */
export function feedbackIdHeaders(
  kind: MailKind,
  opts: { path: FeedbackIdPath; campaign?: string | null; env?: Env },
): Record<string, string> {
  return feedbackIdHeaderOn(opts.path, opts.env ?? process.env) ? { "Feedback-ID": feedbackIdValue(kind, opts.campaign) } : {};
}

/** The header for a raw MIME message Ashley's Gmail API mailbox sends (agent/send.server.ts and the like). */
export function gmailFeedbackIdHeaders(kind: MailKind): Record<string, string> {
  return feedbackIdHeaders(kind, { path: "gmail" });
}

/** The Resend tags for the same kind (letters, digits, `_` and `-` only, Resend's rule). */
export function mailKindTags(kind: MailKind, campaign?: string | null): Array<{ name: string; value: string }> {
  const value = campaignValue(campaign);
  return [
    { name: "mail_kind", value: kind },
    { name: "mail_stream", value: mailStreamOf(kind) },
    ...(value ? [{ name: "mail_campaign", value }] : []),
  ];
}

/** The kind of a mail no caller named, from its sender: Ashley's mailboxes, the code sender, else Harper's service. */
export function fallbackMailKind(from: string | null | undefined): MailKind {
  const address = String(from ?? "").toLowerCase();
  const email = address.match(/<([^>]+)>/)?.[1] ?? address;
  const local = email.trim().split("@")[0] ?? "";
  if (local === "ashley") return "gtm-other";
  if (local === "noreply") return "auth-code";
  return "service-other";
}

/**
 * A career agent mail's kind from its run's contact scope (`trigger_payload.contactScope`). `periodicRun` is
 * isCareerPeriodicRun(run): as in background/delivery.ts, it makes a periodic run of an older scope (runs created
 * before 11/25 carry external_recommendations, a requeued one career_check_in) count as periodic.
 */
export function careerMailKind(contactScope: unknown, periodicRun = false): MailKind {
  if (contactScope === "career_periodic") return "career-periodic";
  if ((contactScope === "external_recommendations" || contactScope === "career_check_in") && periodicRun) return "career-periodic";
  if (contactScope === "external_recommendations") return "career-recommend";
  if (contactScope === "career_check_in") return "career-checkin";
  if (contactScope === "matching") return "career-matching";
  if (contactScope === "delegated_work") return "career-delegated";
  return "career-other";
}

/** A contact-queue mail's kind from its `mailType` (runtime/contact.ts). */
export function contactMailKind(mailType: unknown): MailKind {
  if (mailType === "crm_broadcast") return "crm-broadcast";
  if (mailType === "onboarding") return "service-onboarding";
  if (mailType === "company_talent_request") return "service-company-request";
  return "service-notice";
}

export type MailMarks = { headers: Record<string, string>; tags: Array<{ name: string; value: string }> };

type MarkArgs = {
  mailKind?: MailKind | null;
  mailCampaign?: string | null;
  from: string | null | undefined;
  idempotencyKey?: string | null;
  headers?: Record<string, string> | null;
  env?: Env;
};

/** The kind a send is marked with, or null when it carries no marks (see mailMarks). */
function markedKind(args: MarkArgs): MailKind | null {
  if (isMailKind(args.mailKind)) return args.mailKind;
  return args.idempotencyKey ? null : fallbackMailKind(args.from);
}

function callerSetFeedbackId(headers: Record<string, string> | null | undefined): boolean {
  return Object.keys(headers ?? {}).some((name) => name.toLowerCase() === "feedback-id");
}

/**
 * The header and tags a send carries. An explicit kind always marks the mail. Without one, only a send with no
 * idempotency key is marked (by sender): a retried send must repeat its first request exactly, and a request stored
 * before this change carried no marks. The header goes only while it is on for Resend and the caller set none.
 */
export function mailMarks(args: MarkArgs): MailMarks | null {
  const kind = markedKind(args);
  if (!kind) return null;
  return {
    headers: callerSetFeedbackId(args.headers) ? {} : feedbackIdHeaders(kind, { path: "resend", campaign: args.mailCampaign, env: args.env }),
    tags: mailKindTags(kind, args.mailCampaign),
  };
}

/**
 * The marks a send carries (first), then every other set an earlier request under the same idempotency key may have
 * carried: the same tags with or without the header (the Resend switch changed in between), then none (sent
 * before the marks existed). Resend refuses a key it saw with a different body (409 invalid_idempotent_request) and
 * replays the first answer for the same body, so send.ts retries a refused key with these and sends nothing new.
 */
export function mailMarkVariants(args: MarkArgs): Array<MailMarks | null> {
  const marks = mailMarks(args);
  if (!marks || !args.idempotencyKey) return [marks];
  const kind = markedKind(args) as MailKind;
  const tags = marks.tags;
  const withHeader: MailMarks = {
    headers: callerSetFeedbackId(args.headers) ? {} : { "Feedback-ID": feedbackIdValue(kind, args.mailCampaign) },
    tags,
  };
  const withoutHeader: MailMarks = { headers: {}, tags };
  const same = (a: MailMarks, b: MailMarks) => JSON.stringify(a.headers) === JSON.stringify(b.headers);
  const other = same(marks, withHeader) ? withoutHeader : withHeader;
  return same(marks, other) ? [marks, null] : [marks, other, null];
}
