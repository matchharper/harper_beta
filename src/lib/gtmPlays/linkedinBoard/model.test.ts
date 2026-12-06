import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBoard, fillSkippedDays, INITIAL_BOARD_STATE, legacyReadAt, linePath, prepareBoard, shareBefore,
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
  // The click rate leaves the filled day out of its base: 6 ÷ (40 + 60 + 50), not 6 ÷ 250.
  assert.equal(view.sum.clickRate, "4.0%");
  assert.equal(view.groups[0].blocks[0].rows[0].clickRate, "4.0%");
  assert.equal(view.detail!.sinceRate, "4.0%");
  assert.match(view.sum.gapTitle, /11\/3 조회는 누적 조회 차이로 채움/);
  assert.match(view.detail!.li.tips[2], /조회 100 \(누적 조회 차이로 채움\) · 지원 클릭한 횟수 모름/);
});

test("syncs that kept the report's own count of their day fill a skipped day exactly, at any hour", () => {
  const li = { "2026-11-02": [50, 1], "2026-11-03": null, "2026-11-04": [70, 2] } as BoardProject["li"];
  // 20:47 KST syncs (11:47 UTC). After S1, 11/2 had 50 − 30 more views; before S2, 11/4 had 40.
  const obs: BoardProject["obs"] = [
    ["2026-11-02T11:47:00.000Z", "2026-11-01", 1000, 30],
    ["2026-11-04T11:47:00.000Z", "2026-11-01", 1200, 40],
  ];
  assert.deepEqual(fillSkippedDays({ li, obs }), { "2026-11-03": 200 - 20 - 40 });
  // S1 on the skipped day itself, while the report still showed it: the views before S1 are its count then.
  const onGap: BoardProject["obs"] = [["2026-11-03T11:47:00.000Z", "2026-11-01", 1000, 30], ["2026-11-04T11:47:00.000Z", "2026-11-01", 1200, 40]];
  assert.deepEqual(fillSkippedDays({ li, obs: onGap }), { "2026-11-03": 200 - 40 + 30 });
  // On a repost day the project report also counts the earlier job: no fill from that day.
  const reposted: BoardProject["obs"] = [["2026-11-02T11:47:00.000Z", "2026-11-02", 1000, 30], ["2026-11-04T11:47:00.000Z", "2026-11-02", 1200, 40]];
  assert.deepEqual(fillSkippedDays({ li, obs: reposted, periods: [["2026-10-01", "2026-11-02"], ["2026-11-02", null]] }), {});
  // Older syncs without that count are filled only early in the UTC day, where the share model was measured.
  const late: BoardProject["obs"] = [["2026-11-02T11:47:00.000Z", "2026-11-01", 1000], ["2026-11-04T11:47:00.000Z", "2026-11-01", 1200]];
  assert.deepEqual(fillSkippedDays({ li, obs: late }), {});
});

test("a day stored as 0/0 by a few-project read is read as skipped and filled", () => {
  const p = (id: string, extra: Partial<BoardProject> = {}) => project({
    id, project: `P${id}`, slug: `p-${id}`, readAt: "2026-11-05T01:00:00.000Z",
    li: { "2026-11-02": [50, 1], "2026-11-03": [0, 0], "2026-11-04": [70, 2] }, ...extra,
  });
  const doc: BoardDocument = {
    updatedAt: "2026-11-05T01:00:00.000Z",
    slots: null,
    projects: [
      p("1", { obs: [["2026-11-02T11:47:00.000Z", "2026-11-01", 1000, 30], ["2026-11-04T11:47:00.000Z", "2026-11-01", 1200, 40]] }),
      p("2"), p("3"), p("4", { li: { "2026-11-02": [5, 0], "2026-11-03": null, "2026-11-04": [6, 0] } }), p("5"),
    ],
    harper: null,
    advice: null,
  };
  const ctx = prepareBoard(doc, new Date("2026-11-05T02:00:00.000Z"));
  assert.equal(ctx.projects[0].li["2026-11-03"], null);
  assert.deepEqual(ctx.projects[0].filled, { "2026-11-03": 140 });
  assert.equal(ctx.projects[1].li["2026-11-03"], null);
  assert.deepEqual(ctx.gapDays, ["2026-11-03"]);
  const view = buildBoard(ctx, INITIAL_BOARD_STATE, doc);
  // 4 projects × 120 + 11 + the filled 140; the other three days could not be filled.
  assert.equal(view.sum.views, `${(4 * 120 + 11 + 140).toLocaleString("ko-KR")}*`);
});

