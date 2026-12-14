import assert from "node:assert/strict";
import test from "node:test";
import {
  FOLLOWUP_FREE_DAYS, firstMailsOn, followupShareFree, followupShareNote, followupsOn, nextFollowupFreeUntil, repliesOn,
  switchesFromRow,
} from "./switches";

const at = (iso: string) => new Date(iso);
const on = { enabled: true, firstMailEnabled: true, followupEnabled: true, replyAgentEnabled: true };

test("before the migration the three switches follow 켜짐/꺼짐; after it each is read", () => {
  assert.deepEqual(switchesFromRow({ enabled: true, reply_agent_enabled: false }), {
    firstMailEnabled: true, followupEnabled: true, replyAgentEnabled: true, followupShareFreeUntil: null,
  });
  assert.deepEqual(
    switchesFromRow({ first_mail_enabled: false, followup_enabled: true, reply_agent_enabled: true, followup_share_free_until: "2026-12-29T00:00:00Z" }),
    { firstMailEnabled: false, followupEnabled: true, replyAgentEnabled: true, followupShareFreeUntil: "2026-12-29T00:00:00.000Z" },
  );
  assert.equal(switchesFromRow({ first_mail_enabled: true, reply_agent_enabled: null }).replyAgentEnabled, false);
});

test("each switch counts only while 켜짐/꺼짐 is on", () => {
  assert.equal(firstMailsOn(on), true);
  assert.equal(firstMailsOn({ ...on, enabled: false }), false);
  assert.equal(firstMailsOn({ ...on, firstMailEnabled: false }), false);
  assert.equal(followupsOn({ ...on, followupEnabled: false }), false);
  assert.equal(repliesOn({ ...on, replyAgentEnabled: false }), false);
  assert.equal(repliesOn({ ...on, firstMailEnabled: false, followupEnabled: false }), true);
});

test("follow-ups coming back on open a 14-day window once; inside it nothing extends it", () => {
  const now = at("2026-12-17T03:00:00Z");
  const off = { ...on, enabled: false, followupShareFreeUntil: null };
  const opened = nextFollowupFreeUntil(off, on, now);
  assert.equal(opened, new Date(now.getTime() + FOLLOWUP_FREE_DAYS * 86_400_000).toISOString());
  // Off and on again inside the window: the same end.
  const later = at("2026-12-20T03:00:00Z");
  assert.equal(nextFollowupFreeUntil({ ...off, followupShareFreeUntil: opened }, on, later), opened);
  // The follow-up switch alone coming back on counts too; staying on does not.
  assert.ok(nextFollowupFreeUntil({ ...on, followupEnabled: false, followupShareFreeUntil: null }, on, now));
  assert.equal(nextFollowupFreeUntil({ ...on, followupShareFreeUntil: null }, on, now), null);
  // After the window a new one starts.
  const after = at("2027-01-05T03:00:00Z");
  assert.notEqual(nextFollowupFreeUntil({ ...off, followupShareFreeUntil: opened }, on, after), opened);
});

test("the window lifts the share until its end, and /ops says until when (Korea time)", () => {
  const settings = { followupShareFreeUntil: "2026-12-31T16:00:00.000Z" };
  assert.equal(followupShareFree(settings, at("2026-12-31T15:59:00Z")), true);
  assert.equal(followupShareFree(settings, at("2026-12-31T16:00:00Z")), false);
  assert.equal(followupShareNote(settings, at("2026-12-20T00:00:00Z")), "후속 메일 몫: 1/1까지 상한 없음 (다시 켠 뒤 2주)");
  assert.equal(followupShareNote({ followupShareFreeUntil: null }, at("2026-12-20T00:00:00Z")), null);
});
