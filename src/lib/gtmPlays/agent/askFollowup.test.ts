import assert from "node:assert/strict";
import test from "node:test";
import {
  ASK_FOLLOWUP_MAX_AGE_DAYS, ASK_NOTICE_TRIES, CLOSE_AFTER_ASK_DAYS, CLOSE_AFTER_NUDGE_DAYS, NUDGE_AFTER_HOURS, NUDGE_MAX_AGE_DAYS,
  askFollowupTick, askMarkKey, nudgeDueAt, parseAskMarks, planAskFollowups, type AskCandidate, type AskMarks, type AskThread,
} from "./askFollowup";

// Made-up people and companies only.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Korea-time moment ("2026-12-11", "10:00") as a Date. */
const kst = (day: string, time: string) => new Date(new Date(`${day}T${time}:00Z`).getTime() - 9 * HOUR);
const iso = (at: Date) => at.toISOString();
const plus = (at: Date, ms: number) => new Date(at.getTime() + ms);

const ROOT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ROOT_2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const P1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const P2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const NUDGE = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";

/** Mon 2026-12-07 10:00 KST: the thread's mail that carried the ask. */
const ASKED = kst("2026-12-07", "10:00");

const thread = (patch: Partial<AskThread> = {}): AskThread => ({
  rootId: ROOT, postingUrl: "https://jobs.example.com/acme/backend", companyName: "Acme Robotics", postingTitle: "Backend Engineer",
  toEmail: "jobs@acme.example", lastMailAt: iso(ASKED), nudge: null, asks: [{ personId: P1, askedAt: iso(ASKED), question: true }],
  marks: {}, company: { undecided: false, stopped: false, wrote: false }, relayed: [], reachable: true, postingOpen: true,
  humanOwned: false, ...patch,
});
const candidate = (personId: string, patch: Partial<AskCandidate> = {}): AskCandidate => ({
  personId, stopped: false, isTest: false, withdrawn: false, undecidedInbound: false, ashleyMailAt: null, ...patch,
});
const candidates = (...items: AskCandidate[]) => new Map(items.map((item) => [item.personId, item]));
const plan = (now: Date, threads: AskThread[], people = candidates(candidate(P1), candidate(P2))) =>
  planAskFollowups({ now, threads, candidates: people });
const sentNudge = (at: Date, personIds = [P1]) => ({ id: NUDGE, status: "sent" as const, at: iso(at), personIds });

test("the nudge is due 72 hours after the thread's last company mail; a weekend moves it to Monday (Shaun 12/10 17:25)", () => {
  assert.equal(NUDGE_AFTER_HOURS, 72);
  // A Friday ask: 72 hours later is Monday, the same time.
  assert.equal(iso(nudgeDueAt(kst("2026-12-11", "10:00"))), iso(kst("2026-12-14", "10:00")));
  // A Wednesday-afternoon ask: 72 hours later is Saturday afternoon, so Monday (from 00:00 Korea time; the send window opens it).
  assert.equal(iso(nudgeDueAt(kst("2026-12-09", "15:00"))), iso(kst("2026-12-14", "00:00")));
  // A Thursday ask lands on Sunday: Monday too. A Monday ask: Thursday.
  assert.equal(iso(nudgeDueAt(kst("2026-12-10", "11:30"))), iso(kst("2026-12-14", "00:00")));
  assert.equal(iso(nudgeDueAt(kst("2026-12-07", "10:00"))), iso(kst("2026-12-10", "10:00")));
  assert.equal(Number.isNaN(nudgeDueAt("not a date").getTime()), true);
});

test("a Friday ask is nudged on Monday, not over the weekend", () => {
  const friday = kst("2026-12-11", "10:00");
  const t = thread({ lastMailAt: iso(friday), asks: [{ personId: P1, askedAt: iso(friday), question: true }] });
  assert.deepEqual(plan(kst("2026-12-13", "23:00"), [t]).nudges, []);
  const monday = plan(kst("2026-12-14", "10:00"), [t]);
  assert.deepEqual(monday.nudges.map((nudge) => [nudge.threadRootId, nudge.personIds]), [[ROOT, [P1]]]);
  assert.deepEqual(monday.notices, []);
});

