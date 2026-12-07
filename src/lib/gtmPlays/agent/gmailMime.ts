import { createHash } from "node:crypto";
import { classifySendError, type SendErrorClass } from "./sendErrors";

/**
 * #5: the agent's mails from a mailbox on a Gmail sending domain (Shaun 12/2: ashley@talentharper.com) go out through
 * the Gmail API as that mailbox, not through Resend (agent/senderSend.server.ts). This builds the MIME message they
 * send and reads what a failed call means. Pure.
 *
 * - The Message-ID is set here (a mail row's from its id, an Ashley reply's from its idempotency key). Gmail writes its
 *   own on send (seen 12/2), so the one a reply names is read back from the sent message, and a mail whose send call
 *   never came back is looked up in the mailbox by the agent header's value (its row id or key) before it is sent
 *   again (Gmail has no idempotency key).
 * - Every such message carries AGENT_MAIL_HEADER: the reply reader reads the mailbox's SENT too, where a teammate's
 *   answer makes a thread human-owned (agent/replies.server.ts), and this is how it knows the agent's own mails there.
 */

/** Names the agent's own message (a mail row's id, or an Ashley reply's key hash). */
export const AGENT_MAIL_HEADER = "X-Harper-Agent-Mail";

/** AGENT_MAIL_HEADER's value for a mail row's id or an Ashley reply's key, as the message carries it. */
export function agentMailRef(ref: string): string {
  return ref.replace(/[\r\n]+/g, " ").trim().replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 120);
}

/** The agent header's value in a message's headers (contentsEngine/gmail.ts getGmailHeaders), or null. */
export function agentMailRefOf(headers: Readonly<Record<string, string>>): string | null {
  const wanted = AGENT_MAIL_HEADER.toLowerCase();
  const found = Object.entries(headers).find(([name]) => name.toLowerCase() === wanted);
  return found ? found[1].trim() : null;
}

/** Whether a message's headers say the agent sent it. */
export function sentByAgent(headers: Readonly<Record<string, string>>): boolean {
  return agentMailRefOf(headers) !== null;
}

const domainOf = (fromEmail: string) => fromEmail.trim().toLowerCase().split("@")[1] || "localhost";

/** The RFC Message-ID a mail row sent through Gmail carries: from its gtm_mails id and the sender's domain. */
export function agentGmailMessageId(mailId: string, fromEmail: string): string {
  return `<gtm-agent-${mailId.trim().toLowerCase()}@${domainOf(fromEmail)}>`;
}

/** An Ashley reply's Message-ID: from its idempotency key (the same reply always gets the same id). */
export function keyedGmailMessageId(idempotencyKey: string, fromEmail: string): string {
  const hash = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32);
  return `<gtm-reply-${hash}@${domainOf(fromEmail)}>`;
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

/**
 * A header value as RFC 2047 encoded words when it is not plain ASCII: UTF-8, base64, words of at most 45 bytes (a
 * word stays under 75 characters), folded onto continuation lines.
 */
