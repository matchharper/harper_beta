import "server-only";

import { attributeTalentSignups } from "@/lib/growthTalentGtmReport";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import {
  SIGNUP_FUNNEL_STEPS,
  type SignupFunnelEntry,
  type SignupFunnelPreSignup,
  type SignupFunnelResponse,
  type SignupFunnelStepKey,
} from "@/lib/ops/signupFunnel";
import {
  SIGNUP_FUNNEL_ACCOUNTS_BY_EMAIL_SQL,
  SIGNUP_FUNNEL_APPLICATION_STEPS_SQL,
  SIGNUP_FUNNEL_CHATS_SQL,
  SIGNUP_FUNNEL_JOB_ROLES_SQL,
  SIGNUP_FUNNEL_JOBS_VISITS_SQL,
  SIGNUP_FUNNEL_LANDING_SQL,
  SIGNUP_FUNNEL_LANDING_VISITS_SQL,
  SIGNUP_FUNNEL_LOG_STEPS_SQL,
  SIGNUP_FUNNEL_RECOMMENDATIONS_SQL,
  SIGNUP_FUNNEL_SIGNUPS_SQL,
} from "@/lib/ops/signupFunnel.sql";
import {
  NOT_SUBMITTED_SENTENCE,
  readOnly,
  SUBMITTED_SENTENCE,
} from "@/lib/ops/talentMetricsOverview.server";
import { OVERVIEW_ACCOUNT_SIGN_INS_SQL } from "@/lib/ops/talentMetricsOverview.sql";
import { UPDATE_METRICS_ASHLEY_CLICKS_SQL } from "@/lib/ops/updateMetrics.sql";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

type Timestamp = string | Date | null;

type SignupRow = { signedUpAt: string | Date; userId: string };

type LogStepRow = {
  applyHarperAt: Timestamp;
  applyModalAt: Timestamp;
  internalRequestClickAt: Timestamp;
  onboardedAt: Timestamp;
  userId: string;
};

type ChatRow = { chat1At: Timestamp; chat3At: Timestamp; introductionActionAt: Timestamp; userId: string };

type ApplicationStepRow = { confirmedAt: Timestamp; confirmProposedAt: Timestamp; userId: string };

type RecommendationRow = {
  externalFeedbackAt: Timestamp;
  externalRecommendedAt: Timestamp;
  externalViewedAt: Timestamp;
  internalRecommendedAt: Timestamp;
  internalRequestedAt: Timestamp;
  internalViewedAt: Timestamp;
  userId: string;
};

function kstMidnightMs(date: string) {
  return Date.parse(`${date}T00:00:00Z`) - KST_OFFSET_MS;
}

function ms(value: Timestamp) {
  return value === null ? null : new Date(value).getTime();
}

function earliest(...values: Timestamp[]) {
  const times = values.map(ms).filter((value): value is number => value !== null);
  return times.length ? Math.min(...times) : null;
}

function emptyPreSignup(): SignupFunnelPreSignup {
  const none = { cta: null, visits: null };
  return { ashley: { ...none }, jobsBundle: { ...none }, jobsSingle: { ...none }, landing: { ...none }, other: { ...none } };
}

/**
 * Visits and start-button presses before the signup, by entry path. Ashley uses the /ops/update-metrics rule
 * (UPDATE_METRICS_ASHLEY_CLICKS_SQL); 기타 has no record before the signup.
 */
async function fetchPreSignup(
  people: [start: string, end: string, excludedEmails: string[]]
): Promise<SignupFunnelPreSignup> {
  // One read at a time, like the rest of the funnel (fetchSignupFunnel).
  const jobs = await readOnly<{ cta: number; single: boolean; visits: number }>(SIGNUP_FUNNEL_JOBS_VISITS_SQL, people);
  const landing = await readOnly<{ at: Timestamp; emails: string[]; started: boolean }>(
    SIGNUP_FUNNEL_LANDING_VISITS_SQL,
    people.slice(0, 2)
  );
  const ashley = await readOnly<{ at: Timestamp }>(UPDATE_METRICS_ASHLEY_CLICKS_SQL, people);
  const pre = emptyPreSignup();
  for (const [key, single] of [["jobsSingle", true], ["jobsBundle", false]] as const) {
    const row = jobs.find((item) => item.single === single);
    pre[key] = { cta: row?.cta ?? 0, visits: row?.visits ?? 0 };
  }

  // Landing members: a browser that signed in with the address of an account made before its first visit, or of a
  // staff or excluded account.
  const emails = [...new Set(landing.flatMap((row) => row.emails))];
  const accounts = emails.length
    ? await readOnly<{ createdAt: Timestamp; email: string }>(SIGNUP_FUNNEL_ACCOUNTS_BY_EMAIL_SQL, [emails])
    : [];
  const firstAccountAt = new Map<string, number>();
  for (const account of accounts) {
    const at = ms(account.createdAt) ?? Infinity;
    firstAccountAt.set(account.email, Math.min(at, firstAccountAt.get(account.email) ?? Infinity));
  }
  const leftOut = (row: (typeof landing)[number]) =>
    row.emails.some((email) => {
      const accountAt = firstAccountAt.get(email);
      if (accountAt === undefined) return false;
      return (
        accountAt < (ms(row.at) ?? 0) ||
        email.split("@")[1] === "matchharper.com" ||
        people[2].some((term) => email.includes(term))
      );
    });
  const visitors = landing.filter((row) => !leftOut(row));
  pre.landing = { cta: visitors.filter((row) => row.started).length, visits: visitors.length };
  pre.ashley = { cta: null, visits: ashley.length };
  return pre;
}

/**
 * Signups on KST days [from, to] with their entry path (SIGNUP_FUNNEL_ENTRIES) and the hours to each funnel step.
 */
