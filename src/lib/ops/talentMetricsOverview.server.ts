import "server-only";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";

import postgres from "postgres";
import { attributeTalentSignups } from "@/lib/growthTalentGtmReport";
import { transactionDatabaseUrl } from "@/lib/server/transactionDatabaseUrl";
import type { OpsTalentMetricInterval } from "@/lib/ops/talentMetrics";
import {
  buildOpsTalentMetricsOverview,
  type OpsTalentMetricsOverviewResponse,
  type OverviewApplicationRow,
  type OverviewApplyFunnelRow,
  type OverviewJobRow,
  type OverviewPendingRow,
  type OverviewSignupRow,
  type OverviewTracking,
  type OverviewTrendRow,
} from "@/lib/ops/talentMetricsOverview";

import {
  OVERVIEW_ACCOUNT_SIGN_INS_SQL,
  OVERVIEW_APPLICATIONS_SQL,
  OVERVIEW_APPLY_FUNNEL_SQL,
  OVERVIEW_OFFICIAL_JOBS_SQL,
  OVERVIEW_PENDING_CONNECTIONS_SQL,
  OVERVIEW_SIGNUPS_SQL,
  OVERVIEW_TRACKING_SQL,
  OVERVIEW_TREND_SQL,
} from "@/lib/ops/talentMetricsOverview.sql";
import { parseOpsTalentMetricsRange } from "@/lib/ops/talentMetricsServer";

// Whether a run really submitted: the run's receipt field (result.submitted yes/no/unclear) when it has one. Runs from
// before that field (11/19) report only in prose, and their first sentence states the outcome ("Submitted once." /
// "Stopped before submission."). These read that sentence.
export const SUBMITTED_SENTENCE = String.raw`(^\s*(application )?submitted\M|submitted [^.]{0,160}\monce\M|successfully submitted|submitted successfully|was submitted|has been submitted|application submitted|application (has been|was) (received|accepted)|confirmed (the )?(successful )?submission|submission confirmation|application-submitted|thank you for (applying|your application)|successfully applied|제출(했|완료|되었|됐)|지원(이|을)? ?완료)`;
export const NOT_SUBMITTED_SENTENCE = String.raw`(not (yet )?submitted|unsubmitted|without submitting|before (submission|submitting)|no application|nothing was submitted|did not submit|didn't submit|was not submitted|already (been )?submitted|no new application|rejected|no longer accepting|not accepting|could not submit|unable to submit|failed to submit|submission failed|no (prior )?(submission )?confirmation|제출하지|제출 전|제출 안|제출되지)`;

// Whether a form asks the talent to approve submitting an application. Forms record no such field, so the label of
// their approve button (or, without one, their title) decides. The second matches forms that only prepare, say a
// sign-in is needed, save answers or send an inquiry, whatever else their label says. Tuned on the forms of
// 11/9~12/10. Since 12/10 the confirmation can come with the sign-in ("로그인하면 이대로 지원"), so a sign-in alone no
// longer makes a form not an approval; no label of 11/9~12/10 changes side with it.
export const APPROVAL_FORM_LABEL = String.raw`(submit|apply|application|submission|제출|지원|提交|申請)`;
export const NOT_APPROVAL_FORM_LABEL = String.raw`(do not|don['’]t|not submit|제출 ?(아님|안 ?함|하지)|prepar|준비|draft|초안|완성|보완|inquir|문의|(sign.?in|log.?in|로그인) ?(is )?(needed|required|필요)|save|저장|feedback|continue|계속|이어|later|나중|여부|인재풀)`;

/**
 * The shared parameters ($1~$8) of the /ops/metrics overview SQL (talentMetricsOverview.sql.ts). Every caller builds
 * them here, so a parameter added to the SQL reaches all of them (the daily GTM report once passed 6 of 8).
 */
export function overviewPeriodParams(args: {
  excludedEmails: string[];
  from: string;
  interval: OpsTalentMetricInterval;
  to: string;
}) {
  return [
    args.from,
    args.to,
    args.interval,
    args.excludedEmails,
    SUBMITTED_SENTENCE,
    NOT_SUBMITTED_SENTENCE,
    APPROVAL_FORM_LABEL,
    NOT_APPROVAL_FORM_LABEL,
  ];
}

let client: ReturnType<typeof postgres> | null = null;

