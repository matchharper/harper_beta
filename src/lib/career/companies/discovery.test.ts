import assert from "node:assert/strict";
import test from "node:test";
import { directionHint, formatCompanyFacts } from "./discovery";
import { formatSchoolMix, schoolMixOf } from "./standing";

test("a company's facts are its open roles and its founding; no hiring signals", () => {
  assert.equal(formatCompanyFacts({
    hiring: { openRoles: 0 },
    profile: { size: { start: 11, end: 50 }, founded: 2021, location: "Seoul" },
  // The size range is the standing line's headcount, not a second one here.
  }), "no open role indexed · founded 2021, Seoul");
  assert.equal(formatCompanyFacts({ hiring: { openRoles: 2, relatedTitles: ["Backend Engineer"] } }), "open roles 2 (closest: Backend Engineer)");
});

test("a company's school mix is shown as shares, only when enough members make them mean something", () => {
  const stats = [{ statTitle: "School", values: [{ title: "KAIST", count: 13 }, { title: "Yonsei University", count: 26 }] }];
  assert.equal(formatSchoolMix(schoolMixOf(stats, 260, "2026-10-02T00:00:00Z")),
    "Most common schools of its people (self-reported, as of 2026-10-02; background only, not a measure of the team): Yonsei University 10%, KAIST 5%");
  assert.equal(schoolMixOf(stats, 29), undefined);
  assert.equal(formatSchoolMix(schoolMixOf([], 260)), "");
});

test("without a search title, open roles are picked by what the person wants: their Brief, else their current title", () => {
  assert.equal(directionHint({ search_brief: [{ label: "Role", content: "AI 제품 백엔드" }, { content: "서울, 연봉 1억 이상" }] }),
    "AI 제품 백엔드\n서울, 연봉 1억 이상");
  assert.equal(directionHint({ search_brief: "Product engineer at a fintech" }), "Product engineer at a fintech");
  assert.equal(directionHint({ search_brief: [], profile: { headline: "Engineer", experiences: [
    { role: "Backend Engineer", end_date: "2024-01-01" }, { role: "Staff Engineer", end_date: null },
  ] } }), "Staff Engineer");
  assert.equal(directionHint({ profile: { headline: "Payments engineer", experiences: [] } }), "Payments engineer");
  assert.equal(directionHint(undefined), undefined);
});