test("맡김 % counts only people past 3 days, on both sides, and a person on two pages once", () => {
  const doc = (multiS: NonNullable<BoardDocument["harper"]>["multiS"]): BoardDocument => ({
    updatedAt: "2026-11-10T00:00:00.000Z",
    slots: null,
    projects: [project({}), project({ id: "2", project: "A - PM", slug: "a-pm" })],
    harper: {
      asOf: "2026-11-10T00:00:00.000Z", slugs: ["a-swe", "a-pm"],
      // a-swe: 3 sign-ups, 2 delegated, of them 1 under 3 days who already delegated. a-pm: that same person and one more.
      pages: { "a-swe": { "2026-11-09": [5, 3, 2, 1, 1] }, "a-pm": { "2026-11-09": [5, 2, 1, 1, 1] } },
      multiA: [],
      multiS,
    },
    advice: null,
  });
  const recent = doc([[[0, "2026-11-09", 1, 1], [1, "2026-11-09", 1, 1]]]);
  const view = buildBoard(prepareBoard(recent), INITIAL_BOARD_STATE, recent);
  // Page a-swe: (2 − 1) ÷ (3 − 1). The count stays everyone who delegated.
  assert.deepEqual(view.groups[0].blocks.find((b) => b.key === "a-swe")!.deleg, { v: "2", r: "50%" });
  // Group: the shared person comes off sign-ups, delegated, under-3-days and under-3-days-delegated once each:
  // (3 − 1 delegated) − (2 − 1 recent delegated) ÷ ((5 − 1) − (2 − 1)) = 1 ÷ 3.
  assert.deepEqual(view.groups[0].deleg, { v: "2", r: "33%" });
  assert.equal(view.sum.delegRate, "33%");
  // A count before 12/5 does not say who is recent: a sign-up day after the day 3 days before the count is.
  const legacy = doc([[[0, "2026-11-09", 1], [1, "2026-11-09", 1]]]);
  assert.deepEqual(buildBoard(prepareBoard(legacy), INITIAL_BOARD_STATE, legacy).groups[0].deleg, { v: "2", r: "33%" });
});