test("a Wednesday-afternoon ask whose 72 hours end on Saturday is nudged from Monday", () => {
  const wednesday = kst("2026-12-09", "15:00");
  const t = thread({ lastMailAt: iso(wednesday), asks: [{ personId: P1, askedAt: iso(wednesday), question: true }] });
  assert.deepEqual(plan(kst("2026-12-12", "16:00"), [t]).nudges, []);
  assert.deepEqual(plan(kst("2026-12-13", "23:59"), [t]).nudges, []);
  assert.equal(plan(kst("2026-12-14", "00:05"), [t]).nudges.length, 1);
});

test("one nudge raises every open ask of the thread; the clock is the thread's last company mail (an S3 restarts it)", () => {
  const s3 = kst("2026-12-08", "11:00");
  const t = thread({
    lastMailAt: iso(s3),
    asks: [{ personId: P1, askedAt: iso(ASKED), question: true }, { personId: P2, askedAt: iso(s3), question: false }],
  });
  assert.deepEqual(plan(kst("2026-12-10", "10:00"), [t]).nudges, [], "72 hours from the S3, not from the first ask");
  const due = plan(kst("2026-12-11", "11:00"), [t]);
  assert.deepEqual(due.nudges[0].personIds, [P1, P2]);
  assert.equal(due.nudges[0].dueAt, iso(kst("2026-12-11", "11:00")));
});

test("after the nudge went: told now, closed at the later of nudge + 4 days and ask + 7 days", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const t = thread({ nudge: sentNudge(nudgedAt) });
  const told = plan(plus(nudgedAt, HOUR), [t]);
  assert.deepEqual(told.nudges, []);
  assert.deepEqual(told.notices.map((notice) => [notice.personId, notice.step, notice.items]), [
    [P1, "told", [{ companyName: "Acme Robotics", question: true, kind: "followed", later: true }]],
  ]);
  assert.equal(told.notices[0].claimId, null);
  assert.equal(told.notices[0].since, iso(ASKED));
  // Told already: nothing until the close.
  const marked = thread({ nudge: sentNudge(nudgedAt), marks: { [askMarkKey(P1, "told")]: { state: "done", at: iso(nudgedAt), how: "mail" } } });
  const closeAt = Math.max(nudgedAt.getTime() + CLOSE_AFTER_NUDGE_DAYS * DAY, ASKED.getTime() + CLOSE_AFTER_ASK_DAYS * DAY);
  assert.equal(closeAt, nudgedAt.getTime() + 4 * DAY);
  assert.deepEqual(plan(new Date(closeAt - 60_000), [marked]).notices, []);
  const closing = plan(new Date(closeAt), [marked]);
  assert.deepEqual(closing.notices.map((notice) => [notice.step, notice.items[0].kind]), [["closed", "followed"]]);
  // Closed: over.
  const closed = { ...marked, marks: { ...marked.marks, [askMarkKey(P1, "closed")]: { state: "done" as const, at: iso(new Date(closeAt)), how: "mail" as const } } };
  assert.deepEqual(plan(new Date(closeAt + DAY), [closed]), { nudges: [], notices: [], ends: [] });
});

test("an Ashley mail after the nudge already said it: told ends as a reply, the close still comes", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const t = thread({ nudge: sentNudge(nudgedAt) });
  const people = candidates(candidate(P1, { ashleyMailAt: iso(plus(nudgedAt, 2 * HOUR)) }));
  const out = plan(plus(nudgedAt, 3 * HOUR), [t], people);
  assert.deepEqual(out.notices, []);
  assert.deepEqual(out.ends, [{ key: { threadRootId: ROOT, personId: P1, step: "told" }, how: "reply", why: "ashley_mailed_after_nudge" }]);
});

