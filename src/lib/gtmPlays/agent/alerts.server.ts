import "server-only";

import { gtmRead, gtmWrite } from "../db.server";
import { GTM_HARPER_ORIGIN } from "../shared";
import {
  ALERT_EVERY_MS, alertMention, alertNotice, digestMessage, noticeText, type AgentAlertKind, type AgentNotice, type AlertDigest,
} from "./alerts";
import type { SlackBlock } from "./dailyReport";
import { kstClock } from "./people";
import { postToGtmTalent, updateInGtmTalent } from "./slack.server";

const OPS_URL = `${GTM_HARPER_ORIGIN}/ops/gtm-plays`;
/** Another run is posting the day's first alert right now: wait this long for its message, this many times. */
const WAIT_MS = 700;
const WAIT_TRIES = 4;

/**
 * Sends one #5 alert to Slack #gtm-talent (agent/alerts.ts), at most once per kind in its interval (kept on
 * gtm_agent_settings.alerts_sent, so several ticks never send the same one), in the day's one alert message. Never
 * throws and never holds a tick up for more than a few seconds. Returns whether it was sent.
 */
export async function agentAlert(
  kind: AgentAlertKind, detail: string, options: { key?: string; mentionUserId?: string | null } = {},
): Promise<boolean> {
  if (!process.env.SLACK_BOT_TOKEN?.trim()) return false;
  // The interval is per key: one kind about several things (a channel each) sends once for each.
  const key = options.key ? `${kind}:${options.key}` : kind;
  try {
    const taken = await gtmWrite((sql) => sql<Array<{ id: boolean }>>`
      update public.gtm_agent_settings
      set alerts_sent = coalesce(alerts_sent, '{}'::jsonb) || jsonb_build_object(${key}::text, now())
      where id and (
        alerts_sent ->> ${key}::text is null
        or (alerts_sent ->> ${key}::text)::timestamptz < now() - make_interval(secs => ${Math.round(ALERT_EVERY_MS[kind] / 1000)}::int))
      returning id
    `);
    if (!taken.length) return false;
    return await postNotice(alertNotice(kind, detail, new Date()), { mention: alertMention(kind, options.mentionUserId) });
  } catch (error) {
    console.warn("[gtm-agent] alert failed", kind, error instanceof Error ? error.message : String(error));
    return false;
  }
}

/**
 * Puts a notice in the day's alert message: the message itself when it is the first, else a comment under it and the
 * message rewritten as the list. `details`: a longer post of its own (an A/B result), always a comment, with the
 * notice as its line in the message. Returns whether Slack took it.
 */
export async function postNotice(
  notice: AgentNotice, options: { mention?: string; details?: { text: string; blocks: SlackBlock[] } } = {},
): Promise<boolean> {
  const { mention = "", details } = options;
  const day = kstClock(new Date(notice.at)).day;
  const comment = async (ts: string | null) => {
    const posted = details ? await postToGtmTalent(details.text, details.blocks, { threadTs: ts })
      : await postToGtmTalent(noticeText(notice, mention), undefined, { threadTs: ts });
    if (!posted.ok) console.warn("[gtm-agent] alert not sent", notice.title, posted.status, posted.error);
    return posted.ok;
  };
  const digest = await appendNotice(day, notice);
  // Without the column yet, an alert still goes out, as a message of its own.
  if (!digest) return comment(null);
  const first = digest.notices.length === 1;
  let ts = digest.ts ?? (first ? null : await waitForMessage(day));
  if (!ts) {
    // The first alert of the day, or the run that had it could not post it.
    const { text, blocks } = digestMessage(digest, OPS_URL, mention);
    const posted = await postToGtmTalent(text, blocks);
    if (!posted.ok || !posted.ts) {
      console.warn("[gtm-agent] alert not sent", notice.title, posted.ok ? "no ts" : posted.error);
      return false;
    }
    ts = posted.ts;
    await saveMessage(day, ts);
    if (first) return details ? comment(ts) : true;
  }
  // The message was the first alert in full until now: it goes on as a comment too.
  if (digest.notices.length === 2) await postToGtmTalent(noticeText(digest.notices[0]), undefined, { threadTs: ts });
  const sent = await comment(ts);
  const latest = (await readDigest(day)) ?? digest;
  const { text, blocks } = digestMessage(latest, OPS_URL);
  const updated = await updateInGtmTalent(ts, text, blocks);
  if (!updated.ok) console.warn("[gtm-agent] alert list not rewritten", updated.error);
  return sent;
}

const UNDEFINED_COLUMN = "42703";

/** The day's notices with this one added (a new day starts over), in one statement; null before the migration. */
async function appendNotice(day: string, notice: AgentNotice): Promise<AlertDigest | null> {
  try {
    const [row] = await gtmWrite((sql) => sql<Array<{ digest: AlertDigest }>>`
      update public.gtm_agent_settings set alert_digest = case
        when alert_digest ->> 'day' = ${day}::text
          then jsonb_set(alert_digest, '{notices}', (alert_digest -> 'notices') || jsonb_build_array(${sql.json(notice as never)}::jsonb))
        else jsonb_build_object('day', ${day}::text, 'ts', null, 'notices', jsonb_build_array(${sql.json(notice as never)}::jsonb))
      end
      where id
      returning alert_digest as digest
    `);
    return row?.digest ?? null;
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_COLUMN) return null;
    throw error;
  }
}

async function saveMessage(day: string, ts: string): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_settings set alert_digest = jsonb_set(alert_digest, '{ts}', to_jsonb(${ts}::text))
    where id and alert_digest ->> 'day' = ${day}::text
  `);
}

async function readDigest(day: string): Promise<AlertDigest | null> {
  const [row] = await gtmRead((sql) => sql<Array<{ digest: AlertDigest | null }>>`
    select alert_digest as digest from public.gtm_agent_settings where id and alert_digest ->> 'day' = ${day}::text
  `);
  return row?.digest ?? null;
}

async function waitForMessage(day: string): Promise<string | null> {
  for (let tries = 0; tries < WAIT_TRIES; tries += 1) {
    const ts = (await readDigest(day))?.ts;
    if (ts) return ts;
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }
  return null;
}