test("a board nobody updated keeps its numbers, says what they are as of, and counts deadlines from today", () => {
  const doc: BoardDocument = {
    updatedAt: "2026-12-05T05:01:58.000Z",
    listAt: "2026-12-04T01:40:00.000Z",
    missed: { at: "2026-12-05T05:01:58.000Z", list: [{ id: "2", name: "B", reason: "리포트가 열리지 않았어요" }] },
    slots: null,
    projects: [
      project({ readAt: "2026-12-05T05:01:58.000Z", posted: "2026-12-01", periods: [["2026-12-01", null]], expires: "2026-12-30",
        li: { "2026-12-04": [40, 4], "2026-12-05": [3, 0] } }),
      project({ id: "2", project: "B", slug: "b", readAt: "2026-12-04T01:40:00.000Z", posted: "2026-12-01", periods: [["2026-12-01", null]],
        expires: "2026-12-05", li: { "2026-12-01": [10, 1], "2026-12-02": [20, 2], "2026-12-03": [30, 3], "2026-12-04": [1, 0] } }),
    ],
    harper: null,
    advice: null,
  };
  // Sunday, two days after the last update.
  const ctx = prepareBoard(doc, new Date("2026-12-07T03:00:00.000Z"));
  const view = buildBoard(ctx, { ...INITIAL_BOARD_STATE, sel: "2" }, doc);
  assert.equal(view.freshness.age, "2일 전");
  assert.equal(view.freshness.behind?.text, "공고 1개는 12/4 10:40 기준 숫자예요 (그 뒤 업데이트에서 못 읽음)");
  assert.match(view.freshness.behind!.title, /B: 12\/4 10:40 기준 · 리포트가 열리지 않았어요/);
  assert.equal(view.freshness.list, "새 게시·닫힌 공고·칸 수·마감일은 12/4 10:40에 읽은 공고 목록 기준이에요. 그 뒤에 닫힌 공고는 아직 열림으로 보일 수 있어요");
  const rows = view.groups[0].blocks.flatMap((b) => b.rows);
  assert.deepEqual(rows.map((r) => [r.id, r.asOf, r.due.dDay]), [["1", "", "D-23"], ["2", "12/4 10:40 기준", "지남"]]);
  // 12/4 was still being counted when B was last read: it is out of the daily average and marked in the chart.
  assert.equal(view.detail!.sinceAvg, "20");
  assert.match(view.detail!.li.tips[3], /^12\/4 \(집계 중\)/);
  assert.match(view.detail!.li.tips[4], /아직 못 읽음 \(12\/4 10:40에 마지막으로 읽음\)/);
  assert.match(view.detail!.asOf, /12\/4 10:40 기준/);
});

test("rows saved before 12/5 take their read time from the sync that wrote them", () => {
  const obs: BoardProject["obs"] = [["2026-12-04T01:40:00.000Z", "2026-11-30", 395]];
  // Written 30 minutes after the 12/4 list read: that read.
  assert.equal(legacyReadAt({ obs }, "2026-12-04T02:10:54.784Z", "2026-12-05T05:01:58.575Z"), "2026-12-04T01:40:00.000Z");
  // Written a few minutes after the board's last sync began: that sync.
  assert.equal(legacyReadAt({ obs }, "2026-12-05T05:05:40.366Z", "2026-12-05T05:01:58.575Z"), "2026-12-05T05:01:58.575Z");
  assert.equal(legacyReadAt({ obs: [] }, "2026-12-01T00:00:00.000Z", null), "2026-12-01T00:00:00.000Z");
  assert.equal(legacyReadAt({ obs: [] }, undefined, null), null);
});

test("the last finished days LinkedIn may still lower are said so, and older days are not", () => {
  const doc: BoardDocument = {
    updatedAt: "2026-11-10T03:00:00.000Z",
    slots: null,
    projects: [project({
      li: { "2026-11-05": [10, 1], "2026-11-06": [10, 1], "2026-11-07": [10, 1], "2026-11-08": [10, 1], "2026-11-09": [10, 1], "2026-11-10": [2, 0] },
      readAt: "2026-11-10T03:00:00.000Z",
    })],
    harper: null,
    advice: null,
  };
  const view = buildBoard(prepareBoard(doc, new Date("2026-11-10T04:00:00.000Z")), { ...INITIAL_BOARD_STATE, period: 7, sel: "1" }, doc);
  const tips = view.detail!.li.tips;
  const tip = (day: string) => tips.find((t) => t.startsWith(day))!;
  assert.ok(!tip("11/6 ").includes("줄여 고칠 수 있음"));
  for (const day of ["11/7 ", "11/8 ", "11/9 "]) assert.ok(tip(day).includes("링크드인이 며칠 안에 줄여 고칠 수 있음"), day);
  // The day being counted says so on its own.
  assert.ok(tip("11/10 (집계 중)").startsWith("11/10 (집계 중)"));
  assert.ok(!tip("11/10 (집계 중)").includes("줄여 고칠"));
});
