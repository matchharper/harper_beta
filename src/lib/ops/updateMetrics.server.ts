import "server-only";

import { attributeTalentSignups } from "@/lib/growthTalentGtmReport";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import {
  NOT_SUBMITTED_SENTENCE,
  readOnly,
  SUBMITTED_SENTENCE,
} from "@/lib/ops/talentMetricsOverview.server";
import { OVERVIEW_ACCOUNT_SIGN_INS_SQL } from "@/lib/ops/talentMetricsOverview.sql";
import {
  addDays,
  buildOpsUpdateMetrics,
  kstMidnightMs,
  updateMetricsWindow,
  type OpsUpdateMetricsResponse,
  type UpdateMetricsApplicationRow,
  type UpdateMetricsBackgroundRunRow,
  type UpdateMetricsChatReplyRow,
  type UpdateMetricsDelegatedWorkRow,
  type UpdateMetricsEmailRow,
  type UpdateMetricsJobRoleRow,
  type UpdateMetricsLandingRow,
  type UpdateMetricsRecommendationRow,
  type UpdateMetricsSignupRow,
  type UpdateMetricsSurfaceRow,
  type UpdateMetricsUnseenReplyRow,
  type UpdateMetricsUsageRow,
} from "@/lib/ops/updateMetrics";
import {
  UPDATE_METRICS_APPLICATIONS_SQL,
  UPDATE_METRICS_BACKGROUND_RUNS_SQL,
  UPDATE_METRICS_CHAT_REPLIES_SQL,
  UPDATE_METRICS_CONNECTIONS_SQL,
  UPDATE_METRICS_DELEGATED_WORK_SQL,
  UPDATE_METRICS_EMAILS_SQL,
  UPDATE_METRICS_JOBS_SQL,
  UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL,
  UPDATE_METRICS_LANDING_SQL,
  UPDATE_METRICS_LLM_USAGE_SQL,
  UPDATE_METRICS_RECOMMENDATIONS_SQL,
  UPDATE_METRICS_SIGNUPS_SQL,
  UPDATE_METRICS_SURFACES_SQL,
  UPDATE_METRICS_UNSEEN_REPLIES_SQL,
} from "@/lib/ops/updateMetrics.sql";

/**
 * Daily values for KST days [from, to], read from 28 days before the earliest tracked deploy when that is earlier
 * (updateMetricsWindow) so every tracked change has its before period.
 */
