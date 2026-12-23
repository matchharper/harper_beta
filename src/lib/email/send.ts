import { resendApiUrl } from "./transport";
import { EmailPermanentError } from "./runtime/types";
import { isUndeliverableEmail } from "@/lib/testAccounts";
import { mailMarkVariants, type MailKind, type MailMarks } from "./feedbackId";

type SendResendEmailArgs = {
  signal?: AbortSignal;
  cc?: string[];
  from?: string | null;
  headers?: Record<string, string>;
  html: string;
  idempotencyKey?: string;
  /** Which kind of mail this is: the Feedback-ID header and the Resend tags (feedbackId.ts). */
  mailKind?: MailKind;
  /** A CRM broadcast's campaign value (feedbackId.ts crmCampaign). */
  mailCampaign?: string | null;
  replyTo?: string | string[] | null;
  subject: string;
  text: string;
  to: string;
  /** Files sent with the mail; `content` is base64 (a calendar invitation, src/lib/connections/meetings.ts). */
  attachments?: Array<{ filename: string; content: string; contentType?: string }>;
};

type ResendEmail = {
  id?: string;
  message_id?: string;
};

function readResendApiKey() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is required");
  }
  return apiKey;
}

// Harper's product sender is fixed; reply routing belongs in Reply-To.
export const HARPER_EMAIL_FROM = "Harper <hello@matchharper.com>";

export function getDefaultResendFromEmail() {
  return HARPER_EMAIL_FROM;
}

export async function sendResendEmail(args: SendResendEmailArgs) {
  // Test accounts use reserved domains that never receive mail; the local
  // E2E relay captures them instead of sending.
  const undeliverable = [args.to, ...(args.cc ?? [])].filter((email) =>
    isUndeliverableEmail(email)
  );
  if (process.env.HARPER_LOCAL_E2E !== "1" && undeliverable.length > 0) {
    throw new EmailPermanentError(
      `Email not sent: ${undeliverable.join(", ")} is a reserved test address`
    );
  }
  const from = args.from?.trim() || getDefaultResendFromEmail();
  // The marks this send carries first, then the other ways an earlier request under the same key may have been sent
  // (feedbackId.ts mailMarkVariants): before the marks were added, or before or after the Feedback-ID switch changed.
  const [marks, ...earlier] = mailMarkVariants({
    mailKind: args.mailKind,
    mailCampaign: args.mailCampaign,
    from,
    idempotencyKey: args.idempotencyKey,
    headers: args.headers,
  });

  const headers: Record<string, string> = {
    Authorization: `Bearer ${readResendApiKey()}`,
    "Content-Type": "application/json",
    "User-Agent": "harper-next-mailer/0.1",
  };
  if (args.idempotencyKey) {
    headers["Idempotency-Key"] = args.idempotencyKey.slice(0, 256);
  }

  const first = await postResendEmail(headers, resendPayload(args, from, marks), args.signal);
  if (first.ok) return first.data as ResendEmail;
  // Resend refuses a key it has seen with a different body (409 invalid_idempotent_request): a retry of a request sent
  // before the marks changed. The same key with that earlier body replays its first answer and sends nothing new.
  // Any other answer to that earlier body is what the request sent before the marks would get now, so it is the one
  // thrown (a network error throws as it did).
  if (args.idempotencyKey && isChangedIdempotentRequest(first)) {
    for (const variant of earlier) {
      const replay = await postResendEmail(headers, resendPayload(args, from, variant), args.signal);
      if (replay.ok) return replay.data as ResendEmail;
      if (!isChangedIdempotentRequest(replay)) throw sendFailure(replay);
    }
  }
  throw sendFailure(first);
}

function sendFailure(answer: ResendAnswer): Error {
  return new Error(
    `Failed to send email: HTTP ${answer.status} ${JSON.stringify(answer.data)}`
  );
}

/** The request body, in the same key order with or without marks (with none it is the body sent before them). */
function resendPayload(args: SendResendEmailArgs, from: string, marks: MailMarks | null): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    from,
    to: [args.to],
    subject: args.subject,
    text: args.text,
    html: args.html,
  };
  if (args.cc && args.cc.length > 0) {
    payload.cc = args.cc;
  }
  const mailHeaders = { ...(marks?.headers ?? {}), ...(args.headers ?? {}) };
  if (Object.keys(mailHeaders).length > 0) {
    payload.headers = mailHeaders;
  }
  if (marks?.tags.length) {
    payload.tags = marks.tags;
  }
  const replyTo = Array.isArray(args.replyTo)
    ? args.replyTo.map((email) => email.trim()).filter(Boolean)
    : args.replyTo?.trim();
  if (replyTo && (!Array.isArray(replyTo) || replyTo.length > 0)) {
    payload.reply_to = replyTo;
  }
  if (args.attachments?.length) {
    payload.attachments = args.attachments.map((file) => ({
      filename: file.filename,
      content: file.content,
      ...(file.contentType ? { content_type: file.contentType } : {}),
    }));
  }
  return payload;
}

type ResendAnswer = { ok: boolean; status: number; data: unknown };

async function postResendEmail(headers: Record<string, string>, payload: Record<string, unknown>, signal?: AbortSignal): Promise<ResendAnswer> {
  const response = await fetch(resendApiUrl("/emails"), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  const raw = await response.text().catch(() => "");
  let data: unknown = raw;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }
  return { ok: response.ok, status: response.status, data };
}

function isChangedIdempotentRequest(answer: ResendAnswer): boolean {
  if (answer.status !== 409) return false;
  const name = answer.data && typeof answer.data === "object" ? (answer.data as { name?: unknown }).name : null;
  return name === "invalid_idempotent_request";
}

export async function getResendEmail(emailId: string) {
  const id = emailId.trim();
  if (!id) throw new Error("A Resend email ID is required");

  const response = await fetch(
    resendApiUrl(`/emails/${encodeURIComponent(id)}`),
    {
      headers: {
        Authorization: `Bearer ${readResendApiKey()}`,
        "User-Agent": "harper-next-mailer/0.1",
      },
    }
  );
  const raw = await response.text().catch(() => "");
  let data: unknown = raw;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }
  if (!response.ok) {
    throw new Error(
      `Failed to retrieve email: HTTP ${response.status} ${JSON.stringify(data)}`
    );
  }
  return data as ResendEmail;
}
