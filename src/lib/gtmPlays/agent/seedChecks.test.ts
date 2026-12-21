import assert from "node:assert/strict";
import test from "node:test";
import {
  SEED_SHAPE, controlCheck, isPersonalGmail, kstParts, nextSeedlist, passesInARow, restartReady, retiredMayReturn,
  SEED_ARMS, SEED_ARM_ORDER, SEED_PREVIEW_ARMS, checksForDue, seedArmLabel, seedArmRender, seedArmResults, seedArmSquare, seedBodyOptOutUrl,
  seedCheckClosesNow, seedCheckDue, seedCheckLine, seedCheckPassed, seedCheckVariant, seedCounts,
  seedListUnsubscribeHeaders, seedPlacement, seedRecipients, seedSpamAlarm, seedVerdicts, seedWeekdays,
  type SeedCheckSummary, type SeedResult,
} from "./seedChecks";
import { MailReachError, mailreachConfigured, parseMailReachTest } from "./mailreach";
import { realMailUnsubscribeHeaders } from "./unsubscribeHeader";

const check = (over: Partial<SeedCheckSummary> = {}): SeedCheckSummary => ({
  id: "c", mailbox: "ashley@matchharper.com", shape: "styled", seedlist: 1, status: "done", sentCount: 28, error: null,
  createdAt: "2026-12-15T01:00:00.000Z", completedAt: "2026-12-15T02:00:00.000Z",
  total: 6, inbox: 6, tabs: 0, spam: 0, missing: 0, ...over,
});
const seed = (email: string, receivedIn: string | null, sent = true): SeedResult => ({ email, provider: null, sent, receivedIn });

test("personal Gmail is a gmail.com (or googlemail.com) address; a Workspace domain on Google is not", () => {
  assert.equal(isPersonalGmail("Seed.One@Gmail.com"), true);
  assert.equal(isPersonalGmail("x@googlemail.com"), true);
  assert.equal(isPersonalGmail("seed@mailreach-business.co"), false);
  assert.equal(isPersonalGmail(null), false);
});

test("where a copy landed: spam folder is spam, Gmail tabs apart from it, nothing yet is missing", () => {
  assert.equal(seedPlacement("SPAM"), "spam");
  assert.equal(seedPlacement("Junk Email"), "spam");
  assert.equal(seedPlacement("INBOX"), "inbox");
  assert.equal(seedPlacement("CATEGORY_PRIMARY"), "inbox");
  assert.equal(seedPlacement("CATEGORY_PROMOTIONS"), "tab");
  assert.equal(seedPlacement("Updates"), "tab");
  assert.equal(seedPlacement(null), "missing");
  assert.equal(seedPlacement("  "), "missing");
});

test("the counts are personal Gmail seeds our mail went to", () => {
  const counts = seedCounts([
    seed("a@gmail.com", "INBOX"), seed("b@gmail.com", "SPAM"), seed("c@gmail.com", "CATEGORY_UPDATES"),
    seed("d@gmail.com", null), seed("e@gmail.com", "INBOX", false), seed("f@outlook.com", "SPAM"),
  ]);
  assert.deepEqual(counts, { total: 4, inbox: 1, tabs: 1, spam: 1, missing: 1 });
  assert.equal(seedRecipients([seed("a@gmail.com", null), seed("f@outlook.com", null)], "all").length, 2);
  assert.equal(seedRecipients([seed("a@gmail.com", null), seed("f@outlook.com", null)], "personal_gmail").length, 1);
});

test("a pass is 80% or more in the inbox (5 of 6); tabs do not count; spam alarm at 2", () => {
  assert.equal(seedCheckPassed(check({ inbox: 5 })), true);
  assert.equal(seedCheckPassed(check({ inbox: 4, tabs: 2 })), false);
  assert.equal(seedCheckPassed(check({ status: "waiting", inbox: 6 })), false);
  assert.equal(seedCheckPassed(check({ total: 0, inbox: 0 })), false);
  assert.equal(seedSpamAlarm(check({ inbox: 4, spam: 2 })), true);
  assert.equal(seedSpamAlarm(check({ inbox: 5, spam: 1 })), false);
  assert.equal(seedSpamAlarm(check({ status: "failed", spam: 3 })), false);
  assert.equal(seedSpamAlarm(null), false);
});