export async function fetchOpsUpdateMetrics(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
}): Promise<OpsUpdateMetricsResponse> {
  const range = updateMetricsWindow(args);
  const excludedEmails = Array.from(
    new Set(
      // Test accounts never count as talents.
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const nowMs = Date.now();
  const startMs = kstMidnightMs(range.from);
  const endMs = Math.min(kstMidnightMs(addDays(range.to, 1)), nowMs);
  if (endMs <= startMs) throw new Error("볼 기간이 없습니다.");
  const window = [new Date(startMs).toISOString(), new Date(endMs).toISOString()];
  const withPeople = [...window, excludedEmails];

  const signupsWithJobs = readOnly<Omit<UpdateMetricsSignupRow, "costUsd3d" | "llmMs3d">>(
    UPDATE_METRICS_SIGNUPS_SQL,
    withPeople
  ).then(async (signups) => {
    const [attribution, jobs] = await Promise.all([
      attributeTalentSignups({
        excludedEmails,
        readAccountSignIns: ({ emails, endIso, startIso }) =>
          readOnly<{ created_at: string; local_id: string | null; type: string }>(
            OVERVIEW_ACCOUNT_SIGN_INS_SQL,
            [emails, startIso, endIso]
          ),
        signups: signups.map((row) => ({
          at: new Date(row.signedUpAt).toISOString(),
          userId: row.userId,
        })),
      }),
      readOnly<{ roleId: string | null; slug: string }>(UPDATE_METRICS_JOBS_SQL, []),
    ]);
    const jobsBySlug = new Map(jobs.map((job) => [job.slug, job]));
    const jobsWithoutRoleUserIds = new Set<string>();
    const jobsUserIds = new Set<string>();
    const linkedSignups: Array<{ roleId: string; userId: string }> = [];
    for (const [userId, item] of attribution) {
      if (!item.jobSlug) continue;
      // Any /jobs posting counts for the jobsUnfinished rows; the Role cohorts use current, non-test linkage only.
      jobsUserIds.add(userId);
      const job = jobsBySlug.get(item.jobSlug);
      if (!job) continue;
      if (job.roleId) linkedSignups.push({ roleId: job.roleId, userId });
      else jobsWithoutRoleUserIds.add(userId);
    }
    const jobsWithRole = linkedSignups.length
      ? await readOnly<UpdateMetricsJobRoleRow>(UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL, [linkedSignups])
      : [];
    return { jobsUserIds, jobsWithoutRoleUserIds, jobsWithRole, signups };
  });

  const [
    { jobsUserIds, jobsWithoutRoleUserIds, jobsWithRole, signups },
    usage,
    recommendations,
    landing,
    emails,
    unseenReplies,
    surfaces,
    applications,
    connections,
  ] = await Promise.all([
    signupsWithJobs,
    readOnly<UpdateMetricsUsageRow>(UPDATE_METRICS_LLM_USAGE_SQL, withPeople),
    readOnly<UpdateMetricsRecommendationRow>(UPDATE_METRICS_RECOMMENDATIONS_SQL, withPeople),
    readOnly<UpdateMetricsLandingRow>(UPDATE_METRICS_LANDING_SQL, window),
    readOnly<UpdateMetricsEmailRow>(UPDATE_METRICS_EMAILS_SQL, withPeople),
    readOnly<UpdateMetricsUnseenReplyRow>(UPDATE_METRICS_UNSEEN_REPLIES_SQL, withPeople),
    readOnly<UpdateMetricsSurfaceRow>(UPDATE_METRICS_SURFACES_SQL, withPeople),
    // The same application rules as /ops/metrics, with the sentence parameters passed like there.
    readOnly<UpdateMetricsApplicationRow>(UPDATE_METRICS_APPLICATIONS_SQL, [
      ...withPeople,
      SUBMITTED_SENTENCE,
      NOT_SUBMITTED_SENTENCE,
    ]),
    readOnly<{ appliedAt: string; connectedAt: string | null; userId: string }>(UPDATE_METRICS_CONNECTIONS_SQL, [
      ...withPeople,
      SUBMITTED_SENTENCE,
      NOT_SUBMITTED_SENTENCE,
    ]),
  ]);
  // The Harper redesign's rows (OPS_TRACKED_CHANGES "harper-redesign-*") run after the rest: started alongside them,
  // the extra load pushed the 3-day usage query past its 90s statement timeout (2026-11-30, measured).
  const [chatReplies, backgroundRuns, delegatedWorks] = await Promise.all([
    readOnly<UpdateMetricsChatReplyRow>(UPDATE_METRICS_CHAT_REPLIES_SQL, withPeople),
    readOnly<UpdateMetricsBackgroundRunRow>(UPDATE_METRICS_BACKGROUND_RUNS_SQL, withPeople),
    readOnly<UpdateMetricsDelegatedWorkRow>(UPDATE_METRICS_DELEGATED_WORK_SQL, withPeople),
  ]);
  const stepsByUser = new Map(connections.map((row) => [row.userId, row]));

  const usageByUser = new Map(usage.map((row) => [row.userId, row]));
  return buildOpsUpdateMetrics({
    applications,
    backgroundRuns,
    chatReplies,
    delegatedWorks,
    emails,
    from: range.from,
    jobsUserIds,
    jobsWithoutRoleUserIds,
    jobsWithRole,
    landing,
    nowMs,
    recommendations,
    signups: signups.map((row) => ({
      ...row,
      costUsd3d: usageByUser.get(row.userId)?.costUsd3d ?? 0,
      llmMs3d: usageByUser.get(row.userId)?.llmMs3d ?? 0,
      appliedAt: stepsByUser.get(row.userId)?.appliedAt ?? null,
      connectedAt: stepsByUser.get(row.userId)?.connectedAt ?? null,
    })),
    surfaces,
    to: range.to,
    unseenReplies,
  });
}
