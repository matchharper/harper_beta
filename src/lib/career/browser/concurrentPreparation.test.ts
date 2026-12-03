import assert from "node:assert/strict";
import test from "node:test";
import { careerToolCallGroups } from "./concurrentPreparation";

const prepare = (input: Record<string, unknown> = {}) => ({ name: "use_browser", input: { action: "run", task: "Read the form", ...input } });

test("preparation runs for different applications in different browsers run together; other browser calls wait for them", () => {
  // Two preparations for different roles (mode omitted means prepare).
  assert.deepEqual(careerToolCallGroups([prepare({ role_refs: ["a"] }), prepare({ mode: "prepare", role_refs: ["b"], url: "https://jobs.example.test/b" })]), [[0, 1]]);
  // The same browser twice runs one after the other.
  assert.deepEqual(careerToolCallGroups([prepare({ session_id: "s1", role_refs: ["a"] }), prepare({ session_id: "s1", role_refs: ["b"] })]), [[0], [1]]);
  // The same role twice runs one after the other.
  assert.deepEqual(careerToolCallGroups([prepare({ role_refs: ["a", "b"] }), prepare({ role_refs: ["b"] })]), [[0], [1]]);
  // An identical call is the same receipt, never run twice at once.
  assert.deepEqual(careerToolCallGroups([prepare({ url: "https://jobs.example.test/a" }), prepare({ url: "https://jobs.example.test/a" })]), [[0], [1]]);
  // Submission, saved login and documents stay one at a time.
  for (const unsafe of [{ mode: "execute" }, { save_login: true }, { documents: [] }])
    assert.deepEqual(careerToolCallGroups([prepare({ role_refs: ["a"] }), prepare({ role_refs: ["b"], ...unsafe })]), [[0], [1]], JSON.stringify(unsafe));
  // Another tool between them doesn't split them, and a non-run browser action is not a preparation: it waits for them.
  assert.deepEqual(careerToolCallGroups([prepare({ role_refs: ["a"] }), { name: "read_document", input: {} }, prepare({ role_refs: ["b"] }),
    prepare({ role_refs: ["c"] }), { name: "use_browser", input: { action: "read", session_id: "s1" } }]), [[0, 1, 2, 3], [4]]);
  // Malformed inputs never join a group.
  assert.deepEqual(careerToolCallGroups([prepare({ role_refs: "a" }), prepare({ session_id: 7 }), { name: "use_browser", input: null }]), [[0], [1], [2]]);
});

test("calls of one response run together unless they touch the same thing", () => {
  const call = (name: string, input: Record<string, unknown> = {}) => ({ name, input });
  // The 2026-11-30 reply: three reads in one step, then a read and a company check.
  assert.deepEqual(careerToolCallGroups([call("read"), call("get_role_context"), call("read")]), [[0, 1, 2]]);
  assert.deepEqual(careerToolCallGroups([call("get_role_context"), call("read_companies")]), [[0, 1]]);
  // The 2026-12-01 finish: the reply, the publish and the GOAL.md edit run at the same time.
  assert.deepEqual(careerToolCallGroups([call("reply", { text: "…" }), call("upsert_opportunities"), call("edit", { path: "goals/a/GOAL.md" })]), [[0, 1, 2]]);
  // A search runs with the reads written beside it.
  assert.deepEqual(careerToolCallGroups([call("search_opportunities"), call("read", { path: "goals/a/GOAL.md" }), call("read", { path: "goals/a/candidates.md" })]), [[0, 1, 2]]);
  // One file: writes run in order, whatever revision they name, and a read keeps its place around them.
  assert.deepEqual(careerToolCallGroups([call("read", { path: "goals/a/GOAL.md" }), call("web_search"), call("edit", { path: "goals/a/GOAL.md" }),
    call("read", { path: "./goals/a/GOAL.md" }), call("open_url"), call("write", { path: "USER.md@r3" }), call("edit", { path: "USER.md" })]),
  [[0, 1, 4, 5], [2, 6], [3]]);
  // The same records: two publishes, or saving a posting and publishing, run in order.
  assert.deepEqual(careerToolCallGroups([call("upsert_opportunities"), call("upsert_opportunities")]), [[0], [1]]);
  assert.deepEqual(careerToolCallGroups([call("save_job_posting"), call("upsert_company"), call("upsert_opportunities")]), [[0, 1], [2]]);
  // A read never waits for a browser preparation, and a read that can start a goal waits for nothing a read does.
  assert.deepEqual(careerToolCallGroups([call("read"), { name: "browser", input: { action: "run", task: "a", roles: ["r1"] } }, call("read")]),
    [[0, 1, 2]]);
  assert.deepEqual(careerToolCallGroups([call("read"), call("read_matching"), call("read_matching")]), [[0, 1], [2]]);
});
