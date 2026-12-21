import "server-only";

import { gtmRead, gtmWrite, type GtmReadSql, type GtmWriteSql } from "../db.server";
import type {
  AgentChannel, AgentEmailLookup, AgentEmailSource, AgentEvent, AgentEventKind, AgentExcludeReason, AgentGiverKind, AgentJobPageRequest,
  AgentMethod, AgentOfferEvent, AgentPerson, AgentPersonInput, AgentPosting, AgentSettings, AgentSource, AgentStatus,
} from "./types";
import {
  AGENT_CHANNELS, CUSTOMER_LANE, FILL_CHANNELS, normalizeChannelSettings, type AgentChannelKey, type AgentFoundAs, type AgentIntent,
  type AgentQueueKey,
} from "./channels";
import { CUSTOMER_ROLE_GROUP } from "./customerRoles";
import { kstDayWindow } from "../sendLimit";
import { GTM_SENDER_DOMAIN } from "../shared";
import { cleanSendWeekdays } from "./sendTiming";
import { CUSTOMER_SCREEN_BY } from "./customerRoles";
import { FOLLOWUP_MAX_LATE_DAYS, SEND_ERROR_PREFIX } from "./tickRules";
import type { FollowupQueueScope } from "./followupGate";
import { cleanHandoffSlackUserId, replySettingsFromRow } from "./settingsFields";
import { hasSwitchColumns, nextFollowupFreeUntil, switchesFromRow } from "./switches";
import type { BudgetPlan } from "./budget";
import type { DemandSummary } from "./demand";
import { personMemoryKeys, urlFingerprint, type SearchOutcomeRow, type SignalLogEntry } from "./signals";
import {
  agentDayCap, brakesAfterSave, normalizeSenderBrakes, normalizeSenders, primarySender, sendersWithCaps, type AgentSender,
  type SenderBrake,
} from "./senders";
import { normalizeSignalSettings } from "./tuning";
import { DEFAULT_AGENT_SETTINGS } from "./types";

/**
 * #5 storage (20261117140000_gtm_agent.sql): the settings row, runs and person rows. Every change to a person goes
 * through updateAgentPerson, which appends its timeline line in the same statement (events || line).
 */

type SettingsRow = {
  enabled: boolean; sender_name: string | null; sender_email: string | null; daily_mail_cap: number;
  daily_cost_usd: string | number; send_start_hour: number; send_end_hour: number;
  /** Missing before the column is there (the defaults then). */
  send_weekdays?: number[] | null;
  followup_days: number; quiet_days_after_end: number;
  signals: unknown; version: number | null; updated_at: string | Date | null;
  /** Missing before their migration (agent/settingsFields.ts gives the defaults then). */
  reply_agent_enabled?: boolean | null; handoff_slack_user_id?: string | null;
  /** Missing before 20261123100000_gtm_agent_channels.sql (the defaults then). */
  channels?: unknown; channel_brakes?: unknown;
  /** Missing before 20261202140000_gtm_agent_senders.sql (no list then: the one sender above). */
  senders?: unknown; sender_brakes?: unknown;
  /** Missing before 20261214120000_gtm_agent_switches.sql (agent/switches.ts: all follow 켜짐/꺼짐 then). */
  first_mail_enabled?: boolean | null; followup_enabled?: boolean | null; followup_share_free_until?: string | Date | null;
};

/** Whether the last settings row read had the switch columns (a save writes them only then). */
let switchColumnsSeen = false;

const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null);

function mapSettings(row: SettingsRow | undefined): AgentSettings {
  if (!row) return DEFAULT_AGENT_SETTINGS;
  switchColumnsSeen = hasSwitchColumns(row);
  return {
    enabled: row.enabled,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    dailyMailCap: row.daily_mail_cap,
    dailyCostUsd: Number(row.daily_cost_usd),
    sendStartHour: row.send_start_hour,
    sendEndHour: row.send_end_hour,
    sendWeekdays: row.send_weekdays ? cleanSendWeekdays(row.send_weekdays) : DEFAULT_AGENT_SETTINGS.sendWeekdays,
    followupDays: row.followup_days,
    quietDaysAfterEnd: row.quiet_days_after_end,
    signals: normalizeSignalSettings(row.signals ?? {}).settings,
    ...replySettingsFromRow(row),
    ...switchesFromRow(row),
    channels: normalizeChannelSettings(row.channels ?? {}).settings,
    // Every listed mailbox with its daily max (one stored without reads as the older 하루 메일 수, agent/senders.ts).
    senders: sendersWithCaps(normalizeSenders(row.senders ?? []).senders, row.daily_mail_cap),
    version: Number(row.version ?? 1),
    updatedAt: iso(row.updated_at),
  };
}

const MISSING_TABLE = "42P01";

/** The settings; the defaults (agent off) before the migration is applied. */
export async function readAgentSettings(): Promise<AgentSettings> {
  try {
    const [row] = await gtmRead((sql) => sql<SettingsRow[]>`select * from public.gtm_agent_settings where id`);
    return mapSettings(row);
  } catch (error) {
    if ((error as { code?: string }).code === MISSING_TABLE) return DEFAULT_AGENT_SETTINGS;
    throw error;
  }
}

/** A save made from settings that were changed elsewhere after they were loaded (saveAgentSettings expectedVersion). */
export class AgentSettingsStaleError extends Error {
  constructor() {
    super("agent settings changed since they were loaded");
  }
}

/**
 * Saves the settings (validated by the caller) as the next version, returns what was stored. Without `enabled` the
 * on/off stays as it is (the settings form never changes it; setAgentEnabled does). With `expectedVersion`, only
 * when the stored settings are still that version (AgentSettingsStaleError otherwise).
 */
export async function saveAgentSettings(
  settings: Omit<AgentSettings, "updatedAt" | "version" | "enabled"> & { enabled?: boolean },
  userId: string,
  options: { expectedVersion?: number } = {},
): Promise<AgentSettings> {
  const expected = options.expectedVersion;
  const channels = normalizeChannelSettings(settings.channels).settings;
  // A channel the brake turned off and Ops turns on again counts its numbers from now (as the agent's own brake).
  const before = await readAgentSettings();
  const brakes = { ...(await readChannelBrakes()) };
  for (const key of AGENT_CHANNELS) {
    if (!before.channels[key].enabled && channels[key].enabled) brakes[key] = { reason: null, at: null, since: new Date().toISOString() };
  }
  // The mailboxes (agent/senders.ts): with a list, sender_name / sender_email are its first mailbox that is on. Their
  // 콜드 한도 일정 that have not started stay 시드 대기 when first mails come on: each starts by itself once its seed
  // checks pass (agent/coldPlan.server.ts, Shaun 12/14).
  const mailboxes = await sendersToSave(settings, before);
  // The switches (agent/switches.ts), once their columns are there; follow-ups coming back on open the 2-week window.
  const freeUntil = nextFollowupFreeUntil(before, { ...settings, enabled: settings.enabled ?? before.enabled }, new Date());
  const [row] = await gtmWrite((sql) => sql<SettingsRow[]>`
    update public.gtm_agent_settings set
      enabled = coalesce(${settings.enabled ?? null}::boolean, enabled),
      sender_name = ${mailboxes.senderName}, sender_email = ${mailboxes.senderEmail},
      ${mailboxes.columns ? sql`senders = ${sql.json(mailboxes.columns.senders as never)}, sender_brakes = ${sql.json(mailboxes.columns.brakes as never)},` : sql``}
      daily_mail_cap = ${mailboxes.dailyMailCap ?? settings.dailyMailCap}, daily_cost_usd = ${settings.dailyCostUsd},
      send_start_hour = ${settings.sendStartHour}, send_end_hour = ${settings.sendEndHour},
      send_weekdays = ${cleanSendWeekdays(settings.sendWeekdays)}::int[],
      followup_days = ${settings.followupDays},
      quiet_days_after_end = ${settings.quietDaysAfterEnd},
      signals = ${sql.json(normalizeSignalSettings(settings.signals).settings as never)}, version = version + 1,
      reply_agent_enabled = ${settings.replyAgentEnabled}, handoff_slack_user_id = ${cleanHandoffSlackUserId(settings.handoffSlackUserId)},
      ${switchColumnsSeen ? sql`first_mail_enabled = ${settings.firstMailEnabled}, followup_enabled = ${settings.followupEnabled},
        followup_share_free_until = ${freeUntil}::timestamptz,` : sql``}
      channels = ${sql.json(channels as never)}, channel_brakes = ${sql.json(brakes as never)},
      updated_by = ${userId}::uuid, updated_at = now()
    where id ${expected === undefined ? sql`` : sql`and version = ${expected}::int`}
    returning *
  `);
  if (!row && expected !== undefined) throw new AgentSettingsStaleError();
  return mapSettings(row);
}

