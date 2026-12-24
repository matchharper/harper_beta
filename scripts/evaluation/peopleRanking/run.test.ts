/** The benchmark's own arithmetic, and that it runs end to end without a network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluate, report, score, type Cases } from "./run";

const cases = JSON.parse(readFileSync(new URL("../../../docs/evaluation/people-ranking/cases-v1.json", import.meta.url), "utf8")) as Cases;

test("a request's score: where the ideal person is, and whether someone who said no came up", () => {
  const order = ["x1", "no", "ideal", "x2", "ok", "x3"].map((id, index) => ({ id, closeness: 1 - index / 10 }));
  const result = score(order, { ideal: ["ideal"], acceptable: ["ok"], avoid: ["no"] });
  assert.equal(result.idealInTop, 1);
  assert.equal(result.idealRank, 3);
  assert.equal(result.reciprocalRank, 1 / 3);
  assert.equal(result.avoidInTop, 1);
  assert.deepEqual(result.avoidRanks, [2]);
  assert.ok(result.ndcg > 0 && result.ndcg < 1);
  const perfect = score([{ id: "ideal", closeness: 1 }, { id: "ok", closeness: 0.9 }], { ideal: ["ideal"], acceptable: ["ok"], avoid: [] });
  assert.equal(perfect.ndcg, 1);
  assert.equal(score([{ id: "x", closeness: 1 }], { ideal: ["gone"], acceptable: [], avoid: [] }).reciprocalRank, 0);
});

test("the cases name only people who exist, and nobody is both right and to be avoided", () => {
  const ids = new Set(cases.people.map(person => person.id));
  assert.equal(ids.size, cases.people.length);
  for (const request of cases.requests) {
    for (const id of [...request.ideal, ...request.acceptable, ...request.avoid]) assert.ok(ids.has(id), `${request.id}: ${id}`);
    assert.ok(request.ideal.length >= 1, request.id);
    assert.equal(request.avoid.filter(id => request.ideal.includes(id) || request.acceptable.includes(id)).length, 0, request.id);
  }
});

test("it runs every ranking on every request without a network", async () => {
  const results = await evaluate(cases, { fake: true });
  assert.deepEqual(Object.keys(results), ["current", "profile_only", "two_sided", "bilingual", "both_texts"]);
  for (const { perRequest, summary } of Object.values(results)) {
    assert.equal(perRequest.length, cases.requests.length);
    assert.ok(summary.reciprocalRank >= 0 && summary.reciprocalRank <= 1);
  }
  assert.match(report(cases, results, "fake"), /\| current \| \d\.\d\d \|/);
});
