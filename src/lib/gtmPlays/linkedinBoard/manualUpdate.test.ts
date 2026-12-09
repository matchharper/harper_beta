import assert from "node:assert/strict";
import test from "node:test";
import {
  listFromExtension, missesFromExtension, needsPost, planManualSync, postsFromExtension, projectsToRead, readsFromExtension,
  SYNC_CHUNK, type ListRead, type ReportRead,
} from "./manualUpdate";
import { closeProject, foldRead, mergeProject } from "./sync";
import type { BoardDocument, BoardProject } from "./types";

const facts = { roleId: "r", company: "A", shownAs: "A", anonymous: false, ab: false };
const project = (id: string, posted: string, extra: Partial<BoardProject> = {}): BoardProject => ({
  ...mergeProject(null, {
    id, project: `P${id}`, title: `SWE at A${id}`, body: "Build agents.", slug: `a-${id}`, posted,
    days: { [posted]: [10, 1] },
  }, `${posted}T03:00:00.000Z`, facts),
  ...extra,
});
const doc = (projects: BoardProject[]): BoardDocument => ({ updatedAt: null, slots: null, projects, harper: null, advice: null });
const AT = "2026-12-04T05:00:00.000Z";

test("only open projects are read, newest posting first", () => {
  const board = doc([project("1", "2026-11-01"), project("2", "2026-11-20"), project("3", "2026-11-10", { status: "closed" })]);
  assert.deepEqual(projectsToRead(board), [
    { id: "2", name: "P2", posted: "2026-11-20", title: "SWE at A2" },
    { id: "1", name: "P1", posted: "2026-11-01", title: "SWE at A1" },
  ]);
});

test("a read of the same posting sends its report and periods, and the server records no edit", () => {
  const stored = project("1", "2026-11-01");
  const plan = planManualSync(doc([stored]), [{
    id: "1", days: { "2026-11-01": [10, 1], "2026-11-02": [7, 0] }, periods: [["2026-11-01", null]],
  }], [], AT);
  assert.equal(plan.updated, 1);
  assert.equal(plan.calls.length, 1);
  const [input] = plan.calls[0].projects;
  assert.equal(plan.calls[0].complete, false);
  assert.deepEqual(input.periods, [["2026-11-01", null]]);
  const merged = mergeProject(stored, input, AT, null);
  assert.deepEqual(merged.events, []);
  assert.deepEqual(merged.li["2026-11-02"], [7, 0]);
  assert.equal(merged.title, stored.title);
  assert.equal(merged.slug, stored.slug);
});

test("a newer posting is left for a full read; a report with every job closed closes its project on that day", () => {
  const board = doc([project("1", "2026-11-01"), project("2", "2026-11-01")]);
  const plan = planManualSync(board, [
    { id: "1", days: { "2026-11-20": [4, 0] }, periods: [["2026-11-01", "2026-11-19"], ["2026-11-19", null]] },
    { id: "2", days: { "2026-11-18": [6, 1], "2026-11-20": [0, 0] }, periods: [["2026-11-01", "2026-11-18"]] },
  ], [], AT);
  assert.deepEqual(plan.reposted, ["P1"]);
  assert.deepEqual(plan.looksClosed, []);
  assert.deepEqual(plan.closing, ["P2"]);
  assert.deepEqual(plan.calls[plan.calls.length - 1].closedReads?.map((r) => r.id), ["2"]);
  const fold = foldRead(board.projects, plan.calls[0].projects, plan.calls[0], () => null);
  const p2 = fold.board.find((p) => p.id === "2")!;
  assert.deepEqual([p2.status, p2.closedOn, p2.li["2026-11-18"], p2.readAt], ["closed", "2026-11-18", [6, 1], AT]);
  const [input] = plan.calls[0].projects;
  assert.equal(input.periods, undefined);
  assert.equal(input.posted, "2026-11-01");
  const merged = mergeProject(board.projects[0], input, AT, null);
  assert.deepEqual(merged.periods, [["2026-11-01", null]]);
  assert.deepEqual(merged.events, []);
});

test("empty reads and misses are reported by name; calls are chunked with one observedAt", () => {
  const projects = Array.from({ length: SYNC_CHUNK + 2 }, (_, i) => project(String(i + 1), "2026-11-01"));
  const reads: ReportRead[] = projects.map((p) => ({ id: p.id, days: { "2026-11-02": [1, 0] }, periods: [["2026-11-01", null]] }));
  reads[0] = { id: "1", days: {}, periods: [["2026-11-01", null]] };
  const plan = planManualSync(doc(projects), reads, [{ id: "999", reason: "열리지 않았어요" }], AT);
  assert.equal(plan.updated, SYNC_CHUNK + 1);
  assert.deepEqual(plan.calls.map((call) => call.projects.length), [SYNC_CHUNK, 1]);
  assert.ok(plan.calls.every((call) => call.observedAt === AT));
  assert.deepEqual(plan.missed, [{ name: "999", reason: "열리지 않았어요" }, { name: "P1", reason: "리포트에서 숫자를 읽지 못했어요" }]);
});

