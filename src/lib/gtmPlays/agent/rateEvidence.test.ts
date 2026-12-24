import assert from "node:assert/strict";
import test from "node:test";
import { surelyOver, surelyUnder } from "./rateEvidence";

/** The fewest hits that count as over the limit. */
const fewest = (sent: number, limit: number) => {
  let hits = 0;
  while (!surelyOver(hits, sent, limit)) hits += 1;
  return hits;
};

test("over 2%: the fewer the mails, the further past it", () => {
  assert.deepEqual([100, 111, 120, 300, 1_000].map((sent) => fewest(sent, 0.02)), [5, 5, 5, 10, 28]);
  assert.equal(surelyOver(0, 0, 0.02), false, "no mails: nothing to say");
});

test("under a limit: none of a few mails is not enough, none of many is", () => {
  assert.equal(surelyUnder(0, 10, 0.1), false);
  assert.equal(surelyUnder(0, 40, 0.1), true);
  assert.equal(surelyUnder(4, 40, 0.1), false, "exactly the limit");
  assert.equal(surelyUnder(0, 0, 0.1), false);
});
