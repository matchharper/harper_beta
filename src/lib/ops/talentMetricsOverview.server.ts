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
  type OverviewJobRow,
  type OverviewPendingRow,
  type OverviewSignupRow,
  type OverviewTracking,
  type OverviewTrendRow,
} from "@/lib/ops/talentMetricsOverview";

import {
  OVERVIEW_ACCOUNT_SIGN_INS_SQL,
  OVERVIEW_APPLICATIONS_SQL,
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

export async function readOnly<T>(
  query: string,
  parameters: unknown[],
  // Planner settings for this transaction only, when a measured plan needs them.
  localSettings: Record<string, string> = {}
): Promise<T[]> {
  const rows = await overviewSql().begin("read only", async (sql) => {
    await sql.unsafe("set local statement_timeout = '90s'");
    for (const [name, value] of Object.entries(localSettings)) {
      await sql`select set_config(${name}, ${value}, true)`;
    }
    return sql.unsafe(query, parameters as postgres.ParameterOrJSON<never>[]);
  });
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
  const period = [
    range.from,
    range.to,
    interval,
    excludedEmails,
    SUBMITTED_SENTENCE,
    NOT_SUBMITTED_SENTENCE,
  ];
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
  const [{ attribution, signups }, trendRows, applications, pending, jobs, tracking] =
    await Promise.all([
      signupsWithAttribution,
      readOnly<OverviewTrendRow>(OVERVIEW_TREND_SQL, period),
      readOnly<OverviewApplicationRow>(OVERVIEW_APPLICATIONS_SQL, period),
      readOnly<OverviewPendingRow>(OVERVIEW_PENDING_CONNECTIONS_SQL, [
        excludedEmails,
      ]),
      readOnly<OverviewJobRow>(OVERVIEW_OFFICIAL_JOBS_SQL, []),
      readOnly<OverviewTracking>(OVERVIEW_TRACKING_SQL, []).then((rows) => rows[0] ?? {}),
    ]);
  return buildOpsTalentMetricsOverview({
    applications,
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
