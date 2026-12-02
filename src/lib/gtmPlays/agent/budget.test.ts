import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_TALLY, budgetCredit, budgetOptionOf, budgetOptions, budgetPlanPrompt, budgetQueryKey, budgetSearches, diceAllocations, gammaDraw,
  readBudgetAnswer, readStoredBudgetPlan, orderedSearches, rollBudgetDice, searchBudgetNow, searchOrder, STREAM_DAY_MIN_SHARE, BUDGET_PLAN_SYSTEM,
  withStreamFloor, type BudgetPersonFacts, type BudgetPlan, type BudgetTally,
} from "./budget";

/** A seeded random (mulberry32), so the dice are the same on every run of the tests. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OPTIONS = budgetOptions({ turnedOn: ["linkedin", "hn"], layoffSearch: true });
const tally = (patch: Partial<BudgetTally>): BudgetTally => ({ ...EMPTY_TALLY, runs: 5, ...patch });
const plan = (amounts: Record<string, number>, totalUsd = 2.4): BudgetPlan => ({
  at: "2026-11-18T00:00:00.000Z", totalUsd, dice: {}, note: "", by: "agent",
  allocations: OPTIONS.map((option) => ({ option: option.id, usd: amounts[option.id] ?? 0, why: "" })),
});

test("the options: each turned-on place, LinkedIn's layoff method when on, then the open web", () => {
  assert.deepEqual(OPTIONS.map((option) => option.id), ["linkedin", "linkedin:layoff", "hn", "explore"]);
  assert.deepEqual(OPTIONS.map((option) => option.search), ["linkedin", "linkedin", "hn", "explore"]);
  assert.deepEqual(budgetSearches(OPTIONS), ["linkedin", "hn", "explore"]);
  const noLayoff = budgetOptions({ turnedOn: ["linkedin", "explore", "okky"], layoffSearch: false });
  assert.deepEqual(noLayoff.map((option) => option.id), ["linkedin", "okky", "explore"]);
  assert.match(noLayoff[1].about, /OKKY/);
});

test("goal searches are options of their own after the candidate searches (Shaun 11/23)", () => {
  const options = budgetOptions({ turnedOn: ["linkedin"], layoffSearch: false, goalSearches: ["linkedin_hiring", "linkedin_coaching", "nope", "linkedin_hiring"] });
  assert.deepEqual(options.map((option) => option.id), ["linkedin", "explore", "linkedin_hiring", "linkedin_coaching"]);
  assert.deepEqual(budgetSearches(options), ["linkedin", "explore", "linkedin_hiring", "linkedin_coaching"]);
  const hiring = options.find((option) => option.id === "linkedin_hiring")!;
  assert.equal(hiring.part, "signal");
  assert.match(hiring.about, /never candidates/);
  // Without them the options are as before (the candidate searches' split is unchanged).
  assert.deepEqual(budgetOptions({ turnedOn: ["linkedin"], layoffSearch: false, goalSearches: [] }).map((option) => option.id), ["linkedin", "explore"]);
  // A goal search's money is its own: the plan's amount for it goes to that search only.
  const amounts = { linkedin: 1, explore: 0.5, linkedin_hiring: 0.3, linkedin_coaching: 0.2 };
  const day: BudgetPlan = { at: "", totalUsd: 2, dice: {}, note: "", by: "agent", allocations: options.map((option) => ({ option: option.id, usd: amounts[option.id as keyof typeof amounts], why: "" })) };
  assert.deepEqual(searchBudgetNow({ plan: day, options, search: "linkedin_hiring", spent: {}, done: new Set() }), { usd: 0.3, layoffUsd: 0 });
  assert.deepEqual(searchBudgetNow({ plan: day, options, search: "linkedin", spent: {}, done: new Set() }), { usd: 1, layoffUsd: 0 });
});

test("a found person counts for the search that found them: goal searches by their logged queries, no giver for a candidate search", () => {
  const person = (patch: Partial<BudgetPersonFacts>): BudgetPersonFacts => ({
    source: "linkedin", method: "signal_post", searchQuery: null, intent: "job", giverKind: null, excludeReason: null, hasFit: false, ...patch,
  });
  const searched = new Set(["linkedin", "linkedin:layoff", "explore", "linkedin_hiring", "linkedin_coaching"]);
  const owners = new Map([
    [budgetQueryKey("저희 팀 백엔드 채용"), ["linkedin_hiring"]],
    [budgetQueryKey("이력서 피드백 부탁"), ["linkedin_coaching"]],
    // One wording in two searches: the one whose goal the person fits.
    [budgetQueryKey("open to work"), ["linkedin", "linkedin_coaching"]],
  ]);
  const hiringPost = person({ searchQuery: "저희 팀  백엔드 채용", intent: null, giverKind: "hiring_leader", excludeReason: "giver" });
  assert.equal(budgetOptionOf(hiringPost, searched, owners), "linkedin_hiring");
  assert.deepEqual(budgetCredit(hiringPost, "linkedin_hiring"), { fit: true });
  // The company side's other givers do not count; a hiring leader a candidate search noted counts for nobody.
  assert.equal(budgetCredit(person({ giverKind: "recruiter", excludeReason: "giver" }), "linkedin_hiring"), null);
  assert.equal(budgetCredit(person({ giverKind: "hiring_leader", excludeReason: "giver" }), "linkedin"), null);
  // A career-help search counts the people it kept, with or without a posting.
  const asker = person({ searchQuery: "이력서 피드백 부탁", intent: "coaching" });
  assert.equal(budgetOptionOf(asker, searched, owners), "linkedin_coaching");
  assert.deepEqual(budgetCredit(asker, "linkedin_coaching"), { fit: true });
  assert.equal(budgetOptionOf(person({ searchQuery: "open to work", intent: "coaching" }), searched, owners), "linkedin_coaching");
  assert.equal(budgetOptionOf(person({ searchQuery: "open to work", intent: "job" }), searched, owners), "linkedin");
  // Everyone else as before: the place, the layoff option, the open web; job seekers by their fitting posting.
  assert.equal(budgetOptionOf(person({ searchQuery: "unknown wording" }), searched, owners), "linkedin");
  assert.equal(budgetOptionOf(person({ method: "layoff_company" }), searched), "linkedin:layoff");
  assert.equal(budgetOptionOf(person({ source: "someone.dev" }), searched), "explore");
  assert.equal(budgetOptionOf(person({ source: "someone.dev" }), new Set(["linkedin"])), null);
  assert.deepEqual(budgetCredit(person({ hasFit: false }), "linkedin"), { fit: false });
  assert.deepEqual(budgetCredit(person({ hasFit: true }), "linkedin"), { fit: true });
  // A goal search not searched that day is not credited.
  assert.equal(budgetOptionOf(asker, new Set(["linkedin"]), owners), "linkedin");
});

test("Gamma draws have the right mean", () => {
  const random = seeded(7);
  for (const [shape, rate] of [[1, 1], [3, 2], [0.5, 1], [21, 4]] as const) {
    const n = 20_000;
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += gammaDraw(shape, rate, random);
    assert.ok(Math.abs(sum / n - shape / rate) < 0.05 * (shape / rate) + 0.02, `${shape}/${rate}: ${sum / n}`);
  }
});

test("the dice: shares add up to 1, good numbers draw more, little data still wins sometimes", () => {
  const tallies = {
    linkedin: tally({ spentUsd: 10, fits: 30 }),
    "linkedin:layoff": tally({ spentUsd: 10, fits: 2 }),
    hn: tally({ spentUsd: 2, fits: 2 }),
  };
  const random = seeded(42);
  const rolls = Array.from({ length: 2_000 }, () => rollBudgetDice(OPTIONS, tallies, random));
  for (const roll of rolls.slice(0, 20)) {
    assert.ok(Math.abs(Object.values(roll).reduce((a, b) => a + b, 0) - 1) < 0.01);
  }
  const mean = (id: string) => rolls.reduce((sum, roll) => sum + roll[id], 0) / rolls.length;
  // 3 per dollar over $10 beats 0.2 per dollar over $10.
  assert.ok(mean("linkedin") > 3 * mean("linkedin:layoff"));
  // The open web has no data: it comes out on top on some days (tested), not on most.
  const topShare = rolls.filter((roll) => Object.entries(roll).sort((a, b) => b[1] - a[1])[0][0] === "explore").length / rolls.length;
  assert.ok(topShare > 0.02 && topShare < 0.5, String(topShare));
  // The layoff method's 2 for $10 is a lot of data saying "little": it seldom tops the day.
  const layoffTop = rolls.filter((roll) => Object.entries(roll).sort((a, b) => b[1] - a[1])[0][0] === "linkedin:layoff").length / rolls.length;
  assert.ok(layoffTop < 0.01, String(layoffTop));
});

test("the dice split in dollars never goes over the total", () => {
  const allocations = diceAllocations(OPTIONS, { linkedin: 0.5, "linkedin:layoff": 0.2, hn: 0.1, explore: 0.2 }, 2.4);
  assert.deepEqual(allocations.map((item) => item.usd), [1.2, 0.48, 0.24, 0.48]);
  assert.ok(allocations.reduce((sum, item) => sum + item.usd, 0) <= 2.4 + 1e-9);
});

test("the model's answer: unknown options dropped, missing ones 0, over the total scaled down, nothing usable is null", () => {
  const read = readBudgetAnswer({
    allocations: [
      { option: "linkedin", usd: 2, why: "잘 나와요" }, { option: "hn", usd: -1, why: "x" }, { option: "nowhere", usd: 5, why: "" },
      { option: "explore", usd: 2, why: "새 곳\n<시험>" },
    ],
    note: "오늘은 링크드인과 열린 웹",
  }, OPTIONS, 2.4);
  assert.ok(read);
  assert.deepEqual(read.allocations.map((item) => [item.option, item.usd]), [["linkedin", 1.2], ["linkedin:layoff", 0], ["hn", 0], ["explore", 1.2]]);
  assert.equal(read.allocations[3].why, "새 곳 ‹시험›");
  assert.equal(read.note, "오늘은 링크드인과 열린 웹");
  assert.equal(readBudgetAnswer({ allocations: [{ option: "linkedin", usd: 0, why: "" }], note: "" }, OPTIONS, 2.4), null);
  assert.equal(readBudgetAnswer("nope", OPTIONS, 2.4), null);
});

test("a kept split reads back; a malformed one is planned again", () => {
  const kept = { ...plan({ linkedin: 1, hn: 0.4 }), dice: { linkedin: 0.6, hn: 0.4 }, by: "dice", error: "timeout" };
  assert.deepEqual(readStoredBudgetPlan(JSON.parse(JSON.stringify(kept))), kept);
  const ordered = { ...kept, order: ["hn", "linkedin", "explore"] };
  assert.deepEqual(readStoredBudgetPlan(JSON.parse(JSON.stringify(ordered))), ordered);
  assert.equal(readStoredBudgetPlan({ totalUsd: "x", allocations: [] }), null);
  assert.equal(readStoredBudgetPlan(null), null);
});

test("one search's budget: its options, plus its share of what finished searches left", () => {
  const split = plan({ linkedin: 0.8, "linkedin:layoff": 0.4, hn: 0.4, explore: 0.8 });
  // First search: nothing finished yet.
  assert.deepEqual(searchBudgetNow({ plan: split, options: OPTIONS, search: "linkedin", spent: {}, done: new Set() }), { usd: 1.2, layoffUsd: 0.4 });
  // LinkedIn used all of it; HN used $0.1 of $0.4: the open web gets the $0.3 too.
  const afterHn = { plan: split, options: OPTIONS, search: "explore", spent: { linkedin: 1.2, hn: 0.1 }, done: new Set(["linkedin", "hn"]) };
  assert.deepEqual(searchBudgetNow(afterHn), { usd: 1.1, layoffUsd: 0 });
  // HN first ($0.3 left), then LinkedIn took its share of it ($0.3 × 1.2/2.0 = $0.18); the open web gets the rest.
  assert.deepEqual(searchBudgetNow({ plan: split, options: OPTIONS, search: "linkedin", spent: { hn: 0.1 }, done: new Set(["hn"]) }),
    { usd: 1.38, layoffUsd: 0.46 });
  assert.deepEqual(searchBudgetNow({ plan: split, options: OPTIONS, search: "explore", spent: { hn: 0.1, linkedin: 1.38 }, done: new Set(["hn", "linkedin"]) }),
    { usd: 0.92, layoffUsd: 0 });
  // A search the split gave nothing gets nothing.
  assert.deepEqual(searchBudgetNow({ plan: plan({ linkedin: 2 }), options: OPTIONS, search: "hn", spent: {}, done: new Set() }), { usd: 0, layoffUsd: 0 });
});

test("one search's budget never takes the day over its total: a search tried again gets only what it has left", () => {
  const split = plan({ linkedin: 0.8, "linkedin:layoff": 0.4, hn: 0.4, explore: 0.8 });
  // LinkedIn was cut off after $1.1 of its $1.2: the second try gets $0.1, not $1.2 again.
  assert.deepEqual(searchBudgetNow({ plan: split, options: OPTIONS, search: "linkedin", spent: { linkedin: 1.1 }, done: new Set() }),
    { usd: 0.1, layoffUsd: 0.03 });
  // Spent past its share already: nothing.
  assert.deepEqual(searchBudgetNow({ plan: split, options: OPTIONS, search: "linkedin", spent: { linkedin: 1.3 }, done: new Set() }),
    { usd: 0, layoffUsd: 0 });
  // The day's total caps it even when the shares add up to more (HN overspent its $0.4 by $0.6).
  assert.deepEqual(searchBudgetNow({ plan: split, options: OPTIONS, search: "explore", spent: { linkedin: 1.2, hn: 1 }, done: new Set(["linkedin", "hn"]) }),
    { usd: 0.2, layoffUsd: 0 });
});

test("the searches' order: the ones that left most of their money before go first; no data keeps the settings' order", () => {
  assert.deepEqual(searchOrder(OPTIONS, {}), ["linkedin", "hn", "explore"]);
  const tallies = {
    linkedin: tally({ givenUsd: 8, spentUsd: 7.6 }), "linkedin:layoff": tally({ givenUsd: 4, spentUsd: 4 }),
    hn: tally({ givenUsd: 5, spentUsd: 0.4 }), explore: tally({ givenUsd: 6, spentUsd: 9 }),
  };
  assert.deepEqual(searchOrder(OPTIONS, tallies), ["hn", "linkedin", "explore"]);
  assert.deepEqual(orderedSearches(["linkedin", "hn", "explore"], { order: ["hn", "linkedin", "explore"] }), ["hn", "linkedin", "explore"]);
  // A kept plan without an order, or a place turned on since the plan.
  assert.deepEqual(orderedSearches(["linkedin", "hn", "explore"], {}), ["linkedin", "hn", "explore"]);
  assert.deepEqual(orderedSearches(["linkedin", "okky", "explore"], { order: ["explore", "hn", "linkedin"] }), ["explore", "linkedin", "okky"]);
});

test("the prompt: options, what their money brought (or no data yet), the last split, today's dice", () => {
  const text = budgetPlanPrompt({
    day: "2026-11-18", totalUsd: 2.4, options: OPTIONS,
    tallies: { linkedin: tally({ givenUsd: 6, spentUsd: 5.5, people: 40, fits: 12, sent: 9, clicked: 2, signedUp: 1 }) },
    dice: { linkedin: 0.5, "linkedin:layoff": 0.1, hn: 0.15, explore: 0.25 },
    lastPlan: { day: "2026-11-17", plan: { ...plan({ linkedin: 1.4, explore: 1 }), note: "링크드인 위주" } },
  });
  assert.match(text, /Total search budget: \$2\.40/);
  assert.match(text, /- linkedin: 5 runs · given \$6\.00 · spent \$5\.50 · people kept 40 · with a fitting posting 12 · mailed 9/);
  assert.match(text, /- hn: no data yet/);
  assert.match(text, /The last split \(2026-11-17, total \$2\.40\):\n- linkedin: \$1\.40/);
  assert.match(text, /Note: 링크드인 위주/);
  assert.match(text, /- explore: 25%/);
});

test("the repeating search keeps at least its share of the day; the others make room in proportion (Shaun 12/2)", () => {
  const options = budgetOptions({ turnedOn: ["linkedin", "hn"], layoffSearch: false, goalSearches: ["linkedin_fresh"] });
  const total = 6;
  const split = [
    { option: "linkedin", usd: 3, why: "잘 나와요" }, { option: "hn", usd: 1, why: "" }, { option: "explore", usd: 1, why: "" },
    { option: "linkedin_fresh", usd: 1, why: "최신 글" },
  ];
  const floored = withStreamFloor(split, options, total);
  const usd = Object.fromEntries(floored.map((item) => [item.option, item.usd]));
  assert.equal(usd.linkedin_fresh, total * STREAM_DAY_MIN_SHARE);
  // The 2 dollars come from the rest by their size: 5 → 3.
  assert.equal(usd.linkedin, 1.8);
  assert.equal(usd.hn, 0.6);
  assert.equal(usd.explore, 0.6);
  assert.ok(floored.reduce((sum, item) => sum + item.usd, 0) <= total + 1e-9);
  assert.match(floored.find((item) => item.option === "linkedin")!.why, /^잘 나와요 · /);
  // Above the floor already: as it was.
  const generous = split.map((item) => (item.option === "linkedin_fresh" ? { ...item, usd: 4 } : { ...item, usd: 2 / 3 }));
  assert.deepEqual(withStreamFloor(generous, options, total), generous);
  // Without the repeating search, or with it alone (a rest day): as it was.
  const plain = budgetOptions({ turnedOn: ["linkedin"], layoffSearch: false });
  assert.deepEqual(withStreamFloor([{ option: "linkedin", usd: 2, why: "" }, { option: "explore", usd: 1, why: "" }], plain, 3).map((item) => item.usd), [2, 1]);
  const alone = budgetOptions({ turnedOn: [], layoffSearch: false, goalSearches: ["linkedin_fresh"] }).filter((option) => option.id === "linkedin_fresh");
  assert.deepEqual(withStreamFloor([{ option: "linkedin_fresh", usd: 6, why: "" }], alone, 6).map((item) => item.usd), [6]);
  // Given nothing: it still gets the floor.
  const none = split.map((item) => (item.option === "linkedin_fresh" ? { ...item, usd: 0 } : item));
  assert.equal(withStreamFloor(none, options, total).find((item) => item.option === "linkedin_fresh")!.usd, 3);
  // The agent is told.
  assert.match(BUDGET_PLAN_SYSTEM, new RegExp(`keeps at least ${Math.round(STREAM_DAY_MIN_SHARE * 100)}% of the total`));
});