test("restart and a retired mailbox's way back (12/15): the last 2 read checks all passed", () => {
  const pass = check({ inbox: 5 });
  const fail = check({ inbox: 3, spam: 3 });
  const unread = check({ status: "failed", total: 0, inbox: 0 });
  assert.equal(passesInARow([pass, pass]), true);
  assert.equal(passesInARow([pass, unread, pass]), true, "a check that read nothing is skipped, not a fail");
  assert.equal(passesInARow([pass, fail, pass]), false);
  assert.equal(passesInARow([pass]), false, "fewer than 2: not yet");
  assert.equal(restartReady([pass, pass]), true);
  assert.equal(retiredMayReturn([fail, pass, pass]), false);
});

test("every check is plain (12/15), seedlists go 1 to 4 and round", () => {
  assert.equal(SEED_SHAPE, "plain");
  assert.deepEqual([null, 1, 2, 3, 4, 9].map((last) => nextSeedlist(last === null ? null : { seedlist: last })), [1, 2, 3, 4, 1, 1]);
});

test("days: every weekday while first mails are off, Mon/Wed/Fri once on, Tue/Thu for a retired mailbox", () => {
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: false }), [1, 2, 3, 4, 5]);
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: true }), [1, 3, 5]);
  assert.deepEqual(seedWeekdays({ retired: true, firstMailsOn: false }), [2, 4]);
  // By the mailbox's 콜드 한도 일정 (12/14): waiting or stopped by the health gate every weekday, sending Mon/Wed/Fri.
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: true, cold: "waiting" }), [1, 2, 3, 4, 5]);
  // 조기 감속 (Shaun 12/18): a sending mailbox whose last control check failed is checked again the next weekday.
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: true, cold: "sending", recheck: true }), [1, 2, 3, 4, 5]);
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: true, cold: "sending" }), [1, 3, 5]);
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: true, cold: "auto_stopped" }), [1, 2, 3, 4, 5]);
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: false, cold: "sending" }), [1, 3, 5]);
  assert.deepEqual(seedWeekdays({ retired: false, firstMailsOn: true, cold: null }), [1, 3, 5]);
  assert.deepEqual(seedWeekdays({ retired: true, firstMailsOn: true, cold: "waiting" }), [2, 4]);
  // 2026-12-15 is a Tuesday; 01:00Z is 10:00 Korea time.
  assert.deepEqual(kstParts(new Date("2026-12-15T01:00:00Z")), { day: "2026-12-15", weekday: 2, hour: 10 });
  assert.deepEqual(kstParts(new Date("2026-12-14T16:00:00Z")), { day: "2026-12-15", weekday: 2, hour: 1 });
});

test("a check is due on its day, inside the hours, once (a failure before any seed may retry an hour later)", () => {
  const window = { startHour: 9, endHour: 18 };
  const tue10 = new Date("2026-12-15T01:00:00Z");
  const base = { now: tue10, retired: false, firstMailsOn: false, window, today: [] };
  assert.equal(seedCheckDue(base), true);
  assert.equal(seedCheckDue({ ...base, firstMailsOn: true }), false, "Tuesday is not Mon/Wed/Fri");
  assert.equal(seedCheckDue({ ...base, retired: true, firstMailsOn: true }), true);
  assert.equal(seedCheckDue({ ...base, firstMailsOn: true, cold: "waiting" }), true, "a waiting mailbox is checked on Tuesday too");
  assert.equal(seedCheckDue({ ...base, now: new Date("2026-12-14T23:00:00Z") }), false, "08:00 Korea time");
  assert.equal(seedCheckDue({ ...base, now: new Date("2026-12-19T01:00:00Z") }), false, "Saturday");
  assert.equal(seedCheckDue({ ...base, today: [{ status: "done", sentCount: 28, createdAt: "2026-12-14T23:30:00Z" }] }), false);
  const failed = { status: "failed" as const, sentCount: 0, createdAt: "2026-12-15T00:30:00Z" };
  assert.equal(seedCheckDue({ ...base, today: [failed] }), false, "30 minutes after");
  assert.equal(seedCheckDue({ ...base, today: [{ ...failed, createdAt: "2026-12-14T23:59:00Z" }] }), true);
  assert.equal(seedCheckDue({ ...base, today: [{ ...failed, sentCount: 3, createdAt: "2026-12-14T23:00:00Z" }] }), false, "seeds went out");
  assert.equal(seedCheckDue({ ...base, today: [failed, { ...failed, createdAt: "2026-12-14T22:00:00Z" }] }), false, "twice a day at most");
});