/**
 * What a save stores for the mailboxes: the list and its brakes (a braked mailbox turned on again counts from now),
 * and the older single-sender columns from the list's first mailbox that is on. Before the migration a list of more
 * than the one sender cannot be stored and the save is turned away (the older columns alone are saved otherwise).
 */
async function sendersToSave(
  settings: Pick<AgentSettings, "senders" | "senderEmail" | "senderName">, before: AgentSettings,
): Promise<{
  senderEmail: string | null; senderName: string | null;
  /**
   * With a list: the daily maxes of its mailboxes that are on, together, kept in the older column for what still reads
   * it (up to the column's own limit, 500: the agent itself goes by each mailbox's max, agent/senders.ts).
   */
  dailyMailCap: number | null;
  columns: { senders: AgentSender[]; brakes: Record<string, SenderBrake> } | null;
}> {
  const senders = normalizeSenders(settings.senders ?? []).senders;
  const primary = primarySender(senders);
  const senderEmail = primary ? primary.email : settings.senderEmail;
  const senderName = primary ? primary.name || null : settings.senderName;
  const dailyMailCap = senders.length
    ? Math.min(DAILY_MAIL_CAP_COLUMN_MAX, agentDayCap({ senders: sendersWithCaps(senders, before.dailyMailCap), dailyMailCap: 0 }))
    : null;
  const [ready] = await gtmRead((sql) => sql<Array<{ ok: boolean }>>`
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'gtm_agent_settings' and column_name = 'sender_brakes'
    ) as ok
  `);
  if (!ready?.ok) {
    const plain = senders.length <= 1 && senders.every((sender) => sender.enabled && sender.dailyCap === null);
    if (!plain) throw new Error("보내는 메일함 목록을 저장할 DB 칸이 아직 없어요 (migration 20261202140000_gtm_agent_senders 먼저 적용)");
    return { senderEmail, senderName, dailyMailCap: null, columns: null };
  }
  const brakes = brakesAfterSave(await readSenderBrakes(), before.senders, senders, new Date().toISOString());
  return { senderEmail, senderName, dailyMailCap, columns: { senders, brakes } };
}

/** gtm_agent_settings.daily_mail_cap's own check (20261117140000_gtm_agent.sql: 0..500). */
const DAILY_MAIL_CAP_COLUMN_MAX = 500;

/** Why and when the brake stopped each mailbox (agent/senders.ts); none before the migration. */
export async function readSenderBrakes(): Promise<Record<string, SenderBrake>> {
  try {
    const [row] = await gtmRead((sql) => sql<Array<{ sender_brakes: unknown }>>`select sender_brakes from public.gtm_agent_settings where id`);
    return normalizeSenderBrakes(row?.sender_brakes);
  } catch (error) {
    if (["42P01", "42703"].includes((error as { code?: string }).code ?? "")) return {};
    throw error;
  }
}

/**
 * The brake for one mailbox (agent/tickRules.ts brakeReason on its own mails): turns it off in the list with why, only
 * while it is on; the older sender columns follow the list's first mailbox that is on. A new settings version, as a
 * channel's brake (an Ops form opened before cannot turn it back on unseen). Returns whether it did.
 */
export async function brakeAgentSender(email: string, reason: string, options: { auto?: SenderBrake["auto"] } = {}): Promise<boolean> {
  const address = email.trim().toLowerCase();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const [row] = await gtmRead((sql) => sql<Array<{ senders: unknown; sender_brakes: unknown; version: number; daily_mail_cap: number }>>`
      select senders, sender_brakes, version, daily_mail_cap from public.gtm_agent_settings where id
    `);
    if (!row) return false;
    const senders = normalizeSenders(row.senders).senders;
    if (!senders.some((sender) => sender.email === address && sender.enabled)) return false;
    const next = senders.map((sender) => (sender.email === address ? { ...sender, enabled: false } : sender));
    const primary = primarySender(next);
    const brakes = normalizeSenderBrakes(row.sender_brakes);
    // `auto`: the health gate's stop, which lifts itself after passing seed checks (agent/coldPlan.ts autoColdStep).
    brakes[address] = {
      reason: reason.slice(0, 500), at: new Date().toISOString(), since: brakes[address]?.since ?? null, ...(options.auto ? { auto: options.auto } : {}),
    };
    const updated = await gtmWrite((sql) => sql<Array<{ id: boolean }>>`
      update public.gtm_agent_settings set senders = ${sql.json(next as never)}, sender_brakes = ${sql.json(brakes as never)},
        sender_email = ${primary?.email ?? null}, sender_name = ${primary?.name || null},
        daily_mail_cap = ${Math.min(DAILY_MAIL_CAP_COLUMN_MAX, agentDayCap({ senders: sendersWithCaps(next, row.daily_mail_cap), dailyMailCap: 0 }))},
        version = version + 1, updated_at = now()
      where id and version = ${row.version}::int
      returning id
    `);
    if (updated.length) return true;
  }
  return false;
}

/**
 * The on/off switch alone (the other settings and their version stay; the version is what the agent runs with).
 * Returns what is stored.
 */
export async function setAgentEnabled(enabled: boolean, userId: string): Promise<AgentSettings> {
  // Follow-ups coming back on with it open the restart's 2-week window (agent/switches.ts).
  const before = await readAgentSettings();
  const freeUntil = nextFollowupFreeUntil(before, { ...before, enabled }, new Date());
  // Turning it on starts the automatic brake's count again (agent/tickRules.ts brakeReason): Ops looked into it.
  const [row] = await gtmWrite((sql) => sql<SettingsRow[]>`
    update public.gtm_agent_settings set enabled = ${enabled}, updated_by = ${userId}::uuid, updated_at = now(),
      ${switchColumnsSeen ? sql`followup_share_free_until = ${freeUntil}::timestamptz,` : sql``}
      brake_since = case when ${enabled}::boolean and not enabled then now() else brake_since end
    where id
    returning *
  `);
  return mapSettings(row);
}

/**
 * The mailboxes' 콜드 한도 일정 moved by the daily step (agent/coldPlan.server.ts): the list as given, as a new version
 * (a /ops form loaded before then is told to reload rather than put the old plans back). Only when the list is still
 * `expectedVersion`'s.
 */
export async function saveSenderPlans(
  senders: readonly AgentSender[], expectedVersion: number,
  /** A mailbox the step turned on again (자동 재개): the brakes as they now stand, and the older columns follow the list. */
  turnedOn?: { brakes: Record<string, SenderBrake>; dailyMailCap: number },
): Promise<boolean> {
  const list = [...senders];
  const primary = turnedOn ? primarySender(list) : null;
  const rows = await gtmWrite((sql) => sql<Array<{ id: boolean }>>`
    update public.gtm_agent_settings set senders = ${sql.json(list as never)},
      ${turnedOn ? sql`sender_brakes = ${sql.json(turnedOn.brakes as never)}, sender_email = ${primary?.email ?? null}, sender_name = ${primary?.name || null},
        daily_mail_cap = ${Math.min(DAILY_MAIL_CAP_COLUMN_MAX, agentDayCap({ senders: sendersWithCaps(list, turnedOn.dailyMailCap), dailyMailCap: 0 }))},` : sql``}
      version = version + 1, updated_at = now()
    where id and version = ${expectedVersion}::int
    returning id
  `);
  return rows.length > 0;
}

/**
 * The automatic brake (agent/tickRules.ts brakeReason): turns the agent off with why, unless it was turned off or on
 * since (only an agent that is on is turned off). Returns whether it did.
 */
export async function brakeAgent(reason: string): Promise<boolean> {
  const rows = await gtmWrite((sql) => sql<Array<{ id: boolean }>>`
    update public.gtm_agent_settings set enabled = false, updated_at = now(), brake_reason = ${reason.slice(0, 500)},
      braked_at = now()
    where id and enabled
    returning id
  `);
  return rows.length > 0;
}

/**
 * The agent's mails of the last `days` days counted from when it was last turned on: sent (or sending), hard
 * bounces, spam complaints. Test rows never count, nor job-page requests' mails (their channel's own brake).
 */
