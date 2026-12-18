import assert from "node:assert/strict";
import test from "node:test";
import {
  autoColdStep, cleanColdPlan, coldCapToday, coldEnded, coldPlanLabel, endedPlan, seedFailStreak, seedSlowdownStep, coldStateLine, coldStuck, coldStuckLine, dailyCapHoldsCold, domainColdRoom,
  healthLetsRaise, nextWarmupLevel, owesStepDown, pooledPass, resumedPlan, scheduledColdCap, seedStreak, startReady, startedPlan, stepDownWarmup, taperZeroWeek,
  type ColdPlan, type SeedVerdict,
} from "./coldPlan";
import { ALERT_EVERY_MS } from "./alerts";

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

test("a warming domain sends at most 1.3 times the day before", () => {
  assert.equal(domainColdRoom(20, 5), 21);
  assert.equal(domainColdRoom(20, 30), 0);
  assert.equal(domainColdRoom(0, 5), Number.POSITIVE_INFINITY);
});

test("stored plans are cleaned, and /ops says where the mailbox is", () => {
  assert.equal(cleanColdPlan({ kind: "nope" }), undefined);
  assert.deepEqual(cleanColdPlan({ kind: "warmup", start: "2026-12-21", level: 999, levelOn: "x" }), { kind: "warmup", start: "2026-12-21", level: 150 });
  assert.equal(coldPlanLabel({ coldPlan: { kind: "taper", start: "2026-12-21" }, dailyCap: 150 }, "2026-12-29"), "오늘 콜드 한도 20통 (줄이는 중 2주차)");
  assert.equal(coldPlanLabel({ coldPlan: { kind: "warmup", start: "2026-12-21" }, dailyCap: 20 }, "2026-12-25"), "오늘 콜드 한도 15통 (워밍업 5일째)");
  assert.equal(coldPlanLabel({ coldPlan: { kind: "warmup", start: null }, dailyCap: 20 }, "2026-12-25"), "오늘 콜드 한도 10통 (워밍업 1일째, 후속 메일만 · 첫 메일은 시드 점검을 통과하면 시작)");
});

const verdict = (at: string, inbox: number, spam = 0): SeedVerdict => ({ at, personalGmailTotal: 6, personalGmailInbox: inbox, personalGmailSpam: spam });
// Newest first: three passes on 12/15–12/17, a fail on 12/14.
const passed: SeedVerdict[] = [verdict("2026-12-17T02:00:00Z", 6), verdict("2026-12-16T02:00:00Z", 5), verdict("2026-12-15T02:00:00Z", 6), verdict("2026-12-14T02:00:00Z", 2, 4)];
const base = { agentOn: true, firstMailsOn: true, day: "2026-12-17", brakeAt: null };

test("seed streak: passes in a row from the newest, only those after a stop", () => {
  assert.equal(seedStreak(passed, null, 3), 3);
  assert.equal(seedStreak(passed), 2, "counted up to the rule's need (2 since 12/15)");
  assert.equal(seedStreak(passed.slice(1), null, 3), 2);
  assert.equal(seedStreak(passed, "2026-12-15T05:00:00Z", 3), 2, "the 12/15 pass came before the stop");
  assert.equal(seedStreak([verdict("2026-12-17T02:00:00Z", 4), ...passed.slice(1)]), 0, "4/6 is not a pass");
});

