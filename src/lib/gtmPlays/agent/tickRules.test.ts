import assert from "node:assert/strict";
import test from "node:test";
import {
  DRAFT_EXPIRED_REASON, KILLED_TICK_NOTE, MIN_POSTINGS, PEOPLE_UNTIL_MS, QUEUE_DAYS, SEARCH_END_BY_MS, SEARCH_MAX_MS,
  SEND_CALL_TIMEOUT_MS, SEND_UNTIL_MS, STEP_MAX_ATTEMPTS, TICK_LIMIT_MS, bodyWithPostings, draftExpired, draftedAt,
  mayStartPerson, maySendNow, retryDelayMs, runErrorAfterTick, searchDeadline, searchStep, searchesLeft, sendCallTimeoutMs,
  sendErrorAfterTick, sendQueueFull, stillOpenPostings, SEND_ERROR_PREFIX,
  personStep, BRAKE_COMPLAINTS, BRAKE_MIN_SENT, FOLLOWUP_MAX_LATE_DAYS, brakeReason, followupTooLate, waitLabel,
  COMPANY_END_MS, COMPANY_UNTIL_MS, companyPassTick, endsWithin, mapAtOnce, mayStartCompanyMail, sendLeaseMs,
  workSideBySide, type SideBySideStep,
} from "./tickRules";
import { askFollowupTick } from "./askFollowup";
import type { AgentPosting } from "./types";

const S = 1_000;
const start = Date.parse("2026-11-17T03:00:00Z");

test("time slices: sending stops at 240 s, new people at 170 s, all inside the route's 300 s", () => {
  assert.equal(maySendNow(start, start + 239 * S), true);
  assert.equal(maySendNow(start, start + SEND_UNTIL_MS), false);
  assert.equal(mayStartPerson(start, start + 169 * S), true);
  assert.equal(mayStartPerson(start, start + PEOPLE_UNTIL_MS), false);
  assert.ok(SEND_UNTIL_MS + SEND_CALL_TIMEOUT_MS < TICK_LIMIT_MS);
  assert.ok(SEARCH_END_BY_MS < TICK_LIMIT_MS);
});

test("a search gets at most 150 s, ends by 255 s into the tick, and is not started with under a minute left", () => {
  // Early in the tick (after the reply read and sending): the full 150 s.
  assert.equal(searchDeadline(start, start + 40 * S), start + 40 * S + SEARCH_MAX_MS);
  // Later: cut to the tick's end.
  assert.equal(searchDeadline(start, start + 150 * S), start + SEARCH_END_BY_MS);
  // Under a minute left: none.
  assert.equal(searchDeadline(start, start + 200 * S), null);
});

test("a provider call never runs past the tick (20 s at most, less near the end, 1 s at least)", () => {
  assert.equal(sendCallTimeoutMs(start, start + 10 * S), SEND_CALL_TIMEOUT_MS);
  assert.equal(sendCallTimeoutMs(start, start + 260 * S), 10 * S);
  assert.equal(sendCallTimeoutMs(start, start + 299 * S), 1 * S);
});

test("throttle: no new people while the written mails cover 2 days of the cap", () => {
  assert.equal(QUEUE_DAYS, 2);
  assert.equal(sendQueueFull(59, 30), false);
  assert.equal(sendQueueFull(60, 30), true);
  assert.equal(sendQueueFull(0, 30), false);
  // A cap of 0 sends nothing: any queue is full (no money for mails that never go).
  assert.equal(sendQueueFull(0, 0), true);
  // The cap is whole mails.
  assert.equal(sendQueueFull(7, 4.9), false);
  assert.equal(sendQueueFull(8, 4.9), true);
});

test("a written mail expires 5 days after it was written", () => {
  const events = [
    { kind: "found" as const, at: "2026-11-01T00:00:00.000Z" },
    { kind: "drafted" as const, at: "2026-11-10T00:00:00.000Z" },
    { kind: "note" as const, at: "2026-11-12T00:00:00.000Z" },
  ];
  assert.equal(draftedAt(events, "2026-11-12T00:00:00.000Z"), "2026-11-10T00:00:00.000Z");
  assert.equal(draftedAt([], "2026-11-12T00:00:00.000Z"), "2026-11-12T00:00:00.000Z");
  assert.equal(draftExpired("2026-11-10T00:00:00.000Z", new Date("2026-11-15T00:00:00.000Z")), false);
  assert.equal(draftExpired("2026-11-10T00:00:00.000Z", new Date("2026-11-15T00:00:01.000Z")), true);
  assert.equal(draftExpired(null, new Date("2026-11-15T00:00:00.000Z")), false);
  assert.match(DRAFT_EXPIRED_REASON, /만료/);
});

