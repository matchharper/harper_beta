import assert from "node:assert/strict";
import test from "node:test";
import { formatCompanyOpenRoles } from "./openRoles";

test("open postings read as one line each with the role ID Harper applies or reads with", () => {
  assert.equal(formatCompanyOpenRoles(undefined), "Open postings: none indexed.");
  assert.equal(formatCompanyOpenRoles({ total: 0, roles: [] }), "Open postings: none indexed.");
  const role = { roleId: "r-1", title: "Backend Engineer", location: "Seoul", workMode: "hybrid", seniority: "Mid-Senior level", postedAt: "2026-12-01", kinds: [] };
  assert.equal(formatCompanyOpenRoles({ total: 1, roles: [role] }),
    "Open postings (1):\n- role r-1 · Backend Engineer · Seoul · hybrid · Mid-Senior level · posted 2026-12-01");
  // More open than shown: the list says which ones it kept.
  assert.equal(formatCompanyOpenRoles({ total: 40, roles: [{ ...role, location: null, workMode: null, seniority: null, kinds: ["internship"] }] }),
    "Open postings (40, the 1 closest to what they are after):\n- role r-1 · Backend Engineer · internship · posted 2026-12-01");
});