test("a waiting check closes when MailReach says so, all seeds arrived, 30 minutes after the last send, or at 3 hours", () => {
  const now = new Date("2026-12-15T02:00:00Z");
  const base = { now, createdAt: "2026-12-15T01:50:00Z", lastSentAt: "2026-12-15T01:55:00Z", completed: false };
  const arrived = [seed("a@gmail.com", "INBOX"), seed("b@outlook.com", "SPAM"), seed("c@gmail.com", null, false)];
  assert.equal(seedCheckClosesNow({ ...base, results: arrived }), true);
  const waiting = [seed("a@gmail.com", "INBOX"), seed("d@gmail.com", null)];
  assert.equal(seedCheckClosesNow({ ...base, results: waiting }), false);
  assert.equal(seedCheckClosesNow({ ...base, completed: true, results: waiting }), true);
  assert.equal(seedCheckClosesNow({ ...base, lastSentAt: "2026-12-15T01:30:00Z", results: waiting }), true);
  assert.equal(seedCheckClosesNow({ ...base, createdAt: "2026-12-14T22:59:00Z", lastSentAt: null, results: waiting }), true);
});

test("the /ops line says the inbox count, what else happened, the shape and the day", () => {
  assert.deepEqual(seedCheckLine(check({ inbox: 5, tabs: 1 })), {
    text: "시드 점검 · 모양 ① · 개인 Gmail 5/6 받은편지함 (탭 1) · 12/15", alert: false,
  });
  const spam = seedCheckLine(check({ shape: "plain", inbox: 3, spam: 2, missing: 1 }));
  assert.equal(spam?.text, "시드 점검 · 개인 Gmail 3/6 받은편지함 (스팸함 2 · 안 옴 1) · 12/15");
  assert.equal(spam?.alert, true);
  assert.equal(seedCheckLine(check({ status: "sending", sentCount: 7, completedAt: null }))?.text, "시드 점검 중 (7통 보냄) · 12/15");
  assert.equal(seedCheckLine(check({ status: "failed", error: "MailReach가 점검을 거절했어요" }))?.alert, true);
  assert.equal(seedCheckLine(null), null);
});

test("MailReach: a test is read with or without a data wrapper; no id is an error; the key is read from the env", () => {
  const body = {
    public_id: "abc", public_full_id: "mr-abc-123", completed: false, btoc_score: 7.5,
    results: [
      { email: "Seed@Gmail.com", provider: "gmail", received_in: null },
      { email: "x@outlook.com", provider: "outlook", received_in: "SPAM" },
      { provider: "yahoo" },
    ],
  };
  const parsed = parseMailReachTest(body);
  assert.equal(parsed.publicFullId, "mr-abc-123");
  assert.equal(parsed.btocScore, 7.5);
  assert.equal(parsed.btobScore, null);
  assert.deepEqual(parsed.seeds, [
    { email: "seed@gmail.com", provider: "gmail", receivedIn: null },
    { email: "x@outlook.com", provider: "outlook", receivedIn: "SPAM" },
  ]);
  assert.equal(parseMailReachTest({ data: { ...body, completed: true } }).completed, true);
  assert.throws(() => parseMailReachTest({ public_id: "abc" }), MailReachError);
  assert.equal(mailreachConfigured({}), false);
  assert.equal(mailreachConfigured({ MAILREACH_API_KEY: "  " }), false);
  assert.equal(mailreachConfigured({ MAILREACH_API_KEY: "k" }), true);
});

