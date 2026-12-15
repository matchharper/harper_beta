import assert from "node:assert/strict";
import test from "node:test";
import {
  SEED_SHAPE, controlCheck, isPersonalGmail, kstParts, nextSeedlist, passesInARow, restartReady, retiredMayReturn,
  checksForDue, seedBodyOptOutUrl, seedCheckClosesNow, seedCheckDue, seedCheckLine, seedCheckPassed, seedCheckVariant, seedCounts,
  seedListUnsubscribeHeaders, seedPlacement, seedRecipients, seedSpamAlarm, seedVerdicts, seedWeekdays,
  type SeedCheckSummary, type SeedResult,
} from "./seedChecks";
import { MailReachError, mailreachConfigured, parseMailReachTest } from "./mailreach";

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

test("restart and a retired mailbox's way back: the last 3 read checks all passed", () => {
  const pass = check({ inbox: 5 });
  const fail = check({ inbox: 3, spam: 3 });
  const unread = check({ status: "failed", total: 0, inbox: 0 });
  assert.equal(passesInARow([pass, pass, pass]), true);
  assert.equal(passesInARow([pass, unread, pass, pass]), true, "a check that read nothing is skipped, not a fail");
  assert.equal(passesInARow([pass, pass, fail, pass]), false);
  assert.equal(passesInARow([pass, pass]), false, "fewer than 3: not yet");
  assert.equal(restartReady([pass, pass, pass]), true);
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

// Seed-only experiments (12/15): a variant by mailbox until its Korea-time day (exclusive).
const VARIANTS = {
  "ashley@talentharper.com": { variant: "no_list_unsubscribe" as const, from: "2026-12-15T05:00:00Z", until: "2026-12-19" },
  "ashley.kim@talentharper.com": { variant: "optout_by_reply" as const, from: "2026-12-15T05:00:00Z", until: "2026-12-19" },
};

test("variant: checks started before the experiment's start instant were control mails (12/15 morning, 12/14)", () => {
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-15T00:02:00Z", VARIANTS), "control");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-14T10:35:00Z", VARIANTS), "control");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-15T05:30:00Z", VARIANTS), "no_list_unsubscribe");
});

test("one more check on the experiment's first day: only checks since it began count toward the day's one", () => {
  const morning = { createdAt: "2026-12-15T00:02:00Z", status: "done" as const, sentCount: 6 };
  const afternoon = { createdAt: "2026-12-15T05:40:00Z", status: "sending" as const, sentCount: 0 };
  assert.deepEqual(checksForDue("ashley@talentharper.com", [morning], VARIANTS), []);
  assert.deepEqual(checksForDue("ashley@talentharper.com", [afternoon, morning], VARIANTS), [afternoon]);
  // A mailbox with no experiment keeps every check of the day.
  assert.deepEqual(checksForDue("ashley@matchharper.com", [morning], VARIANTS), [morning]);
  const due = (today: readonly { createdAt: string; status: "done" | "sending" | "failed"; sentCount: number }[]) => seedCheckDue({
    now: new Date("2026-12-15T05:45:00Z"), retired: false, firstMailsOn: true, cold: "auto_stopped",
    window: { startHour: 9, endHour: 21 }, today,
  });
  assert.equal(due(checksForDue("ashley@talentharper.com", [morning], VARIANTS)), true);
  assert.equal(due(checksForDue("ashley@talentharper.com", [afternoon, morning], VARIANTS)), false);
  assert.equal(due(checksForDue("ashley@matchharper.com", [morning], VARIANTS)), false);
});

test("variant: by mailbox, until its Korea-time day (12/18 23:59 KST still the experiment, 12/19 00:00 KST control)", () => {
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-16T00:30:00Z", VARIANTS), "no_list_unsubscribe");
  assert.equal(seedCheckVariant(" Ashley.Kim@talentharper.com ", "2026-12-16T00:30:00Z", VARIANTS), "optout_by_reply");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-18T14:59:00Z", VARIANTS), "no_list_unsubscribe");
  assert.equal(seedCheckVariant("ashley@talentharper.com", "2026-12-18T15:00:00Z", VARIANTS), "control");
  assert.equal(seedCheckVariant("ashley@matchharper.com", "2026-12-16T00:30:00Z", VARIANTS), "control");
  assert.equal(controlCheck({ mailbox: "ashley@talentharper.com", createdAt: "2026-12-16T00:30:00Z" }, VARIANTS), false);
});

test("variant mails: no_list_unsubscribe drops the headers only; optout_by_reply drops the body link only", () => {
  const url = "https://jobs.talentharper.com/u/m1/t1";
  assert.deepEqual(seedListUnsubscribeHeaders("control", url, "ashley@talentharper.com"), {
    "List-Unsubscribe": `<${url}>, <mailto:ashley@talentharper.com?subject=unsubscribe>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
  assert.deepEqual(seedListUnsubscribeHeaders("no_list_unsubscribe", url, "ashley@talentharper.com"), {});
  assert.equal(Object.keys(seedListUnsubscribeHeaders("optout_by_reply", url, "ashley@talentharper.com")).length, 2);
  assert.equal(seedBodyOptOutUrl("control", url), url);
  assert.equal(seedBodyOptOutUrl("no_list_unsubscribe", url), url);
  assert.equal(seedBodyOptOutUrl("optout_by_reply", url), null);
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
