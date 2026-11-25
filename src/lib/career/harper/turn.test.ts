import assert from "node:assert/strict";
import test from "node:test";
import { executeHarperEventTurn, harperEventReplyId, HARPER_EVENT_KEY } from "./turn";
import type { HarperEvent } from "./types";

const event: HarperEvent = {
  kind: "first_contact", scenario: "kickoff", channel: "web_chat",
  summary: "The person finished signing up and opened Career; they have not written to Harper yet.",
  facts: [], replyExpected: true,
};

/** Only the idempotency read: the reply this key already produced. */
function adminWithReply(reply: { id: number; content: string } | null) {
  const filters: Array<[string, unknown]> = [];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({ data: reply, error: null }),
  };
  return { admin: { from: () => query } as never, filters };
}

test("an event that already has its reply is not answered again", async () => {
  const { admin, filters } = adminWithReply({ id: 77, content: "안녕하세요" });
  const result = await executeHarperEventTurn({ admin, userId: "u1", conversationId: "c1", event, idempotencyKey: "first_contact:c1" });
  assert.deepEqual(result, { status: "skipped", replyMessageId: 77, replyText: "안녕하세요" });
  assert.ok(filters.some(([column, value]) => column === `payload->>${HARPER_EVENT_KEY}` && value === "first_contact:c1"));
  assert.ok(filters.some(([column, value]) => column === "role" && value === "assistant"));
});

test("the queued path names its reply by the event key", () => {
  assert.equal(harperEventReplyId("onboarding_deferred:42"), "harper-event:onboarding_deferred:42");
});
