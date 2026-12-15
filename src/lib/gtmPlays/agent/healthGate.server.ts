import "server-only";

import { gtmRead } from "../db.server";
import { agentAlert } from "./alerts.server";
import { domainsToStop, mailboxHealthReason, type MailboxHealthStats, type RateWindow } from "./healthGate";
import { latestSeedChecksByMailbox } from "./seedChecks.server";
import { cleanSenderEmail, senderBraked, senderDomain, sendsNew, type SenderBrake } from "./senders";
import { brakeAgentSender, readSenderBrakes } from "./store.server";
import type { AgentSettings } from "./types";

/**
 * #5 메일함 건강 게이트 on the server (rules in agent/healthGate.ts): reads each sending mailbox's numbers, stops the
 * ones that show a sign through their brake (store.server.ts brakeAgentSender: off with why, a new settings version) and
 * says so in Slack (#gtm-talent, as a mailbox's brake), then stops the rest of a domain whose mailboxes are half or more
 * stopped. Run by the send tick after the bounce/complaint brake (run.server.ts brakeIfNeeded). Returns the mailboxes it
 * stopped (the tick takes them off its settings) and any problem; throws when the numbers cannot be read (the tick says so).
 */

const emptyWindow = (): RateWindow => ({ recentSent: 0, recentHits: 0, baseSent: 0, baseHits: 0 });
const emptyStats = (): MailboxHealthStats => ({ visit: emptyWindow(), unsubscribe: { sent: 0, unsubscribed: 0 }, reply: emptyWindow() });

/** As text (a JS Date parameter cannot be -infinity); "" is no restart. */
function sinceOf(brake: SenderBrake | undefined): string {
  const since = brake?.since ?? "";
  return Number.isFinite(Date.parse(since)) ? new Date(since).toISOString() : "";
}

type StatsRow = {
  email: string;
  visit_recent_sent: number; visit_recent_hits: number; visit_base_sent: number; visit_base_hits: number;
  unsub_sent: number; unsub_hits: number;
  reply_recent_sent: number; reply_recent_hits: number; reply_base_sent: number; reply_base_hits: number;
};

/** Each mailbox's numbers (agent/healthGate.ts windows), counted from its `since`; and each domain's visit numbers. */
export async function mailboxHealthStats(
  emails: readonly string[], brakes: Readonly<Record<string, SenderBrake>>,
): Promise<{ byMailbox: Map<string, MailboxHealthStats>; byDomain: Map<string, RateWindow> }> {
  const list = [...new Set(emails.map(cleanSenderEmail).filter(Boolean))];
  if (!list.length) return { byMailbox: new Map(), byDomain: new Map() };
  const sinces = list.map((email) => sinceOf(brakes[email]));
  const rows = await gtmRead((sql) => sql<StatsRow[]>`
    with s as (
      select email, greatest(coalesce(nullif(since, '')::timestamptz, '-infinity'::timestamptz),
        coalesce((select brake_since from public.gtm_agent_settings where id), '-infinity'::timestamptz)) as since
      from unnest(${list}::text[], ${sinces}::text[]) as s(email, since)
    ),
    mails as (
      select lower(btrim(m.from_email)) as email, m.created_at, m.first_opened_at, m.unsubscribed_at,
        (p.mail_id = m.id) as first_mail, p.replied_at,
        split_part(lower(btrim(m.to_email)), '@', 2) in ('gmail.com', 'googlemail.com') as personal_gmail
      from public.gtm_mails m join public.gtm_agent_people p on p.id = m.agent_person_id
      where m.campaign = 'agent' and m.audience = 'candidate' and m.status = 'sent'
        and not coalesce(p.is_test, false) and p.method is distinct from 'request'
        and m.created_at > now() - interval '24 days'
        and lower(btrim(m.from_email)) = any(${list}::text[])
    )
    select s.email,
      count(*) filter (where k.first_mail and k.personal_gmail and k.created_at >= s.since
        and k.created_at between now() - interval '72 hours' and now() - interval '24 hours')::int as visit_recent_sent,
      count(*) filter (where k.first_mail and k.personal_gmail and k.created_at >= s.since
        and k.created_at between now() - interval '72 hours' and now() - interval '24 hours'
        and k.first_opened_at < k.created_at + interval '24 hours')::int as visit_recent_hits,
      count(*) filter (where k.first_mail and k.personal_gmail
        and k.created_at >= now() - interval '24 hours' - interval '9 days' and k.created_at < now() - interval '72 hours')::int as visit_base_sent,
      count(*) filter (where k.first_mail and k.personal_gmail
        and k.created_at >= now() - interval '24 hours' - interval '9 days' and k.created_at < now() - interval '72 hours'
        and k.first_opened_at < k.created_at + interval '24 hours')::int as visit_base_hits,
      count(*) filter (where k.created_at >= s.since and k.created_at > now() - interval '7 days')::int as unsub_sent,
      count(*) filter (where k.created_at >= s.since and k.created_at > now() - interval '7 days' and k.unsubscribed_at is not null)::int as unsub_hits,
      count(*) filter (where k.first_mail and k.created_at >= s.since
        and k.created_at between now() - interval '48 hours' - interval '7 days' and now() - interval '48 hours')::int as reply_recent_sent,
      count(*) filter (where k.first_mail and k.created_at >= s.since
        and k.created_at between now() - interval '48 hours' - interval '7 days' and now() - interval '48 hours'
        and k.replied_at < k.created_at + interval '48 hours')::int as reply_recent_hits,
      count(*) filter (where k.first_mail
        and k.created_at >= now() - interval '48 hours' - interval '21 days' and k.created_at < now() - interval '48 hours' - interval '7 days')::int as reply_base_sent,
      count(*) filter (where k.first_mail
        and k.created_at >= now() - interval '48 hours' - interval '21 days' and k.created_at < now() - interval '48 hours' - interval '7 days'
        and k.replied_at < k.created_at + interval '48 hours')::int as reply_base_hits
    from s left join mails k on k.email = s.email
    group by s.email
  `);
  const byMailbox = new Map<string, MailboxHealthStats>();
  const byDomain = new Map<string, RateWindow>();
  for (const row of rows) {
    const visit: RateWindow = {
      recentSent: Number(row.visit_recent_sent), recentHits: Number(row.visit_recent_hits),
      baseSent: Number(row.visit_base_sent), baseHits: Number(row.visit_base_hits),
    };
    byMailbox.set(row.email, {
      visit,
      unsubscribe: { sent: Number(row.unsub_sent), unsubscribed: Number(row.unsub_hits) },
      reply: {
        recentSent: Number(row.reply_recent_sent), recentHits: Number(row.reply_recent_hits),
        baseSent: Number(row.reply_base_sent), baseHits: Number(row.reply_base_hits),
      },
    });
    // The domain's visits: its mailboxes' added up (each counted from its own restart).
    const domain = senderDomain(row.email);
    const total = byDomain.get(domain) ?? emptyWindow();
    byDomain.set(domain, {
      recentSent: total.recentSent + visit.recentSent, recentHits: total.recentHits + visit.recentHits,
      baseSent: total.baseSent + visit.baseSent, baseHits: total.baseHits + visit.baseHits,
    });
  }
  return { byMailbox, byDomain };
}