export async function agentDeliveryStats(days: number): Promise<{ sent: number; bounced: number; complained: number }> {
  const [row] = await gtmRead((sql) => sql<Array<{ sent: number; bounced: number; complained: number }>>`
    with since as (
      select greatest(now() - make_interval(days => ${days}::int), coalesce(brake_since, '-infinity'::timestamptz)) as at
      from public.gtm_agent_settings where id
    )
    select count(*) filter (where m.status in ('sending', 'sent'))::int as sent,
      count(*) filter (where m.delivery_status = 'bounced')::int as bounced,
      count(*) filter (where m.delivery_status = 'complained')::int as complained
    from public.gtm_mails m
    left join public.gtm_agent_people p on p.id = m.agent_person_id
    where m.campaign = 'agent' and m.created_at >= (select at from since) and not coalesce(p.is_test, false)
      -- Job-page requests have their own brake only (channel request): a handful of typed-in addresses that bounce
      -- must not stop every cold mail (agent/channels.ts REQUEST_CHANNELS).
      and p.method is distinct from 'request'
  `);
  return { sent: Number(row?.sent ?? 0), bounced: Number(row?.bounced ?? 0), complained: Number(row?.complained ?? 0) };
}

/** Why the brake turned a channel off and when; `since`: when Ops turned it on again (its numbers count from then). */
export type ChannelBrake = { reason: string | null; at: string | null; since: string | null };

export async function readChannelBrakes(): Promise<Partial<Record<AgentChannelKey, ChannelBrake>>> {
  try {
    const [row] = await gtmRead((sql) => sql<Array<{ channel_brakes: unknown }>>`select channel_brakes from public.gtm_agent_settings where id`);
    const raw = row?.channel_brakes && typeof row.channel_brakes === "object" ? row.channel_brakes as Record<string, Partial<ChannelBrake>> : {};
    const brakes: Partial<Record<AgentChannelKey, ChannelBrake>> = {};
    for (const key of AGENT_CHANNELS) {
      const value = raw[key];
      if (value && typeof value === "object") brakes[key] = { reason: value.reason ?? null, at: value.at ?? null, since: value.since ?? null };
    }
    return brakes;
  } catch (error) {
    // Before the migration: no channel was ever braked.
    if (["42P01", "42703"].includes((error as { code?: string }).code ?? "")) return {};
    throw error;
  }
}

/**
 * The brake for one channel (agent/tickRules.ts brakeReason on its own numbers): turns that channel off with why,
 * only while it is on. Returns whether it did. The rest of the agent goes on.
 */
export async function brakeAgentChannel(channel: AgentChannelKey, reason: string): Promise<boolean> {
  const rows = await gtmWrite((sql) => sql<Array<{ id: boolean }>>`
    update public.gtm_agent_settings set
      channels = jsonb_set(coalesce(channels, '{}'::jsonb), array[${channel}::text],
        coalesce(channels -> ${channel}::text, '{}'::jsonb) || '{"enabled": false}'::jsonb, true),
      channel_brakes = coalesce(channel_brakes, '{}'::jsonb) || jsonb_build_object(${channel}::text, jsonb_build_object(
        'reason', ${reason.slice(0, 500)}::text, 'at', now(), 'since', channel_brakes -> ${channel}::text -> 'since')),
      -- A new version: an Ops form opened before the brake is refused on save (AgentSettingsStaleError), so it cannot
      -- turn the channel back on unseen.
      version = version + 1, updated_at = now()
    where id and coalesce((channels -> ${channel}::text ->> 'enabled')::boolean, true)
    returning id
  `);
  return rows.length > 0;
}

/**
 * A person's channel in SQL (`p`: the gtm_agent_people alias), the same as agent/channels.ts channelOf: keep the two
 * in step.
 */
export function channelSql(sql: GtmReadSql | GtmWriteSql, p: string) {
  const c = (column: string) => sql.unsafe(`${p}.${column}`);
  return sql`(case
    when ${c("method")} = 'request' then 'request'
    when ${c("method")} = 'db' then 'db'
    when ${c("method")} = 'applicant' then 'applicant'
    when ${c("method")} = 'layoff_company' then 'layoff'
    when ${c("source")} = 'github' then 'github'
    when ${c("found_as")} = 'commenter' and ${c("source")} = 'linkedin' then 'comment'
    when ${c("intent")} = 'coaching' then 'coaching_post'
    when ${c("intent")} = 'event' then 'event_post'
    else 'job' end)`;
}

/**
 * A person's queue key in SQL (agent/channels.ts laneOf): the customer Roles' lane for someone found for one
 * (agent/customerRoles.ts), their channel otherwise. Keep in step with laneOf.
 */
export function laneSql(sql: GtmReadSql | GtmWriteSql, p: string) {
  return sql`(case when ${sql.unsafe(`${p}.search_group`)} = ${CUSTOMER_ROLE_GROUP} then ${CUSTOMER_LANE} else ${channelSql(sql, p)} end)`;
}

/**
 * Each channel's mails of the last `days` days (as agentDeliveryStats, from when the agent was last turned on and
 * from when Ops turned the channel on again): sent, hard bounces, spam complaints.
 */
export async function agentDeliveryStatsByChannel(days: number): Promise<Partial<Record<AgentChannelKey, { sent: number; bounced: number; complained: number }>>> {
  const brakes = await readChannelBrakes();
  const rows = await gtmRead((sql) => sql<Array<{ channel: AgentChannelKey; at: string | Date; sent: number; bounced: number; complained: number }>>`
    with since as (
      select greatest(now() - make_interval(days => ${days}::int), coalesce(brake_since, '-infinity'::timestamptz)) as at
      from public.gtm_agent_settings where id
    )
    select ${channelSql(sql, "p")} as channel, m.created_at as at,
      (m.status in ('sending', 'sent'))::int as sent, (m.delivery_status = 'bounced')::int as bounced,
      (m.delivery_status = 'complained')::int as complained
    from public.gtm_mails m
    join public.gtm_agent_people p on p.id = m.agent_person_id
    where m.campaign = 'agent' and m.audience = 'candidate' and m.created_at >= (select at from since) and not p.is_test
  `);
  const stats: Partial<Record<AgentChannelKey, { sent: number; bounced: number; complained: number }>> = {};
  for (const row of rows) {
    const since = Date.parse(brakes[row.channel]?.since ?? "");
    if (Number.isFinite(since) && new Date(row.at).getTime() < since) continue;
    const entry = stats[row.channel] ?? (stats[row.channel] = { sent: 0, bounced: 0, complained: 0 });
    entry.sent += Number(row.sent); entry.bounced += Number(row.bounced); entry.complained += Number(row.complained);
  }
  return stats;
}

/**
 * Today's candidate mails (Korea-time day, first mails and follow-ups, as countAgentMailsToday) per channel, and each
 * channel's written mails still waiting: what a channel's daily max is checked against. The customer Roles' people
 * (agent/customerRoles.ts) are counted apart, under their lane: their first mails only (their follow-ups count in the
 * day's cap alone), never in their channel's daily max.
 */
export async function channelUseToday(now = new Date()): Promise<{
  sent: Map<AgentQueueKey, number>; waiting: Map<AgentQueueKey, number>; inWork: Map<AgentQueueKey, number>;
  /** People in work whose paid email lookup is running (out of the handling list until it ends). */
  lookingUp: Map<AgentQueueKey, number>;
}> {
  const day = kstDayWindow(now);
  const [mails, people] = await Promise.all([
    gtmRead((sql) => sql<Array<{ channel: AgentQueueKey; n: number }>>`
      select k.channel, count(*)::int as n from (
        select case when p.search_group = ${CUSTOMER_ROLE_GROUP}
            -- The first mail (its id is on the person once it went; before that, the mail being sent is the first).
            then (case when p.mail_id is null or m.id = p.mail_id then ${CUSTOMER_LANE} end)
            else ${channelSql(sql, "p")} end as channel
        from public.gtm_mails m join public.gtm_agent_people p on p.id = m.agent_person_id
        where m.campaign = 'agent' and m.audience = 'candidate' and m.status in ('sending', 'sent')
          and m.created_at >= ${day.start}::timestamptz and m.created_at < ${day.end}::timestamptz
          and m.to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
      ) k
      where k.channel is not null
      group by 1
    `),
    gtmRead((sql) => sql<Array<{ channel: AgentQueueKey; status: string; looking_up: boolean; n: number }>>`
      select ${laneSql(sql, "p")} as channel, p.status, (coalesce(p.email_lookup->>'state', '') = 'running') as looking_up,
        count(*)::int as n
      from public.gtm_agent_people p
      where p.status in ('found', 'matched', 'approved') and not p.is_test
      group by 1, 2, 3
    `),
  ]);
  const sent = new Map(mails.map((row) => [row.channel, Number(row.n)] as const));
  const waiting = new Map<AgentQueueKey, number>();
  const inWork = new Map<AgentQueueKey, number>();
  const lookingUp = new Map<AgentQueueKey, number>();
  const add = (target: Map<AgentQueueKey, number>, channel: AgentQueueKey, n: number) => target.set(channel, (target.get(channel) ?? 0) + n);
  for (const row of people) {
    add(row.status === "approved" ? waiting : inWork, row.channel, Number(row.n));
    if (row.looking_up) add(lookingUp, row.channel, Number(row.n));
  }
  return { sent, waiting, inWork, lookingUp };
}