const posting = (roleId: string | null, title: string): AgentPosting => ({
  kind: roleId ? "customer" : "external", roleId, url: roleId ? null : `https://jobs.example.com/${title}`, companyName: `Co ${title}`,
  title, location: null, why: "fits",
});

test("before sending, closed postings are dropped; none left → skip", () => {
  const postings = [posting("r1", "A"), posting("r2", "B"), posting(null, "C")];
  const one = stillOpenPostings(postings, new Set(["r1"]));
  assert.deepEqual(one.kept.map((item) => item.title), ["B", "C"]);
  assert.deepEqual(one.dropped.map((item) => item.title), ["A"]);
  assert.equal(one.skip, false);
  const two = stillOpenPostings(postings, new Set(["r1", "r2"]));
  assert.equal(two.kept.length, 1);
  assert.equal(two.skip, false);
  assert.equal(stillOpenPostings([posting("r1", "A"), posting("r2", "B")], new Set(["r1", "r2"])).skip, true);
  assert.equal(MIN_POSTINGS, 1);
  // A posting known by URL alone cannot be checked and stays.
  assert.equal(stillOpenPostings([posting(null, "X"), posting(null, "Y")], new Set(["r9"])).skip, false);
});

test("the draft's postings list is swapped only when the body ends with it", () => {
  const body = "Opening line.\n\n- A\n- B\n- C";
  assert.equal(bodyWithPostings(body, "- A\n- B\n- C", "- B\n- C"), "Opening line.\n\n- B\n- C");
  assert.equal(bodyWithPostings(`${body}\n`, "- A\n- B\n- C", "- B\n- C"), "Opening line.\n\n- B\n- C");
  assert.equal(bodyWithPostings("Edited body without the list", "- A\n- B", "- B"), null);
  assert.equal(bodyWithPostings(body, "", "- B"), null);
});

test("a source's search: marked tried before it starts, given up after 2 unfinished tries", () => {
  assert.equal(searchStep({}, "linkedin"), "try");
  assert.equal(searchStep({ search_attempts_linkedin: 1 }, "linkedin"), "try");
  assert.equal(searchStep({ search_attempts_linkedin: 2 }, "linkedin"), "give_up");
  assert.equal(searchStep({ search_attempts_linkedin: 2, searched_linkedin: 1 }, "linkedin"), "done");
  assert.equal(searchStep({ searched_okky: 1 }, "linkedin"), "try");
  // Cut off at the time limit: only the attempt and the cut-off are counted, so it is not done.
  assert.equal(searchStep({ search_attempts_linkedin: 1, search_cut_off_linkedin: 1 }, "linkedin"), "try");
});

test("a manual run goes on until every turned-on source and the open web are searched", () => {
  const sources = ["linkedin", "hn", "explore"];
  // After the first source: the others are left (before the fix the run ended here).
  assert.equal(searchesLeft({ searched_linkedin: 1 }, sources), true);
  assert.equal(searchesLeft({ searched_linkedin: 1, searched_hn: 1, search_attempts_explore: 1, search_cut_off_explore: 1 }, sources), true);
  // Given up (two unfinished tries) still counts as left: the next tick records it.
  assert.equal(searchesLeft({ searched_linkedin: 1, searched_hn: 1, search_attempts_explore: 2 }, sources), true);
  assert.equal(searchesLeft({ searched_linkedin: 1, searched_hn: 1, searched_explore: 1 }, sources), false);
  assert.equal(searchesLeft({}, []), false);
});

test("a step that failed for a passing reason is tried 5 times: after 5 minutes, 1, 6 and 24 hours, then given up", () => {
  assert.equal(STEP_MAX_ATTEMPTS, 5);
  assert.equal(retryDelayMs(1), 5 * 60 * S);
  assert.equal(retryDelayMs(2), 60 * 60 * S);
  assert.equal(retryDelayMs(3), 6 * 60 * 60 * S);
  assert.equal(retryDelayMs(4), 24 * 60 * 60 * S);
  assert.equal(retryDelayMs(5), null);
  assert.equal(retryDelayMs(6), null);
  // The log says the wait in plain words.
  assert.equal(waitLabel(5 * 60 * S), "5분");
  assert.equal(waitLabel(6 * 60 * 60 * S), "6시간");
  assert.equal(waitLabel(90 * 60 * S), "90분");
});

