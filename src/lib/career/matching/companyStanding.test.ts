import assert from "node:assert/strict";
import test from "node:test";
import { companyStandingFacts, companyWeight, rankByCompany, type CompanyStanding } from "./companyStanding";

const now = new Date("2026-12-16T00:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const standing = (patch: Partial<CompanyStanding>): CompanyStanding => ({
  companyWorkspaceId: "c", recommended: 1, lastAt: daysAgo(0), priorBest: 80, opened: false, set: null, ...patch,
});

test("a company recommended lately counts less, back to full weight after four weeks", () => {
  assert.equal(companyWeight(undefined, 80, now).total, 1);
  assert.equal(companyWeight(standing({ lastAt: daysAgo(0) }), 70, now).recent, 0.5);
  assert.equal(companyWeight(standing({ lastAt: daysAgo(14) }), 70, now).recent, 0.75);
  assert.equal(companyWeight(standing({ lastAt: daysAgo(28) }), 70, now).recent, 1);
  assert.equal(companyWeight(standing({ lastAt: daysAgo(60) }), 70, now).recent, 1);
});

test("an option scoring higher than what was recommended there counts in full, and Harper's weight multiplies", () => {
  const higher = companyWeight(standing({ lastAt: daysAgo(2), priorBest: 70 }), 75, now);
  assert.deepEqual([higher.recent, higher.higher], [1, true]);
  // Equal is not higher.
  assert.equal(companyWeight(standing({ lastAt: daysAgo(0), priorBest: 75 }), 75, now).recent, 0.5);
  const set = { id: "w", companyWorkspaceId: "c", companyName: "Acme", weight: 0.4, reason: "they said no to Acme twice", updatedAt: daysAgo(1) };
  assert.equal(companyWeight(standing({ recommended: 0, lastAt: null, set }), 90, now).total, 0.4);
  assert.equal(companyWeight(standing({ lastAt: daysAgo(0), set }), 70, now).total, 0.2);
});

test("a list goes one company per entry, at its best option, ordered by score times weight", () => {
  const items = [
    { id: "a1", company: "A", score: 90 }, { id: "a2", company: "A", score: 85 },
    { id: "b1", company: "B", score: 80 }, { id: "c1", company: null, score: 70 }, { id: "c2", company: null, score: 60 },
  ];
  const ranks = new Map([["A", standing({ companyWorkspaceId: "A", lastAt: daysAgo(0), priorBest: 95 })]]);
  const groups = rankByCompany(items, { company: item => item.company, score: item => item.score }, ranks, now);
  // A's 90 × 0.5 = 45 falls below B's 80 and the two options without a company.
  assert.deepEqual(groups.map(group => group.lead.id), ["b1", "c1", "c2", "a1"]);
  assert.deepEqual(groups[3].more.map(item => item.id), ["a2"]);
  assert.equal(groups[3].adjusted, 45);
});

test("the facts say why a company sits where it does", () => {
  const lower = standing({ lastAt: "2026-12-09T00:00:00Z", priorBest: 81.7, opened: true });
  assert.equal(companyStandingFacts(lower, companyWeight(lower, 70, now)),
    "In this list: the best of what you recommended here scored 82, opened; listed lower (×0.63) since your recommendation 2026-12-09, full weight again 2027-01-06.");
  assert.match(companyStandingFacts(lower, companyWeight(lower, 90, now)), /this option scores higher, so it is listed at full weight/);
  assert.equal(companyStandingFacts(undefined, companyWeight(undefined, 90, now)), "");
});