/**
 * One sender at a time (agent/tickRules.ts SEND_LEASE_MS): the lease's token, or null while another tick holds it.
 * A tick that never released it (killed) frees it when it runs out; `killed`: the lease taken was such a one (its
 * token was still there), so the caller can say the last sending call never ended.
 */
export async function takeAgentSendLease(ms: number): Promise<{ token: string; killed: boolean } | null> {
  const [row] = await gtmWrite((sql) => sql<Array<{ token: string; killed: boolean }>>`
    with before as (select send_lease_token as token from public.gtm_agent_settings where id)
    update public.gtm_agent_settings s set send_lease_token = gen_random_uuid(),
      send_lease_until = now() + make_interval(secs => ${Math.round(ms / 1000)}::int)
    from before
    where s.id and (s.send_lease_until is null or s.send_lease_until < now())
    returning s.send_lease_token::text as token, (before.token is not null) as killed
  `);
  return row ? { token: row.token, killed: Boolean(row.killed) } : null;
}

export async function releaseAgentSendLease(token: string): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_settings set send_lease_token = null, send_lease_until = null
    where id and send_lease_token = ${token}::uuid
  `);
}

type PersonRow = {
  id: string; run_id: string | null; source: AgentSource; method: AgentMethod; settings_version: number | null;
  tuning_version: string | null; contact_url: string | null;
  /** Missing before the columns are there. */
  config_id?: string | null; mail_config_id?: string | null;
  signal_score?: number | null; match_score?: number | null; search_group?: string | null; search_query?: string | null;
  person_key: string; name: string | null;
  headline: string | null; location: string | null; current_company: string | null; profile_url: string | null;
  profile_text: string | null; signal_url: string | null; signal_text: string | null; signal_at: string | Date | null;
  status: AgentStatus; exclude_reason: AgentExcludeReason | null; postings: AgentPosting[] | null;
  message_kind: AgentPerson["messageKind"]; reason: string | null; channel: AgentChannel | null;
  email: string | null; email_source: AgentEmailSource | null; email_lookup?: AgentEmailLookup | null;
  language: "ko" | "en" | null;
  draft_subject: string | null; draft_body: string | null; mail_id: string | null; followup_mail_id: string | null;
  sent_by: string | null; sent_at: string | Date | null; skip_reason: string | null;
  replied_at: string | Date | null; followup_due_at: string | Date | null;
  ended_at: string | Date | null; cost_usd: string | number; is_test: boolean; events: AgentEvent[] | null;
  /** Missing before the columns are there. */
  attempts?: number | null; retry_at?: string | Date | null;
  intent?: AgentIntent | null; found_as?: AgentFoundAs | null; source_ref?: string | null; giver_kind?: AgentGiverKind | null;
  offer_events?: AgentOfferEvent[] | null;
  /** Missing before 20261124200000_gtm_agent_job_page_request.sql. */
  request?: AgentJobPageRequest | null;
  created_at: string | Date; updated_at: string | Date;
};

export function mapAgentPerson(row: PersonRow): AgentPerson {
  return {
    id: row.id,
    runId: row.run_id,
    source: row.source,
    method: row.method,
    settingsVersion: row.settings_version ?? null,
    tuningVersion: row.tuning_version ?? null,
    configId: row.config_id ?? null,
    mailConfigId: row.mail_config_id ?? null,
    contactUrl: row.contact_url ?? null,
    signalScore: row.signal_score ?? null,
    matchScore: row.match_score ?? null,
    searchGroup: row.search_group ?? null,
    searchQuery: row.search_query ?? null,
    personKey: row.person_key,
    name: row.name,
    headline: row.headline,
    location: row.location,
    currentCompany: row.current_company,
    profileUrl: row.profile_url,
    profileText: row.profile_text,
    signalUrl: row.signal_url,
    signalText: row.signal_text,
    signalAt: iso(row.signal_at),
    status: row.status,
    excludeReason: row.exclude_reason,
    postings: row.postings ?? [],
    messageKind: row.message_kind,
    intent: row.intent ?? null,
    foundAs: row.found_as ?? null,
    sourceRef: row.source_ref ?? null,
    giverKind: row.giver_kind ?? null,
    offerEvents: Array.isArray(row.offer_events) ? row.offer_events : [],
    reason: row.reason,
    channel: row.channel,
    email: row.email,
    emailSource: row.email_source,
    request: row.request && typeof row.request === "object" && !Array.isArray(row.request) ? row.request : null,
    emailLookup: row.email_lookup ?? null,
    language: row.language,
    draftSubject: row.draft_subject,
    draftBody: row.draft_body,
    mailId: row.mail_id,
    followupMailId: row.followup_mail_id,
    sentBy: row.sent_by,
    sentAt: iso(row.sent_at),
    skipReason: row.skip_reason,
    repliedAt: iso(row.replied_at),
    followupDueAt: iso(row.followup_due_at),
    endedAt: iso(row.ended_at),
    costUsd: Number(row.cost_usd),
    attempts: Number(row.attempts ?? 0),
    retryAt: iso(row.retry_at),
    isTest: row.is_test,
    events: row.events ?? [],
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

export type NewAgentPerson = AgentPersonInput & {
  runId: string | null;
  source: AgentSource;
  method: AgentMethod;
  /** The settings version the run used (settings.version), and the source's search tuning version. */
  settingsVersion: number | null;
  tuningVersion?: string | null;
  /** The 설정 묶음 the person is found or uploaded with (agent/config.server.ts ensureAgentConfig). */
  configId: string | null;
  contactUrl?: string | null;
  /** What the search's judge said and which query found them (searches only). */
  signalScore?: number | null;
  matchScore?: number | null;
  searchGroup?: string | null;
  searchQuery?: string | null;
  personKey: string;
  email: string | null;
  emailSource: AgentEmailSource | null;
  isTest: boolean;
  /** Why they wrote (the judge), author or commenter, and the row of Harper's own data they came from (the DB). */
  intent?: AgentIntent | null;
  foundAs?: AgentFoundAs | null;
  sourceRef?: string | null;
  /** A giver (agent/types.ts AgentGiverKind): added already excluded ("giver"), never mailed (Shaun 11/23). */
  giverKind?: AgentGiverKind | null;
  /**
   * 고객사 공고 아웃리치's screen found the Role a clear mismatch (customerRoles.ts takeScreened): added as no_fit at once,
   * with this note (by CUSTOMER_SCREEN_BY), never mailed.
   */
  screenedOut?: string | null;
  /** The first timeline line's note (what found them). */
  foundNote?: string | null;
};

/** Adds people as found (one timeline line each). */
export async function insertAgentPeople(people: readonly NewAgentPerson[], by: string): Promise<AgentPerson[]> {
  if (!people.length) return [];
  const now = new Date().toISOString();
  const rows = people.map((person) => ({
    run_id: person.runId, source: person.source, method: person.method, settings_version: person.settingsVersion,
    tuning_version: person.tuningVersion ?? null, config_id: person.configId, contact_url: person.contactUrl ?? null,
    signal_score: person.signalScore ?? null, match_score: person.matchScore ?? null,
    search_group: person.searchGroup?.slice(0, 120) ?? null, search_query: person.searchQuery?.slice(0, 300) ?? null,
    person_key: person.personKey, name: person.name,
    headline: person.headline, location: person.location, current_company: person.currentCompany,
    profile_url: person.profileUrl, profile_text: person.profileText, signal_url: person.signalUrl,
    signal_text: person.signalText, signal_at: person.signalAt, email: person.email, email_source: person.emailSource,
    is_test: person.isTest, intent: person.intent ?? null, found_as: person.foundAs ?? null, source_ref: person.sourceRef ?? null,
    giver_kind: person.giverKind ?? null, language: person.language ?? null,
    // Every row has the same columns (one insert): a giver is added already excluded, a screened-out one as no_fit.
    status: person.giverKind ? "excluded" : person.screenedOut ? "no_fit" : "found", exclude_reason: person.giverKind ? "giver" : null,
    events: [
      { at: now, kind: "found", by, ...(person.foundNote ? { note: person.foundNote } : {}) },
      ...(person.giverKind ? [{ at: now, kind: "excluded", by, note: "giver" }] : []),
      ...(!person.giverKind && person.screenedOut ? [{ at: now, kind: "no_fit", by: CUSTOMER_SCREEN_BY, note: person.screenedOut }] : []),
    ],
  }));
  const inserted = await gtmWrite((sql) => sql<PersonRow[]>`
    insert into public.gtm_agent_people ${sql(rows.map((row) => ({ ...row, events: sql.json(row.events) })) as never)}
    returning *
  `);
  return inserted.map(mapAgentPerson);
}

/** The columns a step may change (camelCase → column). */
export type AgentPersonPatch = Partial<{
  status: AgentStatus; excludeReason: AgentExcludeReason | null; postings: AgentPosting[];
  /** The events a general mail proposes (agent/events.server.ts). */
  offerEvents: AgentOfferEvent[];
  messageKind: AgentPerson["messageKind"]; reason: string | null; channel: AgentChannel | null;
  email: string | null; emailSource: AgentEmailSource | null; emailLookup: AgentEmailLookup | null;
  language: "ko" | "en" | null;
  /** What the agent read about them (profile.ts): a 프로필 읽기 adds to it once. */
  profileText: string | null;
  /** Who they are, as a job-page request's facts step read it from their CV or LinkedIn profile (agent/request.server.ts). */
  name: string | null; headline: string | null; location: string | null; currentCompany: string | null;
  /** A job-page request's facts (method 'request'; agent/request.server.ts). */
  request: AgentJobPageRequest;
  draftSubject: string | null; draftBody: string | null; mailId: string | null; followupMailId: string | null;
  /** The 설정 묶음 the first mail was written with. */
  mailConfigId: string | null;
  sentBy: string | null; sentAt: string | null; skipReason: string | null;
  repliedAt: string | null; followupDueAt: string | null; endedAt: string | null;
  /** Tries of a step that failed for a passing reason, and when the next may run (agent/tickRules.ts). */
  attempts: number; retryAt: string | null;
  addCostUsd: number;
}>;

const COLUMNS: Record<Exclude<keyof AgentPersonPatch, "addCostUsd">, string> = {
  status: "status", excludeReason: "exclude_reason", postings: "postings", offerEvents: "offer_events", messageKind: "message_kind",
  reason: "reason", channel: "channel", email: "email", emailSource: "email_source", emailLookup: "email_lookup",
  language: "language", profileText: "profile_text",
  name: "name", headline: "headline", location: "location", currentCompany: "current_company", request: "request",
  draftSubject: "draft_subject", draftBody: "draft_body", mailId: "mail_id", followupMailId: "followup_mail_id",
  mailConfigId: "mail_config_id", sentBy: "sent_by", sentAt: "sent_at", skipReason: "skip_reason",
  repliedAt: "replied_at", followupDueAt: "followup_due_at", endedAt: "ended_at",
  attempts: "attempts", retryAt: "retry_at",
};

/**
 * Changes a person and adds one timeline line, in one statement. `expect`: only when the row is still in one of
 * these statuses (a second click or a second worker finds it moved on and changes nothing; returns null).
 * `lookupRunId`: only while that email lookup is still running on the row (two ticks settling it record it once).
 */
export async function updateAgentPerson(
  id: string,
  patch: AgentPersonPatch,
  event: {
    kind: AgentEventKind; by: string; note?: string | null; postings?: readonly string[];
    ab?: Readonly<Record<string, string>>; tz?: string | null;
  } | null,
  expect?: readonly AgentStatus[],
  guard?: { lookupRunId?: string | null },
): Promise<AgentPerson | null> {
  const values: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(COLUMNS) as Array<[Exclude<keyof AgentPersonPatch, "addCostUsd">, string]>) {
    if (patch[key] !== undefined) values[column] = patch[key];
  }
  const line = event ? [{
    at: new Date().toISOString(), kind: event.kind, by: event.by, ...(event.note ? { note: event.note } : {}),
    ...(event.postings?.length ? { postings: [...event.postings] } : {}),
    ...(event.ab && Object.keys(event.ab).length ? { ab: { ...event.ab } } : {}),
    ...(event.tz ? { tz: event.tz } : {}),
  }] : [];
  const [row] = await gtmWrite(async (sql) => {
    const sets = Object.entries(values).map(([column, value]) =>
      (column === "postings" || column === "email_lookup" || column === "offer_events" || column === "request") && value !== null
        ? sql`${sql(column)} = ${sql.json(value as never)}`
        : sql`${sql(column)} = ${value as never}`);
    const assignments = [
      ...sets,
      sql`events = events || ${sql.json(line)}`,
      sql`cost_usd = cost_usd + ${patch.addCostUsd ?? 0}`,
      sql`updated_at = now()`,
    ].reduce((all, part, index) => (index ? sql`${all}, ${part}` : part));
    return sql<PersonRow[]>`
      update public.gtm_agent_people set ${assignments}
      where id = ${id}::uuid ${expect?.length ? sql`and status = any(${expect as string[]}::text[])` : sql``}
        ${guard?.lookupRunId ? sql`and email_lookup->>'state' = 'running' and email_lookup->>'runId' = ${guard.lookupRunId}` : sql``}
      returning *
    `;
  });
  return row ? mapAgentPerson(row) : null;
}

export async function readAgentPerson(id: string): Promise<AgentPerson | null> {
  const [row] = await gtmRead((sql) => sql<PersonRow[]>`select * from public.gtm_agent_people where id = ${id}::uuid`);
  return row ? mapAgentPerson(row) : null;
}

/**
 * People of one status (the run's next batch): the newest signal first (people act within days of posting; an
 * applicant's signal is when they applied), those without a date last, then the oldest row first.
 */
export async function listAgentPeopleByStatus(status: AgentStatus, limit: number, runId?: string | null): Promise<AgentPerson[]> {
  const rows = await gtmRead((sql) => sql<PersonRow[]>`
    select * from public.gtm_agent_people
    where status = ${status} ${runId ? sql`and run_id = ${runId}::uuid` : sql``}
    -- Applicants first, then the clearest job-seeking signals (a paid lookup goes to them first: 10 a day), newest.
    order by (method = 'applicant') desc, signal_score desc nulls last, signal_at desc nulls last, created_at limit ${limit}::int
  `);
  return rows.map(mapAgentPerson);
}

/**
 * The approved people waiting to go out, newest signal first (no signal last), then the one waiting longest: only
 * what deciding this tick's mails needs (agent/sendTiming.ts planSends); the chosen ones are read in full.
 */
export async function listAgentSendQueue(limit: number): Promise<Array<{
  id: string; channel: AgentQueueKey; signalAt: string | null; updatedAt: string;
  /** Where they are and the mail's language: their own send window (agent/sendZones.ts). */
  location: string | null; language: "ko" | "en" | null;
  /** How they were found (agent/channels.ts queueRank). */
  method: string | null;
}>> {
  const rows = await gtmRead((sql) => sql<Array<{
    id: string; channel: AgentQueueKey; signal_at: string | Date | null; updated_at: string | Date; location: string | null; language: "ko" | "en" | null;
    method: string | null;
  }>>`
    select p.id, ${laneSql(sql, "p")} as channel, p.signal_at, p.updated_at, p.location, p.language, p.method
    from public.gtm_agent_people p
    -- A job-page request's mail goes right away (agent/request.server.ts), never through the paced queue.
    where p.status = 'approved' and p.method <> 'request'
    -- The customer Roles' people go first (agent/channels.ts queueRank): they are never past the lookahead.
    order by (p.search_group = ${CUSTOMER_ROLE_GROUP}) is true desc, p.signal_at desc nulls last, p.updated_at limit ${limit}::int
  `);
  return rows.map((row) => ({
    id: row.id, channel: row.channel, signalAt: iso(row.signal_at), updatedAt: iso(row.updated_at) ?? "",
    location: row.location ?? null, language: row.language ?? null, method: row.method ?? null,
  }));
}

/**
 * Email lookups started and not ended yet, of any run, the longest running first: each tick looks at them whatever
 * run it works on (a lookup's estimate is in the spend log from its start, so nothing is kept aside here).
 */
export async function listRunningEmailLookups(limit: number): Promise<AgentPerson[]> {
  const rows = await gtmRead((sql) => sql<PersonRow[]>`
    select * from public.gtm_agent_people
    where status in ('found', 'matched') and email_lookup->>'state' = 'running'
    order by email_lookup->>'startedAt' nulls first, created_at limit ${limit}::int
  `);
  return rows.map(mapAgentPerson);
}

/**
 * The run's people a tick may move on: found, or matched (the mail not written yet), neither waiting on an email lookup
 * (a matched person's paid lookup runs across ticks) nor waiting for a retry. Each channel gives at most its room
 * (`room`: people left today per channel, a channel not named has no limit, 0 for one that is off), so one busy channel
 * never fills the list; in the queue's order (agent/channels.ts queueRank), then the newest signal.
 */
export async function listAgentPeopleToHandle(runId: string, limit: number, room: Partial<Record<AgentQueueKey, number>> = {}): Promise<AgentPerson[]> {
  const rows = await gtmRead((sql) => sql<PersonRow[]>`
    select * from (
      select p.*, row_number() over (partition by ${laneSql(sql, "p")} order by p.signal_at desc nulls last, p.created_at) as channel_n,
        ${laneSql(sql, "p")} as queue_channel
      from public.gtm_agent_people p
      where p.run_id = ${runId}::uuid and p.status in ('found', 'matched')
        -- Job-page requests have their own step (agent/request.server.ts), with their own rules.
        and p.method <> 'request'
        and (p.retry_at is null or p.retry_at <= now())
        and coalesce(p.email_lookup->>'state', '') <> 'running'
    ) p
    where p.channel_n <= coalesce((${sql.json(room as never)}::jsonb ->> p.queue_channel)::int, 2147483647)
    -- The queue's order (agent/channels.ts queueRank), but the customer Roles' people after the dated ones (1.5): their
    -- mails go first, yet they are written days ahead, while a dated person's 24 hours run.
    order by (case when p.queue_channel = ${CUSTOMER_LANE} then 1.5
        else (case when p.signal_at is null then 2 else 0 end)
          + (case when p.queue_channel = any(${[...FILL_CHANNELS]}::text[]) or p.method = 'open_to_work_profile' then 1 else 0 end) end),
      p.signal_at desc nulls last, p.created_at
    limit ${limit}::int
  `);
  return rows.map(mapAgentPerson);
}

/**
 * Whether the interest mails have something new this tick (run.server.ts interestMailsThisTick; the rest of the time
 * they are looked at each half hour): a candidate's agreement Ashley decided in the last `freshMinutes`. A reply
 * waiting for its company mail no longer makes every tick look: Ashley's tick sends that mail itself
 * (ashleyAgent.ts sendCompanyAsks, Shaun 12/7), and the 24 hours such a reply can wait made the full pass run every
 * 5 minutes.
 */
export async function interestMailsDue(freshMinutes: number): Promise<boolean> {
  const [row] = await gtmRead((sql) => sql<Array<{ due: boolean }>>`
    select exists (
      select 1 from public.gtm_agent_messages c
      where c.direction = 'inbound' and jsonb_array_length(c.signals) > 0
        and c.decided_at >= now() - make_interval(mins => ${freshMinutes}::int)
    ) as due
  `);
  return Boolean(row?.due);
}

/** Written mails waiting to go out (test people left out: their mails do not count on the cap). */
export async function countAgentSendQueue(days: number, scope: FollowupQueueScope): Promise<{ all: number; dated: number }> {
  const [row] = await gtmRead((sql) => sql<Array<{ all: number; dated: number }>>`
    select count(*)::int as all, count(*) filter (where p.signal_at is not null or p.status = 'sent')::int as dated
    from public.gtm_agent_people p
    where not p.is_test and ${laneSql(sql, "p")} = any(${scope.lanes}::text[]) and (
      -- A job-page request's first mail never waits in the queue (agent/request.server.ts); the customer Roles' first
      -- mails have their own (agent/customerRoles.ts customerRoleRoom). A written mail of a lane that is off does not go.
      (p.status = 'approved' and p.method <> 'request' and p.search_group is distinct from ${CUSTOMER_ROLE_GROUP})
      -- The follow-ups due within the same days take the same cap (Shaun 11/23: written mails must still fit), only the
      -- ones the follow-up step would send (agent/followupGate.ts followupQueueScope, Shaun 12/21; run.server.ts
      -- followUps ends the rest without a mail).
      or (p.status = 'sent' and p.followup_mail_id is null
        and p.followup_due_at <= now() + make_interval(days => ${days}::int)
        and p.followup_due_at >= now() - make_interval(days => ${FOLLOWUP_MAX_LATE_DAYS}::int)
        and not (p.events @> '[{"kind":"followup_sent"}]'::jsonb)
        and (p.replied_at is not null or p.events @> '[{"kind":"clicked"}]'::jsonb
          or (p.method <> 'request' and exists (
            select 1 from public.gtm_mails m where m.id = p.mail_id and m.first_opened_at is not null)))
        and not exists (
          select 1 from public.gtm_mails m where m.id = p.mail_id
            and lower(btrim(m.from_email)) = any(${scope.retiredMailboxes}::text[]))))
  `);
  return { all: Number(row?.all ?? 0), dated: Number(row?.dated ?? 0) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Roles among `postings` that are no longer open (gone, expired, or not active any more), lower-cased. */
export async function closedRoleIds(postings: readonly AgentPosting[]): Promise<Set<string>> {
  const ids = [...new Set(postings.map((posting) => posting.roleId).filter((id): id is string => Boolean(id && UUID.test(id))))];
  if (!ids.length) return new Set();
  const rows = await gtmRead((sql) => sql<Array<{ role_id: string }>>`
    select wanted.id::text as role_id
    from unnest(${ids}::uuid[]) as wanted(id)
    left join public.company_roles r on r.role_id = wanted.id
    where r.role_id is null or coalesce(r.is_expired, false) or (r.expires_at is not null and r.expires_at <= now())
      or coalesce(lower(btrim(r.status)), 'active') not in ('active', 'top_priority')
  `);
  return new Set(rows.map((row) => row.role_id.toLowerCase()));
}

/** The person's postings with the closed ones marked by lower-cased Role id (tickRules.ts stillOpenPostings compares as stored). */
export function closedOf(postings: readonly AgentPosting[], closed: ReadonlySet<string>): Set<string> {
  return new Set(postings.flatMap((posting) => (posting.roleId && closed.has(posting.roleId.toLowerCase()) ? [posting.roleId] : [])));
}

/** The Ops user background mails are logged under (gtm_mails.sent_by): whoever last saved the settings. */
export async function readAgentSenderUser(): Promise<string | null> {
  const [row] = await gtmRead((sql) => sql<Array<{ updated_by: string | null }>>`select updated_by from public.gtm_agent_settings where id`);
  return row?.updated_by ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Runs

export type AgentRunKind = "daily" | "import" | "manual";
export type AgentRun = {
  id: string; runDate: string; kind: AgentRunKind; status: "queued" | "running" | "done" | "failed" | "stopped";
  counts: Record<string, number>; costUsd: number; error: string | null; isTest: boolean; createdAt: string;
  startedAt: string | null; finishedAt: string | null;
  /** The 설정 묶음 the run started with, and the ones its ticks ran with, in order (setAgentRunConfig). */
  configId: string | null; configIds: string[];
};

export type RunRow = {
  id: string; run_date: string | Date; kind: AgentRunKind; status: AgentRun["status"]; counts: Record<string, number> | null;
  cost_usd: string | number; error: string | null; is_test: boolean; created_at: string | Date;
  started_at: string | Date | null; finished_at: string | Date | null;
  /** Missing before the columns are there. */
  config_id?: string | null; config_ids?: string[] | null;
};

export const mapRun = (row: RunRow): AgentRun => ({
  id: row.id,
  runDate: typeof row.run_date === "string" ? row.run_date.slice(0, 10) : row.run_date.toISOString().slice(0, 10),
  kind: row.kind, status: row.status, counts: row.counts ?? {}, costUsd: Number(row.cost_usd), error: row.error,
  isTest: row.is_test, createdAt: iso(row.created_at) ?? "", startedAt: iso(row.started_at), finishedAt: iso(row.finished_at),
  configId: row.config_id ?? null, configIds: row.config_ids ?? [],
});

/** A new run; `configId`: the 설정 묶음 it starts with when it brings people at once (an upload). */
export async function createAgentRun(args: {
  kind: AgentRunKind; runDate: string; isTest: boolean; createdBy: string | null; configId?: string | null;
}): Promise<AgentRun> {
  const configId = args.configId ?? null;
  const [row] = await gtmWrite((sql) => sql<RunRow[]>`
    insert into public.gtm_agent_runs (run_date, kind, is_test, created_by, config_id, config_ids)
    values (${args.runDate}::date, ${args.kind}, ${args.isTest}, ${args.createdBy}::uuid, ${configId},
      ${configId ? [configId] : []}::text[])
    returning *
  `);
  return mapRun(row);
}

/**
 * The 설정 묶음 a tick runs the run with: the run's first stays its config_id, and config_ids gets it added whenever it
 * differs from the last tick's (settings saved in the middle of the run, an instruction or rule changed by a deploy),
 * so its last one is the one in use and a change back shows as one more. code_version is the deployed code the last
 * tick ran (agent/config.ts agentCodeVersion), kept apart from the 설정 묶음.
 */
export async function setAgentRunConfig(runId: string, configId: string, codeVersion: string): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set config_id = coalesce(config_id, ${configId}),
      config_ids = case when config_ids[cardinality(config_ids)] is distinct from ${configId}
        then config_ids || ${configId}::text else config_ids end,
      code_version = ${codeVersion}
    where id = ${runId}::uuid
      and (config_ids[cardinality(config_ids)] is distinct from ${configId} or code_version is distinct from ${codeVersion})
  `);
}

