/**
 * Career theme A/B: half of the people who sign up from CAREER_THEME_AB_START on get theme B (B. Muse) as their only
 * theme, the other half keep theme A. Staff are not in it: they keep the theme they picked in the dev controls.
 *
 * The half is the last hex digit of the account id (odd → B), so the browser, the server and the /ops SQL
 * (CAREER_THEME_AB_ARM_SQL) agree with no stored assignment. An account made before the start is not in the test.
 */
export const CAREER_THEME_AB_START = "2026-12-17T14:30:00.000Z";

/** Logged (career_ prefix added by useCareerLogEvent) each time the workspace opens for someone in the test. */
export const CAREER_THEME_AB_EXPOSURE_EVENT = "theme_ab_exposure";

/**
 * Logged with each exposure as `round`; rows without one are round 1. Raise it when a change to one half would skew the
 * count so far, and add a card for the new round on /ops/debugging/ab-tests: it counts only people who signed up and
 * opened the workspace with that change in place. Round 2 (12/21): signing up from a posting on a PC opens theme B with
 * the chat beside the recommendations, as theme A always did; round 1 hid Harper's first question there.
 */
export const CAREER_THEME_AB_ROUND = 2;

export type CareerThemeArm = "current" | "dots";

export function careerThemeExperimentArm(
  user: { id?: string | null; created_at?: string | null } | null | undefined
): CareerThemeArm | null {
  if (!user?.id || !user.created_at) return null;
  const createdAt = Date.parse(user.created_at);
  if (!Number.isFinite(createdAt) || createdAt < Date.parse(CAREER_THEME_AB_START)) return null;
  const digit = Number.parseInt(user.id.slice(-1), 16);
  if (!Number.isFinite(digit)) return null;
  return digit % 2 === 1 ? "dots" : "current";
}