export function encodeHeaderWords(value: string): string {
  const clean = oneLine(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = "";
  for (const char of clean) {
    if (chunk && Buffer.byteLength(chunk + char, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, "utf8").toString("base64")}?=`).join("\r\n ");
}

/** "Name <address>", the name cleaned as gtmFromHeader does, then quoted (ASCII) or encoded. */
export function fromHeader(fromName: string, fromEmail: string): string {
  const name = fromName.replace(/["<>,;:\r\n\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const address = oneLine(fromEmail).toLowerCase();
  if (!name) return address;
  return /^[\x20-\x7E]*$/.test(name) ? `"${name}" <${address}>` : `${encodeHeaderWords(name)} <${address}>`;
}

const base64Lines = (text: string) => (Buffer.from(text, "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");

export type AgentGmailMessage = {
  /** AGENT_MAIL_HEADER's value. */
  ref: string;
  fromName: string;
  fromEmail: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  messageId: string;
  /** In-Reply-To, References, List-Unsubscribe, List-Unsubscribe-Post, Feedback-ID (the headers the Resend path sends). */
  headers?: Record<string, string>;
  /** Fixed in tests. */
  boundary?: string;
  date?: Date;
};

/** A header line kept under the 998-character line limit: folded at spaces (References grows with a thread). */
function foldHeader(line: string): string {
  if (line.length <= 900) return line;
  const lines: string[] = [];
  let current = "";
  for (const part of line.split(" ")) {
    if (current && current.length + 1 + part.length > 900) {
      lines.push(current);
      current = part;
    } else {
      current = current ? `${current} ${part}` : part;
    }
  }
  if (current) lines.push(current);
  return lines.join("\r\n ");
}

/** Headers the message sets itself (a caller's are never taken for these). */
const OWN_HEADERS = /^(from|to|cc|bcc|subject|message-id|date|mime-version|content-type|content-transfer-encoding|reply-to|x-harper-agent-mail)$/i;

/** The MIME text of the message: headers, then a multipart/alternative body (plain text first, then HTML). */
export function buildAgentGmailMime(message: AgentGmailMessage): string {
  const boundary = message.boundary ?? `gtm-agent-${message.messageId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 40)}`;
  const extra: string[] = [];
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name) || OWN_HEADERS.test(name)) continue;
    const clean = oneLine(String(value ?? ""));
    if (clean) extra.push(foldHeader(`${name}: ${clean.slice(0, 4_000)}`));
  }
  return [
    `From: ${fromHeader(message.fromName, message.fromEmail)}`,
    `To: ${oneLine(message.to).toLowerCase()}`,
    `Reply-To: ${oneLine(message.fromEmail).toLowerCase()}`,
    `Subject: ${encodeHeaderWords(message.subject)}`,
    `Message-ID: ${oneLine(message.messageId)}`,
    `Date: ${(message.date ?? new Date()).toUTCString()}`,
    ...extra,
    `${AGENT_MAIL_HEADER}: ${agentMailRef(message.ref)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** The whole message, base64url as the Gmail API's `raw` takes it. */
export function buildAgentGmailRaw(message: AgentGmailMessage): string {
  return Buffer.from(buildAgentGmailMime(message), "utf8").toString("base64url");
}

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error ?? ""));
const short = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);

/**
 * A refusal before anything went out: Google's token endpoint turned the delegation down (unauthorized_client: the
 * scope is not on the Workspace's domain-wide delegation; invalid_grant: no such mailbox), the key is missing or
 * unreadable, or no token came.
 */
export function isGoogleAuthRefusal(error: unknown): boolean {
  return /unauthorized_client|invalid_grant|access_denied|invalid_client|Client is unauthorized|Failed to authorize|_PRIVATE_KEY is required|_SERVICE_ACCOUNT_EMAIL is required|private key|DECODER routines|\bPEM\b/i
    .test(textOf(error));
}

/** A Gmail API answer about the recipient's address itself. */
const aboutRecipient = (detail: string) => /\bto header\b|recipient address|invalid to\b|no recipient/i.test(detail);

/**
 * What a failed Gmail send means for the agent (agent/sendErrors.ts kinds): `recipient` only when Gmail names the
 * address; anything about the mailbox, its delegation, its key or its limits is `refused` (nothing went out, and the
 * person stays approved); no answer or a server error is `unknown` (it may have gone out: looked up before sending
 * again).
 */
export function classifyGmailSendError(error: unknown): SendErrorClass {
  const message = textOf(error);
  if (isGoogleAuthRefusal(error)) {
    return { kind: "refused", status: null, reason: `Google이 이 메일함으로 보내는 권한을 주지 않았어요 (도메인 위임·서비스 계정 확인) · ${short(message)}` };
  }
  const match = /Gmail API (\d{3}):\s*([\s\S]*)$/.exec(message);
  // No answer (a timeout, a dropped connection): it may have gone out.
  if (!match) return classifySendError(error);
  const status = Number(match[1]);
  let detail = match[2] ?? "";
  try {
    const body = JSON.parse(match[2]) as { error?: { message?: unknown; status?: unknown } };
    detail = [body.error?.status, body.error?.message].filter((part) => typeof part === "string" && part).join(" ") || detail;
  } catch {
    // Not JSON: the raw text is the detail.
  }
  const what = short(detail) || "알 수 없는 오류";
  if (status >= 500) return { kind: "unknown", status, reason: `Gmail 서버 오류 (${status})` };
  if (status === 400 && aboutRecipient(detail)) return { kind: "recipient", status, reason: `받는 주소를 Gmail이 받지 않았어요 (400 · ${what})` };
  if (status === 429 || /rate ?limit|limit exceeded|quota/i.test(detail)) {
    return { kind: "refused", status, reason: `Gmail 보내기 한도에 걸렸어요 (${status} · ${what})` };
  }
  return { kind: "refused", status, reason: `Gmail이 이 메일함의 보내기를 받지 않았어요 (${status} · ${what})` };
}