test("told and closed due together: only the close goes, told ends merged", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const out = plan(plus(nudgedAt, 5 * DAY), [thread({ nudge: sentNudge(nudgedAt) })]);
  assert.deepEqual(out.notices.map((notice) => notice.step), ["closed"]);
  assert.deepEqual(out.ends, [{ key: { threadRootId: ROOT, personId: P1, step: "told" }, how: "skipped", why: "merged" }]);
});

test("the company wrote back: no nudge; a candidate the company's words never reached is closed a week after the ask", () => {
  const t = thread({ company: { undecided: false, stopped: false, wrote: true } });
  assert.deepEqual(plan(kst("2026-12-11", "10:00"), [t]).nudges, []);
  assert.deepEqual(plan(kst("2026-12-14", "09:00"), [t]).notices, []);
  const out = plan(kst("2026-12-14", "10:00"), [t]);
  assert.deepEqual(out.notices.map((notice) => [notice.step, notice.items[0].kind]), [["closed", "silent"]]);
  // A person on the team took the company's conversation: the same.
  assert.deepEqual(plan(kst("2026-12-11", "10:00"), [thread({ humanOwned: true })]).nudges, []);
});

test("Ashley has not decided the company's mail yet: the whole thread waits", () => {
  const t = thread({ company: { undecided: true, stopped: false, wrote: true } });
  assert.deepEqual(plan(kst("2026-12-20", "10:00"), [t]), { nudges: [], notices: [], ends: [] });
});

test("the company's words reached the candidate (a relay): it is over", () => {
  const out = plan(kst("2026-12-11", "10:00"), [thread({ relayed: [P1] })]);
  assert.deepEqual(out.nudges, []);
  assert.deepEqual(out.ends, [{ key: { threadRootId: ROOT, personId: P1, step: "closed" }, how: "skipped", why: "answered" }]);
});

test("a company that cannot be reached or said stop is never nudged; the candidate is closed when the nudge would have been due", () => {
  for (const t of [thread({ reachable: false }), thread({ company: { undecided: false, stopped: true, wrote: true } })]) {
    assert.deepEqual(plan(kst("2026-12-10", "09:59"), [t]).notices, []);
    const out = plan(kst("2026-12-10", "10:00"), [t]);
    assert.deepEqual(out.nudges, []);
    assert.deepEqual(out.notices.map((notice) => [notice.step, notice.items[0].kind]), [["closed", "unreachable"]]);
  }
  // The nudge itself failed (the provider refused the address): closed now, no second nudge.
  const failed = thread({ nudge: { id: NUDGE, status: "failed", at: iso(kst("2026-12-10", "10:00")), personIds: [P1] } });
  const out = plan(kst("2026-12-10", "11:00"), [failed]);
  assert.deepEqual(out.nudges, []);
  assert.deepEqual(out.notices.map((notice) => notice.items[0].kind), ["unreachable"]);
  // Still sending: wait.
  assert.deepEqual(plan(kst("2026-12-10", "11:00"), [thread({ nudge: { ...failed.nudge!, status: "sending" } })]).notices, []);
});

test("a closed posting is never nudged; the close says the posting looks closed", () => {
  const out = plan(kst("2026-12-10", "10:00"), [thread({ postingOpen: false })]);
  assert.deepEqual(out.nudges, []);
  assert.deepEqual(out.notices.map((notice) => notice.items[0].kind), ["posting_closed"]);
});

test("a nudge that could not go by the ask's NUDGE_MAX_AGE_DAYS closes the ask without it", () => {
  assert.equal(NUDGE_MAX_AGE_DAYS, 10);
  const t = thread();
  assert.equal(plan(plus(ASKED, 10 * DAY - HOUR), [t]).nudges.length, 1);
  const late = plan(plus(ASKED, 10 * DAY + HOUR), [t]);
  assert.deepEqual(late.nudges, []);
  assert.deepEqual(late.notices.map((notice) => [notice.step, notice.items[0].kind]), [["closed", "silent"]]);
});