/** The Korea-time day's run, made once (two dispatchers around midnight: the unique index keeps one). */
export async function ensureDailyAgentRun(day: string): Promise<void> {
  await gtmWrite((sql) => sql`
    insert into public.gtm_agent_runs (run_date, kind, is_test) values (${day}::date, 'daily', false)
    on conflict (run_date) where kind = 'daily' and not is_test do nothing
  `);
}

/**
 * Today's run (ensureDailyAgentRun first), as it is now, without taking its lease: the sending half of the agent's five
 * minutes (run.server.ts runAgentSendTick) writes its counts and spend on it while the working half may hold it.
 */
export async function readDailyAgentRun(day: string): Promise<AgentRun | null> {
  const [row] = await gtmRead((sql) => sql<RunRow[]>`
    select * from public.gtm_agent_runs where run_date = ${day}::date and kind = 'daily' and not is_test limit 1
  `);
  return row ? mapRun(row) : null;
}

/**
 * The send tick's error line on today's run, without its lease (tickRules.ts sendErrorAfterTick): set when the tick had
 * problems, cleared when it had none (only its own line: the work tick's stays).
 */
export async function noteAgentRunSendError(runId: string, error: string | null): Promise<void> {
  await gtmWrite((sql) => error
    ? sql`update public.gtm_agent_runs set error = ${error} where id = ${runId}::uuid`
    : sql`update public.gtm_agent_runs set error = null where id = ${runId}::uuid and starts_with(error, ${SEND_ERROR_PREFIX}::text)`);
}

