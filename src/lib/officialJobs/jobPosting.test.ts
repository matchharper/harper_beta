import assert from "node:assert/strict";
import test from "node:test";
import {
  decideOfficialJobPosting,
  resolveOfficialJobPostingLocation,
} from "./jobPosting";

test("location texts on live postings resolve to one country, and a city Google can read when there is one", () => {
  const cases: Array<[string, { country: string; locality: string | null } | null]> = [
    ["🇰🇷 Seoul, South Korea", { country: "KR", locality: "Seoul" }],
    ["🇰🇷 South Korea", { country: "KR", locality: null }],
    ["서울", { country: "KR", locality: "Seoul" }],
    ["서울 (Seoul, South Korea)", { country: "KR", locality: "Seoul" }],
    ["서울, 대한민국", { country: "KR", locality: "Seoul" }],
    ["🇰🇷 도산대로 부근", { country: "KR", locality: "Seoul" }],
    ["🇰🇷 서울 역삼로 172", { country: "KR", locality: "Seoul" }],
    ["🇺🇸 San Francisco", { country: "US", locality: "San Francisco" }],
    ["San Francisco, CA", { country: "US", locality: "San Francisco" }],
    ["San Francisco, United States", { country: "US", locality: "San Francisco" }],
    ["🇺🇸 New York", { country: "US", locality: "New York" }],
    ["🇸🇬 Singapore, Singapore", { country: "SG", locality: "Singapore" }],
    ["🇹🇭 Bangkok, Thailand", { country: "TH", locality: "Bangkok" }],
    ["Bangkok, Thailand", { country: "TH", locality: "Bangkok" }],
    ["🇮🇩 Jakarta, Indonesia", { country: "ID", locality: "Jakarta" }],
    ["🇭🇰 Hong Kong", { country: "HK", locality: "Hong Kong" }],
    ["🇯🇵 Tokyo, Japan", { country: "JP", locality: "Tokyo" }],
    ["🇦🇺 Sydney, Australia", { country: "AU", locality: "Sydney" }],
    ["🇨🇦 Toronto, Ontario, Canada", { country: "CA", locality: "Toronto" }],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(resolveOfficialJobPostingLocation(text), expected, text);
  }
});

test("remote, multi-country and unknown locations are not marked up", () => {
  for (const text of [
    "Remote",
    "🇰🇷 APAC / Korea",
    "🇯🇵 APAC (Japan, Korea, SEA, ANZ)",
    "Seoul or Tokyo",
    "🇰🇷🇯🇵 Seoul",
    "Mars Colony",
    "",
  ]) {
    assert.equal(resolveOfficialJobPostingLocation(text), null, text);
  }
});

const job = {
  companyWebsiteUrl: "https://www.blockit.com",
  id: "job-1",
  location: "🇺🇸 San Francisco",
  roleId: "role-1",
};
const role = { isAnonymous: false, open: true, representativeJobId: "job-1", status: "active" };

test("only an open, active Role in one country gets JobPosting markup", () => {
  assert.deepEqual(decideOfficialJobPosting({ job, role }), {
    confidential: false,
    location: { country: "US", locality: "San Francisco" },
  });
  // Bundle postings (no Role), paused or closed Roles, and remote postings keep their page without JobPosting.
  assert.equal(decideOfficialJobPosting({ job: { ...job, roleId: null }, role: null }), null);
  assert.equal(decideOfficialJobPosting({ job, role: null }), null);
  assert.equal(decideOfficialJobPosting({ job, role: { ...role, status: "paused" } }), null);
  assert.equal(decideOfficialJobPosting({ job, role: { ...role, open: false } }), null);
  assert.equal(decideOfficialJobPosting({ job: { ...job, location: "Remote" }, role }), null);
});

test("a Role with several public postings is marked up only on its representative posting", () => {
  assert.ok(decideOfficialJobPosting({ job, role }));
  assert.equal(decideOfficialJobPosting({ job: { ...job, id: "job-2" }, role }), null);
  // The representative could not be read: no markup rather than duplicates.
  assert.equal(decideOfficialJobPosting({ job, role: { ...role, representativeJobId: null } }), null);
});

test("the employer is confidential for an anonymous Role or a posting without the company's website", () => {
  assert.equal(decideOfficialJobPosting({ job, role: { ...role, isAnonymous: true } })?.confidential, true);
  assert.equal(decideOfficialJobPosting({ job: { ...job, companyWebsiteUrl: null }, role })?.confidential, true);
  assert.equal(decideOfficialJobPosting({ job: { ...job, companyWebsiteUrl: "  " }, role })?.confidential, true);
  assert.equal(decideOfficialJobPosting({ job, role })?.confidential, false);
});