// Seed-only experiments (12/15): a per-day schedule of arms (SEED_ARMS).
const SCHEDULE = {
  "2026-12-15": {
    "ashley@talentharper.com": { arm: "no_list_unsubscribe" as const, from: "2026-12-15T05:00:00Z" },
    "ashley.kim@talentharper.com": { arm: "optout_by_reply" as const, from: "2026-12-15T05:00:00Z" },
    "ashleykim@talentharper.com": { arm: "control" as const, from: "2026-12-15T06:10:00Z" },
  },
  "2026-12-16": { "ashley@talentharper.com": { arm: "no_links" as const } },
};

test("arm: the day's entry; checks before its `from` that day were control mails (12/15 morning, 12/14)", () => {
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-15T00:02:00Z", SCHEDULE), "control");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-14T10:35:00Z", SCHEDULE), "control");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-15T05:30:00Z", SCHEDULE), "no_list_unsubscribe");
  assert.equal(seedCheckVariant(" Ashley@TalentHarper.com ", "2026-12-16T00:30:00Z", SCHEDULE), "no_links");
  // 12/16 08:59 KST is 12/15 23:59 UTC: still 12/16 in Korea.
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-15T23:59:00Z", SCHEDULE), "no_links");
  assert.equal(seedCheckVariant("ashley@matchharper.com", "2026-12-16T00:30:00Z", SCHEDULE), "control");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-17T00:30:00Z", SCHEDULE), "control");
  assert.equal(controlCheck({ mailbox: "ashley@talentharper.com", createdAt: "2026-12-16T00:30:00Z" }, SCHEDULE), false);
});

test("one more check on a day whose entry has `from`: only checks since it count toward the day's one", () => {
  const morning = { createdAt: "2026-12-15T00:02:00Z", status: "done" as const, sentCount: 6 };
  const afternoon = { createdAt: "2026-12-15T05:40:00Z", status: "sending" as const, sentCount: 0 };
  assert.deepEqual(checksForDue("ashley@talentharper.com", [morning], SCHEDULE), []);
  assert.deepEqual(checksForDue("ashley@talentharper.com", [afternoon, morning], SCHEDULE), [afternoon]);
  // ashleykim@ (un-retired 12/15): a control entry with `from` 06:10Z, so one more control check that afternoon.
  assert.deepEqual(checksForDue("ashleykim@talentharper.com", [morning], SCHEDULE), []);
  assert.equal(seedCheckVariant("ashleykim@talentharper.com", "2026-12-15T06:20:00Z", SCHEDULE), "control");
  // A mailbox without an entry, or a day's entry without `from`, keeps every check of the day.
  assert.deepEqual(checksForDue("ashley@matchharper.com", [morning], SCHEDULE), [morning]);
  const next = { createdAt: "2026-12-16T00:05:00Z", status: "done" as const, sentCount: 6 };
  assert.deepEqual(checksForDue("ashley@talentharper.com", [next], SCHEDULE), [next]);
  assert.deepEqual(checksForDue("ashley@talentharper.com", [], SCHEDULE), []);
  const due = (today: readonly { createdAt: string; status: "done" | "sending" | "failed"; sentCount: number }[]) => seedCheckDue({
    now: new Date("2026-12-15T06:15:00Z"), retired: false, firstMailsOn: true, cold: "auto_stopped",
    window: { startHour: 9, endHour: 21 }, today,
  });
  assert.equal(due(checksForDue("ashley@talentharper.com", [morning], SCHEDULE)), true);
  assert.equal(due(checksForDue("ashley@talentharper.com", [afternoon, morning], SCHEDULE)), false);
  assert.equal(due(checksForDue("ashleykim@talentharper.com", [morning], SCHEDULE)), true);
  assert.equal(due(checksForDue("ashley@matchharper.com", [morning], SCHEDULE)), false);
});