test("what the extension sends is kept only where it is well formed", () => {
  const reads = readsFromExtension([
    { id: "1", days: { "2026-11-02": [3, 1], "2026-11-03": null, "2026-11-04": [-1, 0], "Nov 5": [1, 1], "2026-11-06": [1.5, 0] },
      periods: [["2026-11-01", null], ["11/1/2026", null], ["2026-10-01", "2026-10-20"]] },
    { id: 7, days: {} },
    "x",
  ]);
  assert.deepEqual(reads, [{ id: "1", days: { "2026-11-02": [3, 1], "2026-11-03": null }, periods: [["2026-11-01", null], ["2026-10-01", "2026-10-20"]] }]);
  assert.deepEqual(readsFromExtension(null), []);
  assert.deepEqual(missesFromExtension([{ id: "2", reason: "리포트가 열리지 않았어요" }, { id: "3" }, { reason: "x" }]),
    [{ id: "2", reason: "리포트가 열리지 않았어요" }, { id: "3", reason: "읽지 못했어요" }]);
});

const row = (id: string, posted: string, extra: Partial<ListRead["rows"][number]> = {}): ListRead["rows"][number] => ({
  id, project: `P${id}`, title: `SWE at A${id}`, posted, expDays: 20, listViews: 300, ...extra,
});
const read = (id: string, posted: string): ReportRead => ({ id, days: { "2026-12-03": [40, 4], "2026-12-04": [5, 0] }, periods: [[posted, null]] });

test("with the whole Jobs list, the button is a full sync: list numbers, posts where needed, and closing", () => {
  const board = doc([project("1", "2026-11-01"), project("2", "2026-11-20"), project("3", "2026-11-10"), project("4", "2026-11-12")]);
  const list: ListRead = {
    rows: [
      row("1", "2026-11-01", { title: "SWE at A1 (list wording)" }),
      row("2", "2026-12-01"), // posted again
      row("4", "2026-11-12"),
      row("9", "2026-12-02", { project: "P9 new" }), // new
    ],
    slots: { used: 4, total: 31 },
    total: 4,
  };
  const plan = planManualSync(board, [read("1", "2026-11-01"), read("2", "2026-12-01"), read("9", "2026-12-02")],
    [{ id: "4", reason: "리포트가 열리지 않았어요" }], AT, list,
    [{ id: "2", title: "SWE at A2, Seoul", body: "New text.", slug: "a-2" }, { id: "9", title: null, body: "Hello", slug: "p-9?utm_source=li" }]);
  assert.equal(plan.full, true);
  assert.deepEqual(plan.added, ["P9 new"]);
  assert.deepEqual(plan.closing, ["P3"]);
  assert.equal(plan.calls.length, 1);
  const [call] = plan.calls;
  assert.equal(call.complete, true);
  assert.deepEqual(call.openIds, ["1", "2", "4", "9"]);
  assert.deepEqual(call.slots, { used: 4, total: 31 });
  const byId = new Map(call.projects.map((p) => [p.id, p]));
  // Same posting, post not read: the stored title goes back, so no edit is recorded from the list's wording.
  assert.equal(byId.get("1")!.title, "SWE at A1");
  assert.equal(byId.get("1")!.expires, "2026-12-24");
  assert.equal(byId.get("1")!.listViews, 300);
  // A new posting with its post read: the post's title, text and Harper page.
  assert.deepEqual([byId.get("2")!.title, byId.get("2")!.body, byId.get("2")!.slug, byId.get("2")!.posted], ["SWE at A2, Seoul", "New text.", "a-2", "2026-12-01"]);
  // A report that was not read: the list numbers still go, the report is reported missing with the reason.
  assert.equal(byId.get("4")!.days, undefined);
  assert.deepEqual(call.missed, [{ id: "4", name: "P4", reason: "리포트가 열리지 않았어요 (목록 숫자만 업데이트)" }]);
  assert.deepEqual(plan.missed, [{ name: "P4", reason: "리포트가 열리지 않았어요" }]);
  assert.equal(plan.updated, 3);
  // The new project merges with its posted day, its post's Harper page (cleaned) and the list's title.
  const merged = mergeProject(null, byId.get("9")!, AT, null);
  assert.deepEqual([merged.title, merged.slug, merged.readAt], ["SWE at A9", "p-9", AT]);
});

