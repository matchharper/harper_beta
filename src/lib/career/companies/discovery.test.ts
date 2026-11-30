import assert from "node:assert/strict";
import test from "node:test";
import { directionHint, formatCompanyFacts, isCompanyLeaderTitle } from "./discovery";
import { formatSchoolMix, schoolMixOf } from "./standing";

const signals = {
  companyId: "w1", name: "Orbit", website: null, linkedinUrl: null, checkedAt: "2026-11-19T00:00:00Z", total: 1,
  items: [{ date: "2026-11-03", content: "Building an applied AI team in Seoul.", url: "https://www.linkedin.com/posts/orbit-1" }],
};

test("a company's facts carry its hiring signals with their dates next to its open roles", () => {
  assert.equal(formatCompanyFacts({
    hiring: { openRoles: 0 }, signals,
    profile: { size: { start: 11, end: 50 }, founded: 2021, location: "Seoul" },
  }), "no open role indexed · hiring signals as of 2026-11-19: 2026-11-03 Building an applied AI team in Seoul. (linkedin.com)" +
    " · 11–50 employees, founded 2021, Seoul");
  assert.equal(formatCompanyFacts({ signals: { ...signals, total: 0, items: [] } }), "no public hiring signal found as of 2026-11-19");
  // A company never checked shows no signal line at all.
  assert.equal(formatCompanyFacts({ hiring: { openRoles: 2, relatedTitles: ["Backend Engineer"] } }), "open roles 2 (closest: Backend Engineer)");
});

test("only titles that name a founder, CEO or CTO of the company count as its leaders", () => {
  for (const title of ["CEO", "Chief Executive Officer", "Co-Founder & Ceo(US)", "Founder and CTO @ Orbit", "대표이사", "공동대표",
    "CEO (대표이사)", "Co-CEO", "창업자 / 대표", "CTO & VP of Engineering", "Co-founder, US", "cofounder + ceo", "Founding CEO",
    "Joint CEO", "Co_founder, Head of APAC", "Chief Scientist and Co-founder at Orbit", "CEO / Co-Founder / Data Scientist"])
    assert.equal(isCompanyLeaderTitle(title), true, title);
  for (const title of ["CEO Staff", "Head of CEO's Office", "Executive Assistant to CEO", "CEO EA", "Founder's Office", "CEO Agenda",
    "Software Engineer, CTO division", "영업대표", "부대표", "일본법인 대표", "AX CIC 대표", "CEO, North America", "CEO of NAVER France",
    "CEO - Korea", "Game Studio CEO", "CEO and MD, SAP Korea", "AI CEO", "Founding Engineer", "Software Engineer, CTO",
    "Head of Orbit Play (대표)", "Founder's Associate / Operations Associate", "Deputy CEO", undefined])
    assert.equal(isCompanyLeaderTitle(title), false, String(title));
});

test("gaps, self-employment, unnamed startups and training programs are not shown as employers", () => {
  const line = formatCompanyFacts({
    team: { asOf: "2026-04-08", staff: 30, joined12m: 9, left12m: 2, cameFrom: [
      { company: "Career Break", n: 4 }, { company: "Stealth Startup", n: 3 }, { company: "삼성 청년 SW 아카데미(SSAFY)", n: 3 },
    ] },
    leaders: [{ title: "CEO", before: "Self-employed" }, { title: "CEO Staff", before: "Toss" }, { title: "CTO", before: "KAIST" }],
  });
  assert.equal(line, "team in Harper's partial LinkedIn records as of 2026-04-08: 30 current, 9 joined and 2 left in the 12 months before · "
    + "founders, CEO or CTO on record: CEO; CTO (previously KAIST)");
  // With a National Pension record and no employer worth naming, the profile copy adds no team line.
  assert.equal(formatCompanyFacts({ team: { staff: 30, cameFrom: [{ company: "Freelance", n: 2 }] } }, { pensionOnRecord: true }), "");
});

test("a company's school mix is shown as shares, only when enough members make them mean something", () => {
  const stats = [{ statTitle: "School", values: [{ title: "KAIST", count: 13 }, { title: "Yonsei University", count: 26 }] }];
  assert.equal(formatSchoolMix(schoolMixOf(stats, 260, "2026-10-02T00:00:00Z")),
    "Most common schools of its LinkedIn members (share of all 260, self-reported, as of 2026-10-02; background only, not a measure of the team): Yonsei University 10%, KAIST 5%");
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
