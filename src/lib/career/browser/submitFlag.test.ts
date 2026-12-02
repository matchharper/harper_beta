import assert from "node:assert/strict";
import test from "node:test";
import { browserRunSubmits, withBrowserMode } from "./submitFlag";
import { careerToolCallGroups } from "./concurrentPreparation";

test("submit is the model's only switch; the executor still gets its two modes and earlier calls with mode replay the same", () => {
  assert.deepEqual(withBrowserMode({ action: "run", submit: true }), { action: "run", mode: "execute" });
  assert.deepEqual(withBrowserMode({ action: "run", submit: false }), { action: "run", mode: "prepare" });
  assert.deepEqual(withBrowserMode({ action: "run", mode: "execute" }), { action: "run", mode: "execute" });
  assert.equal(browserRunSubmits({ submit: true }), true);
  assert.equal(browserRunSubmits({ mode: "execute" }), true);
  assert.equal(browserRunSubmits({ action: "run" }), false);
});

test("a submitting run never joins a group of runs started together", () => {
  const groups = careerToolCallGroups([
    { name: "use_browser", input: { action: "run", role_refs: ["a"], task: "look" } },
    { name: "use_browser", input: { action: "run", role_refs: ["b"], task: "submit", submit: true } },
  ]);
  assert.deepEqual(groups, [[0], [1]]);
});
