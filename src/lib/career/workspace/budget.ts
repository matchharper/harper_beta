/**
 * What every reply reads whole, and how much of it. The starting input shows USER.md, HARPER.md, PREFERENCES.md,
 * TO_BRING_UP.md and the active GOAL.md in full (core.ts); past these budgets a file is cut there, and the cut part stops being memory the
 * next reply has. So the same budget holds when the file is written: a write that would leave one past it, and larger
 * than it was, is refused with what to do (Hermes: a memory write over its limit fails and says what to trim; redesign
 * README 6.2). A file already past it can still be edited down, or changed without growing.
 */
import { countCareerTokens } from "@/lib/career/modelInputFit";
import { WorkspaceError } from "./errors";
import { formatCount } from "./readContract";

/** Starting budgets in tokens; past them a file starts with a line saying how much is shown. */
export const CORE_BUDGET = { user: 6_000, harper: 2_000, preferences: 2_000, bringUp: 1_500, goal: 3_000, profile: 6_000 } as const;

export function refuseOversizeWrite(path: string, budget: number, before: string, after: string) {
  const next = countCareerTokens(after);
  if (next <= budget || next <= countCareerTokens(before)) return;
  throw new WorkspaceError(`Nothing was saved: ${path} would be ${formatCount(next)} tokens, and every reply reads it whole within ${formatCount(budget)}. Make room in the same change: merge repeated points, take out what is resolved or no longer true, and move detail that only some work needs to notes/ or the journal.`);
}
