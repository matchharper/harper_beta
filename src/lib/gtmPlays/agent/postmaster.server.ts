import "server-only";

import { gmailServiceAccountConfigured, gmailServiceAccountEnvNames, workspaceUserAuthorization } from "@/lib/contentsEngine/gmail";
import {
  isScopeNotAllowed, POSTMASTER_API, POSTMASTER_SCOPE, readSpam, SCOPE_NOT_ALLOWED, type GmailSpam, type GmailSpamPeriod,
  type SpamPost,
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
