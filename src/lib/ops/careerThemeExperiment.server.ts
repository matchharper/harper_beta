import "server-only";

import {
  buildCareerThemeAb,
  CAREER_THEME_AB_START,
  type CareerThemeAbResponse,
  type CareerThemeAbRow,
} from "@/lib/ops/careerThemeExperiment";
import { CAREER_THEME_AB_SQL } from "@/lib/ops/careerThemeExperiment.sql";
import {
  NOT_SUBMITTED_SENTENCE,
  readOnly,
  SUBMITTED_SENTENCE,
} from "@/lib/ops/talentMetricsOverview.server";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";

export async function fetchCareerThemeAb(args: {
  excludedEmails?: readonly string[];
  /** Count only people who signed up from this round on (`round` in their exposure rows); 1 is everyone. */
  fromRound: number;
}): Promise<CareerThemeAbResponse> {
  // Test accounts never count as talents.
  const excludedEmails = Array.from(
    new Set(
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const rows = await readOnly<CareerThemeAbRow>(CAREER_THEME_AB_SQL, [
    excludedEmails,
    CAREER_THEME_AB_START,
    SUBMITTED_SENTENCE,
    NOT_SUBMITTED_SENTENCE,
    args.fromRound,
  ]);
  return buildCareerThemeAb(rows);
}
