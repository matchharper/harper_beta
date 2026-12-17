import assert from "node:assert/strict";
import test from "node:test";
import { matchesOpportunitySearch, opportunitySearchTokens } from "./opportunitySearchText";

test("splits a query into lower-cased words, Korean and Latin runs apart", () => {
  assert.deepEqual(opportunitySearchTokens("퓨리오사AI"), ["퓨리오사", "ai"]);
  assert.deepEqual(opportunitySearchTokens("  토스   백엔드 "), ["토스", "백엔드"]);
  assert.deepEqual(opportunitySearchTokens("Toss, Backend (Seoul)"), ["toss", "backend", "seoul"]);
  assert.deepEqual(opportunitySearchTokens("ＴＯＳＳ"), ["toss"]);
  assert.deepEqual(opportunitySearchTokens("toss toss"), ["toss"]);
});

test("a query of spaces or punctuation has no words", () => {
  assert.deepEqual(opportunitySearchTokens("   "), []);
  assert.deepEqual(opportunitySearchTokens("( · )"), []);
});

test("every word must appear in one of the values", () => {
  const furiosa = ["Site Reliability Engineer", "FuriosaAI", "FuriosaAI\n퓨리오사", "Seoul"];
  assert.equal(matchesOpportunitySearch(opportunitySearchTokens("퓨리오사"), furiosa), true);
  assert.equal(matchesOpportunitySearch(opportunitySearchTokens("퓨리오사AI"), furiosa), true);
  assert.equal(matchesOpportunitySearch(opportunitySearchTokens("퓨리오사 reliability"), furiosa), true);
  assert.equal(matchesOpportunitySearch(opportunitySearchTokens("퓨리오사 backend"), furiosa), false);
  assert.equal(matchesOpportunitySearch([], furiosa), true);
  assert.equal(matchesOpportunitySearch(["toss"], [null, undefined, "Toss Bank"]), true);
});