/**
 * Runs stopped by the old 긴급 중지 (off used to stop every run; now it only turns the agent off) go back to the queue,
 * so their people are handled and today's run carries on (a past day's run only finishes its people). Called when the
 * agent is turned on and by every tick. Returns how many came back.
 */
export async function resumeAgentRuns(): Promise<number> {
  const resumed = await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set status = 'queued', finished_at = null, lease_token = null, lease_expires_at = null
    where status = 'stopped'
    returning id
  `);
  return resumed.length;
}

/** What the next tick on a run that was still leased (its tick never ended) writes on it (agent/tickRules.ts). */
export type LeasedAgentRun = { run: AgentRun; leaseToken: string; expiredLease: boolean };

/**
 * Takes the oldest queued or lease-expired running run for `leaseMs` (one dispatcher at a time works on a run).
 * Returns the run and its lease token, or null when there is nothing to do. A run taken over from an expired lease
 * (its last tick was killed or crashed) gets `killedNote` as its error and killed_ticks + 1, and says so.
 */
export async function leaseAgentRun(leaseMs: number, killedNote: string): Promise<LeasedAgentRun | null> {
  const [row] = await gtmWrite((sql) => sql<Array<RunRow & { lease_token: string; expired_lease: boolean }>>`
    with picked as (
      select id, status as was from public.gtm_agent_runs
      where status = 'queued' or (status = 'running' and lease_expires_at < now())
      -- Turns: today's run every other tick (11/23: 27 uploads taking turns left the day's search one tick in 28,
      -- about every 2 hours 20 minutes), unless it was itself the last one taken (an earlier day's run does not count
      -- as its turn); otherwise the run taken longest ago (never taken first; among those, imports and manual runs,
      -- then a day's run).
      order by (kind = 'daily' and run_date = (now() at time zone 'Asia/Seoul')::date and id is distinct from (
          select last.id from public.gtm_agent_runs last order by last.last_leased_at desc nulls last limit 1
        )) desc,
        last_leased_at nulls first, (kind = 'daily'), created_at limit 1 for update skip locked
    )
    update public.gtm_agent_runs r set status = 'running', lease_token = gen_random_uuid(),
      lease_expires_at = now() + make_interval(secs => ${Math.round(leaseMs / 1000)}::int),
      started_at = coalesce(r.started_at, now()), last_leased_at = now(),
      counts = case when picked.was = 'running'
        then r.counts || jsonb_build_object('killed_ticks', coalesce((r.counts ->> 'killed_ticks')::numeric, 0) + 1)
        else r.counts end,
      error = case when picked.was = 'running' then ${killedNote} else r.error end
    from picked
    where r.id = picked.id
    returning r.*, (picked.was = 'running') as expired_lease
  `);
  return row ? { run: mapRun(row), leaseToken: row.lease_token, expiredLease: Boolean(row.expired_lease) } : null;
}

/** A finished run whose person went back to the start (an expired mail written again) is picked up again. */
export async function requeueAgentRun(runId: string): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set status = 'queued' where id = ${runId}::uuid and status = 'done'
  `);
}