test("자동 시작 (12/15): two passes in a row; or one clean pass when another mailbox passed lately; only while first mails are on", () => {
  const sender = { email: "a@talentharper.com", dailyCap: 150, coldPlan: { kind: "warmup", start: null } as ColdPlan };
  const move = autoColdStep({ ...base, sender, state: "waiting", seeds: passed.slice(1) });
  assert.deepEqual(move, {
    enable: false, coldPlan: { kind: "warmup", start: "2026-12-17" },
    line: "a@talentharper.com: 시드 점검 2번 연속 통과해서 오늘부터 첫 메일을 보내요 (오늘 콜드 한도 10통)",
  });
  const one = [verdict("2026-12-17T02:00:00Z", 6), verdict("2026-12-16T02:00:00Z", 1)];
  assert.equal(autoColdStep({ ...base, sender, state: "waiting", seeds: one }), null, "one pass, no other mailbox passed");
  assert.deepEqual(autoColdStep({ ...base, pooled: true, sender, state: "waiting", seeds: one }), {
    enable: false, coldPlan: { kind: "warmup", start: "2026-12-17" },
    line: "a@talentharper.com: 시드 점검을 통과했고 다른 메일함도 최근 통과해서 오늘부터 첫 메일을 보내요 (오늘 콜드 한도 10통)",
  });
  const oneSpam = [verdict("2026-12-17T02:00:00Z", 5, 1), verdict("2026-12-16T02:00:00Z", 1)];
  assert.equal(autoColdStep({ ...base, pooled: true, sender, state: "waiting", seeds: oneSpam }), null, "a pooled start wants no seed in spam");
  assert.equal(autoColdStep({ ...base, firstMailsOn: false, sender, state: "waiting", seeds: passed }), null, "first mails off");
  const taper = { email: "a@matchharper.com", dailyCap: 150, coldPlan: { kind: "taper", start: null, zeroUntil: "2026-12-10" } as ColdPlan };
  assert.deepEqual(autoColdStep({ ...base, sender: taper, state: "waiting", seeds: passed })?.coldPlan, { kind: "taper", start: "2026-12-17" });
  assert.equal(autoColdStep({ ...base, sender, state: "sending", seeds: passed }), null, "already sending");
  assert.equal(autoColdStep({ ...base, sender, state: null, seeds: passed }), null, "stopped by hand or for bounces: Ops");
});

test("pooled evidence: another mailbox's pass in the last 3 days", () => {
  const now = new Date("2026-12-17T03:00:00Z");
  assert.equal(pooledPass([verdict("2026-12-15T02:00:00Z", 6)], now), true);
  assert.equal(pooledPass([verdict("2026-12-13T02:00:00Z", 6)], now), false, "older than 3 days");
  assert.equal(pooledPass([verdict("2026-12-16T02:00:00Z", 1)], now), false, "not a pass");
  assert.equal(startReady([verdict("2026-12-17T02:00:00Z", 6)], true), true);
  assert.equal(startReady([verdict("2026-12-17T02:00:00Z", 6)], false), false);
});

