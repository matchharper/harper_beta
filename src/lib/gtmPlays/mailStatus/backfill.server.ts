import "server-only";

import { saveResendEmailEvents } from "@/lib/email/resendEvents.server";
import { resendListedEmailRows, type ResendEmailEventRow } from "@/lib/email/resendEvents";
import { resendApiUrl } from "@/lib/email/transport";

/**
 * /ops 메일 현황 · 지난 30일 채우기 (Shaun 12/4: the webhook setting and the table are Claude's to do): makes sure the
 * Resend webhook that reaches this server also sends `email.sent` (from then on every mail is kept as it goes), and
 * fills public.resend_email_events from Resend's email list (Resend keeps 30 days; the newest event of each email shows
 * whether it bounced or was reported). The screen calls it again with the returned cursor until it is done; each call
 * stays within CALL_BUDGET_MS. Rows the webhook already wrote are left as they are.
 */

/** The webhook path this server answers (src/app/api/internal/email/resend). */
const WEBHOOK_PATH = "/api/internal/email/resend";
/** Only the production endpoints: a dev or preview webhook is not ours to change. */
const WEBHOOK_HOSTS = new Set(["matchharper.com", "www.matchharper.com"]);
const SENT_EVENT = "email.sent";
const PAGE_SIZE = 100;
/** Resend allows a few requests a second per team; one every 0.6 s leaves room for the senders. */
const PAGE_GAP_MS = 600;
const CALL_BUDGET_MS = 45_000;
/** Resend keeps 30 days; a day more covers a page read around midnight. */
const KEEP_DAYS = 31;

export type WebhookFix = "enabled" | "already" | "missing" | "failed";
export type BackfillStep = {
  done: boolean;
  cursor: string | null;
  /** Emails read in this call. */
  emails: number;
  /** The oldest email read so far in this call (ISO), the screen's progress. */
  oldest: string | null;
  /** First call only: what became of the webhook's `email.sent`. */
  webhook: WebhookFix | null;
  webhookNote: string | null;
};

type ResendResult = { ok: boolean; status: number; body: unknown };

function apiKey() {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) throw new Error("이 서버에 Resend API 키가 없어요.");
  return key;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function resend(path: string, init: { method?: string; body?: unknown } = {}): Promise<ResendResult> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(resendApiUrl(path), {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json", "User-Agent": "harper-ops-mail-status/0.1" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(20_000),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.status === 429 && attempt < 3) { await wait(2_000 * (attempt + 1)); continue; }
    return { ok: response.ok, status: response.status, body };
  }
}

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const errorOf = (result: ResendResult) => {
  const message = asObject(result.body).message;
  return `HTTP ${result.status}${typeof message === "string" ? ` ${message}` : ""}`;
};

function isOurWebhook(endpoint: unknown): boolean {
  try {
    const url = new URL(String(endpoint ?? ""));
    return WEBHOOK_HOSTS.has(url.hostname) && url.pathname.replace(/\/+$/, "") === WEBHOOK_PATH;
  } catch {
    return false;
  }
}

/** Adds `email.sent` to this server's Resend webhook when it is missing; nothing else of the webhook changes. */
export async function ensureSentWebhook(): Promise<{ result: WebhookFix; note: string | null }> {
  const list = await resend("/webhooks?limit=100");
  if (!list.ok) return { result: "failed", note: `웹후크 목록을 읽지 못했어요 (${errorOf(list)})` };
  const hooks = (Array.isArray(asObject(list.body).data) ? (asObject(list.body).data as unknown[]) : [])
    .map(asObject).filter((hook) => isOurWebhook(hook.endpoint));
  if (!hooks.length) return { result: "missing", note: `${[...WEBHOOK_HOSTS][0]}${WEBHOOK_PATH}로 가는 웹후크가 없어요` };
  let changed = 0;
  for (const hook of hooks) {
    const events = Array.isArray(hook.events) ? hook.events.map(String) : [];
    if (events.includes(SENT_EVENT)) continue;
    const update = await resend(`/webhooks/${encodeURIComponent(String(hook.id ?? ""))}`, { method: "PATCH", body: { events: [...events, SENT_EVENT] } });
    if (!update.ok) return { result: "failed", note: `웹후크에 ${SENT_EVENT}를 켜지 못했어요 (${errorOf(update)})` };
    changed += 1;
  }
  return changed ? { result: "enabled", note: null } : { result: "already", note: null };
}

export async function backfillResendEmailEvents(input: { cursor: string | null }, now = new Date()): Promise<BackfillStep> {
  const startedAt = Date.now();
  const webhook = input.cursor ? null : await ensureSentWebhook();
  const keepFrom = now.getTime() - KEEP_DAYS * 86_400_000;
  let cursor = input.cursor;
  let emails = 0;
  let oldest: string | null = null;
  let done = false;
  while (!done && Date.now() - startedAt < CALL_BUDGET_MS) {
    const page = await resend(`/emails?limit=${PAGE_SIZE}${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`);
    if (!page.ok) throw new Error(`Resend 메일 목록을 읽지 못했어요 (${errorOf(page)})`);
    const body = asObject(page.body);
    const items = Array.isArray(body.data) ? (body.data as unknown[]).map(asObject) : [];
    const rows: ResendEmailEventRow[] = [];
    let reachedEnd = false;
    for (const item of items) {
      const at = Date.parse(String(item.created_at ?? ""));
      if (Number.isFinite(at) && at < keepFrom) { reachedEnd = true; continue; }
      rows.push(...resendListedEmailRows(item));
      if (Number.isFinite(at) && (!oldest || at < Date.parse(oldest))) oldest = new Date(at).toISOString();
    }
    await saveResendEmailEvents(rows);
    emails += items.length;
    const last = items.length ? String(items[items.length - 1].id ?? "") : "";
    // The list goes from the newest back: stop at the end of it, past Resend's 30 days, or if a page brings nothing new.
    if (!last || last === cursor || body.has_more !== true || reachedEnd) done = true;
    cursor = last || cursor;
    if (!done) await wait(PAGE_GAP_MS);
  }
  return { done, cursor: done ? null : cursor, emails, oldest, webhook: webhook?.result ?? null, webhookNote: webhook?.note ?? null };
}
