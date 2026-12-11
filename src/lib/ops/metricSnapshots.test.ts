import assert from "node:assert/strict";
import test from "node:test";
import {
  isOpsMetricSnapshotPending,
  OPS_METRIC_SNAPSHOT_REFRESH_LEASE_MS,
  OPS_METRIC_SNAPSHOT_STALE_MS,
  opsMetricExclusionKey,
  readOpsMetricSnapshot,
  type OpsMetricSnapshotPending,
  type OpsMetricSnapshotRow,
  type OpsMetricSnapshotStore,
  type WithOpsMetricSnapshot,
} from "@/lib/ops/metricSnapshots";
import { opsTalentMetricsSnapshotRange } from "@/lib/ops/talentMetrics";

const T0 = Date.parse("2026-11-23T03:00:00.000Z");

/** Same claim rule as the Supabase store's conditional update. */
function memoryStore(clock: { now: number }) {
  const rows = new Map<string, OpsMetricSnapshotRow>();
  const store: OpsMetricSnapshotStore = {
    async claimFirst(key) {
      if (rows.has(key)) return false;
      const now = new Date(clock.now).toISOString();
      rows.set(key, { computedAt: now, computedBy: "", refreshError: null, refreshStartedAt: now, value: {} });
      return true;
    },
    async claimRefresh(key, { retryFailed, staleLeaseBefore }) {
      const row = rows.get(key);
      if (!row) return false;
      const free =
        row.refreshStartedAt === null ||
        Date.parse(row.refreshStartedAt) < staleLeaseBefore.getTime() ||
        (retryFailed && row.refreshError !== null);
      if (!free) return false;
      rows.set(key, {
        ...row,
        refreshError: null,
        refreshStartedAt: new Date(clock.now).toISOString(),
      });
      return true;
    },
    async failRefresh(key, message) {
      const row = rows.get(key);
      if (row) rows.set(key, { ...row, refreshError: message });
    },
    async read(key) {
      return rows.get(key) ?? null;
    },
    async releaseRefresh(key) {
      const row = rows.get(key);
      if (row) rows.set(key, { ...row, refreshStartedAt: null });
    },
    async save(key, value, computedBy) {
      const computedAt = new Date(clock.now).toISOString();
      rows.set(key, {
        computedAt,
        computedBy,
        refreshError: null,
        refreshStartedAt: null,
        value,
      });
      return computedAt;
    },
  };
  return { rows, store };
}

function harness() {
  const clock = { now: T0 };
  const { rows, store } = memoryStore(clock);
  const scheduled: Array<() => Promise<void>> = [];
  let computeCount = 0;
  let nextValue: (() => { n: number }) | null = null;
  const scheduledRun = async () => {
    for (const task of scheduled.splice(0)) await task();
  };
  const readAny = (overrides: { build?: string; force?: boolean } = {}) =>
    readOpsMetricSnapshot<{ n: number }>({
      build: overrides.build ?? "dpl_1",
      compute: async () => {
        computeCount += 1;
        return nextValue ? nextValue() : { n: computeCount };
      },
      force: overrides.force,
      key: "production:update-metrics:2026-11-20:",
      nowMs: clock.now,
      schedule: (task) => scheduled.push(task),
      store,
    });
  /** A view of a key that already has a value. */
  const read = async (overrides: { build?: string; force?: boolean } = {}) => {
    const result = await readAny(overrides);
    assert.ok(!isOpsMetricSnapshotPending(result));
    return result as WithOpsMetricSnapshot<{ n: number }>;
  };
  return {
    clock,
    computeCount: () => computeCount,
    read,
    readAny,
    rows,
    runScheduled: scheduledRun,
    /** The first view and its computation. */
    seed: async (build = "dpl_1") => {
      await readAny({ build });
      await scheduledRun();
    },
    scheduled,
    setNextValue: (value: (() => { n: number }) | null) => {
      nextValue = value;
    },
  };
}

const PENDING: OpsMetricSnapshotPending = { snapshot: { pending: true, refreshing: true } };

test("first view computes after the response; views meanwhile wait for the same computation", async () => {
  const h = harness();
  assert.deepEqual(await h.readAny(), PENDING);
  assert.equal(h.scheduled.length, 1);
  assert.deepEqual(await h.readAny(), PENDING);
  assert.equal(h.scheduled.length, 1);

  await h.runScheduled();
  const result = await h.read();
  assert.equal(result.n, 1);
  assert.deepEqual(result.snapshot, {
    computedAt: new Date(T0).toISOString(),
    refreshError: null,
    refreshing: false,
  });
  assert.equal(h.computeCount(), 1);
});

test("a failed first computation is shown once, then the next view starts again", async () => {
  const h = harness();
  await h.readAny();
  h.setNextValue(() => {
    throw new Error("statement timeout");
  });
  const consoleError = console.error;
  console.error = () => {};
  try {
    await h.runScheduled();
  } finally {
    console.error = consoleError;
  }
  await assert.rejects(h.readAny(), /statement timeout/);

  h.setNextValue(null);
  assert.deepEqual(await h.readAny(), PENDING);
  await h.runScheduled();
  assert.equal((await h.read()).n, 2);
});