export async function fetchSignupFunnel(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
}): Promise<SignupFunnelResponse> {
  const excludedEmails = Array.from(
    new Set(
      // Test accounts never count as talents.
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const filters = { from: args.from, to: args.to };
  const startMs = kstMidnightMs(args.from);
  const endMs = Math.min(kstMidnightMs(args.to) + DAY_MS, Date.now());
  if (endMs <= startMs) return { filters, pre: emptyPreSignup(), rows: [] };
  const people: [string, string, string[]] = [
    new Date(startMs).toISOString(),
    new Date(endMs).toISOString(),
    excludedEmails,
  ];

  // The step reads run one at a time, so they share one pooler connection. Side by side (a dozen per period, and a
  // chart comparing periods computes several at once) they opened six pooler connections at once, and on a loaded
  // machine a handshake could outlast connect_timeout and fail the whole view ("write CONNECT_TIMEOUT …:6543", local
  // 12/13). One at a time, 12 weeks of steps take about 35s. Beside them runs only the /jobs attribution: mostly
  // PostgREST pages and one sign-in read, then the postings' Role links.
  const signups = await readOnly<SignupRow>(SIGNUP_FUNNEL_SIGNUPS_SQL, people);
  const attributionRead = (async () => {
    const attribution = await attributeTalentSignups({
      excludedEmails,
      readAccountSignIns: ({ emails, endIso, startIso }) =>
        readOnly<{ created_at: string; local_id: string | null; type: string }>(OVERVIEW_ACCOUNT_SIGN_INS_SQL, [
          emails,
          startIso,
          endIso,
        ]),
      signups: signups.map((row) => ({ at: new Date(row.signedUpAt).toISOString(), userId: row.userId })),
    });
    const slugs = [...new Set([...attribution.values()].map((value) => value.jobSlug).filter(Boolean))];
    const jobRoles = slugs.length
      ? await readOnly<{ roleId: string | null; slug: string }>(SIGNUP_FUNNEL_JOB_ROLES_SQL, [slugs])
      : [];
    return { attribution, jobRoles };
  })();
  const stepsRead = (async () => ({
    landingUsers: await readOnly<{ userId: string }>(SIGNUP_FUNNEL_LANDING_SQL, people),
    logSteps: await readOnly<LogStepRow>(SIGNUP_FUNNEL_LOG_STEPS_SQL, people),
    chats: await readOnly<ChatRow>(SIGNUP_FUNNEL_CHATS_SQL, people),
    applicationSteps: await readOnly<ApplicationStepRow>(SIGNUP_FUNNEL_APPLICATION_STEPS_SQL, [
      ...people,
      SUBMITTED_SENTENCE,
      NOT_SUBMITTED_SENTENCE,
    ]),
    recommendations: await readOnly<RecommendationRow>(SIGNUP_FUNNEL_RECOMMENDATIONS_SQL, people),
    pre: await fetchPreSignup(people),
  }))();
  const [{ attribution, jobRoles }, { landingUsers, logSteps, chats, applicationSteps, recommendations, pre }] =
    await Promise.all([attributionRead, stepsRead]);
  const byUser = <T extends { userId: string }>(list: T[]) => new Map(list.map((row) => [row.userId, row]));
  const logStepsByUser = byUser(logSteps);
  const chatsByUser = byUser(chats);
  const applicationStepsByUser = byUser(applicationSteps);
  const recommendationsByUser = byUser(recommendations);
  const singleCompanyJobs = new Set(jobRoles.filter((row) => row.roleId).map((row) => row.slug));
  const landing = new Set(landingUsers.map((row) => row.userId));
  const entryOf = (userId: string): SignupFunnelEntry => {
    const source = attribution.get(userId);
    if (source?.jobSlug) return singleCompanyJobs.has(source.jobSlug) ? "jobsSingle" : "jobsBundle";
    if (source?.channel === "agent_sourcing") return "ashley";
    if (landing.has(userId)) return "landing";
    return "other";
  };

  const rows = signups.map((row) => {
    const signedUpMs = new Date(row.signedUpAt).getTime();
    const log = logStepsByUser.get(row.userId);
    const chat = chatsByUser.get(row.userId);
    const application = applicationStepsByUser.get(row.userId);
    const recommendation = recommendationsByUser.get(row.userId);
    const at: Record<SignupFunnelStepKey, number | null> = {
      applyHarper: ms(log?.applyHarperAt ?? null),
      applyModal: ms(log?.applyModalAt ?? null),
      chat1: ms(chat?.chat1At ?? null),
      chat3: ms(chat?.chat3At ?? null),
      confirmProposed: ms(application?.confirmProposedAt ?? null),
      confirmed: ms(application?.confirmedAt ?? null),
      externalFeedback: ms(recommendation?.externalFeedbackAt ?? null),
      externalRecommended: ms(recommendation?.externalRecommendedAt ?? null),
      externalViewed: ms(recommendation?.externalViewedAt ?? null),
      internalRecommended: ms(recommendation?.internalRecommendedAt ?? null),
      internalRequested: earliest(
        log?.internalRequestClickAt ?? null,
        chat?.introductionActionAt ?? null,
        recommendation?.internalRequestedAt ?? null
      ),
      internalViewed: ms(recommendation?.internalViewedAt ?? null),
      onboarded: ms(log?.onboardedAt ?? null),
    };
    return {
      // Hours after signup, two decimals; an event logged a moment before the signup row counts as at signup.
      h: SIGNUP_FUNNEL_STEPS.map((step) => {
        const value = at[step.key];
        return value === null ? null : Math.max(0, Math.round(((value - signedUpMs) / HOUR_MS) * 100) / 100);
      }),
      e: entryOf(row.userId),
      t: signedUpMs,
    };
  });
  return { filters, pre, rows };
}