test("자동 재개 (12/15): after an automatic stop, 2 passes since it turn the mailbox on once, a warmup one step lower", () => {
  const level: ColdPlan = { kind: "warmup", start: "2026-11-20", level: 36, levelOn: "2026-12-07" };
  const sender = { email: "a@talentharper.com", dailyCap: 150, coldPlan: level };
  const stoppedAt = "2026-12-14T09:00:00Z";
  const move = autoColdStep({ ...base, sender, state: "auto_stopped", brakeAt: stoppedAt, seeds: passed });
  assert.deepEqual(move, {
    enable: true, coldPlan: { kind: "warmup", start: "2026-11-20", level: 30, levelOn: "2026-12-17" },
    line: "a@talentharper.com: 자동 정지 뒤 시드 점검 2번 연속 통과해서 다시 보내요, 한 단계 낮춰 36→30통 (오늘 콜드 한도 30통)",
  });
  // Turned on with since = that day: the step that follows Ops turning a mailbox on does not step it down again.
  assert.equal(owesStepDown(move!.coldPlan as ColdPlan, "2026-12-17"), false, "once");
  assert.equal(owesStepDown(level, "2026-12-17"), true, "Ops turned it on: one step owed");
  assert.equal(owesStepDown(level, null), false);
  assert.equal(autoColdStep({ ...base, sender, state: "auto_stopped", brakeAt: "2026-12-16T05:00:00Z", seeds: passed }), null, "one pass since the stop");
  assert.equal(autoColdStep({ ...base, agentOn: false, sender, state: "auto_stopped", brakeAt: stoppedAt, seeds: passed }), null, "agent off");
  // In its first two weeks: day 1 again. A taper: as it was.
  assert.deepEqual(resumedPlan({ kind: "warmup", start: "2026-12-10" }, "2026-12-17"), { kind: "warmup", start: "2026-12-17" });
  const taper: ColdPlan = { kind: "taper", start: "2026-12-01", zeroUntil: "2026-12-14" };
  assert.equal(resumedPlan(taper, "2026-12-17"), taper);
  // A stopped mailbox that had not started: back on, and started too when its passes allow.
  const waiting = { email: "b@talentharper.com", dailyCap: 150, coldPlan: { kind: "warmup", start: null } as ColdPlan };
  const both = autoColdStep({ ...base, sender: waiting, state: "auto_stopped", brakeAt: stoppedAt, seeds: passed });
  assert.equal(both?.enable, true);
  assert.deepEqual(both?.coldPlan, { kind: "warmup", start: "2026-12-17" });
  const offStill = autoColdStep({ ...base, firstMailsOn: false, sender: waiting, state: "auto_stopped", brakeAt: stoppedAt, seeds: passed });
  assert.deepEqual(offStill?.coldPlan, { kind: "warmup", start: null });
  assert.equal(offStill?.line, "b@talentharper.com: 자동 정지 뒤 시드 점검 2번 연속 통과해서 다시 보내요. 첫 메일은 시드 점검을 통과하면 시작해요");
});

test("/ops: the state line, and a daily max that holds the schedule", () => {
  assert.deepEqual(coldStateLine("waiting", { streak: 1, capToday: 10, firstMailsOn: true }), { text: "시드 대기 · 통과 1/2 (2번 연속 통과하면 자동 시작)", alert: false });
  assert.equal(coldStateLine("waiting", { streak: 0, capToday: 10, firstMailsOn: false }).text, "시드 대기 · 통과 0/2 (2번 연속 통과하면 자동 시작, 첫 메일 스위치가 켜져 있을 때)");
  assert.equal(coldStateLine("waiting", { streak: 0, capToday: 10, firstMailsOn: true, pooled: true }).text, "시드 대기 · 통과 0/1 (다른 메일함이 최근 통과해서, 스팸 없이 1번 통과하면 자동 시작)");
  assert.deepEqual(coldStateLine("sending", { streak: 3, capToday: 18, firstMailsOn: true }), { text: "보내는 중 · 오늘 콜드 한도 18통", alert: false });
  assert.deepEqual(coldStateLine("auto_stopped", { streak: 1, capToday: 0, firstMailsOn: true }), { text: "자동 정지 · 통과 1/2 (2번 연속 통과하면 한 단계 낮춰 자동 재개)", alert: true });
  const warm: ColdPlan = { kind: "warmup", start: "2026-12-15" };
  assert.equal(dailyCapHoldsCold({ coldPlan: warm, dailyCap: 10 }, "2026-12-17"), "하루 최대 10통이 오늘 콜드 한도(13통)를 막고 있어요");
  assert.equal(dailyCapHoldsCold({ coldPlan: warm, dailyCap: 20 }, "2026-12-17"), "워밍업은 150통까지 저절로 올라가는데, 하루 최대 20통에서 멈춰요");
  assert.equal(dailyCapHoldsCold({ coldPlan: warm, dailyCap: 150 }, "2026-12-17"), null);
  assert.equal(dailyCapHoldsCold({ coldPlan: { kind: "taper", start: "2026-12-15" }, dailyCap: 150 }, "2026-12-17"), null);
  assert.equal(dailyCapHoldsCold({ dailyCap: 10 }, "2026-12-17"), null);
});

