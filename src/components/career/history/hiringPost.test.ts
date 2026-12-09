import assert from "node:assert/strict";
import test from "node:test";
import { getCompanyJoinRequestText, getExternalOpportunityApplyLabel } from "./hiringPost";

const t = ((_key: string, fallback: string, options?: { values?: Record<string, string> }) =>
  fallback.replace(/\{(\w+)\}/g, (_, name: string) => options?.values?.[name] ?? "")) as any;
const base = { hiringPost: null, isInternal: false, sourceType: "external" as const };

test("a company recommended on its own reads 연락하기 only when someone there can be written to", () => {
  assert.equal(getExternalOpportunityApplyLabel({ ...base, targetKind: "company", companyContactReady: true }, t), "연락하기");
  assert.equal(getExternalOpportunityApplyLabel({ ...base, targetKind: "company", companyContactReady: false }, t), "지원하기");
  assert.equal(getExternalOpportunityApplyLabel({ ...base, targetKind: "company" }, t), "지원하기");
  assert.equal(getExternalOpportunityApplyLabel({ ...base, targetKind: "role" }, t), "지원하기");
  // Either button asks Harper for the way in.
  assert.equal(getCompanyJoinRequestText("Lumen", t), "Lumen에 합류할 방법 찾아줘");
});
