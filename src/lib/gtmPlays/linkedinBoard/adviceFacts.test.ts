import assert from "node:assert/strict";
import test from "node:test";
import { adviceFacts, adviceFromModel, bodyFields, repostEffects } from "./adviceFacts";
import { buildBoard, INITIAL_BOARD_STATE, prepareBoard } from "./model";
import type { BoardDocument, BoardProject, LiReportDay } from "./types";

const project = (over: Partial<BoardProject>): BoardProject => ({
  id: "1", project: "A - SWE - Seoul", status: "open", closedOn: null, slug: "a-swe", group: "real", company: "A",
  shownAs: "A", ab: false, title: "SWE at A", posted: "2026-11-01", expires: "2026-12-31", listViews: 0,
  periods: [["2026-11-01", null]], li: {}, obs: [], events: [], content: {}, liFrom: null, ...over,
});
/** Report days from a start day: one value per day. */
function days(from: string, views: number[]): Record<string, LiReportDay> {
  const out: Record<string, LiReportDay> = {};
  views.forEach((v, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    out[d.toISOString().slice(0, 10)] = [v, Math.round(v / 10)];
  });
  return out;
}

test("posting again is compared only where it replaced an open posting, over finished days", () => {
  // 11/1–11/9 open, posted again on 11/10 (replacing it): 3 days before 10/day, 3 days from it 40/day.
  const replaced = project({
    li: days("2026-11-01", [50, 40, 30, 20, 20, 10, 10, 10, 10, 40, 40, 40, 30]),
    periods: [["2026-11-01", "2026-11-10"], ["2026-11-10", null]], posted: "2026-11-10",
    events: [{ d: "2026-11-10", kind: "repost" }], readAt: "2026-11-13T05:00:00.000Z",
  });
  // Closed 11/5, posted again 11/10 after days with nothing open: not a repost of a fading posting.
  const reopened = project({
    id: "2", li: days("2026-11-01", [50, 40, 30, 20, 20, 0, 0, 0, 0, 90, 80, 70, 60]),
    periods: [["2026-11-01", "2026-11-05"], ["2026-11-10", null]], posted: "2026-11-10", readAt: "2026-11-13T05:00:00.000Z",
  });
  // Posted again 11/12: its third day is 11/14, not finished when read on 11/13.
  const recent = project({
    id: "3", li: days("2026-11-01", [9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 30, 30]),
    periods: [["2026-11-01", "2026-11-12"], ["2026-11-12", null]], posted: "2026-11-12", readAt: "2026-11-13T05:00:00.000Z",
  });
  const doc: BoardDocument = { updatedAt: "2026-11-13T05:00:00.000Z", slots: null, projects: [replaced, reopened, recent], harper: null, advice: null };
  const effects = repostEffects(prepareBoard(doc, new Date("2026-11-13T06:00:00.000Z")));
  // Read on 11/13: LinkedIn may still lower 11/10–11/12, so the comparison is not settled yet.
  assert.deepEqual(effects.done, [{ id: "1", day: "2026-11-10", kind: "repost", before: 10, after: 40, settled: false }]);
  assert.deepEqual(effects.waiting, [{ id: "3", day: "2026-11-12", ready: "2026-11-15" }]);
});

test("the facts carry the screen's own '처음부터' numbers, finished-day averages, the same text and closed projects apart", () => {
  const body = "Intro about Harper.\n\n\n\nJob Title\n\nSoftware Engineer, Agent (Korea)\n\n\n\nLocation\n\nSeoul (On-site)\n\nMore text.";
  const doc: BoardDocument = {
    updatedAt: "2026-11-13T05:00:00.000Z",
    slots: { used: 2, total: 3 },
    projects: [
      project({ li: days("2026-11-01", [100, 80, 60, 50, 40, 30, 20, 20, 20, 20, 20, 20, 7]), readAt: "2026-11-13T05:00:00.000Z",
        content: { "2026-11-01": { title: "SWE at A", body } } }),
      project({ id: "2", project: "A - FDE - Seoul", li: days("2026-11-01", [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 1]),
        readAt: "2026-11-13T05:00:00.000Z", content: { "2026-11-01": { title: "FDE at A", body: `${body}  ` } } }),
      project({ id: "3", project: "B - PM", slug: "b-pm", status: "closed", closedOn: "2026-11-05", closeChecked: true,
        periods: [["2026-11-01", "2026-11-05"]], li: days("2026-11-01", [5, 5, 5, 5, 5]), readAt: "2026-11-13T05:00:00.000Z" }),
    ],
    harper: {
      asOf: "2026-11-13T05:00:00.000Z", slugs: ["a-swe", "b-pm"],
      pages: { "a-swe": { "2026-11-02": [40, 10, 4, 0, 0] }, "b-pm": { "2026-11-02": [3, 1, 0, 0, 0] } },
      multiA: [], multiS: [],
    },
    advice: null,
  };
  const now = new Date("2026-11-13T06:00:00.000Z");
  const facts = adviceFacts(doc, now);
  const view = buildBoard(prepareBoard(doc, now), { ...INITIAL_BOARD_STATE, period: "all" }, doc);
  assert.ok(facts.text.includes(`조회 ${view.sum.views} · 지원 클릭한 횟수 ${view.sum.clicks} · 지원 클릭률 ${view.sum.clickRate}`));
  // 11/13 (UTC) was still being counted at the read: the averages stop at 11/12, and 11/10–11/12 are not settled.
  assert.ok(facts.text.includes("지금 게시 첫 3일 하루 80 → 최근 3일(11/10–11/12, 확정 전) 하루 20 · 그 전 확정된 3일(11/7–11/9) 하루 20"));
  assert.ok(facts.text.includes("Job Title: Software Engineer, Agent (Korea); Location: Seoul (On-site)"));
  assert.ok(facts.text.includes("본문이 글자까지 같은 열린 공고: A - FDE - Seoul [id 2]"));
  // Two open postings share the page: its Harper numbers are said to be shared.
  assert.ok(facts.text.includes("열린 공고 2개가 같이 씀"));
  const closed = facts.text.slice(facts.text.indexOf("# 닫힌 공고"));
  assert.ok(closed.includes("B - PM [id 3] · 닫힘 11/5"));
  assert.ok(!facts.text.slice(0, facts.text.indexOf("# 닫힌 공고")).includes("## B - PM"));
  assert.deepEqual(facts.projectIds.sort(), ["1", "2", "3"]);
  assert.equal(facts.asOf, "2026-11-13T05:00:00.000Z");
});