test("a follow-up more than 7 days past due is not sent", () => {
  const now = new Date("2026-12-01T03:00:00.000Z");
  assert.equal(FOLLOWUP_MAX_LATE_DAYS, 7);
  assert.equal(followupTooLate("2026-11-24T04:00:00.000Z", now), false);
  assert.equal(followupTooLate("2026-11-24T02:00:00.000Z", now), true);
  assert.equal(followupTooLate(null, now), false);
});

test("the brake: 2 spam complaints, or 3% hard bounces of 50+ mails, turn the agent off", () => {
  assert.equal(BRAKE_COMPLAINTS, 2);
  assert.equal(BRAKE_MIN_SENT, 50);
  assert.equal(brakeReason({ sent: 10, bounced: 0, complained: 1 }), null);
  assert.match(brakeReason({ sent: 10, bounced: 0, complained: 2 }) ?? "", /스팸 신고가 2건/);
  // Few mails: a couple of bounces say little yet.
  assert.equal(brakeReason({ sent: 49, bounced: 5, complained: 0 }), null);
  assert.equal(brakeReason({ sent: 100, bounced: 2, complained: 0 }), null);
  assert.match(brakeReason({ sent: 100, bounced: 3, complained: 0 }) ?? "", /반송이 3\/100통\(3%\)/);
  // A sending mailbox's own mails (12/2): only that mailbox turns off.
  assert.match(brakeReason({ sent: 60, bounced: 2, complained: 0 }, "메일함 a@talentharper.com", "sender") ?? "",
    /^메일함 a@talentharper\.com: 최근 7일 반송이 2\/60통\(3\.3%\)이라 이 메일함을 껐어요/);
});

test("the send lease ends when its call must be dead, however late it was taken: the next tick can send", () => {
  const started = Date.parse("2026-12-24T00:30:00Z");
  for (const late of [5_000, 120_000, 200_000]) {
    const taken = started + late;
    assert.equal(taken + sendLeaseMs(started, taken), started + TICK_LIMIT_MS);
  }
  assert.ok(sendLeaseMs(started, started + 400_000) > 0, "never a lease without an end ahead");
});

test("the company mails: no posting is started after COMPANY_UNTIL_MS, and the step is left before the route's limit", () => {
  assert.ok(mayStartCompanyMail(0, COMPANY_UNTIL_MS - 1));
  assert.equal(mayStartCompanyMail(0, COMPANY_UNTIL_MS), false);
  assert.ok(COMPANY_UNTIL_MS < SEND_UNTIL_MS && COMPANY_END_MS < TICK_LIMIT_MS);
});

test("the company pass runs twice an hour, never in Ashley's tick for the same asks", () => {
  const minutes = Array.from({ length: 12 }, (_, index) => index * 5);
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 1, minute, 20));
  assert.deepEqual(minutes.filter((minute) => companyPassTick(at(minute))), [15, 45]);
  assert.deepEqual(minutes.filter((minute) => askFollowupTick(at(minute))), [0, 30]);
});

test("endsWithin: the value in time, null once the time is up, an error in time thrown", async () => {
  assert.deepEqual(await endsWithin(Promise.resolve(3), 1_000), { value: 3 });
  assert.equal(await endsWithin(new Promise(() => undefined), 5), null);
  await assert.rejects(endsWithin(Promise.reject(new Error("no")), 1_000), /no/);
  let fail: (error: Error) => void = () => undefined;
  assert.equal(await endsWithin(new Promise((_, reject) => { fail = reject; }), 5), null);
  fail(new Error("later")); // dropped, not an unhandled rejection
  await new Promise((resolve) => setTimeout(resolve, 5));
});

