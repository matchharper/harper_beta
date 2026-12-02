import "server-only";

import { attributeTalentSignups } from "@/lib/growthTalentGtmReport";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import {
  SIGNUP_FUNNEL_STEPS,
  type SignupFunnelResponse,
  type SignupFunnelStepKey,
} from "@/lib/ops/signupFunnel";
import {
  SIGNUP_FUNNEL_APPLICATION_STEPS_SQL,
  SIGNUP_FUNNEL_CHATS_SQL,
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

  // Every read runs side by side; the /jobs attribution starts once the signups are known.
  const signupsRead = readOnly<SignupRow>(SIGNUP_FUNNEL_SIGNUPS_SQL, people);
  const [signups, attribution, logSteps, chats, applicationSteps, recommendations] = await Promise.all([
    signupsRead,
    signupsRead.then((list) =>
      attributeTalentSignups({
        excludedEmails,
        readAccountSignIns: ({ emails, endIso, startIso }) =>
          readOnly<{ created_at: string; local_id: string | null; type: string }>(OVERVIEW_ACCOUNT_SIGN_INS_SQL, [
            emails,
            startIso,
            endIso,
          ]),
        signups: list.map((row) => ({ at: new Date(row.signedUpAt).toISOString(), userId: row.userId })),
      })
    ),
    readOnly<LogStepRow>(SIGNUP_FUNNEL_LOG_STEPS_SQL, people),
    readOnly<ChatRow>(SIGNUP_FUNNEL_CHATS_SQL, people),
    readOnly<ApplicationStepRow>(SIGNUP_FUNNEL_APPLICATION_STEPS_SQL, [
      ...people,
      SUBMITTED_SENTENCE,
      NOT_SUBMITTED_SENTENCE,
    ]),
    readOnly<RecommendationRow>(SIGNUP_FUNNEL_RECOMMENDATIONS_SQL, people),
  ]);
  const byUser = <T extends { userId: string }>(list: T[]) => new Map(list.map((row) => [row.userId, row]));
  const logStepsByUser = byUser(logSteps);
  const chatsByUser = byUser(chats);
  const applicationStepsByUser = byUser(applicationSteps);
  const recommendationsByUser = byUser(recommendations);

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
      j: (attribution.get(row.userId)?.jobSlug ? 1 : 0) as 0 | 1,
      t: signedUpMs,
    };
  });
  return { filters, rows };
}
