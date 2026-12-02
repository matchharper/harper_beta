/**
 * How Harper goes about recommending (docs/career-recommendation-fast-flow-ko.md).
 * - fast: the current harper.md, skills and reply check. A request is two or three steps: the options not yet
 *   shown and one search, then about five published with the reply; deeper looking is for the option they pick.
 * - balanced: the recommendation guidance as it stood on 2026-12-01 (prompts/snapshots/2026-12-01): the goal's
 *   earlier options, one search and the company cards, with more checking before it brings an option.
 * - thorough: the recommendation guidance as it stood on 2026-11-30 (prompts/snapshots/2026-11-30):
 *   look across routes until looking further no longer changes what Harper would bring.
 * Only dev controls choose balanced or thorough, per message; everything else (background runs, production) uses
 * the default. No imports, so prompts, skills and channels can all read it.
 */
export const CAREER_RECOMMENDATION_PACES = ["fast", "balanced", "thorough"] as const;
export type CareerRecommendationPace = (typeof CAREER_RECOMMENDATION_PACES)[number];
export const DEFAULT_CAREER_RECOMMENDATION_PACE: CareerRecommendationPace = "fast";

/** The snapshot folder (prompts/snapshots/<date>) each pace takes its recommendation guidance from; fast reads the live files. */
export const CAREER_RECOMMENDATION_PACE_SNAPSHOTS = { balanced: "2026-12-01", thorough: "2026-11-30" } as const;
export type CareerRecommendationSnapshotPace = keyof typeof CAREER_RECOMMENDATION_PACE_SNAPSHOTS;

export function isCareerRecommendationPace(value: unknown): value is CareerRecommendationPace {
  return (CAREER_RECOMMENDATION_PACES as readonly unknown[]).includes(value);
}

export function resolveCareerRecommendationPace(value: unknown, canUseDevControls: boolean): CareerRecommendationPace {
  return canUseDevControls && isCareerRecommendationPace(value) ? value : DEFAULT_CAREER_RECOMMENDATION_PACE;
}

/** Read only server-authorized source-message metadata, including on resume and queued replies. */
export function readCareerRecommendationPace(payload: unknown): CareerRecommendationPace {
  const value = payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>).careerRecommendationPace
    : undefined;
  return isCareerRecommendationPace(value) ? value : DEFAULT_CAREER_RECOMMENDATION_PACE;
}