test("mapAtOnce: results in order, at most N at a time, the first error thrown", async () => {
  let running = 0;
  let most = 0;
  const out = await mapAtOnce([5, 1, 3, 2, 4], 3, async (ms) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, ms));
    running -= 1;
    return ms * 10;
  });
  assert.deepEqual(out, [50, 10, 30, 20, 40]);
  assert.equal(most, 3);
  assert.deepEqual(await mapAtOnce([], 3, async () => 1), []);
  await assert.rejects(mapAtOnce([1, 2], 2, async (n) => { if (n === 2) throw new Error("two"); return n; }), /two/);
});

test("the run's error: kept while ticks have problems, cleared by a tick without", () => {
  assert.deepEqual(runErrorAfterTick([]), { error: null, clear: true });
  assert.deepEqual(runErrorAfterTick(["  "]), { error: null, clear: true });
  assert.deepEqual(runErrorAfterTick([KILLED_TICK_NOTE]), { error: KILLED_TICK_NOTE, clear: false });
  const both = runErrorAfterTick(["메일 보내기를 잠시 멈췄어요", "메일 보내기를 잠시 멈췄어요", "사람 찾기 실패"]);
  assert.equal(both.error, "메일 보내기를 잠시 멈췄어요 · 사람 찾기 실패");
  assert.equal(both.clear, false);
  assert.ok((runErrorAfterTick(["x".repeat(2_000)]).error ?? "").length <= 1_000);
});

test("the send tick's error line: its own prefix (only it clears that line), or null to clear it", () => {
  assert.equal(sendErrorAfterTick([]), null);
  assert.equal(sendErrorAfterTick(["  "]), null);
  assert.equal(sendErrorAfterTick(["회사 메일 실패", "회사 메일 실패"]), `${SEND_ERROR_PREFIX}회사 메일 실패`);
  const long = sendErrorAfterTick(["x".repeat(2_000)]) ?? "";
  assert.ok(long.startsWith(SEND_ERROR_PREFIX) && long.length <= 1_000);
});

test("one person's order: exclusions, free contact paths, the pick, then a paid lookup only with 2+ fits, then the mail", () => {
  const step = (patch: Partial<Parameters<typeof personStep>[0]>) => personStep({
    status: "found", mailable: false, lookupState: null, lookupPossible: true, profileNeeded: false, ...patch,
  });
  // Found: their own pages first (free or cheap), then the pick, even without an address yet.
  assert.equal(step({ profileNeeded: true }), "profile");
  assert.equal(step({}), "pick");
  assert.equal(step({ mailable: true }), "pick");
  // No address and nothing to look one up from (or an earlier lookup ended without one): excluded, no pick paid for.
  assert.equal(step({ lookupPossible: false }), "no_address");
  assert.equal(step({ lookupPossible: false, lookupState: "done" }), "no_address");
  assert.equal(step({ lookupPossible: false, lookupState: "done", mailable: true }), "pick");
  // Matched (2+ fits after the grader): the mail, or the paid lookup first, or excluded when it ended without one.
  assert.equal(step({ status: "matched", mailable: true }), "write");
  assert.equal(step({ status: "matched" }), "lookup");
  assert.equal(step({ status: "matched", lookupState: "running" }), "wait");
  assert.equal(step({ status: "matched", lookupState: "done", lookupPossible: false }), "lookup_ended");
  assert.equal(step({ status: "matched", lookupPossible: false }), "lookup_ended");
  assert.equal(step({ status: "matched", lookupState: "done", lookupPossible: false, mailable: true }), "write");
  // A lookup started before this order (the person still found) is waited for.
  assert.equal(step({ lookupState: "running" }), "wait");
  // The paid lookup never comes before the pick: a found person never gets "lookup".
  for (const mailable of [true, false]) for (const lookupPossible of [true, false]) for (const profileNeeded of [true, false]) {
    assert.notEqual(step({ mailable, lookupPossible, profileNeeded }), "lookup");
  }
});

test("링크드인 최신 글 passes: the first at once, the next an hour after the last one started (Shaun 12/2)", async () => {
  const { STREAM_PASS_GAP_MS, STREAM_PASS_MAX_USD, streamPassDue } = await import("./tickRules");
  const now = Date.parse("2026-12-02T03:00:00Z");
  assert.equal(STREAM_PASS_GAP_MS, 60 * 60 * S);
  assert.ok(STREAM_PASS_MAX_USD > 0 && STREAM_PASS_MAX_USD < 1);
  // No pass yet today (or nothing readable): due.
  assert.equal(streamPassDue(null, now), true);
  assert.equal(streamPassDue(undefined, now), true);
  assert.equal(streamPassDue("not a time", now), true);
  // Minutes after a pass started (a cut-off one too): not yet; an hour after: due.
  assert.equal(streamPassDue(new Date(now - 25 * 60 * S).toISOString(), now), false);
  assert.equal(streamPassDue(new Date(now - 59 * 60 * S).toISOString(), now), false);
  assert.equal(streamPassDue(new Date(now - 60 * 60 * S).toISOString(), now), true);
});

