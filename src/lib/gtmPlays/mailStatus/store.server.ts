import "server-only";

import { gmailSenderDomains } from "@/lib/contentsEngine/gmail";
import { gtmRead } from "../db.server";
import { kstDay, resolveAgentPeriod, type AgentPeriodInput } from "../agent/period";
import type { GmailSpam } from "../agent/postmaster";
import { readGmailSpam } from "../agent/postmaster.server";
import { REPLY_WINDOW_DAYS } from "../agent/replies";
import { effectiveSenders, senderDomain, senderProvider } from "../agent/senders";
import { recentSenderAddresses } from "../agent/senders.server";
import { readAgentSettings } from "../agent/store.server";
import { buildMailStatusView, type MailBox, type MailStatusFacts, type MailStatusView } from "./model";

/**
 * /ops 메일 현황: the facts for the chosen period (KST days), read only, turned into the view (model.ts).
 * - Resend mail: public.resend_email_events (every mail the account sends; bounces and reports on the day sent).
 * - GTM mailboxes: public.gtm_mails as each mailbox's brake counts them (agent/senders.server.ts).
 * - Service unsubscribes: talent_setting's product-mail and CRM switches, on the day they were turned off; the mails
 *   that carried the link: career_email_messages of those two kinds since each got it.
 * - Gmail: Google Postmaster per domain (postmaster.server.ts keeps a read an hour).
 */

/** Harper's own product mail (career_agent) carries the unsubscribe link from 12/1 (#507), CRM broadcasts from 11/25 14:51. */
const CAREER_LINK_SINCE = "2026-12-01T00:00:00+09:00";
const CRM_LINK_SINCE = "2026-11-25T14:51:00+09:00";

type DayCount = { day: string; n: number };

export async function readMailStatus(input: AgentPeriodInput, now = new Date()): Promise<MailStatusView> {
  const today = kstDay(now);
  const period = resolveAgentPeriod(input, today);
  const start = `${period.from}T00:00:00+09:00`;
  const endDay = new Date(Date.parse(`${period.to}T00:00:00+09:00`) + 86_400_000).toISOString();

  const settings = await readAgentSettings();
  const gmailDomains = gmailSenderDomains();
  const recent = await recentSenderAddresses(REPLY_WINDOW_DAYS);
  const emails = [...new Set([...effectiveSenders(settings).map((sender) => sender.email), ...recent])]
    .map((email) => email.trim().toLowerCase()).filter(Boolean);
  const mailboxes: MailBox[] = emails.map((email) => ({ email, domain: senderDomain(email), provider: senderProvider(email, gmailDomains) }));

  const facts = await gtmRead(async (sql) => {
    await sql`set local statement_timeout = '30s'`;
    const resend = await sql<Array<{ day: string; domain: string; mailbox: boolean; sent: number; bounced: number; complained: number }>>`
      select to_char((s.occurred_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day,
        split_part(coalesce(s.from_email, ''), '@', 2) as domain,
        (s.from_email = any(${emails}::text[])) as mailbox,
        count(*)::int as sent,
        count(b.email_id)::int as bounced,
        count(c.email_id)::int as complained
      from public.resend_email_events s
      left join public.resend_email_events b on b.email_id = s.email_id and b.type = 'bounced'
      left join public.resend_email_events c on c.email_id = s.email_id and c.type = 'complained'
      where s.type = 'sent' and s.occurred_at >= ${start}::timestamptz and s.occurred_at < ${endDay}::timestamptz
      group by 1, 2, 3
    `;
    const [first] = await sql<Array<{ day: string | null }>>`
      select to_char((min(occurred_at) at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
      from public.resend_email_events where type = 'sent'
    `;
    const gtm = await sql<Array<{ email: string; day: string; sent: number; bounced: number; complained: number; unsubscribed: number }>>`
      select lower(btrim(m.from_email)) as email,
        to_char((m.created_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day,
        count(*) filter (where m.status in ('sending', 'sent'))::int as sent,
        count(*) filter (where m.delivery_status = 'bounced')::int as bounced,
        count(*) filter (where m.delivery_status = 'complained')::int as complained,
        count(*) filter (where m.unsubscribed_at is not null)::int as unsubscribed
      from public.gtm_mails m
      left join public.gtm_agent_people p on p.id = m.agent_person_id
      where m.campaign = 'agent' and m.from_email is not null
        and m.created_at >= ${start}::timestamptz and m.created_at < ${endDay}::timestamptz
        and not coalesce(p.is_test, false) and p.method is distinct from 'request'
      group by 1, 2
    `;
    const serviceUnsubscribed = await sql<DayCount[]>`
      select day, count(*)::int as n from (
        select to_char((career_email_unsubscribed_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
        from public.talent_setting
        where career_email_unsubscribed_at >= ${start}::timestamptz and career_email_unsubscribed_at < ${endDay}::timestamptz
        union all
        select to_char((crm_broadcast_unsubscribed_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
        from public.talent_setting
        where crm_broadcast_unsubscribed_at >= ${start}::timestamptz and crm_broadcast_unsubscribed_at < ${endDay}::timestamptz
      ) turned_off
      group by 1
    `;
    const serviceLinked = await sql<DayCount[]>`
      select to_char((occurred_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day, count(*)::int as n
      from public.career_email_messages
      where direction = 'outbound' and status = 'sent'
        and occurred_at >= ${start}::timestamptz and occurred_at < ${endDay}::timestamptz
        and ((mail_type = 'career_agent' and occurred_at >= ${CAREER_LINK_SINCE}::timestamptz)
          or (mail_type = 'crm_broadcast' and occurred_at >= ${CRM_LINK_SINCE}::timestamptz))
      group by 1
    `;
    return { resend: [...resend], resendSince: first?.day ?? null, gtm: [...gtm], serviceUnsubscribed: [...serviceUnsubscribed], serviceLinked: [...serviceLinked] };
  });

  // One Postmaster read per domain, as its first mailbox (the Workspace user Google knows the domain by).
  const domains = [...new Map(mailboxes.map((box) => [box.domain, box.email] as const)).entries()].filter(([domain]) => domain);
  const gmailEntries = await Promise.all(domains.map(async ([domain, email]) => [
    domain, await readGmailSpam(email, { from: period.from, to: period.to, label: period.label }, now).catch(() => null),
  ] as const));
  const gmail: Record<string, GmailSpam | null> = Object.fromEntries(gmailEntries);

  const all: MailStatusFacts = {
    period: { from: period.from, to: period.to, label: period.label },
    today,
    mailboxes,
    resend: facts.resend.map((row) => ({ ...row, sent: Number(row.sent), bounced: Number(row.bounced), complained: Number(row.complained) })),
    resendSince: facts.resendSince,
    gtm: facts.gtm.map((row) => ({
      ...row, sent: Number(row.sent), bounced: Number(row.bounced), complained: Number(row.complained), unsubscribed: Number(row.unsubscribed),
    })),
    serviceUnsubscribed: facts.serviceUnsubscribed.map((row) => ({ day: row.day, n: Number(row.n) })),
    serviceLinked: facts.serviceLinked.map((row) => ({ day: row.day, n: Number(row.n) })),
    gmail,
  };
  return buildMailStatusView(all);
}
