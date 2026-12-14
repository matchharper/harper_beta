import "server-only";

import { gmailServiceAccountConfigured, gmailServiceAccountEnvNames, workspaceUserAuthorization } from "@/lib/contentsEngine/gmail";
import { gtmRead } from "../db.server";
import {
  isScopeNotAllowed, POSTMASTER_API, POSTMASTER_SCOPE, postmasterReaderOrder, readSpam, SCOPE_NOT_ALLOWED, type GmailSpam,
  type GmailSpamPeriod, type SpamPost,
} from "./postmaster";

/**
 * Reads Gmail's spam rate for the sender's domain from Postmaster Tools (agent/postmaster.ts), as the Workspace user
 * who registered the domain there: the sender mailbox (Ashley) unless GTM_POSTMASTER_USER names another, through the
 * service account's domain-wide delegation. Never throws: a missing step or a failed read comes back as such, and
 * /ops shows it. Google updates the numbers once a day, so a read is kept an hour (a failure 10 minutes), per period.
 * With a period, the days (DAILY) and the whole period's rate (OVERALL) are read side by side; a failed OVERALL read
 * leaves the period's rate empty and /ops falls back to the newest day.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error ?? "unknown error"));
// The /ops overview waits for it: a hanging Google costs at most this, once per 10 minutes per server.
const TIMEOUT_MS = 2_500;
const KEEP_MS = 60 * 60_000;
const KEEP_FAILED_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: GmailSpam }>();
// Loads at the same time share one read.
const reading = new Map<string, Promise<GmailSpam>>();

/**
 * The Workspace user who reads a sender's domain in Postmaster, and that domain: the sender mailbox unless
 * GTM_POSTMASTER_USER names another in its own Workspace (12/2: each sending domain's Workspace has its own service
 * account; a talentharper.com domain is read as its own mailbox). Null without a domain.
 */
export function resolvePostmasterUser(senderEmail: string | null): { user: string; domain: string } | null {
  const override = process.env.GTM_POSTMASTER_USER?.trim().toLowerCase() || "";
  const sameWorkspace = Boolean(override) && (!senderEmail?.trim()
    || gmailServiceAccountEnvNames(override).email === gmailServiceAccountEnvNames(senderEmail).email);
  const user = ((sameWorkspace ? override : "") || senderEmail?.trim() || "").toLowerCase();
  const domain = ((senderEmail?.trim() || user).toLowerCase().split("@")[1] ?? "").trim();
  return domain ? { user, domain } : null;
}

export async function readGmailSpam(senderEmail: string | null, period: GmailSpamPeriod | null = null, now = new Date()): Promise<GmailSpam | null> {
  const reader = resolvePostmasterUser(senderEmail);
  if (!reader) return null;
  const { user, domain } = reader;
  const key = `${user}|${domain}|${period ? `${period.from}|${period.to}|${period.label}` : ""}`;
  const kept = cache.get(key);
  if (kept && now.getTime() - kept.at < (kept.value.status === "ok" ? KEEP_MS : KEEP_FAILED_MS)) return kept.value;
  let read = reading.get(key);
  if (!read) {
    read = query(user, domain, period, now).then((value) => {
      cache.set(key, { at: now.getTime(), value });
      return value;
    }).finally(() => reading.delete(key));
    reading.set(key, read);
  }
  return read;
}

/** Who read each domain last time it worked, on this server (the Postmaster sync's log keeps it across servers). */
const lastReader = new Map<string, string>();

/** The mailbox that read a domain last (the sync's log; this server's memory first). Null when none did. */
export async function rememberedPostmasterReaders(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  try {
    const rows = await gtmRead((sql) => sql<Array<{ domain: string; reader: string | null }>>`
      select distinct on (domain) domain, reader from public.gmail_postmaster_syncs
      where status in ('ok', 'partial') and reader is not null
      order by domain, started_at desc
    `);
    for (const row of rows) if (row.reader) found.set(row.domain, row.reader.toLowerCase());
  } catch (error) {
    // No log (before its migration) or a failed read: this server's memory and the list's order.
    console.warn("[gtm-agent] postmaster readers not read", errorText(error).slice(0, 200));
  }
  for (const [domain, reader] of lastReader) found.set(domain, reader);
  return found;
}

