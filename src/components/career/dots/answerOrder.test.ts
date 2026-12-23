import assert from "node:assert/strict";
import test from "node:test";
import { inAnswerOrder } from "./answerOrder";

const item = (id: string, recommendedAt: string, recommendationRank: number | null, internal = false) => ({ id, recommendedAt, recommendationRank, internal });
const order = (items: ReturnType<typeof item>[]) => inAnswerOrder(items, (one) => one.internal).map((one) => one.id);

test("what one run published stands by Harper's rank, whichever was saved first", () => {
  assert.deepEqual(order([
    item("fifth", "2026-12-22T07:29:05.900Z", 5),
    item("first", "2026-12-22T07:29:05.300Z", 1),
    item("second", "2026-12-22T07:29:05.700Z", 2),
  ]), ["first", "second", "fifth"]);
});

test("a newer one stands above an older one of a better rank, and Harper connections above both", () => {
  assert.deepEqual(order([
    item("old", "2026-12-20T00:00:00Z", 1),
    item("new", "2026-12-22T00:00:00Z", 4),
    item("connection", "2026-12-01T00:00:00Z", null, true),
  ]), ["connection", "new", "old"]);
});

test("one without a rank stands after the ranked ones it came with", () => {
  assert.deepEqual(order([
    item("unranked", "2026-12-22T00:00:09Z", null),
    item("ranked", "2026-12-22T00:00:01Z", 3),
  ]), ["ranked", "unranked"]);
});
