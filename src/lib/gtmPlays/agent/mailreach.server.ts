import "server-only";

/**
 * MailReach's spam test API (Shaun 12/14, E: the seed service; docs.mailreach.co): a test is made here, our own mailbox
 * sends the mail to the seed addresses it returns (with the test's id in the body), and the result is read back. The
 * key is MAILREACH_API_KEY (Vercel, Production); without it nothing is called. One test costs one credit; a test that
 * never collects results is not charged (MailReach's docs).
 *   POST /v1/spam_tests {"seedlist": 1..4} → public_full_id (in the body of our mail), public_id (to read it back),
 *     results[] {email, provider gmail|outlook|yahoo}
 *   GET  /v1/spam_tests/{public_id} → completed, results[].received_in (INBOX, SPAM, …; null until it arrives),
 *     btoc_score / btob_score
 */

/** The API's server; each path starts /v1 (POST https://api.mailreach.co/api/v1/spam_tests). */
const BASE = "https://api.mailreach.co/api";
const TIMEOUT_MS = 10_000;

import { MailReachError, parseMailReachTest, type MailReachTest } from "./mailreach";

export { MailReachError, mailreachConfigured, type MailReachSeed, type MailReachTest } from "./mailreach";

async function call(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<unknown> {
  const key = process.env.MAILREACH_API_KEY?.trim();
  if (!key) throw new MailReachError("no_key", "MailReach API 키가 없어요 (MAILREACH_API_KEY)");
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: init.method,
      headers: { "X-Api-Key": `Bearer ${key}`, "content-type": "application/json", accept: "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new MailReachError("network", `MailReach에 닿지 못했어요 · ${error instanceof Error ? error.message : String(error)}`.slice(0, 300));
  }
  const raw = await response.text().catch(() => "");
  if (response.status === 402 || response.status === 403) {
    throw new MailReachError("credits", `MailReach가 점검을 거절했어요 (점검 횟수나 요금제 확인, ${response.status})`, response.status);
  }
  if (response.status === 401) throw new MailReachError("no_key", "MailReach API 키가 맞지 않아요 (401)", 401);
  if (!response.ok) {
    let message = "";
    try {
      const body = JSON.parse(raw) as Record<string, unknown>;
      message = typeof body.message === "string" ? body.message.trim() : "";
    } catch { /* not JSON */ }
    throw new MailReachError("http", `MailReach 오류 ${response.status}${message ? ` · ${message}` : ""}`.slice(0, 300), response.status);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new MailReachError("http", "MailReach 응답을 읽지 못했어요", response.status);
  }
}

/** A new test on seedlist 1–4: its ids and the seed addresses to send to. One credit. */
export async function createSpamTest(seedlist: number): Promise<MailReachTest> {
  return parseMailReachTest(await call("/v1/spam_tests", { method: "POST", body: { seedlist } }));
}

/** A test's result as it stands (completed false while copies are still arriving). */
export async function readSpamTest(publicId: string): Promise<MailReachTest> {
  return parseMailReachTest(await call(`/v1/spam_tests/${encodeURIComponent(publicId)}`, { method: "GET" }));
}
