import "server-only";

import { gtmRead } from "../db.server";
import { experimentSpan, AGENT_EXPERIMENTS, MATURE_HOURS, SEND_TIME_TEST, type AgentExperiment } from "./experiments";
import {
  armTestMessage, numbersOf, regionOf, sendTimeMessage, type ArmNumbers, type ExperimentMail, type SlackBlock,
} from "./experimentReport";
import { kstClock } from "./people";
import { gtmSignupsCte } from "./signups.server";
import { postNotice } from "./alerts.server";
import { GTM_REPORT_MENTION } from "./slack.server";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";

/**
 * #5 A/B results (agent/experimentReport.ts): on a test's report day, the daily report's cron (09:00 KST) posts it once
 * to #gtm-talent with Shaun tagged, and keeps that it did in `logs` (no user). A post that fails is tried again the next
 * morning; one that went is never posted again.
 */
const REPORT_LOG = "gtm_agent_experiment_report";
/** A report not posted within this many days of its day (the cron off meanwhile) is left out. */
const REPORT_LATE_DAYS = 7;
/** The send-time test compares with this many days before it (Korea time 9~21 for everyone). */
const BEFORE_DAYS = 28;
const DAY_MS = 86_400_000;

type MailRow = {
  person_id: string; sent_at: string | Date; location: string | null; language: "ko" | "en" | null;
  ab: Record<string, string> | null; tz: string | null; clicked_at: string | Date | null; signed_up_at: string | Date | null;
  replied_at: string | Date | null; lost: boolean;
};

const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);

/**
 * First mails sent in [from, to) (test rows left out) with what their "sent" line kept and the reactions: the first
 * mail's page opened, the account its link (or the follow-up's) made or claimed, a reply, an opt-out or a bounce.
 */
export async function readExperimentMails(from: Date, to: Date): Promise<Array<ExperimentMail & { ab: Record<string, string> }>> {
  const rows = await gtmRead((sql) => sql<MailRow[]>`
    with gtm_signups as materialized ${gtmSignupsCte(sql, sql`${from.toISOString()}::timestamptz`)}
    select p.id::text as person_id, p.sent_at, p.location, p.language,
      sent.line->'ab' as ab, sent.line->>'tz' as tz,
      m.first_opened_at as clicked_at,
      least(m.claimed_at, mf.claimed_at, (select min(s.at) from gtm_signups s where s.mail_id in (m.id::text, mf.id::text))) as signed_up_at,
      p.replied_at,
      (m.unsubscribed_at is not null or mf.unsubscribed_at is not null
        or coalesce(m.delivery_status, '') in ('bounced', 'complained')
        or (jsonb_typeof(p.events) = 'array' and p.events @> '[{"kind": "unsubscribed"}]'::jsonb)) as lost
    from public.gtm_agent_people p
    join public.gtm_mails m on m.id = p.mail_id
    left join public.gtm_mails mf on mf.id = p.followup_mail_id
    left join lateral (
      select e.value as line from jsonb_array_elements(case when jsonb_typeof(p.events) = 'array' then p.events else '[]'::jsonb end) e(value)
      where e.value->>'kind' = 'sent' order by e.value->>'at' desc limit 1
    ) sent on true
    where p.sent_at >= ${from.toISOString()}::timestamptz and p.sent_at < ${to.toISOString()}::timestamptz
      and not p.is_test and p.method <> 'request'
  `);
  return rows.map((row) => ({
    personId: row.person_id, sentAt: iso(row.sent_at) ?? "", location: row.location, language: row.language,
    ab: row.ab && typeof row.ab === "object" ? row.ab : {}, arm: null, tz: row.tz ?? null,
    clickedAt: iso(row.clicked_at), signedUpAt: iso(row.signed_up_at), repliedAt: iso(row.replied_at), lost: Boolean(row.lost),
  }));
}

/** The message a test's report posts, from the mails as they are now. */
export async function experimentReportMessage(test: AgentExperiment, mention = GTM_REPORT_MENTION): Promise<{ text: string; blocks: SlackBlock[] }> {
  const { start, end } = experimentSpan(test);
  if (test.key === SEND_TIME_TEST.key) {
    const mails = await readExperimentMails(new Date(start.getTime() - BEFORE_DAYS * DAY_MS), end);
    const before: Record<string, ExperimentMail[]> = {};
    const during: Record<string, Record<string, ExperimentMail[]>> = {};
    for (const mail of mails) {
      const region = regionOf(mail);
      if (region === "korea") continue;
      if (Date.parse(mail.sentAt) < start.getTime()) {
        (before[region] ??= []).push(mail);
        continue;
      }
      // Abroad: the arm the sent line kept (none: not timed by the test, left out); no place: all in the first column.
      const arm = region === "unknown" ? test.arms[0].arm : mail.ab[test.key] ?? null;
      if (!arm) continue;
      ((during[region] ??= {})[arm] ??= []).push(mail);
    }
    const count = (groups: Record<string, ExperimentMail[]>) =>
      Object.fromEntries(Object.entries(groups).map(([key, list]) => [key, numbersOf(list, MATURE_HOURS)])) as Record<string, ArmNumbers>;
    return sendTimeMessage({
      test, before: count(before),
      during: Object.fromEntries(Object.entries(during).map(([region, arms]) => [region, count(arms)])),
      mention, hours: MATURE_HOURS,
    });
  }
  const mails = await readExperimentMails(start, end);
  const numbers: Record<string, ArmNumbers> = {};
  for (const arm of test.arms) {
    numbers[arm.arm] = numbersOf(mails.filter((mail) => mail.ab[test.key] === arm.arm), MATURE_HOURS);
  }
  return armTestMessage({ test, numbers, mention, hours: MATURE_HOURS });
}

/** Whether a test's report was posted already. */
async function reportPosted(key: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("logs").select("id")
    .eq("type", REPORT_LOG).eq("meta_data->>key", key).limit(1);
  if (error) throw error;
  return Boolean(data?.length);
}

/** The tests whose report is due on `today` (Korea time): their day has come, within REPORT_LATE_DAYS, not posted. */
export function dueExperimentReports(today: string, tests: readonly AgentExperiment[] = AGENT_EXPERIMENTS): AgentExperiment[] {
  return tests.filter((test) => {
    const late = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${test.reportOn}T00:00:00Z`)) / DAY_MS;
    return late >= 0 && late <= REPORT_LATE_DAYS;
  });
}

/**
 * Posts every test report due today that was not posted yet (the daily report's cron), each on its own: one failing
 * does not hold the others. Returns what it posted and what failed.
 */
export async function postDueExperimentReports(now: Date): Promise<{ posted: string[]; failed: string[] }> {
  const posted: string[] = [];
  const failed: string[] = [];
  for (const test of dueExperimentReports(kstClock(now).day)) {
    try {
      if (await reportPosted(test.key)) continue;
      const { text, blocks } = await experimentReportMessage(test);
      const sent = await postNotice({ at: now.toISOString(), group: "report", title: `${test.title} 결과`, detail: "" }, { details: { text, blocks } });
      if (!sent) throw new Error("Slack did not take the report");
      const { error } = await getSupabaseAdmin().from("logs").insert({
        type: REPORT_LOG, user_id: null, meta_data: { key: test.key, reportOn: test.reportOn },
      });
      if (error) throw error;
      posted.push(test.key);
    } catch (error) {
      console.error("[gtm-agent] experiment report not posted", test.key, error);
      failed.push(test.key);
    }
  }
  return { posted, failed };
}
