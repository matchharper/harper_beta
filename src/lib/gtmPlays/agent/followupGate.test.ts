import assert from "node:assert/strict";
import test from "node:test";
import { defaultChannelSettings } from "./channels";
import {
  followupQueueScope,
  FOLLOWUP_SHARE, followupQueueNote, followupReacted, followupRetiredNote, followupShareCap, followupShareLeft, summarizeFollowupQueue,
} from "./followupGate";

test("a reaction is a page open (recorded or not yet) or a reply", () => {
  assert.equal(followupReacted({ clicked: false, openedAt: null }), false);
  assert.equal(followupReacted({ clicked: false, openedAt: null, repliedAt: null }), false);
  assert.equal(followupReacted({ clicked: true, openedAt: null }), true);
  assert.equal(followupReacted({ clicked: false, openedAt: "2026-12-10T01:00:00.000Z" }), true);
  assert.equal(followupReacted({ clicked: false, openedAt: new Date("2026-12-10T01:00:00.000Z") }), true);
  assert.equal(followupReacted({ clicked: false, openedAt: null, repliedAt: "2026-12-11T01:00:00.000Z" }), true);
});

test("follow-ups take at most 30% of a mailbox's daily max, rounded down", () => {
  assert.equal(FOLLOWUP_SHARE, 0.3);
  assert.equal(followupShareCap(20), 6);
  assert.equal(followupShareCap(10), 3);
  assert.equal(followupShareCap(5), 1);
  assert.equal(followupShareCap(3), 0);
  assert.equal(followupShareCap(0), 0);
  assert.equal(followupShareCap(-4), 0);
  assert.equal(followupShareCap(150), 45);
  // The older single sender (no daily max of its own): the day's cap limits it, as before.
  assert.equal(followupShareCap(null), Number.POSITIVE_INFINITY);
});

test("the share left counts today's follow-ups and never goes below 0", () => {
  assert.equal(followupShareLeft(20, 0), 6);
  assert.equal(followupShareLeft(20, 4), 2);
  assert.equal(followupShareLeft(20, 6), 0);
  assert.equal(followupShareLeft(20, 9), 0);
  assert.equal(followupShareLeft(20, -1), 6);
  assert.equal(followupShareLeft(null, 99), Number.POSITIVE_INFINITY);
});

test("the queue splits who gets a follow-up, who ends without one, and who waits for a resting mailbox", () => {
  const queue = summarizeFollowupQueue([
    { reacted: true, mailbox: "sending" },
    { reacted: true, mailbox: "sending" },
    { reacted: true, mailbox: "resting" },
    { reacted: true, mailbox: "retired" },
    { reacted: false, mailbox: "sending" },
    { reacted: false, mailbox: "retired" },
    { reacted: false, mailbox: "resting" },
  ]);
  assert.deepEqual(queue, { pending: 7, toSend: 3, resting: 1, noReaction: 3, retired: 1 });
  assert.equal(followupQueueNote(queue), "예정 7 · 반응 없어 안 보냄 3 · 메일함 쉬는 중 1 · 은퇴한 메일함 1");
  assert.equal(followupQueueNote(summarizeFollowupQueue([])), "예정 0 · 반응 없어 안 보냄 0");
});

test("the retired note names the mailbox", () => {
  assert.equal(followupRetiredNote("ashleykim@talentharper.com"), "첫 메일을 보낸 메일함(ashleykim@talentharper.com)이 은퇴해 후속 메일을 보내지 않았어요");
  assert.equal(followupRetiredNote(""), "첫 메일을 보낸 메일함(주소 없음)이 은퇴해 후속 메일을 보내지 않았어요");
});

test("보낼 대기열 (Shaun 12/21): only the lanes that are on, the customer Roles' lane with the DB channel, retired mailboxes", () => {
  const channels = defaultChannelSettings();
  for (const key of Object.keys(channels) as Array<keyof typeof channels>) channels[key] = { ...channels[key], enabled: false };
  channels.job = { ...channels.job, enabled: true };
  channels.request = { ...channels.request, enabled: true };
  // 12/21: only the job and request channels on; the DB channel off, so the customer Roles cannot send either.
  assert.deepEqual(followupQueueScope({ channels, senders: [] }), { lanes: ["job", "request"], retiredMailboxes: [] });
  channels.db = { ...channels.db, enabled: true };
  const scope = followupQueueScope({
    channels,
    senders: [
      { email: " Ashley@MatchHarper.com ", retired: true },
      { email: "ashley@talentharper.com", retired: false },
      { email: "kim.ashley@talentharper.com" },
    ],
  });
  assert.deepEqual(scope.lanes, ["job", "db", "request", "customer_role"]);
  assert.deepEqual(scope.retiredMailboxes, ["ashley@matchharper.com"]);
  // The company side's channel is never a candidate's lane.
  channels.company_post = { ...channels.company_post, enabled: true };
  assert.equal(followupQueueScope({ channels }).lanes.includes("company_post" as never), false);
});
