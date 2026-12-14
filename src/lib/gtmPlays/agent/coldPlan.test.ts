import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanColdPlan, coldCapToday, coldPlanLabel, domainColdRoom, healthLetsRaise, nextWarmupLevel, scheduledColdCap, startColdPlans,
  stepDownWarmup, taperZeroWeek, type ColdPlan,
} from "./coldPlan";

const pass = { seedsPass: true, visitsPass: true, unsubscribesPass: true, postmasterPass: null } as const;

test("줄이기: 40, 20, 10, then 0 a day, a week each; a bad day zeroes the rest of its week", () => {
  const plan: ColdPlan = { kind: "taper", start: "2026-12-21" };
  assert.deepEqual(["2026-12-21", "2026-12-27", "2026-12-28", "2027-01-04", "2027-01-11", "2027-03-01"].map((day) => scheduledColdCap(plan, day)), [40, 40, 20, 10, 0, 0]);
  const zeroed = taperZeroWeek(plan, "2026-12-23");
  assert.deepEqual(zeroed, { kind: "taper", start: "2026-12-21", zeroUntil: "2026-12-27" });
  assert.equal(scheduledColdCap(zeroed, "2026-12-27"), 0);
  assert.equal(scheduledColdCap(zeroed, "2026-12-28"), 20);
});

test("워밍업: 10 to 18 in week 1, 20 to 25 in week 2, then 30; the daily max still caps it", () => {
  const plan: ColdPlan = { kind: "warmup", start: "2026-12-21" };
  const days = Array.from({ length: 16 }, (_, index) => new Date(Date.UTC(2026, 11, 21 + index)).toISOString().slice(0, 10));
  assert.deepEqual(days.map((day) => scheduledColdCap(plan, day)), [10, 11, 13, 14, 15, 17, 18, 20, 21, 22, 23, 23, 24, 25, 30, 30]);
  assert.equal(coldCapToday({ coldPlan: plan, dailyCap: 12 }, "2026-12-27"), 12);
  assert.equal(coldCapToday({ dailyCap: 12 }, "2026-12-27"), null);
});

test("past 30 it rises 20% a week up to 150 while healthy; unknown seeds or bad signals hold it; D steps it down", () => {
  let plan: ColdPlan = { kind: "warmup", start: "2026-12-21" };
  // Week 3 day 0 is the first level; a week after it, the first raise.
  assert.equal(nextWarmupLevel(plan, "2027-01-04", pass), plan);
  plan = nextWarmupLevel(plan, "2027-01-11", pass);
  assert.deepEqual(plan, { kind: "warmup", start: "2026-12-21", level: 36, levelOn: "2027-01-11" });
  assert.equal(nextWarmupLevel(plan, "2027-01-15", pass), plan, "once a week");
  assert.equal(nextWarmupLevel(plan, "2027-01-18", { ...pass, seedsPass: null }), plan, "no seeds: holds");
  assert.equal(nextWarmupLevel(plan, "2027-01-18", { ...pass, unsubscribesPass: false }), plan);
  assert.equal(healthLetsRaise({ ...pass, visitsPass: null }), true, "too few mails to judge visits does not hold");
  assert.equal(healthLetsRaise({ ...pass, postmasterPass: false }), false);
  let high: ColdPlan = { kind: "warmup", start: "2026-12-21", level: 140, levelOn: "2027-03-01" };
  high = nextWarmupLevel(high, "2027-03-08", pass);
  assert.equal(high.kind === "warmup" && high.level, 150);
  assert.equal(nextWarmupLevel(high, "2027-03-15", pass), high);
  assert.deepEqual(stepDownWarmup({ kind: "warmup", start: "2026-12-21", level: 36 }, "2027-01-20"), { kind: "warmup", start: "2026-12-21", level: 30, levelOn: "2027-01-20" });
});

test("a warming domain sends at most 1.3 times the day before; plans start when first mails come back on", () => {
  assert.equal(domainColdRoom(20, 5), 21);
  assert.equal(domainColdRoom(20, 30), 0);
  assert.equal(domainColdRoom(0, 5), Number.POSITIVE_INFINITY);
  const started = startColdPlans([{ email: "a", coldPlan: { kind: "warmup", start: null } as ColdPlan }, { email: "b" }], "2026-12-21");
  assert.deepEqual(started, [{ email: "a", coldPlan: { kind: "warmup", start: "2026-12-21" } }, { email: "b" }]);
});

test("stored plans are cleaned, and /ops says where the mailbox is", () => {
  assert.equal(cleanColdPlan({ kind: "nope" }), undefined);
  assert.deepEqual(cleanColdPlan({ kind: "warmup", start: "2026-12-21", level: 999, levelOn: "x" }), { kind: "warmup", start: "2026-12-21", level: 150 });
  assert.equal(coldPlanLabel({ coldPlan: { kind: "taper", start: "2026-12-21" }, dailyCap: 150 }, "2026-12-29"), "오늘 콜드 한도 20통 (줄이는 중 2주차)");
  assert.equal(coldPlanLabel({ coldPlan: { kind: "warmup", start: "2026-12-21" }, dailyCap: 20 }, "2026-12-25"), "오늘 콜드 한도 15통 (워밍업 5일째)");
  assert.equal(coldPlanLabel({ coldPlan: { kind: "warmup", start: null }, dailyCap: 20 }, "2026-12-25"), "오늘 콜드 한도 10통 (워밍업 1일째, 첫 메일을 켜면 시작)");
});