/**
 * The gate, once a send tick (agent/healthGate.ts): each mailbox that sends new mail and shows a sign is stopped with
 * why; then each domain with half or more of its mailboxes stopped stops the rest. Returns the mailboxes stopped now.
 */
export async function checkSenderHealth(settings: Pick<AgentSettings, "senders" | "handoffSlackUserId">): Promise<{
  braked: string[]; lines: string[];
}> {
  const listed = settings.senders ?? [];
  const on = listed.filter(sendsNew);
  if (!on.length) return { braked: [], lines: [] };
  const brakes = await readSenderBrakes();
  const [{ byMailbox, byDomain }, seeds] = await Promise.all([
    mailboxHealthStats(on.map((sender) => sender.email), brakes),
    latestSeedChecksByMailbox(on.map((sender) => sender.email), 3),
  ]);
  const braked: string[] = [];
  const lines: string[] = [];
  for (const sender of on) {
    const since = Date.parse(sinceOf(brakes[sender.email]) || "");
    // Its latest finished check, only when it finished after Ops last turned it on (that check stopped it, else).
    const seed = (seeds.get(sender.email) ?? []).find((check) => check.status === "done"
      && (!Number.isFinite(since) || Date.parse(check.completedAt ?? check.createdAt) > since)) ?? null;
    const why = mailboxHealthReason({
      mailbox: sender.email, stats: byMailbox.get(sender.email) ?? emptyStats(), domainVisit: byDomain.get(senderDomain(sender.email)) ?? null, seed,
    });
    // An automatic stop (Shaun 12/14): it lifts itself after 2 passing seed checks in a row (12/15) (agent/coldPlan.server.ts).
    if (!why || !(await brakeAgentSender(sender.email, why, { auto: "health" }))) continue;
    braked.push(sender.email);
    lines.push(why);
    console.warn("[gtm-agent] health brake", sender.email, why);
    await agentAlert("sender_brake", why, { key: sender.email, mentionUserId: settings.handoffSlackUserId });
  }
  // The domains: the brakes as they stand now (a mailbox stopped above, or earlier and not turned on again).
  const after = await readSenderBrakes();
  const time = (value: string | null | undefined) => (value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
  const mailboxes = listed.filter((sender) => !sender.retired).map((sender) => ({
    email: sender.email,
    brakedAt: senderBraked(after[sender.email]) ? time(after[sender.email]?.at) : null,
    since: time(after[sender.email]?.since),
    on: sender.enabled && !braked.includes(sender.email),
  }));
  for (const [domain, stop] of domainsToStop(mailboxes)) {
    const stopped: string[] = [];
    for (const email of stop.on) {
      if (await brakeAgentSender(email, stop.reason, { auto: "health" })) stopped.push(email);
    }
    if (!stopped.length) continue;
    braked.push(...stopped);
    lines.push(stop.reason);
    console.warn("[gtm-agent] domain stop", domain, stopped.join(", "));
    await agentAlert("domain_stop", `${stop.reason} (${stopped.join(", ")})`, { key: domain, mentionUserId: settings.handoffSlackUserId });
  }
  return { braked, lines };
}

