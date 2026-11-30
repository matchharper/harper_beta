import assert from "node:assert/strict";
import test from "node:test";
import { searchWorkOf } from "./focus";
import { createSearchWorkTally } from "./workContext";

const search = (fresh: [number, number], evaluationCount: number) => ({
  evaluationCount, ledger: { freshPostings: fresh[0], freshCompanies: fresh[1] },
});

test("a resumed reply counts the search work its earlier attempt already did", () => {
  // The first attempt: one search and one web search, kept per call in the reply's checkpoint.
  const saved = [
    searchWorkOf("search_opportunities", search([19, 181], 899), { named: ["Liner"] }),
    searchWorkOf("web_search", { ok: true }, { query: "Seoul AI agent startups" }),
  ];
  const resumed = createSearchWorkTally();
  for (const delta of saved) if (delta) resumed.apply(delta);
  // The resumed attempt searches once more.
  resumed.add("search_opportunities", search([0, 0], 5), {});
  const text = resumed.block()[0]?.text ?? "";
  assert.match(text, /2 indexed opportunity searches compared 200 options this matching had not seen before \(19 postings · 181 companies\)/);
  assert.match(text, /employers checked by name: Liner/);
  assert.match(text, /1 web search \("Seoul AI agent startups"\)/);
});

test("calls that did no search work leave nothing to keep", () => {
  assert.equal(searchWorkOf("search_opportunities", search([1, 1], 3), { action: "read" }), undefined);
  assert.equal(searchWorkOf("web_search", { ok: false }, { query: "x" }), undefined);
  assert.equal(searchWorkOf("upsert_opportunities", {}, {}), undefined);
  assert.deepEqual(searchWorkOf("search_opportunities", { evaluationCount: 4 }, {}), { evaluated: 4, unpooled: true });
});