test("people side by side: at most atOnce at a time, max counted, the same key never twice at once (Shaun 12/2)", async () => {
  const people = Array.from({ length: 20 }, (_, index) => ({ id: index, key: index === 3 ? "dup" : index === 1 ? "dup" : `k${index}` }));
  let running = 0;
  let most = 0;
  const together: string[] = [];
  const done: number[] = [];
  const at = new Set<string>();
  await workSideBySide(people, {
    atOnce: 4, max: 7, keysOf: (person) => [person.key], canStart: () => true, ready: async () => true,
    work: async (person): Promise<SideBySideStep> => {
      if (at.has(person.key)) together.push(person.key);
      at.add(person.key);
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5 + (person.id % 3) * 3));
      running -= 1;
      at.delete(person.key);
      done.push(person.id);
      // A person who only waits on a lookup does not count.
      return person.id === 0 ? "not_counted" : "counted";
    },
  });
  assert.equal(most, 4);
  assert.deepEqual(together, []);
  // 7 counted, the one not counted on top; person 3 shares person 1's key and was passed over while 1 ran.
  assert.equal(done.filter((id) => id !== 0).length, 7);
  assert.ok(done.includes(0));
  assert.ok(!done.includes(3));
});

test("people side by side: a stop, the time and a turned-off agent end new starts; every work ends before an error is thrown", async () => {
  const started: number[] = [];
  await workSideBySide([0, 1, 2, 3, 4, 5], {
    atOnce: 2, max: 10, keysOf: (id) => [String(id)], canStart: () => true, ready: async () => true,
    work: async (id) => { started.push(id); await new Promise((resolve) => setTimeout(resolve, id === 1 ? 1 : 10)); return id === 1 ? "stop" : "counted"; },
  });
  // 0 and 1 run together; 1 stops while 0 still runs: nothing starts after it (0 ends, nothing follows).
  assert.deepEqual(started.sort(), [0, 1]);

  let clock = 0;
  const timed: number[] = [];
  await workSideBySide([0, 1, 2, 3], {
    atOnce: 1, max: 10, keysOf: (id) => [String(id)], canStart: () => clock < 2, ready: async () => true,
    work: async (id) => { timed.push(id); clock += 1; return "counted"; },
  });
  assert.deepEqual(timed, [0, 1]);

  const off: number[] = [];
  await workSideBySide([0, 1, 2], {
    atOnce: 1, max: 10, keysOf: (id) => [String(id)], canStart: () => true, ready: async () => off.length < 1,
    work: async (id) => { off.push(id); return "counted"; },
  });
  assert.deepEqual(off, [0]);

  const finished: number[] = [];
  await assert.rejects(workSideBySide([0, 1, 2], {
    atOnce: 3, max: 10, keysOf: (id) => [String(id)], canStart: () => true, ready: async () => true,
    work: async (id) => {
      if (id === 0) throw new Error("boom");
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished.push(id);
      return "counted";
    },
  }), /boom/);
  assert.deepEqual(finished.sort(), [1, 2]);
});

test("an expired mail: a dated person is written afresh up to three times (12/9), anyone else once", async () => {
  const { DRAFT_REDO_MAX, redoExpiredDraft } = await import("./tickRules");
  const expired = (times: number) => Array.from({ length: times }, () => ({ kind: "expired" as const }));
  assert.equal(DRAFT_REDO_MAX, 3);
  assert.equal(redoExpiredDraft([], true), true);
  assert.equal(redoExpiredDraft(expired(1), true), true);
  assert.equal(redoExpiredDraft(expired(2), true), true);
  assert.equal(redoExpiredDraft(expired(3), true), false);
  assert.equal(redoExpiredDraft([], false), true);
  assert.equal(redoExpiredDraft(expired(1), false), false);
  assert.equal(redoExpiredDraft(expired(1)), false);
});
