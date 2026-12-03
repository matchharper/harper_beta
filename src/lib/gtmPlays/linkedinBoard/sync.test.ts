import assert from "node:assert/strict";
import test from "node:test";
import { closeProject, markSkippedReportDays, mergeProject, nameFromTitle, pageGroup } from "./sync";

const facts = { roleId: "r", company: "A", shownAs: "A", anonymous: false, ab: false };
const first = mergeProject(null, {
  id: "1", project: "A - SWE", title: "SWE at A", body: "Build agents.", slug: "a-swe", posted: "2026-11-01",
  expires: "2026-12-01", listViews: 100, days: { "2026-11-01": [100, 5] },
}, "2026-11-01T12:00:00.000Z", facts);

test("the first read keeps the posting's text and its cumulative views", () => {
  assert.deepEqual(first.periods, [["2026-11-01", null]]);
  assert.deepEqual(first.content["2026-11-01"], { title: "SWE at A", body: "Build agents.", slug: "a-swe" });
  assert.deepEqual(first.obs, [["2026-11-01T12:00:00.000Z", "2026-11-01", 100]]);
  assert.deepEqual(first.events, []);
});

test("a new posting is a repost, an edit or another job, by what it shows", () => {
  const read = (title: string, body: string, slug: string) => mergeProject(first, {
    id: "1", project: "A - SWE", title, body, slug, posted: "2026-11-10", listViews: 3,
  }, "2026-11-10T12:00:00.000Z", facts);
  const same = read("SWE at A", "Build  agents.", "a-swe");
  assert.deepEqual(same.events, [{ d: "2026-11-10", kind: "repost", note: "내용 같음" }]);
  assert.deepEqual(same.periods, [["2026-11-01", "2026-11-10"], ["2026-11-10", null]]);
  assert.equal(read("Senior SWE at A", "Build agents.", "a-swe").events[0].kind, "edit");
  assert.equal(read("SWE at A", "Build agents and evals.", "a-swe").events[0].note, "본문 바뀜");
  assert.equal(read("PM at A", "Own the roadmap.", "a-pm").events[0].kind, "role");
});

test("an edit while the posting is open is dated the day it was seen", () => {
  const edited = mergeProject(first, {
    id: "1", project: "A - SWE", title: "SWE, Seoul at A", body: "Build agents.", posted: "2026-11-01",
  }, "2026-11-05T01:00:00.000Z", facts);
  assert.deepEqual(edited.events, [{ d: "2026-11-05", kind: "edit", note: "게시 중 편집 · 직함: SWE at A → SWE, Seoul at A" }]);
  assert.equal(edited.content["2026-11-05"].title, "SWE, Seoul at A");
  assert.equal(edited.content["2026-11-01"].title, "SWE at A");
});

test("a skipped day never hides a value read before; a complete read closes what it no longer lists", () => {
  const again = mergeProject(first, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", days: { "2026-11-01": null } },
    "2026-11-02T00:00:00.000Z", facts);
  assert.deepEqual(again.li["2026-11-01"], [100, 5]);
  const closed = closeProject(again, "2026-11-20T03:00:00.000Z");
  assert.equal(closed.status, "closed");
  assert.equal(closed.closedOn, "2026-11-20");
  assert.deepEqual(closed.periods, [["2026-11-01", "2026-11-20"]]);
});

test("a page with a role is real when LinkedIn shows the company's own name", () => {
  assert.equal(pageGroup({ roleId: null, shownAs: "Startups", company: null, anonymous: null }), "bundle");
  assert.equal(pageGroup({ roleId: "r", shownAs: "Acme", company: "Acme AI", anonymous: false }), "real");
  assert.equal(pageGroup({ roleId: "r", shownAs: "Fast-Growing AI Company", company: "Acme", anonymous: false }), "masked");
  // The role is set anonymous but the posting shows the company's own name.
  assert.equal(pageGroup({ roleId: "r", shownAs: "Acme", company: "Acme", anonymous: true }), "real");
});

test("a finished day that reads 0 in every project is a day the report skipped", () => {
  const read = (id: string, views: number) => ({
    id, project: id, title: id, posted: "2026-11-01",
    days: { "2026-11-02": [views, 1], "2026-11-03": [0, 0], "2026-11-04": [0, 0] } as Record<string, [number, number]>,
  });
  const out = markSkippedReportDays([read("1", 5), read("2", 0), read("3", 7), read("4", 2), read("5", 9)], "2026-11-04");
  assert.equal(out[0].days?.["2026-11-03"], null);
  assert.deepEqual(out[1].days?.["2026-11-02"], [0, 1]);
  // Today is still being counted.
  assert.deepEqual(out[0].days?.["2026-11-04"], [0, 0]);
  assert.deepEqual(markSkippedReportDays([read("1", 5)], "2026-11-04")[0].days?.["2026-11-03"], [0, 0]);
});

test("the name a posting shows comes from its LinkedIn title", () => {
  assert.equal(nameFromTitle("Site CTO, Thailand (7+ yrs): Build the Team at a $5B Enterprise AI Company"), "$5B Enterprise AI Company");
  assert.equal(nameFromTitle("Software Engineer, AI Agents at Acme (Seed-Backed), San Francisco"), "Acme");
  assert.equal(nameFromTitle("Product Designer, Seoul (4+ yrs) at acme — the agent that does things"), "acme");
  assert.equal(nameFromTitle("Frontend Engineer, Seoul"), null);
  const masked = mergeProject(null, { id: "9", project: "B", title: "PM, Seoul at a $5B AI Company", posted: "2026-11-01" },
    "2026-11-01T00:00:00.000Z", { roleId: "r", company: "Acme", shownAs: "Acme", anonymous: false, ab: false });
  assert.equal(masked.group, "masked");
  assert.equal(masked.shownAs, "$5B AI Company");
});