/** Direct read-only SQL: the joins across logs, mail sends and browser runs are beyond PostgREST. */
function overviewSql() {
  if (client) return client;
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("Talent 지표 데이터베이스 연결이 설정되지 않았습니다.");
  }
  client = postgres(transactionDatabaseUrl(databaseUrl), {
    connect_timeout: 10,
    idle_timeout: 20,
    // /ops/metrics/funnel runs six reads side by side (signupFunnel.server.ts); the transaction pooler holds a
    // backend only while each one runs.
    max: 6,
    prepare: false,
    ...(/supabase\.(co|com)|pooler\.supabase/i.test(databaseUrl)
      ? { ssl: "require" as const }
      : {}),
  });
  return client;
}

// The pooler connection itself failed or dropped (seen from local runs: "write CONNECT_TIMEOUT …:6543" on one of a
// view's dozen reads, which failed the whole minute-long computation). Not a query error or statement timeout.
const CONNECTION_ERROR_CODES = new Set([
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
]);

export async function readOnly<T>(
  query: string,
  parameters: unknown[],
  // Planner settings for this transaction only, when a measured plan needs them.
  localSettings: Record<string, string> = {}
): Promise<T[]> {
  const run = () =>
    overviewSql().begin("read only", async (sql) => {
      await sql.unsafe("set local statement_timeout = '90s'");
      for (const [name, value] of Object.entries(localSettings)) {
        await sql`select set_config(${name}, ${value}, true)`;
      }
      return sql.unsafe(query, parameters as postgres.ParameterOrJSON<never>[]);
    });
  let rows;
  try {
    rows = await run();
  } catch (error) {
    // A read-only transaction has nothing to undo, so a lost connection is read again once on a new one.
    if (!CONNECTION_ERROR_CODES.has(String((error as { code?: unknown } | null)?.code))) throw error;
    rows = await run();
  }
  return rows as unknown as T[];
}

export async function fetchOpsTalentMetricsOverview(args: {
  excludedEmails?: string[];
  from: string;
  interval?: OpsTalentMetricInterval;
  to: string;
}): Promise<OpsTalentMetricsOverviewResponse> {
  const range = parseOpsTalentMetricsRange(args.from, args.to);
  const interval = args.interval ?? "week";
  const excludedEmails = Array.from(
    new Set(
      // Test accounts never count as talents.
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const generatedAt = new Date();
  const period = overviewPeriodParams({ from: range.from, to: range.to, interval, excludedEmails });
  // Attribution reads its own rows: start it as soon as the signups are known, beside the slower activity scan.
  const signupsWithAttribution = readOnly<OverviewSignupRow>(
    OVERVIEW_SIGNUPS_SQL,
    period
  ).then(async (signups) => ({
    attribution: await attributeTalentSignups({
      excludedEmails,
      readAccountSignIns: ({ emails, endIso, startIso }) =>
        readOnly<{ created_at: string; local_id: string | null; type: string }>(
          OVERVIEW_ACCOUNT_SIGN_INS_SQL,
          [emails, startIso, endIso]
        ),
      signups: signups
        .filter((row) => row.isCurrent)
        .map((row) => ({
          at: new Date(row.signedUpAt).toISOString(),
          userId: row.userId,
        })),
    }),
    signups,
  }));
  const [{ attribution, signups }, trendRows, applications, applyFunnel, pending, jobs, tracking] =
    await Promise.all([
      signupsWithAttribution,
      readOnly<OverviewTrendRow>(OVERVIEW_TREND_SQL, period),
      readOnly<OverviewApplicationRow>(OVERVIEW_APPLICATIONS_SQL, period),
      readOnly<OverviewApplyFunnelRow>(OVERVIEW_APPLY_FUNNEL_SQL, period),
      readOnly<OverviewPendingRow>(OVERVIEW_PENDING_CONNECTIONS_SQL, [
        excludedEmails,
      ]),
      readOnly<OverviewJobRow>(OVERVIEW_OFFICIAL_JOBS_SQL, []),
      readOnly<OverviewTracking>(OVERVIEW_TRACKING_SQL, []).then((rows) => rows[0] ?? {}),
    ]);
  return buildOpsTalentMetricsOverview({
    applications,
    applyFunnel,
    attribution,
    filters: { from: range.from, interval, to: range.to },
    generatedAt,
    jobs,
    pending,
    signups,
    tracking,
    trendRows,
  });
}
