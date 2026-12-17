import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type { CareerHistoryOpportunity } from "../../types";
import type { getOpportunityFacts as Facts } from "./opportunityCardText";

// The panel it shares formatters with pulls in CSS modules.
const require = createRequire(import.meta.url);
require.extensions[".css"] = (module) => {
  module.exports = {};
};
const { getOpportunityFacts } = require("./opportunityCardText") as { getOpportunityFacts: typeof Facts };

const t = ((_key: string, ko: string) => ko) as Parameters<typeof Facts>[2];
const item = (workMode: string | null, employmentTypes: string[]) =>
  ({ location: null, workMode, employmentTypes, companyEmployeeCountRange: null }) as unknown as CareerHistoryOpportunity;

test("a line in a list says only what differs from 대면근무 and 풀타임; the page still names them", () => {
  assert.deepEqual(getOpportunityFacts(item("onsite", ["full_time"]), "ko", t, undefined, { inList: true }), []);
  assert.deepEqual(getOpportunityFacts(item("hybrid", ["full-time", "contract"]), "ko", t, undefined, { inList: true }), [
    "대면 + 원격",
    "계약직",
  ]);
  assert.deepEqual(getOpportunityFacts(item("onsite", ["full_time"]), "ko", t), ["대면근무", "풀타임"]);
});