test("a list that is not whole, or would close too many, closes nothing and the report-only plan runs", () => {
  const board = doc(Array.from({ length: 8 }, (_, i) => project(String(i + 1), "2026-11-01")));
  const reads = board.projects.map((p) => read(p.id, "2026-11-01"));
  const partial = planManualSync(board, reads, [], AT, { rows: [row("1", "2026-11-01")], slots: null, total: 8 });
  assert.equal(partial.full, false);
  assert.match(partial.listNote!, /1\/8/);
  assert.ok(partial.calls.every((call) => !call.complete));
  assert.equal(partial.updated, 8);
  const tooFew = planManualSync(board, reads, [], AT, { rows: [row("1", "2026-11-01"), row("2", "2026-11-01")], slots: null, total: 2 });
  assert.equal(tooFew.full, false);
  assert.match(tooFew.listNote!, /6개라 닫지 않았어요/);
  // A row without a posted day cannot be sent: the list is not used.
  assert.equal(planManualSync(board, reads, [], AT, { rows: board.projects.map((p) => row(p.id, "2026-11-01", p.id === "3" ? { posted: null } : {})), slots: null, total: 8 }).full, false);
});

test("a post is read for a new project, a new posting or a changed title; the extension's list and posts are checked", () => {
  assert.equal(needsPost(undefined, { posted: "2026-12-01", title: "A" }), true);
  assert.equal(needsPost({ posted: "2026-11-01", title: "A" }, { posted: "2026-12-01", title: "A" }), true);
  assert.equal(needsPost({ posted: "2026-11-01", title: "A" }, { posted: "2026-11-01", title: "B" }), true);
  assert.equal(needsPost({ posted: "2026-11-01", title: "A" }, { posted: "2026-11-01", title: "A" }), false);
  assert.deepEqual(listFromExtension({ rows: [{ id: "12", project: " P ", title: "T", posted: "2026-12-01", expDays: 5, listViews: 9 },
    { id: "x" }, { id: "13", posted: "12/1/2026", expDays: -1 }], slots: { used: 1, total: "2" }, total: 3 }), {
    rows: [{ id: "12", project: "P", title: "T", posted: "2026-12-01", expDays: 5, listViews: 9 },
      { id: "13", project: "", title: "", posted: null, expDays: null, listViews: null }],
    slots: null,
    total: 3,
  });
  assert.equal(listFromExtension(undefined), null);
  assert.deepEqual(postsFromExtension([{ id: "1", title: " ", body: "B", slug: null }, { title: "x" }]), [{ id: "1", title: null, body: "B", slug: null }]);
});

test("a full read closes a project that left the list on the day its report says, and checks earlier list-only closes", () => {
  const unchecked = closeProject(project("5", "2026-11-05"), "2026-12-03T00:00:00.000Z");
  const board = doc([project("1", "2026-11-01"), project("3", "2026-11-10"), unchecked]);
  const list: ListRead = { rows: [row("1", "2026-11-01")], slots: { used: 1, total: 31 }, total: 1 };
  const plan = planManualSync(board, [
    read("1", "2026-11-01"),
    { id: "3", days: { "2026-12-01": [9, 1], "2026-12-02": [0, 0] }, periods: [["2026-11-10", "2026-12-01"]] },
    { id: "5", days: { "2026-11-29": [2, 0] }, periods: [["2026-11-05", "2026-11-29"]] },
  ], [], AT, list);
  assert.equal(plan.full, true);
  assert.deepEqual(plan.closing, ["P3"]);
  const [call] = plan.calls;
  assert.deepEqual(call.projects.map((p) => p.id), ["1"]);
  assert.deepEqual(call.closedReads?.map((r) => r.id), ["3", "5"]);
  const fold = foldRead(board.projects, call.projects, call, () => null);
  const byId = new Map(fold.board.map((p) => [p.id, p]));
  assert.deepEqual([byId.get("3")!.status, byId.get("3")!.closedOn, byId.get("3")!.closeChecked], ["closed", "2026-12-01", true]);
  assert.deepEqual([byId.get("5")!.closedOn, byId.get("5")!.closeChecked], ["2026-11-29", true]);
  assert.deepEqual(fold.closed, ["P3"]);
  // Without its report, a project that left the list closes on the read's day and is checked on the next press.
  const unread = planManualSync(board, [read("1", "2026-11-01")], [], AT, list);
  const fold2 = foldRead(board.projects, unread.calls[0].projects, unread.calls[0], () => null);
  const p3 = fold2.board.find((p) => p.id === "3")!;
  assert.deepEqual([p3.closedOn, p3.closeChecked], ["2026-12-04", undefined]);
});

