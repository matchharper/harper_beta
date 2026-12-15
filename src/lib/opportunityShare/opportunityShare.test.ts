import assert from "node:assert/strict";
import test from "node:test";
import { decideCompanyShare, decideRoleShare, isShareRoleClosed } from "./eligibility";
import { isOpportunityShareToken, opportunityShareCareerHref } from "./shared";
import { createOpportunityShareToken, opportunityShareId, readOpportunityShareToken } from "./token.server";

const env = { OPPORTUNITY_SHARE_TOKEN_SECRET: "test-secret" };
const roleId = "0b6f3d0e-6f0a-4c43-9d55-1d7f6a3c2b10";
const sharerId = "7d2c9a41-25e8-4b8f-a0c3-6e1f9b8d4a27";

test("a token reads back as the share it was made for, and hides the sharer", () => {
  const issuedAt = new Date("2026-12-14T06:00:00Z");
  const token = createOpportunityShareToken({ kind: "role", targetId: roleId, sharerId, issuedAt }, env);
  assert.equal(isOpportunityShareToken(token), true);
  assert.equal(token.includes("."), false);
  assert.equal(Buffer.from(token, "base64url").toString("hex").includes(sharerId.replace(/-/g, "")), false);
  assert.deepEqual(readOpportunityShareToken(token, env), { kind: "role", targetId: roleId, sharerId, issuedAt });
  const company = createOpportunityShareToken({ kind: "company", targetId: roleId, sharerId }, env);
  assert.equal(readOpportunityShareToken(company, env)?.kind, "company");
  assert.notEqual(company, createOpportunityShareToken({ kind: "company", targetId: roleId, sharerId }, env));
});

test("a changed, foreign or malformed token reads as nothing", () => {
  const token = createOpportunityShareToken({ kind: "role", targetId: roleId, sharerId }, env);
  const flipped = `${token.slice(0, 40)}${token[40] === "A" ? "B" : "A"}${token.slice(41)}`;
  assert.equal(readOpportunityShareToken(flipped, env), null);
  assert.equal(readOpportunityShareToken(token, { OPPORTUNITY_SHARE_TOKEN_SECRET: "another" }), null);
  assert.equal(readOpportunityShareToken("short", env), null);
  assert.equal(readOpportunityShareToken(null, env), null);
  assert.throws(() => createOpportunityShareToken({ kind: "role", targetId: "not-a-uuid", sharerId }, env));
  assert.equal(opportunityShareId(token).length, 16);
});

test("only public postings and companies are shareable", () => {
  const external = { source_type: "external", name: "Backend Engineer", company_workspace: { is_internal: false } };
  assert.deepEqual(decideRoleShare(external), { ok: true });
  assert.deepEqual(decideRoleShare(null), { ok: false, reason: "not_found" });
  assert.deepEqual(decideRoleShare({ ...external, source_type: "internal" }), { ok: false, reason: "internal" });
  assert.deepEqual(decideRoleShare({ ...external, company_workspace: { is_internal: true } }), { ok: false, reason: "internal" });
  assert.deepEqual(decideRoleShare({ ...external, information: { testOnly: true } }), { ok: false, reason: "test_only" });
  assert.deepEqual(decideCompanyShare({ is_internal: false }), { ok: true });
  assert.deepEqual(decideCompanyShare({ is_internal: true }), { ok: false, reason: "internal" });
  assert.deepEqual(decideCompanyShare(null), { ok: false, reason: "not_found" });
});

test("a posting reads as closed once it ended", () => {
  const now = Date.parse("2026-12-14T00:00:00Z");
  assert.equal(isShareRoleClosed({ status: "active", expires_at: "2026-12-31T00:00:00Z" }, now), false);
  assert.equal(isShareRoleClosed({ status: "active", expires_at: "2026-12-01T00:00:00Z" }, now), true);
  assert.equal(isShareRoleClosed({ status: "closed" }, now), true);
  assert.equal(isShareRoleClosed({ is_expired: true }, now), true);
});

test("Career opens a shared posting as a link to one opportunity", () => {
  assert.equal(opportunityShareCareerHref({ kind: "role", id: roleId, companyDbId: 3 }), `/career/history?historyTab=new&id=${roleId}`);
  assert.equal(opportunityShareCareerHref({ kind: "company", id: roleId, companyDbId: 3 }), "/career/history?historyTab=new&company=3");
  assert.equal(opportunityShareCareerHref(null), "/career");
});