test("an ask older than ASK_FOLLOWUP_MAX_AGE_DAYS never starts one; a started one still ends", () => {
  assert.equal(ASK_FOLLOWUP_MAX_AGE_DAYS, 14);
  const old = plus(ASKED, 15 * DAY);
  assert.deepEqual(plan(old, [thread()]), { nudges: [], notices: [], ends: [] });
  // Nudged with it in time: the close still goes after the window.
  const nudgedAt = plus(ASKED, 9 * DAY);
  const started = thread({
    nudge: sentNudge(nudgedAt), marks: { [askMarkKey(P1, "told")]: { state: "done", at: iso(nudgedAt), how: "mail" } },
  });
  assert.deepEqual(plan(old, [started]).notices.map((notice) => notice.step), ["closed"]);
});

test("a candidate who opted out, left Harper or is a test gets nothing more; one whose mail waits for Ashley waits", () => {
  for (const [patch, why] of [[{ stopped: true }, "stopped"], [{ withdrawn: true }, "withdrawn"], [{ isTest: true }, "test"]] as const) {
    const out = plan(kst("2026-12-11", "10:00"), [thread()], candidates(candidate(P1, patch)));
    assert.deepEqual(out.nudges, []);
    assert.deepEqual(out.ends, [{ key: { threadRootId: ROOT, personId: P1, step: "closed" }, how: "skipped", why }]);
  }
  const waiting = candidates(candidate(P1, { undecidedInbound: true }));
  // The nudge still goes (it is the company's); the notice waits for Ashley's answer to their mail.
  assert.equal(plan(kst("2026-12-10", "10:00"), [thread()], waiting).nudges.length, 1);
  assert.deepEqual(plan(kst("2026-12-10", "12:00"), [thread({ nudge: sentNudge(kst("2026-12-10", "11:00")) })], waiting).notices, []);
});

test("a later ask the thread's nudge did not raise is closed a week after it, never nudged again", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const asked2 = kst("2026-12-11", "09:00");
  const t = thread({
    nudge: sentNudge(nudgedAt, [P1]), marks: { [askMarkKey(P1, "told")]: { state: "done", at: iso(nudgedAt), how: "mail" } },
    lastMailAt: iso(asked2), asks: [{ personId: P1, askedAt: iso(ASKED), question: true }, { personId: P2, askedAt: iso(asked2), question: true }],
  });
  assert.deepEqual(plan(kst("2026-12-15", "10:00"), [t]).nudges, []);
  const out = plan(plus(asked2, 7 * DAY), [t]);
  assert.deepEqual(out.notices.map((notice) => [notice.personId, notice.step, notice.items[0].kind]).sort(), [
    [P1, "closed", "followed"], [P2, "closed", "silent"],
  ].sort());
});

test("one notice per candidate and step: their asks at two companies go in one mail", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const a = thread({ nudge: sentNudge(nudgedAt) });
  const b = thread({
    rootId: ROOT_2, companyName: "Birch Labs", toEmail: "hiring@birch.example", nudge: { ...sentNudge(nudgedAt), id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2" },
    asks: [{ personId: P1, askedAt: iso(plus(ASKED, HOUR)), question: false }],
  });
  const out = plan(plus(nudgedAt, HOUR), [a, b]);
  assert.equal(out.notices.length, 1);
  assert.deepEqual(out.notices[0].keys.map((key) => key.threadRootId), [ROOT, ROOT_2]);
  assert.deepEqual(out.notices[0].items.map((item) => [item.companyName, item.question]), [["Acme Robotics", true], ["Birch Labs", false]]);
});

