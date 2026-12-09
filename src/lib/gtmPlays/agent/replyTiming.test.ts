import assert from "node:assert/strict";
import test from "node:test";
import { REPLY_DAY_HOURS, REPLY_DELAY_MS, REPLY_FRESH_MS, candidateReplyTiming, localHourOf, replyDelayMs } from "./replyTiming";

const MIN = 60_000;

test("her answer waits a few minutes, the same for one mail every time", () => {
  for (const id of ["m-1", "m-2", "<abc@mail.example>", ""]) {
    const delay = replyDelayMs(id);
    assert.ok(delay >= REPLY_DELAY_MS.min && delay < REPLY_DELAY_MS.max, `${id}: ${delay}`);
    assert.equal(replyDelayMs(id), delay);
  }
  // Not one wait for everyone.
  assert.ok(new Set(Array.from({ length: 20 }, (_, i) => replyDelayMs(`m-${i}`))).size > 5);
});

test("the hour where they are: Korea time (also with no place), their zone abroad", () => {
  const at = new Date("2026-12-09T23:30:00.000Z");
  assert.equal(localHourOf({ kind: "korea" }, at), 8);
  assert.equal(localHourOf({ kind: "unknown_abroad" }, at), 8);
  assert.equal(localHourOf({ kind: "abroad", zone: "America/New_York" }, at), 18);
  assert.equal(localHourOf({ kind: "abroad", zone: "Asia/Kolkata" }, at), 5);
});

test("a fresh mail is answered at any hour; a late one only in their daytime", () => {
  const occurredAt = "2026-12-10T03:00:00.000Z"; // New York 22:00, Korea 12:00
  const ny = { kind: "abroad", zone: "America/New_York" } as const;
  const at = (minutes: number) => new Date(Date.parse(occurredAt) + minutes * MIN);
  const delay = replyDelayMs("m-ny");
  // Before its few minutes: not yet, whatever the hour.
  assert.deepEqual(candidateReplyTiming({ messageId: "m-ny", occurredAt, now: at(delay / MIN - 1), zone: ny }), { due: false, reason: "delay" });
  // Within the hour after they wrote: now, though it is 22:00 there.
  assert.deepEqual(candidateReplyTiming({ messageId: "m-ny", occurredAt, now: at(delay / MIN + 1), zone: ny }), { due: true });
  assert.deepEqual(candidateReplyTiming({ messageId: "m-ny", occurredAt, now: at(REPLY_FRESH_MS / MIN), zone: ny }), { due: true });
  // Later (say Ashley had already written today): it waits for their morning, then goes.
  assert.deepEqual(candidateReplyTiming({ messageId: "m-ny", occurredAt, now: at(3 * 60), zone: ny }), { due: false, reason: "night" });
  const morning = (REPLY_DAY_HOURS.start + 24 - 22) * 60; // 22:00 → 08:00 the next day
  assert.deepEqual(candidateReplyTiming({ messageId: "m-ny", occurredAt, now: at(morning), zone: ny }), { due: true });
  assert.deepEqual(candidateReplyTiming({ messageId: "m-ny", occurredAt, now: at(morning - 1), zone: ny }), { due: false, reason: "night" });
  // A mail with no readable time is not held.
  assert.deepEqual(candidateReplyTiming({ messageId: "m-x", occurredAt: "", now: at(0), zone: ny }), { due: true });
});
