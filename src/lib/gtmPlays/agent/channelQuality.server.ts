import "server-only";

import { gtmRead } from "../db.server";
import { agentAlert } from "./alerts.server";
import type { AgentCandidateChannel } from "./channels";
import {
  QUALITY_CHANNELS, QUALITY_DAYS, channelQualityReason, tallyChannelQuality, type ChannelQuality, type QualityMail,
} from "./channelQuality";
import { gtmSignupsCte } from "./signups.server";
import { brakeAgentChannel, channelSql, readChannelBrakes } from "./store.server";
import type { AgentSettings } from "./types";

/**
 * 채널 품질 점검 (agent/channelQuality.ts): each candidate channel's first mails of the last 14 days, from when the
 * agent was last turned on (brake_since) and when Ops last turned the channel on again (channel_brakes.since), with
 * what their people did. Read only.
 */
export async function readChannelQuality(now = new Date()): Promise<Partial<Record<AgentCandidateChannel, ChannelQuality>>> {
  const brakes = await readChannelBrakes();
  const rows = await gtmRead(async (sql) => {
    const [settings] = await sql<Array<{ at: string | Date }>>`
      select greatest(${now.toISOString()}::timestamptz - make_interval(days => ${QUALITY_DAYS}::int), coalesce(brake_since, '-infinity'::timestamptz)) as at
      from public.gtm_agent_settings where id
    `;
    const since = new Date(settings?.at ?? now.getTime() - QUALITY_DAYS * 86_400_000).toISOString();
    return sql<Array<{
      channel: AgentCandidateChannel; sent_at: string | Date; signed_up_at: string | Date | null; replied_at: string | Date | null; unsubscribed: boolean;
    }>>`
      with gtm_signups as materialized ${gtmSignupsCte(sql, sql`${since}::timestamptz`)}
      select ${channelSql(sql, "p")} as channel, m.created_at as sent_at, p.replied_at,
        -- 가입: an account made from the link of the first or the follow-up mail, after the first mail went.
        (select min(s.at) from gtm_signups s where s.mail_id in (m.id::text, mf.id::text) and s.at >= m.created_at) as signed_up_at,
        (m.unsubscribed_at is not null or mf.unsubscribed_at is not null
          or (jsonb_typeof(p.events) = 'array' and p.events @> '[{"kind": "unsubscribed"}]'::jsonb)) as unsubscribed
      from public.gtm_agent_people p
      join public.gtm_mails m on m.id = p.mail_id
      left join public.gtm_mails mf on mf.id = p.followup_mail_id
      where m.campaign = 'agent' and m.audience = 'candidate' and m.status in ('sending', 'sent')
        and m.created_at >= ${since}::timestamptz and not p.is_test and p.method is distinct from 'request'
    `;
  });
  const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);
  const mails: QualityMail[] = rows.map((row) => ({
    channel: row.channel, sentAt: iso(row.sent_at) ?? "", signedUpAt: iso(row.signed_up_at), repliedAt: iso(row.replied_at),
    unsubscribed: Boolean(row.unsubscribed),
  }));
  const turnedOn = Object.fromEntries(QUALITY_CHANNELS.map((key) => [key, brakes[key]?.since ?? null]));
  return tallyChannelQuality(mails, now, turnedOn);
}

/**
 * The tick's quality check, next to the bounce brake (run.server.ts brakeIfNeeded): a channel that fails it is turned
 * off with why, as the bounce brake does (brakeAgentChannel, only while it is on), Slack is told, and the tick goes on
 * without it. Ops turns it on again by hand.
 */
export async function brakeChannelsOnQuality(tick: { settings: AgentSettings; bump: (key: string) => void }, now = new Date()): Promise<void> {
  const quality = await readChannelQuality(now);
  for (const channel of QUALITY_CHANNELS) {
    const stats = quality[channel];
    if (!stats || !tick.settings.channels[channel]?.enabled) continue;
    const why = channelQualityReason(stats, channel);
    if (!why || !(await brakeAgentChannel(channel, why))) continue;
    tick.settings.channels[channel] = { ...tick.settings.channels[channel], enabled: false };
    console.warn("[gtm-agent] channel quality brake", channel, why);
    await agentAlert("channel_brake", why, { key: channel, mentionUserId: tick.settings.handoffSlackUserId });
    tick.bump(`quality_braked_${channel}`);
  }
}
