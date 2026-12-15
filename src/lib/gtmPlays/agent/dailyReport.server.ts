import "server-only";

import { buildTalentGtmReport, type TalentGtmReport } from "@/lib/growthTalentGtmReport";
import type { OverviewSignupRow } from "@/lib/ops/talentMetricsOverview";
import { NOT_SUBMITTED_SENTENCE, readOnly, SUBMITTED_SENTENCE } from "@/lib/ops/talentMetricsOverview.server";
import { OVERVIEW_SIGNUPS_SQL } from "@/lib/ops/talentMetricsOverview.sql";
import { listAnalyticsExcludedEmails } from "@/lib/testAccounts";
import { gtmRead } from "../db.server";
import { GTM_HARPER_ORIGIN, GTM_SENDER_DOMAIN } from "../shared";
import { reportSpans, type AshleyDay, type DailyReportInput } from "./dailyReport";

/** The numbers of the daily talent GTM report (agent/dailyReport.ts). Read-only. */

const DELEGATION_MS = 3 * 24 * 60 * 60 * 1000;
const READ_TRIES = 3;

/** The report reads a year of sign-in records a page at a time; one dropped page should not cost the day's report. */
async function readReport(date: string, excludedEmails: string[]): Promise<TalentGtmReport> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await buildTalentGtmReport({ date, excludedEmails });
    } catch (error) {
      if (attempt >= READ_TRIES) throw error;
      console.warn("[gtm-report] read again", attempt, error instanceof Error ? error.message : String(error));
    }
  }
}

/** Who of the span's signups delegated within 3 days, by the /ops/metrics rule (its own query). */
async function delegatedWithin3Days(span: { from: string; to: string }, excludedEmails: string[]): Promise<Set<string>> {
  const rows = await readOnly<OverviewSignupRow>(OVERVIEW_SIGNUPS_SQL, [
    span.from, span.to, "day", excludedEmails, SUBMITTED_SENTENCE, NOT_SUBMITTED_SENTENCE,
  ]);
  return new Set(rows.flatMap((row) => (
    row.delegatedAt && new Date(row.delegatedAt).getTime() - new Date(row.signedUpAt).getTime() <= DELEGATION_MS ? [row.userId] : []
  )));
}

/** LinkedIn's paid job slots, as the board's last update read them (/ops/gtm-plays tab 6). */
async function linkedinSlots(): Promise<number | null> {
  const [row] = await gtmRead((sql) => sql<Array<{ total: string | null }>>`
    select data -> 'slots' ->> 'total' as total from public.ops_linkedin_job_board where key = 'meta'
  `);
  const total = Number(row?.total);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * Ashley's candidate mails by the KST day each thing happened: mails sent (first and follow-up), people whose mail's
 * page was first opened, people who replied for the first time, and the money spent.
 */
async function ashleyDays(span: { from: string; to: string }): Promise<AshleyDay[]> {
  const rows = await gtmRead((sql) => sql<Array<{
    day: string; sent: number; opened: number; new_replies: number; usd: string | number;
  }>>`
    with days as (select d::date as day from generate_series(${span.from}::date, ${span.to}::date, interval '1 day') d),
    sent as (
      select (m.created_at at time zone 'Asia/Seoul')::date as day, count(*)::int as n
      from public.gtm_mails m join public.gtm_agent_people p on p.id = m.agent_person_id
      where m.campaign = 'agent' and m.audience = 'candidate' and m.status = 'sent' and not p.is_test
        and m.to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
      group by 1
    ),
    opened as (
      select (o.at at time zone 'Asia/Seoul')::date as day, count(*)::int as n
      from (
        select min(m.first_opened_at) as at
        from public.gtm_mails m join public.gtm_agent_people p on p.id = m.agent_person_id
        where m.campaign = 'agent' and m.audience = 'candidate' and not p.is_test and m.first_opened_at is not null
        group by p.id
      ) o
      group by 1
    ),
    replies as (
      select (r.at at time zone 'Asia/Seoul')::date as day, count(*)::int as n
      from (
        select min(c.occurred_at) as at
        from public.gtm_agent_messages c join public.gtm_agent_people p on p.id = c.person_id
        where c.counterpart_kind = 'candidate' and c.author = 'counterpart' and not p.is_test
        group by p.id
      ) r
      group by 1
    ),
    spend as (
      select s.spent_day as day, sum(s.usd) as usd from public.gtm_agent_spend s where not s.is_test group by 1
    )
    select to_char(days.day, 'YYYY-MM-DD') as day, coalesce(sent.n, 0) as sent, coalesce(opened.n, 0) as opened,
      coalesce(replies.n, 0) as new_replies, coalesce(spend.usd, 0) as usd
    from days
    left join sent on sent.day = days.day
    left join opened on opened.day = days.day
    left join replies on replies.day = days.day
    left join spend on spend.day = days.day
    order by days.day
  `);
  return rows.map((row) => ({
    day: row.day, sent: Number(row.sent), opened: Number(row.opened), newReplies: Number(row.new_replies),
    costUsd: Number(row.usd),
  }));
}

export async function readDailyReport(date: string): Promise<DailyReportInput> {
  const spans = reportSpans(date);
  const excludedEmails = await listAnalyticsExcludedEmails();
  const [report, delegated, slots, days] = await Promise.all([
    readReport(date, excludedEmails),
    delegatedWithin3Days(spans.delegation, excludedEmails),
    linkedinSlots(),
    ashleyDays({ from: spans.previous.from, to: spans.week.to }),
  ]);
  return { report, delegated, linkedinSlots: slots, ashleyDays: days, origin: GTM_HARPER_ORIGIN };
}