/**
 * Adds numbers to a run's counts in the database (each key + its value), so writes in the middle of a tick and the
 * lease's end never overwrite each other.
 */
export async function addAgentRunCounts(runId: string, added: Record<string, number>): Promise<void> {
  if (!Object.keys(added).length) return;
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set counts = counts || ${addedCounts(sql, added)} where id = ${runId}::uuid
  `);
}

/** counts || {key: counts[key] + value} for every key of `added` (to the millionth), as one jsonb expression. */
function addedCounts(sql: GtmWriteSql, added: Record<string, number>) {
  const clean = Object.fromEntries(Object.entries(added).filter(([, value]) => Number.isFinite(Number(value))).map(([key, value]) => [key, Number(value)]));
  return sql`coalesce((
    select jsonb_object_agg(a.key, trim_scale(round(coalesce((counts ->> a.key)::numeric, 0) + a.value::numeric, 6)))
    from jsonb_each_text(${sql.json(clean)}::jsonb) a
  ), '{}'::jsonb)`;
}

/**
 * Ends the lease: done / failed / stopped, or back to queued when more work is left for the next tick. `addCounts`
 * add to the run's counts. The run's error stays until a tick clears it (`clearError`: a tick without problems; the
 * send tick's line, tickRules.ts SEND_ERROR_PREFIX, is cleared only by the send tick); `error` replaces it.
 */
export async function releaseAgentRun(args: {
  id: string; leaseToken: string; status: "queued" | "done" | "failed" | "stopped"; addCounts?: Record<string, number>;
  addCostUsd?: number; error?: string | null; clearError?: boolean;
}): Promise<void> {
  // "done" is checked again here: the send tick may have sent one of the run's people back to the start (an expired
  // mail written again) after the work tick counted what was left, and requeueAgentRun skips a run still leased.
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs r set status = n.status, lease_token = null, lease_expires_at = null,
      counts = r.counts || ${addedCounts(sql, args.addCounts ?? {})}, cost_usd = r.cost_usd + ${args.addCostUsd ?? 0},
      error = case when ${args.clearError ?? false}::boolean and not coalesce(starts_with(r.error, ${SEND_ERROR_PREFIX}::text), false) then null
        else coalesce(${args.error ?? null}::text, r.error) end,
      finished_at = case when n.status in ('done', 'failed', 'stopped') then now() else r.finished_at end
    from (
      select case when ${args.status}::text = 'done' and exists (
        select 1 from public.gtm_agent_people p where p.run_id = ${args.id}::uuid and p.status in ('found', 'matched')
      ) then 'queued' else ${args.status}::text end as status
    ) n
    where r.id = ${args.id}::uuid and r.lease_token = ${args.leaseToken}::uuid
  `);
}

/**
 * One source's entries in earlier runs' signal logs (gtm_agent_runs.signal_log[source]), newest search first, the
 * given run left out (null: none left out, for a repeating search whose earlier passes today are in its own run), with
 * their run and every source the run searched. Raw jsonb without the judged fingerprints (not read here, and thousands
 * in a repeating search's run): signals.ts readSignalLogEntry checks each one.
 */
export async function readSignalLogs(source: string, exceptRunId: string | null, limit: number): Promise<Array<{ runId: string; entry: unknown; sources: string[] }>> {
  const rows = await gtmRead((sql) => sql<Array<{ run_id: string; entry: unknown; sources: string[] | null }>>`
    select id::text as run_id, (signal_log -> ${source}::text) - 'judged' as entry,
      (select array_agg(key) from jsonb_object_keys(signal_log) key) as sources
    from public.gtm_agent_runs
    where signal_log -> ${source}::text is not null and (${exceptRunId}::uuid is null or id <> ${exceptRunId}::uuid)
    order by signal_log -> ${source}::text ->> 'at' desc nulls last, created_at desc
    limit ${limit}::int
  `);
  return rows.map((row) => ({ runId: row.run_id, entry: row.entry, sources: row.sources ?? [] }));
}