test("a claim a tick left is taken again with its claim id; a fresh one waits; a failed send is tried again until ASK_NOTICE_TRIES", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const now = plus(nudgedAt, HOUR);
  const withMark = (marks: AskMarks) => thread({ nudge: sentNudge(nudgedAt), marks });
  const key = askMarkKey(P1, "told");
  const stale = plan(now, [withMark({ [key]: { state: "pending", at: iso(plus(now, -20 * 60_000)), claimId: "claim-old" } })]).notices;
  assert.deepEqual(stale.map((notice) => [notice.claimId, notice.claimedAt]), [["claim-old", iso(plus(now, -20 * 60_000))]]);
  assert.deepEqual(plan(now, [withMark({ [key]: { state: "pending", at: iso(plus(now, -5 * 60_000)), claimId: "claim-new" } })]).notices, []);
  const failed = plan(now, [withMark({ [key]: { state: "failed", at: iso(now), claimId: "claim-1", tries: 1 } })]).notices;
  assert.deepEqual(failed.map((notice) => [notice.claimId, notice.claimedAt, notice.tries]), [["claim-1", null, 1]]);
  assert.deepEqual(plan(now, [withMark({ [key]: { state: "failed", at: iso(now), claimId: "claim-1", tries: ASK_NOTICE_TRIES } })]).notices, []);
});

test("stored marks are read back; unreadable ones are left out", () => {
  assert.deepEqual(parseAskMarks({
    [`${P1}:told`]: { state: "done", at: "2026-12-10T01:00:00.000Z", how: "mail", providerId: "re_1" },
    [`${P1}:closed`]: { state: "pending", at: "2026-12-14T01:00:00.000Z", claimId: "c1" },
    [`${P2}:told`]: { state: "failed", at: "2026-12-10T01:00:00.000Z", claimId: "c2", tries: "1" },
    [`${P2}:closed`]: { state: "pending", at: "2026-12-14T01:00:00.000Z" },
    broken: "x",
  }), {
    [`${P1}:told`]: { state: "done", at: "2026-12-10T01:00:00.000Z", how: "mail", why: null, providerId: "re_1", claimId: null },
    [`${P1}:closed`]: { state: "pending", at: "2026-12-14T01:00:00.000Z", claimId: "c1", tries: 0 },
    [`${P2}:told`]: { state: "failed", at: "2026-12-10T01:00:00.000Z", claimId: "c2", tries: 1, error: null },
  });
  assert.deepEqual(parseAskMarks(null), {});
  assert.deepEqual(parseAskMarks([1, 2]), {});
});

test("Ashley's tick looks at the follow-ups each half hour", () => {
  assert.equal(askFollowupTick(new Date("2026-12-10T03:00:00Z")), true);
  assert.equal(askFollowupTick(new Date("2026-12-10T03:34:00Z")), true);
  assert.equal(askFollowupTick(new Date("2026-12-10T03:05:00Z")), false);
  assert.equal(askFollowupTick(new Date("2026-12-10T03:29:00Z")), false);
});

test("a close where no answer can come any more never promises a late one (12/10, AGENTS 12/7)", () => {
  const nudgedAt = kst("2026-12-10", "10:30");
  const told = { [askMarkKey(P1, "told")]: { state: "done" as const, at: iso(nudgedAt), how: "mail" as const } };
  const at = plus(nudgedAt, 4 * DAY);
  const item = (patch: Partial<AskThread>) => plan(at, [thread({ nudge: sentNudge(nudgedAt), marks: told, ...patch })]).notices[0].items[0];
  // Nudged, still nothing, the company can still answer: the note may say a late answer is passed on.
  assert.deepEqual(item({}), { companyName: "Acme Robotics", question: true, kind: "followed", later: true });
  // Since the nudge the company opted out or bounced, said stop, or the posting closed: no promise.
  assert.equal(item({ reachable: false }).later, false);
  assert.equal(item({ company: { undecided: false, stopped: true, wrote: true } }).later, false);
  assert.equal(item({ postingOpen: false }).later, false);
  assert.equal(item({ postingOpen: false }).kind, "followed");
  // A thread that could never be nudged closes without it too.
  assert.deepEqual(plan(kst("2026-12-10", "10:00"), [thread({ reachable: false })]).notices[0].items[0].later, false);
  // The company wrote, nothing reached them, it can still answer: the promise stands.
  assert.equal(plan(kst("2026-12-14", "10:00"), [thread({ company: { undecided: false, stopped: false, wrote: true } })]).notices[0].items[0].later, true);
});