// 14일 막힘 알림 (Shaun 12/15).
const stuckVerdict = (at: string, inbox: number, tabs = 6 - inbox, spam = 0) => ({
  at, personalGmailTotal: 6, personalGmailInbox: inbox, personalGmailSpam: spam, personalGmailTabs: tabs,
});

test("stuck: 13 days waiting no alert, 14 days alert with the latest check; 3 passes since: no alert", () => {
  const since = "2026-12-15T01:00:00.000Z";
  const failing = [stuckVerdict("2026-12-28T02:00:00Z", 1, 5), stuckVerdict("2026-12-25T02:00:00Z", 1, 5)];
  assert.equal(coldStuck({ state: "waiting", since, now: new Date("2026-12-28T00:59:00Z"), seeds: failing }), null, "13 days and 23h");
  const stuck = coldStuck({ state: "waiting", since, now: new Date("2026-12-29T01:00:00Z"), seeds: failing });
  assert.deepEqual(stuck, { days: 14, latest: failing[0] });
  assert.equal(
    coldStuckLine("ashley@matchharper.com", stuck as NonNullable<typeof stuck>),
    "ashley@matchharper.com: 14일째 시드 점검을 통과하지 못했어요 (최근 12/28 받은편지함 1/6 · 탭 5 · 스팸 0). 저절로는 다시 시작하지 않아요. 원인을 확인해 주세요.",
  );
  const passing = [stuckVerdict("2026-12-28T02:00:00Z", 6), stuckVerdict("2026-12-25T02:00:00Z", 5), stuckVerdict("2026-12-24T02:00:00Z", 6)];
  assert.equal(coldStuck({ state: "waiting", since, now: new Date("2026-12-29T01:00:00Z"), seeds: passing }), null);
  // Passes from before it began waiting (or before the stop) do not count.
  assert.ok(coldStuck({ state: "auto_stopped", since: "2026-12-26T00:00:00Z", now: new Date("2027-01-10T00:00:00Z"), seeds: passing }));
  // Sending, no plan, or no start time: never stuck.
  assert.equal(coldStuck({ state: "sending", since, now: new Date("2027-02-01T00:00:00Z"), seeds: [] }), null);
  assert.equal(coldStuck({ state: null, since, now: new Date("2027-02-01T00:00:00Z"), seeds: [] }), null);
  assert.equal(coldStuck({ state: "waiting", since: null, now: new Date("2027-02-01T00:00:00Z"), seeds: [] }), null);
  assert.match(coldStuckLine("a@talentharper.com", { days: 20, latest: null }), /최근 읽은 시드 점검 없음/);
});

test("waitingSince: kept on a waiting plan, dropped once it starts", () => {
  assert.deepEqual(cleanColdPlan({ kind: "warmup", start: null, waitingSince: "2026-12-15T01:00:00Z" }), {
    kind: "warmup", start: null, waitingSince: "2026-12-15T01:00:00.000Z",
  });
  assert.deepEqual(cleanColdPlan({ kind: "taper", start: "2026-12-16", waitingSince: "2026-12-15T01:00:00Z" }), { kind: "taper", start: "2026-12-16" });
  assert.deepEqual(startedPlan({ kind: "warmup", start: null, waitingSince: "2026-12-15T01:00:00.000Z" }, "2026-12-20"), {
    kind: "warmup", start: "2026-12-20",
  });
});

test("the stuck alert is sent at most once a week a mailbox", () => {
  assert.equal(ALERT_EVERY_MS.cold_stuck, 7 * 24 * 3_600_000);
});

// ----- 첫 메일 끝남 and 조기 감속 (Shaun 12/18) -----

const seedRead = (at: string, inbox: number, extra: Partial<SeedVerdict> = {}): SeedVerdict => ({
  at, personalGmailTotal: 6, personalGmailInbox: inbox, personalGmailSpam: 0, personalGmailTabs: 6 - inbox, ...extra,
});

