import assert from "node:assert/strict";
import test from "node:test";
import { buildCareerThemeAb, type CareerThemeAbRow } from "@/lib/ops/careerThemeExperiment";

test("a later visit counts only for people whose first day has passed", () => {
  const row = (arm: CareerThemeAbRow["arm"], firstAt: string, returnedAt: string | null): CareerThemeAbRow => ({
    arm, firstAt, returnedAt, chat3At: null, chatTurns: 0, connectedAt: null, feedbackAt: null, recommended: 0,
    userId: `${arm}-${firstAt}`, viewedAt: null,
  });
  const now = new Date("2026-12-20T03:00:00Z");
  const result = buildCareerThemeAb(
    [
      row("dots", "2026-12-18T03:00:00Z", "2026-12-19T03:00:00Z"),
      row("dots", "2026-12-20T01:00:00Z", null),
      row("current", "2026-12-18T03:00:00Z", null),
    ],
    now
  );
  const returned = result.metrics.find((metric) => metric.key === "returned")!;
  assert.deepEqual([returned.dots.numerator, returned.dots.denominator], [1, 1]);
  assert.deepEqual([returned.current.numerator, returned.current.denominator], [0, 1]);
  assert.deepEqual(result.people, { current: 1, dots: 2 });
});