test("the extension reads open projects, recent list-only closes, and closes whose last days may still change", () => {
  const now = new Date("2026-12-06T03:00:00.000Z");
  const board = doc([
    project("1", "2026-11-01"),
    closeProject(project("2", "2026-11-02"), "2026-12-05T00:00:00.000Z"),
    closeProject(project("3", "2026-11-03"), "2026-11-10T00:00:00.000Z"), // closed too long ago to check
    // Closed on its report's day 12/4: LinkedIn may still lower 12/1–12/4, so it is read until 12/8.
    { ...project("4", "2026-11-04"), status: "closed", closedOn: "2026-12-04", closeChecked: true },
    { ...project("5", "2026-11-05"), status: "closed", closedOn: "2026-12-01", closeChecked: true }, // settled
    { ...project("6", "2026-11-06"), status: "closed", closedOn: "2026-12-06" }, // closed before this fix, on the read's day
  ]);
  assert.deepEqual(projectsToRead(board, now).map((p) => p.id), ["6", "4", "2", "1"]);
});

test("a settling close's report updates its last days and keeps it closed on the same day", () => {
  const closed: BoardProject = {
    ...project("4", "2026-11-04"), status: "closed", closedOn: "2026-12-04", closeChecked: true,
    periods: [["2026-11-04", "2026-12-04"]], li: { "2026-12-03": [40, 4], "2026-12-04": [20, 2] },
  };
  const list: ListRead = { rows: [{ id: "1", project: "P1", title: "SWE at A1", posted: "2026-11-01", expDays: 20, listViews: 10 }], slots: null, total: 1 };
  const board = doc([project("1", "2026-11-01"), closed]);
  const read: ReportRead = { id: "4", days: { "2026-12-03": [31, 3], "2026-12-04": [18, 2] }, periods: [["2026-11-04", "2026-12-04"]] };
  const plan = planManualSync(board, [read, { id: "1", days: { "2026-12-05": [5, 0] }, periods: [["2026-11-01", null]] }], [], "2026-12-06T03:00:00.000Z", list);
  assert.deepEqual(plan.closing, []);
  const fold = foldRead(board.projects, plan.calls.flatMap((call) => call.projects), plan.calls[plan.calls.length - 1], () => facts);
  const after = fold.board.find((p) => p.id === "4")!;
  assert.deepEqual([after.status, after.closedOn, after.closeChecked], ["closed", "2026-12-04", true]);
  assert.deepEqual(after.li["2026-12-03"], [31, 3]);
  assert.deepEqual(fold.closed, []);
});

test("too many reports with every job closed at once close nothing", () => {
  const board = doc(Array.from({ length: 8 }, (_, i) => project(String(i + 1), "2026-11-01")));
  const reads: ReportRead[] = board.projects.map((p) => ({ id: p.id, days: { "2026-11-02": [1, 0] }, periods: [["2026-11-01", "2026-11-02"]] }));
  const plan = planManualSync(board, reads, [], AT);
  assert.equal(plan.looksClosed.length, 8);
  assert.deepEqual(plan.closing, []);
  assert.deepEqual(plan.calls, []);
});

test("a post the extension could not read keeps its stored text and is named, while its numbers update", () => {
  const stored = project("1", "2026-11-01");
  const list: ListRead = { rows: [{ id: "1", project: "P1", title: "SWE at A1", posted: "2026-11-01", expDays: 20, listViews: 30 }], slots: null, total: 1 };
  const plan = planManualSync(
    doc([stored]), [{ id: "1", days: { "2026-11-02": [7, 0] }, periods: [["2026-11-01", null]] }], [], AT, list, [],
    missesFromExtension([{ id: "1", reason: "공고 본문을 읽지 못했어요" }]),
  );
  assert.deepEqual(plan.postMissed, [{ name: "P1", reason: "공고 본문을 읽지 못했어요" }]);
  const [input] = plan.calls[0].projects;
  assert.equal(input.body, undefined);
  assert.equal(input.title, stored.title);
  const merged = mergeProject(stored, input, AT, null);
  assert.equal(merged.content["2026-11-01"].body, "Build agents.");
  assert.deepEqual(merged.events, []);
  assert.deepEqual(merged.li["2026-11-02"], [7, 0]);
});