test("첫 메일 끝남: a taper that never starts; follow-ups keep its first week's cap; kept when stored", () => {
  const ended = endedPlan("2026-12-18");
  assert.equal(coldEnded(ended), true);
  assert.equal(coldEnded({ kind: "taper", start: null }), false);
  assert.deepEqual(cleanColdPlan({ kind: "taper", start: null, endedOn: "2026-12-18", waitingSince: "2026-12-15T04:15:39.485Z" }),
    { kind: "taper", start: null, waitingSince: "2026-12-15T04:15:39.485Z", endedOn: "2026-12-18" });
  assert.equal(coldCapToday({ coldPlan: ended, dailyCap: 150 }, "2027-02-01"), 40);
  assert.equal(coldPlanLabel({ coldPlan: ended, dailyCap: 150 }, "2026-12-21"), "첫 메일 끝남 (12/18부터 · 반응한 사람의 후속 메일만 하루 40통까지)");
});

test("조기 감속: one failing check holds the week's cap and rechecks; a second in a row halves it with an alert", () => {
  const plan: ColdPlan = { kind: "warmup", start: "2026-12-15" };
  const passed = [seedRead("2026-12-16T03:00:00Z", 6), seedRead("2026-12-14T03:00:00Z", 6)];
  assert.equal(seedSlowdownStep({ email: "a@t.com", plan, checks: passed, day: "2026-12-18", dailyCap: 150 }), null, "passing: nothing");
  assert.equal(seedSlowdownStep({ email: "a@t.com", plan, checks: [], day: "2026-12-18", dailyCap: 150 }), null, "no checks: nothing");
  // A failing control check of the mail before its form changed (12/15 morning, full headers) does not count.
  const before = [seedRead("2026-12-15T00:15:32Z", 1), seedRead("2026-12-14T10:45:45Z", 0, { personalGmailSpam: 6 })];
  assert.equal(seedSlowdownStep({ email: "a@t.com", plan, checks: before, day: "2026-12-18", dailyCap: 150, formSince: "2026-12-15T09:00:00.000Z" }), null);

  // 12/21 (day 6 of the warmup, 18 a day) a check reads 4/6 in the inbox: held at 18 through 12/27, checked every weekday.
  const first = seedSlowdownStep({ email: "a@t.com", plan, checks: [seedRead("2026-12-21T05:00:00Z", 4), ...passed], day: "2026-12-21", dailyCap: 150 });
  assert.ok(first);
  assert.deepEqual(first.coldPlan, { kind: "warmup", start: "2026-12-15", slowdown: { failedAt: "2026-12-21T05:00:00.000Z", holdUntil: "2026-12-27", heldCap: 18, recheck: true } });
  assert.equal(first.alert, false);
  assert.match(first.line ?? "", /시드 점검 실패 1번 \(개인 Gmail 받은편지함 4\/6 · 탭 2, 12\/21\) · 다음 평일에 다시 점검하고, 12\/27까지 콜드 한도를 18통에서 더 올리지 않아요/);
  // The schedule would rise to 20 on 12/22; the hold keeps 18 until 12/27, then the schedule goes on.
  assert.deepEqual(["2026-12-22", "2026-12-27", "2026-12-28"].map((day) => scheduledColdCap(first.coldPlan, day)), [18, 18, 25]);
  // The same check is answered once.
  assert.equal(seedSlowdownStep({ email: "a@t.com", plan: first.coldPlan, checks: [seedRead("2026-12-21T05:00:00Z", 4), ...passed], day: "2026-12-21", dailyCap: 150 }), null);

  // 12/22 the recheck fails too: halved (18 → 9), alert, rechecks go on.
  const checks2 = [seedRead("2026-12-22T05:00:00Z", 3), seedRead("2026-12-21T05:00:00Z", 4), ...passed];
  const second = seedSlowdownStep({ email: "a@t.com", plan: first.coldPlan, checks: checks2, day: "2026-12-22", dailyCap: 150 });
  assert.ok(second);
  assert.equal(second.alert, true);
  assert.equal(scheduledColdCap(second.coldPlan, "2026-12-22"), 9);
  assert.match(second.line ?? "", /2번 연속 실패.*절반\(18→9통\).*다른 형식 점검은 건너뛰어요/);
  // A third failure keeps the half without another alert.
  const third = seedSlowdownStep({ email: "a@t.com", plan: second.coldPlan, checks: [seedRead("2026-12-23T05:00:00Z", 2), ...checks2], day: "2026-12-23", dailyCap: 150 });
  assert.ok(third);
  assert.equal(third.alert, false);
  assert.equal(scheduledColdCap(third.coldPlan, "2026-12-23"), 9);
  assert.equal(third.coldPlan.slowdown?.holdUntil, "2026-12-29");

  // 12/24 a pass lifts the half and the rechecks; the week's hold stays; after it, the slowdown goes quietly.
  const back = seedSlowdownStep({ email: "a@t.com", plan: third.coldPlan, checks: [seedRead("2026-12-24T05:00:00Z", 5), seedRead("2026-12-23T05:00:00Z", 2)], day: "2026-12-24", dailyCap: 150 });
  assert.ok(back);
  assert.deepEqual(back.coldPlan.slowdown, { failedAt: "2026-12-23T05:00:00.000Z", holdUntil: "2026-12-29", heldCap: 18 });
  assert.equal(scheduledColdCap(back.coldPlan, "2026-12-24"), 18);
  assert.match(back.line ?? "", /다시 통과했어요.*원래대로 돌려요 \(오늘 18통\).*12\/29까지는 18통에서/);
  const passing = [seedRead("2026-12-28T05:00:00Z", 6), seedRead("2026-12-24T05:00:00Z", 5)];
  assert.equal(seedSlowdownStep({ email: "a@t.com", plan: back.coldPlan, checks: passing, day: "2026-12-28", dailyCap: 150 }), null, "hold not over yet");
  const over = seedSlowdownStep({ email: "a@t.com", plan: back.coldPlan, checks: passing, day: "2026-12-30", dailyCap: 150 });
  assert.deepEqual(over, { coldPlan: { kind: "warmup", start: "2026-12-15" }, line: null, alert: false });
});