test("the 12/16–12/18 square: every arm on three mailboxes, one control a day, a mailbox never repeats an arm", () => {
  const square = seedArmSquare(["2026-12-16", "2026-12-17", "2026-12-18"]);
  const mailboxes = Object.keys(square["2026-12-16"]);
  assert.equal(mailboxes.length, 6);
  for (const day of Object.keys(square)) {
    assert.equal(Object.values(square[day]).filter((entry) => entry.arm === "control").length, 1);
    assert.equal(new Set(Object.values(square[day]).map((entry) => entry.arm)).size, 6);
  }
  for (const arm of SEED_ARM_ORDER) {
    const where = Object.values(square).flatMap((day) => Object.entries(day).filter(([, entry]) => entry.arm === arm).map(([mailbox]) => mailbox));
    assert.equal(where.length, 3);
    assert.equal(new Set(where).size, 3);
  }
  for (const mailbox of mailboxes) assert.equal(new Set(Object.values(square).map((day) => day[mailbox].arm)).size, 3);
  assert.equal(square["2026-12-16"]["ashley@matchharper.com"].arm, "control");
  assert.equal(square["2026-12-17"]["kim.ashley@talentharper.com"].arm, "control");
  assert.equal(square["2026-12-18"]["ashleyk@talentharper.com"].arm, "control");
  // No two mailboxes share the same three arms (the groups mix).
  const sets = mailboxes.map((mailbox) => Object.values(square).map((day) => day[mailbox].arm).sort().join(","));
  assert.equal(new Set(sets).size, 6);
  // The shipped schedule: the square, then control from 12/19.
  assert.deepEqual(SEED_ARMS["2026-12-17"], square["2026-12-17"]);
  assert.equal(seedCheckVariant("kim.ashley@talentharper.com", "2026-12-19T00:30:00Z"), "control");
});

