import assert from "node:assert/strict";
import test from "node:test";
import { activeFilterCount, countryOptions, filterOpportunities, NO_FILTERS } from "./opportunityFilters";

const now = new Date("2026-12-16T12:00:00Z");
const rows = [
  { id: "a", countryCode: "KR", postedAt: "2026-12-15T00:00:00Z" },
  { id: "b", countryCode: "US", postedAt: "2026-12-10T00:00:00Z" },
  { id: "c", countryCode: "kr", postedAt: "2026-11-01T00:00:00Z" },
  { id: "d", countryCode: null, postedAt: null },
];
const ids = (list: readonly { id: string }[]) => list.map((row) => row.id);

test("countries and a posting window narrow the list together", () => {
  assert.deepEqual(ids(filterOpportunities(rows, NO_FILTERS, now)), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(filterOpportunities(rows, { countries: new Set(["KR"]), postedWithinDays: null }, now)), ["a", "c"]);
  assert.deepEqual(ids(filterOpportunities(rows, { countries: new Set(), postedWithinDays: 7 }, now)), ["a", "b"]);
  assert.deepEqual(ids(filterOpportunities(rows, { countries: new Set(["KR", ""]), postedWithinDays: 3 }, now)), ["a"]);
  assert.equal(activeFilterCount({ countries: new Set(["US"]), postedWithinDays: 14 }), 2);
});

test("the country list counts postings, most first, with one entry for postings without a country", () => {
  assert.deepEqual(countryOptions(rows), [{ code: "KR", count: 2 }, { code: "", count: 1 }, { code: "US", count: 1 }]);
});
