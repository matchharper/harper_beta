import assert from "node:assert/strict";
import test from "node:test";
import { createCareerWorkInbox } from "./inbox";
import type { WorkScope } from "./store";
import type { CareerReplyCheckpoint } from "../capabilities/runtime";

const USER = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";

/** A query builder over two tables: the delegated work row and the person's messages. */
function fakeScope(state: { work: Record<string, any>; messages: Record<string, any>[] }) {
  const query = (table: string) => {
    const filters: Array<(row: any) => boolean> = [];
    const builder: any = {
      select: () => builder,
      eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return builder; },
      in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return builder; },
      order: () => builder,
      maybeSingle: async () => ({ data: table === "talent_external_operations" ? state.work : null, error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: state.messages.filter(row => filters.every(filter => filter(row))), error: null }),
    };
    return builder;
  };
  return { admin: { from: query } as unknown as WorkScope["admin"], userId: USER, conversationId: CONVERSATION } as WorkScope;
}

const work = (revision: number, extra: Record<string, unknown> = {}) => ({
  id: "11111111-1111-4111-8111-111111111111", user_id: USER, conversation_id: CONVERSATION, kind: "delegated_work",
  status: revision > 1 ? "ready" : "running", revision, idempotency_key: "delegate:x", parent_id: null,
  created_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z", provider_refs: {}, result: {},
  request: { instruction: "Prepare the Morrow Labs application.", source_refs: [10], ...extra },
});

test("a change to the work reaches the running run once, with the person's new message, and moves its revision", async () => {
  const state = { work: work(1), messages: [
    { id: 10, user_id: USER, conversation_id: CONVERSATION, role: "user", content: "모로랩스에 지원할게", payload: {}, message_type: "chat", created_at: "2026-12-02T00:00:00Z" },
    { id: 12, user_id: USER, conversation_id: CONVERSATION, role: "user", content: "노바헬스에도 지원할게", payload: {}, message_type: "chat", created_at: "2026-12-02T00:05:00Z" },
  ] };
  const live = { id: state.work.id, revision: 1 };
  const saved: CareerReplyCheckpoint[] = [];
  const inbox = createCareerWorkInbox({ scope: fakeScope(state), work: live, sourceIds: [10], save: async checkpoint => { saved.push(checkpoint); } });
  assert.equal(await inbox.hasPending!(), false);
  const messages: unknown[] = [];
  assert.equal(await inbox.append(messages), false);

  state.work = work(2, { change: "Also prepare the Nova Health application.", source_refs: [10, 12] });
  assert.equal(await inbox.hasPending!(), true);
  assert.equal(await inbox.append(messages), true);
  assert.equal(live.revision, 2);
  const text = String((messages[0] as { content: string }).content);
  assert.match(text, /revision 1 → 2/);
  assert.match(text, /Nova Health/);
  assert.match(text, /노바헬스에도 지원할게/);
  assert.doesNotMatch(text, /모로랩스에 지원할게/);
  assert.deepEqual(inbox.messageIds(), [10, 12]);
  // Read once: the next step has nothing new.
  assert.equal(await inbox.hasPending!(), false);
  assert.equal(await inbox.append(messages), false);
  await inbox.save({ replyId: "invocation:x" } as CareerReplyCheckpoint);
  assert.equal(saved[0].workRevision, 2);
});

test("a cancelled or finished work is not new input; its run ends by the cancellation check instead", async () => {
  const state = { work: { ...work(3), status: "cancelled" }, messages: [] };
  const inbox = createCareerWorkInbox({ scope: fakeScope(state), work: { id: state.work.id, revision: 1 }, sourceIds: [10], save: async () => {} });
  assert.equal(await inbox.hasPending!(), false);
  assert.equal(await inbox.append([]), false);
});