test("arm mails: which headers, which opt-out link, which parts of the body", () => {
  const url = "https://jobs.talentharper.com/u/m1/t1";
  const full = {
    "List-Unsubscribe": `<${url}>, <mailto:ashley@talentharper.com?subject=unsubscribe>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
  const mailtoOnly = { "List-Unsubscribe": "<mailto:ashley@talentharper.com?subject=unsubscribe>" };
  const webOnly = { "List-Unsubscribe": `<${url}>` };
  const expect: Record<string, { headers: Record<string, string>; link: boolean; render: { postings: boolean; link: boolean } | null }> = {
    // control: the real mail as it goes now (agent/unsubscribeHeader.ts REAL_MAIL_UNSUBSCRIBE_HEADER).
    control: { headers: realMailUnsubscribeHeaders(url, "ashley@talentharper.com"), link: true, render: null },
    no_list_unsubscribe: { headers: {}, link: true, render: null },
    optout_by_reply: { headers: full, link: false, render: null },
    no_unsubscribe: { headers: {}, link: false, render: null },
    no_postings: { headers: full, link: true, render: { postings: false, link: true } },
    no_links: { headers: {}, link: false, render: { postings: false, link: false } },
    header_mailto_only: { headers: mailtoOnly, link: true, render: null },
    header_no_one_click: { headers: webOnly, link: true, render: null },
  };
  for (const arm of Object.keys(expect) as Array<keyof typeof expect & string>) {
    const variant = arm as Parameters<typeof seedArmRender>[0];
    assert.deepEqual(seedListUnsubscribeHeaders(variant, url, "ashley@talentharper.com"), expect[arm].headers, arm);
    assert.equal(seedBodyOptOutUrl(variant, url), expect[arm].link ? url : null, arm);
    assert.deepEqual(seedArmRender(variant), expect[arm].render, arm);
  }
  for (const arm of SEED_ARM_ORDER) assert.ok(arm in expect, arm);
});

test("12/15 afternoon (Shaun: 오늘 한번 확인): three more checks — no header again, and the two lighter headers", () => {
  assert.equal(seedCheckVariant("ashleykim@talentharper.com", "2026-12-15T06:40:00Z"), "no_list_unsubscribe");
  assert.equal(seedCheckVariant("ashleyk@talentharper.com", "2026-12-15T06:40:00Z"), "header_mailto_only");
  assert.equal(seedCheckVariant("kim.ashley@talentharper.com", "2026-12-15T06:40:00Z"), "header_no_one_click");
  // Their 14:50 KST checks were control mails.
  assert.equal(seedCheckVariant("ashleyk@talentharper.com", "2026-12-15T05:50:00Z"), "control");
  const earlier = { createdAt: "2026-12-15T05:50:00Z", status: "done" as const, sentCount: 6 };
  assert.deepEqual(checksForDue("ashleyk@talentharper.com", [earlier]), []);
  assert.ok(SEED_PREVIEW_ARMS.has("header_mailto_only") && !SEED_PREVIEW_ARMS.has("no_list_unsubscribe"));
});

test("results by arm: read checks since the start, summed per arm, in the arms' order", () => {
  const rows = [
    check({ mailbox: "ashley@talentharper.com", createdAt: "2026-12-15T05:30:00Z", inbox: 1, tabs: 5 }),
    check({ mailbox: "ashley@talentharper.com", createdAt: "2026-12-16T00:30:00Z", inbox: 4, tabs: 2 }),
    check({ mailbox: "ashley@matchharper.com", createdAt: "2026-12-16T00:30:00Z", inbox: 1, tabs: 5 }),
    check({ mailbox: "ashley@matchharper.com", createdAt: "2026-12-15T00:02:00Z", inbox: 0, tabs: 6 }),
    check({ mailbox: "ashley.kim@talentharper.com", createdAt: "2026-12-15T05:30:00Z", status: "waiting", total: 0 }),
  ];
  assert.deepEqual(seedArmResults(rows, "2026-12-15T05:00:00Z", SCHEDULE).map((row) => [row.arm, row.checks, row.inbox, row.tabs]), [
    ["control", 1, 1, 5], ["no_list_unsubscribe", 1, 1, 5], ["no_links", 1, 4, 2],
  ]);
  assert.equal(seedArmLabel("no_links"), "링크 없음");
  assert.equal(seedArmLabel("control"), "기준 (실제 메일 그대로)");
});

test("a variant check never counts for turning a mailbox on: passes and the 콜드 한도 일정's verdicts read control only", () => {
  // The fixture's mailbox (ashley@matchharper.com) is control; ashley@talentharper.com on 12/16–12/18 is a variant.
  const variantPass = (createdAt: string) => check({ mailbox: "ashley@talentharper.com", createdAt, completedAt: createdAt, inbox: 6 });
  const days = ["2026-12-18T01:00:00Z", "2026-12-17T01:00:00Z", "2026-12-16T01:00:00Z"].map(variantPass);
  assert.equal(passesInARow(days), false);
  assert.equal(restartReady(days), false);
  assert.equal(retiredMayReturn(days), false);
  assert.deepEqual(seedVerdicts(days), []);
  // From 12/19 it is control again: three passes count.
  const back = ["2026-12-23T01:00:00Z", "2026-12-22T01:00:00Z", "2026-12-21T01:00:00Z"].map(variantPass);
  assert.equal(passesInARow([...back, ...days]), true);
  assert.equal(seedVerdicts([...back, ...days]).length, 3);
  // Its spam alarm still stands (the health gate reads the latest check: stopping is safe).
  assert.equal(seedSpamAlarm(check({ mailbox: "ashley@talentharper.com", createdAt: "2026-12-16T01:00:00Z", inbox: 1, spam: 3 })), true);
});

test("the /ops line names a running experiment", () => {
  const line = seedCheckLine(check({ mailbox: "ashley@talentharper.com", shape: "plain", createdAt: "2026-12-16T01:00:00Z",
    completedAt: "2026-12-16T02:00:00Z", inbox: 1, tabs: 5 }));
  assert.equal(line?.text, "시드 점검 · 시험: 수신 거부 헤더 없음 · 개인 Gmail 1/6 받은편지함 (탭 5) · 12/16");
});
