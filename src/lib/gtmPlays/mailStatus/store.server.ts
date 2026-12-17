import "server-only";

import { gmailSenderDomains } from "@/lib/contentsEngine/gmail";
import { gtmRead } from "../db.server";
import { addDays, kstDay, resolveAgentPeriod, type AgentPeriodInput } from "../agent/period";
import type { GmailSpam } from "../agent/postmaster";
import { readDomainGmailSpam, rememberedPostmasterReaders } from "../agent/postmaster.server";
import { REPLY_WINDOW_DAYS } from "../agent/replies";
import { effectiveSenders, senderDomain, senderProvider } from "../agent/senders";
import { recentSenderAddresses } from "../agent/senders.server";
import { controlCheck, seedArmLabel, seedCheckRead, seedCheckVariant } from "../agent/seedChecks";
import { latestSeedChecksByMailbox } from "../agent/seedChecks.server";
import { readAgentSettings } from "../agent/store.server";
import { FIRST_MAIL_DAYS, GMAIL_RECIPIENT_DOMAINS, WEBMAIL_RECIPIENT_DOMAINS, type RecipientKind } from "./firstMails";
import { buildMailStatusView, type MailBox, type MailStatusFacts, type MailStatusView } from "./model";

/**
 * /ops 메일 현황: the facts for the chosen period (KST days), read only, turned into the view (model.ts).
 * - Resend mail: public.resend_email_events (every mail the account sends; bounces and reports on the day sent).
 * - GTM mailboxes: public.gtm_mails as each mailbox's brake counts them (agent/senders.server.ts).
 * - Service unsubscribes: talent_setting's product-mail and CRM switches, on the day they were turned off; the mails
 *   that carried the link: career_email_messages of those two kinds since each got it.
 * - Gmail: Google Postmaster per domain (postmaster.server.ts keeps a read an hour); the mail each domain sent to Gmail
 *   addresses per UTC day from gmail_daily_by_kind (the 추정 신고 base).
 * - 첫 메일 반응 (firstMails.ts): Ashley's first mails (gtm_agent_people.mail_id) of the last 14 KST days, as the
 *   brake's query counts mail (no tests, no 요청 메일).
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
  const firstStart = `${addDays(today, -(FIRST_MAIL_DAYS - 1))}T00:00:00+09:00`;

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
        -- The Career mail unsubscribe link pauses Harper's periodic run (careerEmailSubscription.server.ts).
        select to_char((o.created_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
        from public.talent_external_operations o
        where o.kind = 'career_schedule_mutation' and o.request->>'action' = 'pause'
          and o.request->>'reason' = 'email unsubscribe'
          and o.created_at >= ${start}::timestamptz and o.created_at < ${endDay}::timestamptz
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
    // Google's days are UTC: the KST period's first day starts on the UTC day before.
    const gmailSent = await sql<Array<{ day: string; domain: string; n: number }>>`
      select to_char(day, 'YYYY-MM-DD') as day, domain, max(domain_sent_gmail)::int as n
      from public.gmail_daily_by_kind(${addDays(period.from, -1)}::date, ${period.to}::date)
      where domain_sent_gmail > 0
      group by 1, 2
    `;
    const firstMails = await sql<Array<{ email: string; day: string; kind: RecipientKind; sent: number; visited: number; replied: number; unsubscribed: number; bounced: number }>>`
      select lower(btrim(m.from_email)) as email,
        to_char((m.created_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day,
        case
          when substring(lower(btrim(m.to_email)) from '@([^@]+)$') = any(${GMAIL_RECIPIENT_DOMAINS}::text[]) then 'gmail'
          when substring(lower(btrim(m.to_email)) from '@([^@]+)$') = any(${WEBMAIL_RECIPIENT_DOMAINS}::text[]) then 'webmail'
          else 'company'
        end as kind,
        count(*)::int as sent,
        count(*) filter (where m.first_opened_at < m.created_at + interval '24 hours')::int as visited,
        count(*) filter (where p.replied_at < m.created_at + interval '48 hours')::int as replied,
        count(*) filter (where m.unsubscribed_at is not null)::int as unsubscribed,
        count(*) filter (where m.delivery_status = 'bounced')::int as bounced
      from public.gtm_agent_people p
      join public.gtm_mails m on m.id = p.mail_id
      where m.campaign = 'agent' and m.status in ('sending', 'sent') and m.from_email is not null
        and not p.is_test and p.method is distinct from 'request'
        and m.created_at >= ${firstStart}::timestamptz
      group by 1, 2, 3
    `;
    return {
      resend: [...resend], resendSince: first?.day ?? null, gtm: [...gtm], serviceUnsubscribed: [...serviceUnsubscribed],
      serviceLinked: [...serviceLinked], gmailSent: [...gmailSent], firstMails: [...firstMails],
    };
  });

  // One Postmaster read per domain, as each of its mailboxes in turn until one has access (Shaun 12/14: reading as the
  // list's last mailbox said 읽지 못함 when the list was reordered); the one that worked last is tried first.
  const byDomain = new Map<string, string[]>();
  for (const box of mailboxes) if (box.domain) byDomain.set(box.domain, [...(byDomain.get(box.domain) ?? []), box.email]);
  const remembered = await rememberedPostmasterReaders();
  const gmailEntries = await Promise.all([...byDomain.entries()].map(async ([domain, list]) => [
    domain, await readDomainGmailSpam(list, { from: period.from, to: period.to, label: period.label }, now, remembered.get(domain)).catch(() => null),
  ] as const));
  const gmail: Record<string, GmailSpam | null> = Object.fromEntries(gmailEntries);
  // The mailboxes' read seed checks (E), shown under the first mail table's days; none before its migration.
  const seedsByBox = await latestSeedChecksByMailbox(emails, 30).catch(() => new Map<string, never[]>());
  const seedChecks = [...seedsByBox.values()].flat().filter(seedCheckRead).map((check) => {
    const at = check.completedAt ?? check.createdAt;
    return {
      email: check.mailbox, day: kstDay(new Date(at)), at, inbox: check.inbox, total: check.total, spam: check.spam, shape: check.shape,
      experiment: !controlCheck(check),
      armLabel: controlCheck(check) ? null : seedArmLabel(seedCheckVariant(check.mailbox, check.createdAt)),
    };
  });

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
    gmailSent: facts.gmailSent.map((row) => ({ day: row.day, domain: row.domain, n: Number(row.n) })),
    seedChecks,
    firstMails: facts.firstMails.map((row) => ({
      email: row.email, day: row.day, kind: row.kind, sent: Number(row.sent), visited: Number(row.visited),
      replied: Number(row.replied), unsubscribed: Number(row.unsubscribed), bounced: Number(row.bounced),
    })),
  };
  return buildMailStatusView(all);
}
