import "server-only";

import {
  GMAIL_READONLY_SCOPE, getGmailHeaders, getGmailMessage, gmailServiceAccountConfigured, listInboxMessageIds,
  sendGmailRawMessage, workspaceUserAuthorization, type GmailAccess,
} from "@/lib/contentsEngine/gmail";
import { agentMailRef, agentMailRefOf, buildAgentGmailRaw, classifyGmailSendError, isGoogleAuthRefusal } from "./gmailMime";
import { normalizeMessageId } from "./replies";
import { senderDomain } from "./senders";
import { AgentSendError } from "./sendErrors";

/**
 * #5: one agent mail through the Gmail API as the mailbox it goes from (agent/senders.ts: a mailbox on a Gmail sending
 * domain; every other one goes through Resend, as before). Gmail has no idempotency key, so:
 * - a mail whose earlier call never came back (`lookFirst`) is looked up in the mailbox first: a sent mail to the same
 *   address since it was logged (`since`; the last LOOKUP_DAYS days without one) that carries the agent header with
 *   this mail's own value (its row id, or an Ashley reply's key); found, it is recorded as sent and not sent again;
 * - the token is taken before the send, apart: a refusal or a hang there is a mail that never went out (refused).
 * Gmail writes its own Message-ID on send (seen 12/2), so the one a reply names is read back from the sent message;
 * when that read fails none is returned (the reply reader fills it later, replies.server.ts).
 * The message carries the agent's header (gmailMime.ts AGENT_MAIL_HEADER), so the reply reader never takes it for a
 * teammate's answer in the mailbox's SENT. Returns Gmail's message id and the Message-ID it kept.
 */

const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const AUTH_TIMEOUT_MS = 8_000;
const READ_TIMEOUT_MS = 6_000;
/** How far back a mail without its own log time (an Ashley reply) is looked for. */
const LOOKUP_DAYS = 3;
/** Sent mails to the same address read at most when looking for one. */
const LOOKUP_MAX = 10;

export type GmailOutgoing = {
  /** The gtm_mails row (null: an Ashley reply, which has none). */
  mailId: string | null;
  /** AGENT_MAIL_HEADER's value: the row's id, or the reply's key. */
  ref: string;
  messageId: string;
  to: string; subject: string; html: string; text: string; fromName: string; fromEmail: string;
  /** Thread and opt-out headers (In-Reply-To, References, List-Unsubscribe, List-Unsubscribe-Post). */
  headers: Record<string, string>;
};

export type GmailSent = { providerId: string; rfcMessageId: string | null };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error ?? ""));

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} 시간 초과`)), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A read in the mailbox, within READ_TIMEOUT_MS and the call's own end. */
const readAccess = (mailbox: string, deadline: number): GmailAccess => ({
  mailbox, scopes: [GMAIL_READONLY_SCOPE], signal: AbortSignal.timeout(Math.max(1_000, Math.min(READ_TIMEOUT_MS, deadline - Date.now()))),
});

const messageIdOf = (headers: Readonly<Record<string, string>>) =>
  normalizeMessageId(Object.entries(headers).find(([name]) => name.toLowerCase() === "message-id")?.[1]);

/** The Message-ID a sent message carries in the mailbox (normalized), or null. */
async function keptMessageId(gmailId: string, mailbox: string, deadline: number): Promise<string | null> {
  return messageIdOf(getGmailHeaders(await getGmailMessage(gmailId, readAccess(mailbox, deadline), "metadata")));
}

/**
 * The mail already in the mailbox: a sent mail to the same address since `since` (a minute's slack; the last
 * LOOKUP_DAYS days without one) whose agent header is this mail's own. Null when none. Throws when the mailbox cannot
 * be read (then nothing is known).
 */
async function findSent(mail: GmailOutgoing, since: string | null, deadline: number): Promise<GmailSent | null> {
  const mailbox = mail.fromEmail.trim().toLowerCase();
  const to = mail.to.trim().toLowerCase().replace(/[^a-z0-9@._+-]/g, "");
  if (!to) return null;
  const at = since ? Date.parse(since) : Number.NaN;
  const after = Number.isFinite(at) ? at - 60_000 : Date.now() - LOOKUP_DAYS * 86_400_000;
  const ids = await listInboxMessageIds(`to:${to} after:${Math.floor(after / 1000)}`, readAccess(mailbox, deadline), LOOKUP_MAX, "SENT");
  const ref = agentMailRef(mail.ref);
  for (const id of ids) {
    const headers = getGmailHeaders(await getGmailMessage(id, readAccess(mailbox, deadline), "metadata"));
    if (agentMailRefOf(headers) === ref) return { providerId: id, rfcMessageId: messageIdOf(headers) };
  }
  return null;
}

/**
 * Sends (or, with `lookFirst`, finds) one mail as its mailbox. AgentSendError on failure (gmailMime.ts
 * classifyGmailSendError), with the mailbox on it.
 */
export async function sendThroughGmail(
  mail: GmailOutgoing, options: { timeoutMs: number; lookFirst?: boolean; since?: string | null },
): Promise<GmailSent> {
  const mailbox = mail.fromEmail.trim().toLowerCase();
  const refused = (reason: string) => new AgentSendError({ kind: "refused", status: null, reason }, mail.mailId, mailbox);
  if (!gmailServiceAccountConfigured(mailbox)) throw refused(`이 서버에 ${senderDomain(mailbox)} Google 서비스 계정 키가 없어요`);
  const deadline = Date.now() + Math.max(1_000, options.timeoutMs);
  try {
    await withTimeout(workspaceUserAuthorization(mailbox, [GMAIL_SEND_SCOPE]), Math.min(AUTH_TIMEOUT_MS, Math.max(1_000, deadline - Date.now())), "Google 로그인");
  } catch (error) {
    // Nothing went out: a refusal whatever the error (the delegation's own words when Google gave them).
    throw refused(isGoogleAuthRefusal(error)
      ? classifyGmailSendError(error).reason
      : `Google 로그인을 하지 못했어요 · ${errorText(error).replace(/\s+/g, " ").slice(0, 160)}`);
  }
  if (options.lookFirst) {
    try {
      const found = await findSent(mail, options.since ?? null, deadline);
      if (found) return found;
    } catch (error) {
      // The mailbox cannot be read: whether it went out is not known (the next tick looks again).
      throw new AgentSendError({ kind: "unknown", status: null, reason: `보낸 메일함을 읽지 못했어요 · ${errorText(error).slice(0, 160)}` }, mail.mailId, mailbox);
    }
  }
  const raw = buildAgentGmailRaw({
    ref: mail.ref, fromName: mail.fromName, fromEmail: mailbox, to: mail.to, subject: mail.subject, html: mail.html,
    text: mail.text, messageId: mail.messageId, headers: mail.headers,
  });
  let sent: { id: string };
  try {
    sent = await sendGmailRawMessage(raw, {
      mailbox, scopes: [GMAIL_SEND_SCOPE], signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
    });
  } catch (error) {
    throw new AgentSendError(classifyGmailSendError(error), mail.mailId, mailbox);
  }
  // The Message-ID a reply will name: Gmail's own (it replaces ours), read back; none when that read fails.
  const kept = await keptMessageId(sent.id, mailbox, deadline + READ_TIMEOUT_MS).catch(() => null);
  return { providerId: sent.id, rfcMessageId: kept };
}
