/**
 * The search that opens Harper's periodic run (2026-12-11). The run's saved candidates were scored in earlier
 * searches, so a posting that went up since then is in none of them until someone searches again. This search is
 * the matching's latest search plan narrowed to postings from the last RECENT_POSTING_DAYS days: it reads the 300
 * closest and scores the SCORED_AT_RUN_START likeliest (matching/predictedFit.ts). No model plans it. Its scores
 * are saved in the matching like any search's, and its best results that the candidate list does not hold follow
 * that list (reengagementOpportunities.ts), each with when it was posted.
 *
 * Under eight people's plans the last 14 days held 300 postings for seven of them, 232 to 291 of those unscored,
 * and the last 7 days fewer than 60 for three; retrieval took about 2 s (2026-12-11, production, read-only).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { SCORED_AT_RUN_START } from "../matching/predictedFit";
import { RECENT_POSTING_OPERATION } from "../matching/recentPostingOperation";
import type { RecentPostingSearch } from "../reengagementOpportunities";

/** How long ago a posting may have gone up to be read by this search. */
export const RECENT_POSTING_DAYS = 14;
/** How long the run's input waits for the search; one still running then is left to finish in the saved search. */
const RECENT_SEARCH_MS = 90_000;

/**
 * Runs the search for the matching the run's candidates come from; null when that matching has no search with a
 * retrieval plan. A search held to named companies is not the plan reused: its titles were asked of those companies. The background run's id is the operation, so the run's retries join the search they started.
 */
export async function searchRecentPostings(args: {
  admin: TalentAdminClient;
  userId: string;
  matchingId: string;
  backgroundRunId: string;
  /** One of several such searches a run opens with (./categoryCandidates.ts): its own name, and its share of what is scored. */
  part?: { name: string; scoreLimit: number };
  signal?: AbortSignal;
}): Promise<RecentPostingSearch | null> {
  const [latest] = await executeSql<{ plan: Record<string, unknown>; locale: string | null }>(args.admin, `
    SELECT r.request->'plan' AS plan, r.locale
    FROM public.external_recommendation_runs r
    WHERE r.talent_id=${sqlLiteral(args.userId)}::uuid AND r.matching_id=${sqlLiteral(args.matchingId)}::uuid
      AND r.variant='career_agent' AND jsonb_typeof(r.request->'plan')='object'
      AND r.status NOT IN ('failed','cancelled')
      AND coalesce(jsonb_array_length(nullif(r.request->'companyWorkspaceIds','null'::jsonb)),0)=0
    ORDER BY r.created_at DESC`, 1);
  if (!latest?.plan) return null;
  const { requestExternalMatchingSearch } = await import("../matching/externalSearch");
  const found = await requestExternalMatchingSearch({
    admin: args.admin as never,
    userId: args.userId,
    operationId: `${RECENT_POSTING_OPERATION}${args.backgroundRunId}${args.part ? `:${args.part.name}` : ""}`,
    matchingId: args.matchingId,
    plan: { ...latest.plan, postingRecency: { maxAgeDays: RECENT_POSTING_DAYS } } as never,
    kinds: ["postings"],
    scoreLimit: args.part?.scoreLimit ?? SCORED_AT_RUN_START,
    scoreLimitAlways: true,
    locale: latest.locale ?? undefined,
    receiptOnly: true,
    signal: args.signal,
    deadlineAt: Date.now() + RECENT_SEARCH_MS,
  }) as { runId?: string; status?: string };
  if (!found.runId) throw new Error("The search of recent postings returned no run");
  if (found.status === "failed" || found.status === "cancelled") throw new Error(`The search of recent postings ${found.status}`);
  return { runId: found.runId, days: RECENT_POSTING_DAYS, finished: found.status !== "queued" && found.status !== "running" };
}
