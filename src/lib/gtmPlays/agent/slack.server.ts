import "server-only";

import { getSupabaseAdmin } from "@/lib/server/candidateAccess";

/** #gtm-talent (Shaun 11/18): the daily report, the candidates' reply cards and the day's alerts go there. */
export const GTM_TALENT_CHANNEL_ID = "C0A795ULXGF";

/** Who a test's result tags (Shaun 12/9: "결과는 슬랙알림으로 (나 태그해서)"; agent/experimentReport.server.ts). */
export const GTM_REPORT_MENTION = "<@U0C8E9KPMSA>";

export type SlackPost = { ok: true; ts: string | null } | { ok: false; status: number; error: string };

/**
 * One message in #gtm-talent as the Harper Slack app (SLACK_BOT_TOKEN), link previews off. With `blocks`, Slack shows
 * the blocks and `text` is the notification line. With `threadTs`, it is a reply under that message.
 */
export async function postToGtmTalent(
  text: string, blocks?: readonly Record<string, unknown>[], options: { threadTs?: string | null } = {},
): Promise<SlackPost> {
  return callSlack("chat.postMessage", {
    text, ...(blocks?.length ? { blocks } : {}), ...(options.threadTs ? { thread_ts: options.threadTs } : {}),
    unfurl_links: false, unfurl_media: false,
  });
}

/** Rewrites a message of ours in place. Slack notifies no one of it. */
export async function updateInGtmTalent(ts: string, text: string, blocks?: readonly Record<string, unknown>[]): Promise<SlackPost> {
  return callSlack("chat.update", { ts, text, ...(blocks?.length ? { blocks } : {}) });
}

/** Deletes a message of ours; one that is gone already is fine. A failure leaves an old copy up and is only logged. */
export async function deleteFromGtmTalent(ts: string): Promise<void> {
  const gone = await callSlack("chat.delete", { ts })
    .catch((error) => ({ ok: false as const, status: 0, error: error instanceof Error ? error.message : String(error) }));
  if (!gone.ok && gone.error !== "message_not_found") console.warn("[gtm-agent] Slack message not deleted", ts, gone.error);
}

async function callSlack(method: "chat.postMessage" | "chat.update" | "chat.delete", body: Record<string, unknown>): Promise<SlackPost> {
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) return { ok: false, status: 500, error: "SLACK_BOT_TOKEN is required" };
  const response = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel: GTM_TALENT_CHANNEL_ID, ...body }),
    signal: AbortSignal.timeout(10_000),
  });
  const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; ts?: string } | null;
  if (!response.ok || !result?.ok) return { ok: false, status: 502, error: result?.error ?? `slack ${response.status}` };
  return { ok: true, ts: typeof result.ts === "string" ? result.ts : null };
}

/**
 * The daily report's message (agent/dailyReport.ts) is kept in `logs` (no user), so the reply cards go under the
 * latest one as comments (Shaun 11/19).
 */
const DAILY_REPORT_LOG = "gtm_agent_daily_report";

export async function rememberDailyReport(ts: string, date: string) {
  const { error } = await getSupabaseAdmin().from("logs").insert({
    type: DAILY_REPORT_LOG, user_id: null, meta_data: { channel: GTM_TALENT_CHANNEL_ID, ts, date },
  });
  if (error) throw error;
}

/** The latest daily report in #gtm-talent, null before the first one. */
export async function latestDailyReportTs(): Promise<string | null> {
  const { data, error } = await getSupabaseAdmin().from("logs").select("meta_data")
    .eq("type", DAILY_REPORT_LOG).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  const meta = (data?.meta_data ?? null) as { channel?: unknown; ts?: unknown } | null;
  return meta?.channel === GTM_TALENT_CHANNEL_ID && typeof meta.ts === "string" && /^\d+\.\d+$/.test(meta.ts) ? meta.ts : null;
}