test("조기 감속: no warmup raise while held or halved; stored and labeled", () => {
  const held: ColdPlan = { kind: "warmup", start: "2026-11-30", level: 36, levelOn: "2026-12-14", slowdown: { failedAt: "2026-12-21T05:00:00.000Z", holdUntil: "2026-12-27", heldCap: 36, recheck: true } };
  assert.equal(nextWarmupLevel(held, "2026-12-21", pass), held);
  const halved: ColdPlan = { ...held, slowdown: { ...held.slowdown!, holdUntil: "2026-12-20", half: true } };
  assert.equal(nextWarmupLevel(halved, "2026-12-21", pass), halved, "halved: no raise after the hold either");
  assert.deepEqual(cleanColdPlan(JSON.parse(JSON.stringify(held))), held);
  assert.equal(cleanColdPlan({ ...held, slowdown: { failedAt: "x" } })?.slowdown, undefined);
  assert.equal(coldPlanLabel({ coldPlan: { ...held, slowdown: { ...held.slowdown!, half: true } }, dailyCap: 150 }, "2026-12-22"),
    "오늘 콜드 한도 18통 (워밍업 끝, 건강하면 매주 20%씩 150통까지, 조기 감속: 절반 · 12/27까지 36통에서 멈춤 · 평일마다 다시 점검)");
  assert.equal(seedFailStreak([seedRead("2026-12-22T00:00:00Z", 4), seedRead("2026-12-21T00:00:00Z", 6), seedRead("2026-12-20T00:00:00Z", 0)]), 1);
});