/**
 * A domain's Gmail spam rate, read as each of its mailboxes in turn until one has access (Shaun 12/14, J): a missing
 * setup step for one account (no Postmaster access, 403) tries the next; a read that failed otherwise (a timeout, a
 * Google error) is returned as it is, since another account would fail the same way. The account that worked is
 * remembered and tried first next time. Null without a mailbox.
 */
export async function readDomainGmailSpam(
  emails: readonly string[], period: GmailSpamPeriod | null = null, now = new Date(), remembered?: string | null,
): Promise<GmailSpam | null> {
  const domain = emails[0]?.trim().toLowerCase().split("@")[1] ?? "";
  const order = postmasterReaderOrder(emails, remembered ?? lastReader.get(domain));
  // Two mailboxes read as the same account (GTM_POSTMASTER_USER) are one try.
  const tried = new Set<string>();
  const refused: Array<{ email: string; reason: string }> = [];
  for (const email of order) {
    const reader = resolvePostmasterUser(email);
    if (!reader || tried.has(reader.user)) continue;
    tried.add(reader.user);
    const spam = await readGmailSpam(email, period, now);
    if (!spam) continue;
    if (spam.status === "ok") {
      lastReader.set(reader.domain, email);
      return spam;
    }
    if (spam.status === "error") return spam;
    refused.push({ email, reason: spam.reason });
  }
  if (!refused.length) return null;
  if (refused.length === 1) return { status: "setup", domain, reason: refused[0].reason };
  return {
    status: "setup", domain,
    reason: `메일함 ${refused.length}개 모두 읽지 못했어요 (${refused.map((item) => item.email).join(", ")}) · ${refused[0].reason}`,
  };
}

async function query(user: string, domain: string, period: GmailSpamPeriod | null, now: Date): Promise<GmailSpam> {
  const poster = await postmasterPoster(user, domain, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if ("reason" in poster) return { status: poster.status, domain, reason: poster.reason };
  return readSpam(poster.post, domain, period, now);
}

/**
 * A domainStats:query call for the domain as the Workspace user, or why there is none (a missing setup step, a failed
 * sign-in). `signal` bounds the sign-in and, without `requestTimeoutMs`, every call; with it each call gets its own.
 */
export async function postmasterPoster(
  user: string,
  domain: string,
  opts: { signal: AbortSignal; requestTimeoutMs?: number },
): Promise<{ post: SpamPost } | { status: "setup" | "error"; reason: string }> {
  if (!gmailServiceAccountConfigured(user)) return { status: "setup", reason: "이 서버에 Google 서비스 계정이 없어요" };
  const { signal } = opts;
  let authorization: string;
  try {
    authorization = await Promise.race([
      workspaceUserAuthorization(user, [POSTMASTER_SCOPE]),
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("Google 로그인 시간 초과")))),
    ]);
  } catch (error) {
    if (isScopeNotAllowed(error)) return { status: "setup", reason: SCOPE_NOT_ALLOWED };
    return { status: "error", reason: errorText(error).slice(0, 300) };
  }
  const post: SpamPost = async (body) => {
    const response = await fetch(`${POSTMASTER_API}/domains/${encodeURIComponent(domain)}/domainStats:query`, {
      method: "POST",
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: opts.requestTimeoutMs ? AbortSignal.timeout(opts.requestTimeoutMs) : signal,
    });
    const parsed: unknown = await response.json().catch(() => null);
    return response.ok ? { ok: true, body: parsed } : { ok: false, status: response.status, body: parsed };
  };
  return { post };
}