/**
 * What became of the people the given runs' searches found (uploaded applicants left out), by run, the place they
 * were found and the query that found them (null before it was kept): how many, how many had a fitting
 * postings, how many fewer (no_fit), how many were mailed. signals.ts historyOutcomes reads them per search.
 */
export async function readSearchOutcomes(runIds: readonly string[]): Promise<SearchOutcomeRow[]> {
  if (!runIds.length) return [];
  const rows = await gtmRead((sql) => sql<Array<{
    run_id: string; source: string; search_query: string | null; people: number; fits: number; no_fit: number; sent: number;
  }>>`
    select run_id::text as run_id, source, search_query, count(*)::int as people,
      count(*) filter (where jsonb_typeof(postings) = 'array' and jsonb_array_length(postings) >= 1 and status <> 'no_fit')::int as fits,
      count(*) filter (where status = 'no_fit')::int as no_fit,
      count(*) filter (where sent_at is not null)::int as sent
    from public.gtm_agent_people
    where run_id = any(${[...runIds]}::uuid[]) and method <> 'applicant'
    group by 1, 2, 3
  `);
  return rows.map((row) => ({
    runId: row.run_id, source: row.source, query: row.search_query, people: row.people, fits: row.fits, noFit: row.no_fit, sent: row.sent,
  }));
}

/** The demand a run read (gtm_agent_runs.signal_log.demand, demand.ts DemandSummary), raw; null when none yet. */
export async function readRunDemand(runId: string): Promise<unknown> {
  const [row] = await gtmRead((sql) => sql<Array<{ demand: unknown }>>`
    select signal_log -> 'demand' as demand from public.gtm_agent_runs where id = ${runId}::uuid
  `);
  return row?.demand ?? null;
}

/** Keeps the demand a run read on it, for its later searches and /ops (one key of signal_log, the rest unchanged). */
export async function writeRunDemand(runId: string, demand: DemandSummary): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set signal_log = signal_log || jsonb_build_object('demand', ${sql.json(demand as never)}::jsonb)
    where id = ${runId}::uuid
  `);
}

/** The day's search budget split a run keeps (gtm_agent_runs.signal_log.budget, budget.ts BudgetPlan), raw; null when none yet. */
export async function readRunBudget(runId: string): Promise<unknown> {
  const [row] = await gtmRead((sql) => sql<Array<{ budget: unknown }>>`
    select signal_log -> 'budget' as budget from public.gtm_agent_runs where id = ${runId}::uuid
  `);
  return row?.budget ?? null;
}

/** Keeps the day's search budget split on the run, for its later searches and the next days' plans. */
export async function writeRunBudget(runId: string, plan: BudgetPlan): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set signal_log = signal_log || jsonb_build_object('budget', ${sql.json(plan as never)}::jsonb)
    where id = ${runId}::uuid
  `);
}

/** What an uploaded applicant file brought (the 검색 기록 line of its import run), kept on the run's log under "upload". */
export type AgentUploadSummary = { fileName: string; rows: number; newPeople: number; alreadyKnown: number; withEmail: number; at: string };

export async function writeRunUpload(runId: string, upload: AgentUploadSummary): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set signal_log = signal_log || jsonb_build_object('upload', ${sql.json(upload as never)}::jsonb)
    where id = ${runId}::uuid
  `);
}

/**
 * Keeps one source's search log on the run (signal_log[source] = entry, with the 설정 묶음 the search ran with as
 * configId). A second search of the source in the same run (a retry after the time limit) replaces its fields, but
 * the pages judged by both stay listed (`judged`), so later runs skip them all; a repeating search passes its passes
 * merged (signals.ts mergeSignalLogEntries). Fields the entry does not have stay (startedAt: markSearchPassStart).
 */
export async function writeSignalLog(runId: string, source: string, entry: SignalLogEntry, configId: string | null): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set signal_log = signal_log || jsonb_build_object(${source}::text,
      coalesce(case when jsonb_typeof(signal_log -> ${source}::text) = 'object' then signal_log -> ${source}::text end, '{}'::jsonb)
      || ${sql.json(entry as never)}::jsonb || jsonb_build_object('configId', ${configId}::text) || jsonb_build_object('judged', (
        select coalesce(jsonb_agg(distinct print), '[]'::jsonb) from (
          select jsonb_array_elements_text(case when jsonb_typeof(signal_log -> ${source}::text -> 'judged') = 'array'
            then signal_log -> ${source}::text -> 'judged' else '[]'::jsonb end) as print
          union
          select jsonb_array_elements_text(${sql.json((entry.judged ?? []) as never)}::jsonb)
        ) prints
      )))
    where id = ${runId}::uuid
  `);
}

/**
 * When a pass of a repeating search starts (signals.ts isStreamSearch): signal_log[source].startedAt, written before
 * the pass runs, so a pass the route kills still counts for the gap (tickRules.ts streamPassDue).
 */
export async function markSearchPassStart(runId: string, source: string, at: Date): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_agent_runs set signal_log = coalesce(signal_log, '{}'::jsonb) || jsonb_build_object(${source}::text,
      coalesce(case when jsonb_typeof(signal_log -> ${source}::text) = 'object' then signal_log -> ${source}::text end, '{}'::jsonb)
      || jsonb_build_object('startedAt', ${at.toISOString()}::text))
    where id = ${runId}::uuid
  `);
}

/** When the last pass of each of these searches started in the run (markSearchPassStart), or null (none yet). */
export async function readSearchPassStarts(runId: string, sources: readonly string[]): Promise<Record<string, string | null>> {
  if (!sources.length) return {};
  const rows = await gtmRead((sql) => sql<Array<{ source: string; started_at: string | null }>>`
    select s.source, r.signal_log -> s.source ->> 'startedAt' as started_at
    from public.gtm_agent_runs r cross join unnest(${[...sources]}::text[]) as s(source)
    where r.id = ${runId}::uuid
  `);
  return Object.fromEntries(sources.map((source) => [source, rows.find((row) => row.source === source)?.started_at ?? null]));
}

/** One source's log in one run, without its judged fingerprints (raw: signals.ts readSignalLogEntry checks it), or null. */
export async function readRunSignalLog(runId: string, source: string): Promise<unknown> {
  const [row] = await gtmRead((sql) => sql<Array<{ entry: unknown }>>`
    select (signal_log -> ${source}::text) - 'judged' as entry from public.gtm_agent_runs where id = ${runId}::uuid
  `);
  return row?.entry ?? null;
}

/**
 * What the search remembers from the last `days` days (signals.ts RECENT_MEMORY_DAYS): every key of the people found
 * (any run, any status), and the pages judged (fingerprints from the runs' signal logs, and the pages people were
 * found on). A search keeps neither again.
 */
export async function readSignalMemory(days: number): Promise<{ keys: Set<string>; urls: Set<string> }> {
  return gtmRead(async (sql) => {
    const people = await sql<Array<{ person_key: string; email: string | null; profile_url: string | null; contact_url: string | null; signal_url: string | null }>>`
      select person_key, email, profile_url, contact_url, signal_url from public.gtm_agent_people
      where created_at > now() - make_interval(days => ${days}::int)
    `;
    const judged = await sql<Array<{ print: string }>>`
      select distinct jsonb_array_elements_text(e.value -> 'judged') as print
      from public.gtm_agent_runs r
      cross join lateral jsonb_each(case when jsonb_typeof(r.signal_log) = 'object' then r.signal_log else '{}'::jsonb end) e
      where r.created_at > now() - make_interval(days => ${days}::int)
        and jsonb_typeof(e.value) = 'object' and jsonb_typeof(e.value -> 'judged') = 'array'
    `;
    const keys = new Set(people.flatMap((row) => personMemoryKeys({
      personKey: row.person_key, email: row.email, profileUrl: row.profile_url, contactUrl: row.contact_url,
    })));
    const urls = new Set([
      ...judged.map((row) => row.print),
      ...people.flatMap((row) => (row.signal_url ? [urlFingerprint(row.signal_url)] : [])),
    ]);
    return { keys, urls };
  });
}

/**
 * A Korea-time day's spend, from the spend log (agent/spend.ts): every paid step logs its cost the moment it is spent,
 * on that day, whatever run it belongs to. Test runs count too (the money is real). The daily cap and /ops #5 read it.
 */
export async function agentCostToday(sql: GtmReadSql, kstDay: string): Promise<number> {
  // Ashley's replies (step reply, their re-searches too) have no cost cap (Shaun 11/22): not counted here.
  const [row] = await sql<Array<{ usd: string | number | null }>>`
    select coalesce(sum(usd), 0) as usd from public.gtm_agent_spend where spent_day = ${kstDay}::date and step <> 'reply'
  `;
  return Number(row?.usd ?? 0);
}
