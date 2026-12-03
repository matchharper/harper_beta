import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBoard, fillSkippedDays, INITIAL_BOARD_STATE, linePath, prepareBoard, shareBefore,
} from "./model";
import type { BoardDocument, BoardProject } from "./types";

const project = (over: Partial<BoardProject>): BoardProject => ({
  id: "1", project: "A - SWE - Seoul", status: "open", closedOn: null, slug: "a-swe", group: "real", company: "A",
  shownAs: "A", ab: false, title: "SWE at A", posted: "2026-11-01", expires: "2026-12-31", listViews: 0,
  periods: [["2026-11-01", null]], li: {}, obs: [], events: [], content: {}, liFrom: null, ...over,
});

test("a skipped day between two syncs of the same job is the only unknown", () => {
  // Syncs at 01:20 UTC: 5.6% of the day has passed, so f = 0.026.
  const f = shareBefore("2026-11-03T01:20:00.000Z");
  assert.ok(Math.abs(f - 0.0261) < 0.001);
  const li = { "2026-11-03": null, "2026-11-04": [40, 2], "2026-11-05": [60, 3], "2026-11-06": [50, 1] } as BoardProject["li"];
  // S(11/3) → S(11/6) grew by (1−f)·X + 40 + 60 + f·50 with X = 100.
  const grown = (1 - f) * 100 + 40 + 60 + f * 50;
  const obs: BoardProject["obs"] = [
    ["2026-11-03T01:20:00.000Z", "2026-11-01", 1000],
    ["2026-11-06T01:20:00.000Z", "2026-11-01", Math.round(1000 + grown)],
  ];
  assert.deepEqual(fillSkippedDays({ li, obs }), { "2026-11-03": 100 });
});

test("a repost or a second unknown day leaves the skipped day unfilled", () => {
  const li = { "2026-11-03": null, "2026-11-04": null, "2026-11-05": [60, 3] } as BoardProject["li"];
  const obs: BoardProject["obs"] = [
    ["2026-11-03T01:20:00.000Z", "2026-11-01", 1000],
    ["2026-11-05T01:20:00.000Z", "2026-11-01", 1200],
  ];
  assert.deepEqual(fillSkippedDays({ li, obs }), {});
  const reposted: BoardProject["obs"] = [
    ["2026-11-03T01:20:00.000Z", "2026-11-01", 1000],
    ["2026-11-04T01:20:00.000Z", "2026-11-04", 10],
  ];
  assert.deepEqual(fillSkippedDays({ li: { "2026-11-03": null, "2026-11-04": [10, 0] }, obs: reposted }), {});
});

test("a skipped day breaks the line; a filled one does not", () => {
  assert.equal(linePath([1, null, 1], 3, 3, 1), "M0.5 1.0h0.6M2.5 1.0h0.6");
  assert.equal(linePath([1, 1, 1], 3, 3, 1), "M0.5 1.0L1.5 1.0L2.5 1.0");
});

test("closed projects move to their own group and stay in the totals", () => {
  const doc: BoardDocument = {
    updatedAt: "2026-11-10T00:00:00.000Z",
    slots: { used: 1, total: 2 },
    projects: [
      project({ li: { "2026-11-08": [10, 1], "2026-11-09": [20, 2] } }),
      project({ id: "2", project: "B - PM", slug: "b-pm", status: "closed", closedOn: "2026-11-09", li: { "2026-11-08": [5, 0] } }),
    ],
    harper: {
      asOf: "2026-11-10T00:00:00.000Z", slugs: ["a-swe", "b-pm"],
      pages: { "a-swe": { "2026-11-09": [4, 2, 1, 0, 0] }, "b-pm": { "2026-11-08": [3, 1, 0, 0, 0] } },
      multiA: [[[0, "2026-11-09"], [1, "2026-11-09"]]],
      multiS: [],
    },
    advice: null,
  };
  const view = buildBoard(prepareBoard(doc), INITIAL_BOARD_STATE, doc);
  assert.deepEqual(view.groups.map((g) => g.key), ["real", "closed"]);
  assert.equal(view.sum.views, "35");
  assert.equal(view.sum.open, 1);
  // A browser that arrived on both pages counts once in the total.
  assert.equal(view.sum.arrivals, "6");
  assert.equal(view.groups[1].blocks[0].rows[0].due.dDay, "닫힘");
});

test("a filled day counts its views, marks the number, and its clicks stay unknown", () => {
  const doc: BoardDocument = {
    updatedAt: "2026-11-07T00:00:00.000Z",
    slots: null,
    projects: [project({
      li: { "2026-11-03": null, "2026-11-04": [40, 2], "2026-11-05": [60, 3], "2026-11-06": [50, 1] },
      obs: [["2026-11-03T00:00:00.000Z", "2026-11-01", 1000], ["2026-11-06T00:00:00.000Z", "2026-11-01", 1200]],
    })],
    harper: null,
    advice: null,
  };
  const view = buildBoard(prepareBoard(doc), { ...INITIAL_BOARD_STATE, sel: "1" }, doc);
  // At 00:00 UTC nothing of the day has passed: 1200 − 1000 − 40 − 60 = 100.
  assert.equal(view.sum.views, "250*");
  assert.equal(view.sum.clicks, "6");
  assert.match(view.sum.gapTitle, /11\/3 조회는 누적 조회 차이로 채움/);
  assert.match(view.detail!.li.tips[2], /조회 100 \(누적 조회 차이로 채움\) · 지원 클릭한 횟수 모름/);
});
