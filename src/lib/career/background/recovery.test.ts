import assert from "node:assert/strict";
import Module from "node:module";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

test("recovery advances independent runs and waits for all receipts before returning a failure", async (t) => {
  const modules = Module as any;
  const original = modules._load;
  let finish: (id: string) => Promise<void>;
  t.mock.method(modules, "_load", function (this: unknown, name: string, parent: any, ...args: any[]) {
    if (parent?.filename?.endsWith("/career/background/server.ts")) {
      if (name === "../schedules/server")
        return { finishCareerSourceEvents: ({ run }: any) => finish(run.id) };
      if (name === "../executionEnvironment") return original.call(this, name, parent, ...args);
      // Other imports belong to normal agent execution, not this recovery scan.
      return {};
    }
    return original.call(this, name, parent, ...args);
  });
  const { recoverCareerBackgroundRuns } = require("./server");
  const rows = ["slow", "fast"].map((id) => ({ id, status: "completed" }));
  const admin = {
    from: () => {
      const query: any = {
        select: () => query, eq: () => query, in: () => query,
        is: () => query, order: () => query, update: () => query,
        limit: async () => ({ data: rows, error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ error: null }),
      };
      return query;
    },
  };
  for (const failFast of [false, true]) {
    const completed: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    finish = async (id) => {
      if (id === "slow") await gate;
      completed.push(id);
      if (id === "fast" && failFast) throw new Error("receipt unavailable");
    };
    let settled = false;
    const pending = recoverCareerBackgroundRuns(admin);
    void pending.then(() => { settled = true; }, () => { settled = true; });
    await setImmediate();
    try {
      assert.deepEqual(completed, ["fast"]);
      assert.equal(settled, false);
    } finally {
      release();
    }
    if (failFast) await assert.rejects(pending, /receipt unavailable/);
    else assert.deepEqual(await pending, { inspected: 2 });
    assert.deepEqual(completed, ["fast", "slow"]);
  }
});

test("recovery leaves a run another environment started to that environment", async (t) => {
  const modules = Module as any;
  const original = modules._load;
  const finished: string[] = [];
  t.mock.method(modules, "_load", function (this: unknown, name: string, parent: any, ...args: any[]) {
    if (parent?.filename?.endsWith("/career/background/server.ts")) {
      if (name === "../schedules/server") return { finishCareerSourceEvents: async ({ run }: any) => { finished.push(run.id); } };
      if (name === "../executionEnvironment") return original.call(this, name, parent, ...args);
      return {};
    }
    return original.call(this, name, parent, ...args);
  });
  delete require.cache[require.resolve("./server")];
  const { recoverCareerBackgroundRuns } = require("./server");
  const rows = [
    { id: "production", status: "completed", trigger_payload: { agentInvocation: { replyId: "background:production" } } },
    { id: "laptop", status: "completed", trigger_payload: { agentInvocation: { replyId: "background:laptop", executionEnvironment: "development:laptop" } } },
  ];
  const query: any = {
    select: () => query, eq: () => query, in: () => query, is: () => query, order: () => query, update: () => query,
    limit: async () => ({ data: rows, error: null }),
    then: (resolve: (value: unknown) => void) => resolve({ error: null }),
  };
  const previous = process.env.NODE_ENV;
  (process.env as any).NODE_ENV = "production";
  try {
    assert.deepEqual(await recoverCareerBackgroundRuns({ from: () => query }), { inspected: 2 });
  } finally {
    (process.env as any).NODE_ENV = previous;
  }
  assert.deepEqual(finished, ["production"]);
});

test("a completed first message is followed by its results message before its sources are finished (Shaun 12/01)", async (t) => {
  const modules = Module as any;
  const original = modules._load;
  const steps: string[] = [];
  let queueFails = false;
  t.mock.method(modules, "_load", function (this: unknown, name: string, parent: any, ...args: any[]) {
    if (parent?.filename?.endsWith("/career/background/server.ts")) {
      if (name === "../schedules/server") return { finishCareerSourceEvents: async ({ run }: any) => { steps.push(`finish:${run.id}`); } };
      if (name === "../harper/runtimeSwitch") return { isHarperRuntime: () => true };
      if (name === "./runStart") return {
        queueFirstRecommendations: async (_admin: unknown, run: any) => {
          if (queueFails) throw new Error("queue unavailable");
          steps.push(`queue:${run.id}:${run.coverage?.firstMessage?.plan}`);
        },
      };
      if (name === "../executionEnvironment") return original.call(this, name, parent, ...args);
      return {};
    }
    return original.call(this, name, parent, ...args);
  });
  delete require.cache[require.resolve("./server")];
  const { recoverCareerBackgroundRuns } = require("./server");
  const rows = [
    { id: "first", status: "completed", trigger: "conversation_completed", coverage: { firstMessage: { plan: "search_follows" } }, trigger_payload: {} },
    { id: "daily", status: "completed", trigger: "career_daily_due", trigger_payload: {} },
  ];
  let selected = "";
  const query: any = {
    select: (columns: string) => { selected = columns; return query; }, eq: () => query, in: () => query, is: () => query,
    order: () => query, update: () => query,
    limit: async () => ({ data: rows, error: null }),
    then: (resolve: (value: unknown) => void) => resolve({ error: null }),
  };
  assert.deepEqual(await recoverCareerBackgroundRuns({ from: () => query }), { inspected: 2 });
  assert.ok(["trigger", "coverage", "completed_at"].every(column => selected.split(",").includes(column)), selected);
  assert.ok(steps.indexOf("queue:first:search_follows") >= 0 && steps.indexOf("queue:first:search_follows") < steps.indexOf("finish:first"), steps.join(" "));
  assert.ok(steps.includes("finish:daily") && !steps.includes("queue:daily:undefined"));
  // A results message that could not be queued keeps the first message's run in the scan.
  steps.length = 0;
  queueFails = true;
  await assert.rejects(recoverCareerBackgroundRuns({ from: () => query }), /queue unavailable/);
  assert.deepEqual(steps, ["finish:daily"]);
});