test("a first computation that died with its function is taken over after the lease", async () => {
  const h = harness();
  await h.readAny();
  h.scheduled.splice(0);
  h.clock.now += OPS_METRIC_SNAPSHOT_REFRESH_LEASE_MS - 1;
  await h.readAny();
  assert.equal(h.scheduled.length, 0);
  h.clock.now += 2;
  await h.readAny();
  assert.equal(h.scheduled.length, 1);
});

test("a recent snapshot is returned without computing", async () => {
  const h = harness();
  await h.seed();
  h.clock.now += OPS_METRIC_SNAPSHOT_STALE_MS - 1;
  const result = await h.read();
  assert.equal(result.n, 1);
  assert.equal(result.snapshot.refreshing, false);
  assert.equal(h.computeCount(), 1);
  assert.equal(h.scheduled.length, 0);
});

test("a stale snapshot is returned at once and recomputed after the response", async () => {
  const h = harness();
  await h.seed();
  h.clock.now += OPS_METRIC_SNAPSHOT_STALE_MS;
  const stale = await h.read();
  assert.equal(stale.n, 1);
  assert.equal(stale.snapshot.refreshing, true);
  assert.equal(h.computeCount(), 1);

  // Other views while it runs: same value, no second refresh.
  const polling = await h.read();
  assert.equal(polling.snapshot.refreshing, true);
  assert.equal(h.scheduled.length, 1);

  await h.runScheduled();
  const fresh = await h.read();
  assert.equal(fresh.n, 2);
  assert.deepEqual(fresh.snapshot, {
    computedAt: new Date(h.clock.now).toISOString(),
    refreshError: null,
    refreshing: false,
  });
});

test("a new deployment recomputes even a recent snapshot", async () => {
  const h = harness();
  await h.seed("dpl_1");
  const result = await h.read({ build: "dpl_2" });
  assert.equal(result.n, 1);
  assert.equal(result.snapshot.refreshing, true);
  await h.runScheduled();
  assert.equal(h.rows.get("production:update-metrics:2026-11-20:")?.computedBy, "dpl_2");
});

test("a failed refresh keeps the last value, shows the error and is not retried until its lease ends", async () => {
  const h = harness();
  await h.seed();
  h.clock.now += OPS_METRIC_SNAPSHOT_STALE_MS;
  await h.read();
  h.setNextValue(() => {
    throw new Error("statement timeout");
  });
  const consoleError = console.error;
  console.error = () => {};
  try {
    await h.runScheduled();
  } finally {
    console.error = consoleError;
  }

  const failed = await h.read();
  assert.equal(failed.n, 1);
  assert.equal(failed.snapshot.refreshing, false);
  assert.equal(failed.snapshot.refreshError, "statement timeout");
  assert.equal(h.scheduled.length, 0);

  // The refresh button retries right away.
  h.setNextValue(null);
  const retried = await h.read({ force: true });
  assert.equal(retried.snapshot.refreshing, true);
  assert.equal(retried.snapshot.refreshError, null);
  await h.runScheduled();
  assert.equal((await h.read()).snapshot.refreshError, null);
});

test("a refresh that died with its function is taken over after the lease", async () => {
  const h = harness();
  await h.seed();
  h.clock.now += OPS_METRIC_SNAPSHOT_STALE_MS;
  await h.read();
  h.scheduled.splice(0); // the function ended before its refresh ran

  h.clock.now += OPS_METRIC_SNAPSHOT_REFRESH_LEASE_MS - 1;
  assert.equal((await h.read()).snapshot.refreshing, true);
  assert.equal(h.scheduled.length, 0);

  h.clock.now += 2;
  assert.equal((await h.read()).snapshot.refreshing, true);
  assert.equal(h.scheduled.length, 1);
});

test("the refresh button recomputes a recent snapshot", async () => {
  const h = harness();
  await h.seed();
  const result = await h.read({ force: true });
  assert.equal(result.snapshot.refreshing, true);
  await h.runScheduled();
  assert.equal((await h.read()).n, 2);
});

test("quick ranges keep one snapshot per span and are recomputed for the current dates", () => {
  const nowMs = Date.parse("2026-11-23T01:00:00.000Z"); // 2026-11-23 10:00 KST
  const last90 = opsTalentMetricsSnapshotRange({ from: "2026-08-26", to: "2026-11-23" }, nowMs);
  assert.equal(last90.key, "last90");
  assert.deepEqual(last90.resolve(nowMs + 24 * 60 * 60 * 1_000), {
    from: "2026-08-27",
    to: "2026-11-24",
  });

  const custom = opsTalentMetricsSnapshotRange({ from: "2026-08-25", to: "2026-11-23" }, nowMs);
  assert.equal(custom.key, "2026-08-25~2026-11-23");
  assert.deepEqual(custom.resolve(nowMs + 24 * 60 * 60 * 1_000), {
    from: "2026-08-25",
    to: "2026-11-23",
  });
});

test("exclusion terms form the same key in any order or case", () => {
  assert.equal(opsMetricExclusionKey([" B@x.com", "a@x.com", "b@x.com", ""]), "a@x.com,b@x.com");
});
