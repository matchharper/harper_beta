import "server-only";

import { attributeTalentSignups } from "@/lib/growthTalentGtmReport";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import {
  SIGNUP_FUNNEL_STEPS,
  type SignupFunnelResponse,
  type SignupFunnelStepKey,
} from "@/lib/ops/signupFunnel";
import {
  SIGNUP_FUNNEL_ACTIVITY_SQL,
  SIGNUP_FUNNEL_RECOMMENDATIONS_SQL,
} from "@/lib/ops/signupFunnel.sql";
import {
  NOT_SUBMITTED_SENTENCE,
  readOnly,
  SUBMITTED_SENTENCE,
} from "@/lib/ops/talentMetricsOverview.server";
import { OVERVIEW_ACCOUNT_SIGN_INS_SQL } from "@/lib/ops/talentMetricsOverview.sql";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

type Timestamp = string | Date | null;

type ActivityRow = {
  applyHarperAt: Timestamp;
  applyModalAt: Timestamp;
  chat1At: Timestamp;
  chat3At: Timestamp;
  confirmedAt: Timestamp;
  confirmProposedAt: Timestamp;
  internalRequestedAt: Timestamp;
  onboardedAt: Timestamp;
  signedUpAt: string | Date;
  userId: string;
};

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

/**
 * Signups on KST days [from, to] with the hours to each funnel step. "/jobs로 진입" is the /ops/metrics 가입 경로
 * rule (attributeTalentSignups): a signup attributed to any /jobs posting.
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
  if (endMs <= startMs) return { filters, rows: [] };
  const people = [new Date(startMs).toISOString(), new Date(endMs).toISOString(), excludedEmails];

  // The two reads run side by side; attribution starts once the signups are known.
  const activityWithAttribution = readOnly<ActivityRow>(SIGNUP_FUNNEL_ACTIVITY_SQL, [
    ...people,
    SUBMITTED_SENTENCE,
    NOT_SUBMITTED_SENTENCE,
  ]).then(async (activity) => ({
    activity,
    attribution: await attributeTalentSignups({
      excludedEmails,
      readAccountSignIns: ({ emails, endIso, startIso }) =>
        readOnly<{ created_at: string; local_id: string | null; type: string }>(OVERVIEW_ACCOUNT_SIGN_INS_SQL, [
          emails,
          startIso,
          endIso,
        ]),
      signups: activity.map((row) => ({ at: new Date(row.signedUpAt).toISOString(), userId: row.userId })),
    }),
  }));
  const [{ activity, attribution }, recommendations] = await Promise.all([
    activityWithAttribution,
    readOnly<RecommendationRow>(SIGNUP_FUNNEL_RECOMMENDATIONS_SQL, people),
  ]);
  const recommendationsByUser = new Map(recommendations.map((row) => [row.userId, row]));

  const rows = activity.map((row) => {
    const signedUpMs = new Date(row.signedUpAt).getTime();
    const recommendation = recommendationsByUser.get(row.userId);
    const at: Record<SignupFunnelStepKey, number | null> = {
      applyHarper: ms(row.applyHarperAt),
      applyModal: ms(row.applyModalAt),
      chat1: ms(row.chat1At),
      chat3: ms(row.chat3At),
      confirmProposed: ms(row.confirmProposedAt),
      confirmed: ms(row.confirmedAt),
      externalFeedback: ms(recommendation?.externalFeedbackAt ?? null),
      externalRecommended: ms(recommendation?.externalRecommendedAt ?? null),
      externalViewed: ms(recommendation?.externalViewedAt ?? null),
      internalRecommended: ms(recommendation?.internalRecommendedAt ?? null),
      internalRequested: earliest(row.internalRequestedAt, recommendation?.internalRequestedAt ?? null),
      internalViewed: ms(recommendation?.internalViewedAt ?? null),
      onboarded: ms(row.onboardedAt),
    };
    return {
      // Hours after signup, two decimals; an event logged a moment before the signup row counts as at signup.
      h: SIGNUP_FUNNEL_STEPS.map((step) => {
        const value = at[step.key];
        return value === null ? null : Math.max(0, Math.round(((value - signedUpMs) / HOUR_MS) * 100) / 100);
      }),
      j: (attribution.get(row.userId)?.jobSlug ? 1 : 0) as 0 | 1,
      t: signedUpMs,
    };
  });
  return { filters, rows };
}
