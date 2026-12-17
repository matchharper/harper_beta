import "server-only";

import { attributeTalentSignups } from "@/lib/growthTalentGtmReport";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import { fetchPeriodicMailDays } from "@/lib/ops/periodicMailMetrics.server";
import {
  APPROVAL_FORM_LABEL,
  NOT_APPROVAL_FORM_LABEL,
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
  type UpdateMetricsApplyRequestRow,
  type UpdateMetricsAshleyClickRow,
  type UpdateMetricsCompanyContactRow,
  type UpdateMetricsEmailRow,
  type UpdateMetricsEventRow,
  type UpdateMetricsExploreCardRow,
  type UpdateMetricsExploreRow,
  type UpdateMetricsJobRoleRow,
  type UpdateMetricsJobsInAppRow,
  type UpdateMetricsJobsVisitRow,
  type UpdateMetricsLandingRow,
  type UpdateMetricsRecommendationRow,
  type UpdateMetricsRecommendationTurnRow,
  type UpdateMetricsSignupRow,
  type UpdateMetricsSurfaceRow,
  type UpdateMetricsUnseenReplyRow,
} from "@/lib/ops/updateMetrics";
import {
  UPDATE_METRICS_APPLICATIONS_SQL,
  UPDATE_METRICS_APPLY_REQUESTS_SQL,
  UPDATE_METRICS_ASHLEY_CLICKS_SQL,
  UPDATE_METRICS_COMPANY_CONTACT_SQL,
  UPDATE_METRICS_CONNECTIONS_SQL,
  UPDATE_METRICS_EMAILS_SQL,
  UPDATE_METRICS_EVENTS_SQL,
  UPDATE_METRICS_EXPLORE_CARD_LIST_SQL,
  UPDATE_METRICS_EXPLORE_CARDS_SQL,
  UPDATE_METRICS_EXPLORE_SQL,
  UPDATE_METRICS_JOBS_IN_APP_SQL,
  UPDATE_METRICS_JOBS_PATH_SQL,
  UPDATE_METRICS_GOOGLE_JOBS_SQL,
  UPDATE_METRICS_JOBS_SQL,
  UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL,
  UPDATE_METRICS_LANDING_SQL,
  UPDATE_METRICS_RECOMMENDATION_TURNS_SQL,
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

  const signupsWithJobs = readOnly<UpdateMetricsSignupRow>(UPDATE_METRICS_SIGNUPS_SQL, withPeople).then(async (signups) => {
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
    // The signup paths of the Userflow rows: /jobs (a posting), and the landing for those from neither a posting nor
    // Ashley (에이전트 소싱).
    const landingUserIds = new Set<string>();
    const linkedSignups: Array<{ roleId: string; userId: string }> = [];
    for (const [userId, item] of attribution) {
      if (item.channel !== "agent_sourcing" && !item.jobSlug) landingUserIds.add(userId);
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
    return { jobsUserIds, jobsWithoutRoleUserIds, jobsWithRole, landingUserIds, signups };
  });

  const [
    { jobsUserIds, jobsWithoutRoleUserIds, jobsWithRole, landingUserIds, signups },
    recommendations,
    landing,
    emails,
    unseenReplies,
    surfaces,
    applications,
    connections,
    events,
  ] = await Promise.all([
    signupsWithJobs,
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
      APPROVAL_FORM_LABEL,
      NOT_APPROVAL_FORM_LABEL,
    ]),
    readOnly<UpdateMetricsEventRow>(UPDATE_METRICS_EVENTS_SQL, withPeople),
  ]);
  // The 추천·지원 소요시간, Userflow, /jobs 공고 카드 and Google 채용 rows run after the rest, so the two batches do not
  // load the database at once.
  const [recommendationTurns, applyRequests, jobsInApp, jobsVisits, ashleyClicks, explore, exploreCardRows, exploreCardList, companyContacts, googleJobs] = await Promise.all([
    readOnly<UpdateMetricsRecommendationTurnRow>(UPDATE_METRICS_RECOMMENDATION_TURNS_SQL, withPeople),
    readOnly<UpdateMetricsApplyRequestRow>(UPDATE_METRICS_APPLY_REQUESTS_SQL, [
      ...withPeople,
      SUBMITTED_SENTENCE,
      NOT_SUBMITTED_SENTENCE,
    ]),
    readOnly<UpdateMetricsJobsInAppRow>(UPDATE_METRICS_JOBS_IN_APP_SQL, withPeople),
    readOnly<UpdateMetricsJobsVisitRow>(UPDATE_METRICS_JOBS_PATH_SQL, withPeople),
    readOnly<UpdateMetricsAshleyClickRow>(UPDATE_METRICS_ASHLEY_CLICKS_SQL, withPeople),
    readOnly<UpdateMetricsExploreRow>(UPDATE_METRICS_EXPLORE_SQL, withPeople),
    readOnly<UpdateMetricsExploreCardRow>(UPDATE_METRICS_EXPLORE_CARDS_SQL, withPeople),
    readOnly<{ id: string; status: string; title: string }>(UPDATE_METRICS_EXPLORE_CARD_LIST_SQL, []),
    readOnly<UpdateMetricsCompanyContactRow>(UPDATE_METRICS_COMPANY_CONTACT_SQL, withPeople),
    readOnly<UpdateMetricsLandingRow>(UPDATE_METRICS_GOOGLE_JOBS_SQL, window),
  ]);
  // After both batches: the visits after every 정기 메일 are the widest read of the activity logs here.
  const periodicMail = await fetchPeriodicMailDays(withPeople);
  const stepsByUser = new Map(connections.map((row) => [row.userId, row]));

  return buildOpsUpdateMetrics({
    applications,
    applyRequests,
    ashleyClicks,
    companyContacts,
    emails,
    events,
    explore,
    exploreCardList,
    exploreCardRows,
    from: range.from,
    googleJobs,
    jobsInApp,
    jobsUserIds,
    jobsVisits,
    jobsWithoutRoleUserIds,
    jobsWithRole,
    landing,
    landingUserIds,
    nowMs,
    periodicMail,
    recommendations,
    recommendationTurns,
    signups: signups.map((row) => ({
      ...row,
      appliedAt: stepsByUser.get(row.userId)?.appliedAt ?? null,
      connectedAt: stepsByUser.get(row.userId)?.connectedAt ?? null,
    })),
    surfaces,
    to: range.to,
    unseenReplies,
  });
}
