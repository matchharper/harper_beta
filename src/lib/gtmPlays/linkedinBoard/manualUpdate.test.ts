import assert from "node:assert/strict";
import test from "node:test";
import { missesFromExtension, planManualSync, projectsToRead, readsFromExtension, SYNC_CHUNK } from "./manualUpdate";
import { mergeProject } from "./sync";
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
  assert.deepEqual(projectsToRead(board), [{ id: "2", name: "P2" }, { id: "1", name: "P1" }]);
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

test("a newer posting or no open job is left for the scheduled sync", () => {
  const board = doc([project("1", "2026-11-01"), project("2", "2026-11-01")]);
  const plan = planManualSync(board, [
    { id: "1", days: { "2026-11-20": [4, 0] }, periods: [["2026-11-01", "2026-11-19"], ["2026-11-19", null]] },
    { id: "2", days: { "2026-11-20": [0, 0] }, periods: [["2026-11-01", "2026-11-18"]] },
  ], [], AT);
  assert.deepEqual(plan.reposted, ["P1"]);
  assert.deepEqual(plan.looksClosed, ["P2"]);
  const [input] = plan.calls[0].projects;
  assert.equal(input.periods, undefined);
  assert.equal(input.posted, "2026-11-01");
  const merged = mergeProject(board.projects[0], input, AT, null);
  assert.deepEqual(merged.periods, [["2026-11-01", null]]);
  assert.deepEqual(merged.events, []);
});

test("empty reads and misses are reported by name; calls are chunked with one observedAt", () => {
  const projects = Array.from({ length: SYNC_CHUNK + 2 }, (_, i) => project(String(i + 1), "2026-11-01"));
  const reads = projects.map((p) => ({ id: p.id, days: { "2026-11-02": [1, 0] as [number, number] }, periods: [["2026-11-01", null]] as Array<[string, string | null]> }));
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