test("a weekend without updates leaves Monday's numbers as the report's days, not more", () => {
  // Friday's read saw Fri (UTC) partly; nobody updated Sat or Sun; Monday's read brings Fri–Mon from the report.
  const friday = project({ li: { ...days("2026-11-01", [30, 30, 30, 30, 30, 30]), "2026-11-07": [4, 0] }, readAt: "2026-11-07T01:00:00.000Z" });
  const monday = project({
    li: { ...days("2026-11-01", [30, 30, 30, 30, 30, 30, 30, 30, 30]), "2026-11-10": [5, 0] }, readAt: "2026-11-10T01:00:00.000Z",
  });
  const at = (p: BoardProject, updatedAt: string, now: string) => {
    const doc: BoardDocument = { updatedAt, slots: null, projects: [p], harper: null, advice: null };
    return { view: buildBoard(prepareBoard(doc, new Date(now)), { ...INITIAL_BOARD_STATE, period: "all" }, doc), facts: adviceFacts(doc, new Date(now)) };
  };
  // On Sunday the board still says Friday's numbers, as of Friday.
  const sunday = at(friday, "2026-11-07T01:00:00.000Z", "2026-11-09T03:00:00.000Z");
  assert.equal(sunday.view.lastUpdate, "11/7 10:00");
  assert.equal(sunday.view.freshness.age, "2일 전");
  assert.equal(sunday.view.sum.views, "184");
  // Monday: every day the report shows, once each; the day still being counted stays out of the averages.
  const mon = at(monday, "2026-11-10T01:00:00.000Z", "2026-11-10T03:00:00.000Z");
  assert.equal(mon.view.sum.views, String(30 * 9 + 5));
  assert.ok(mon.facts.text.includes("최근 3일(11/7–11/9, 확정 전) 하루 30 · 그 전 확정된 3일(11/4–11/6) 하루 30"));
  assert.ok(mon.facts.text.includes("최근 7일 일별 조회: 11/3 30, 11/4 30, 11/5 30, 11/6 30, 11/7 30(확정 전), 11/8 30(확정 전), 11/9 30(확정 전)"));
});

test("the TL;DR keeps known projects only, one item per heading, and refuses an empty one", () => {
  const advice = adviceFromModel({
    items: [
      { lead: "조회 ↑ · 다시 올리기", body: "근거.", refs: [{ id: "1", note: "하루 80 → 20" }, { id: "999", note: "없는 공고" }, { id: "1", note: "하루 80 → 20" }] },
      { lead: "조회 ↑ · 다시 올리기", body: "같은 제목", refs: [] },
      { lead: " ", body: "제목 없음", refs: [] },
      { lead: "참고 · 잘 되는 공고", body: "", refs: [{ id: "id 2", note: "가입 40%" }] },
    ],
  }, ["1", "2"], "2026-11-13T06:00:00.000Z", "2026-11-13T05:00:00.000Z");
  assert.deepEqual(advice.items, [
    { lead: "조회 ↑ · 다시 올리기", body: "근거.", refs: [["1", "하루 80 → 20"]] },
    { lead: "참고 · 잘 되는 공고", body: "", refs: [["2", "가입 40%"]] },
  ]);
  assert.equal(advice.asOf, "2026-11-13T05:00:00.000Z");
  assert.throws(() => adviceFromModel({ items: [] }, ["1"], "2026-11-13T06:00:00.000Z", null));
});

test("the posting's fields come from its heading paragraphs, or its first words", () => {
  assert.equal(bodyFields("Salary: $200k\n\nLocation\n\nNYC"), "Salary: $200k; Location: NYC");
  assert.equal(bodyFields("Just a paragraph about the job."), '앞부분 "Just a paragraph about the job."');
});
