import assert from "node:assert/strict";
import test from "node:test";

const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem: (key: string, value: string) => values.set(key, value),
  },
});

const KEY = "ops-signup-funnel-filters";

async function rehydrate(stored: unknown) {
  values.set(KEY, JSON.stringify({ state: stored, version: 1 }));
  const { useOpsSignupFunnelFilterStore } = await import("@/store/useOpsSignupFunnelFilterStore");
  await useOpsSignupFunnelFilterStore.persist.rehydrate();
  return useOpsSignupFunnelFilterStore;
}

test("keeps the chosen period and window for the next visit", async () => {
  const store = await rehydrate({});
  store.getState().setPeriod({ from: "2026-10-01", to: "2026-10-31", type: "custom" });
  store.getState().setDays(null);
  assert.deepEqual(JSON.parse(values.get(KEY) ?? "{}").state, {
    days: null,
    period: { from: "2026-10-01", to: "2026-10-31", type: "custom" },
  });

  await rehydrate({ days: 14, period: { type: "preset", weeks: 12 } });
  assert.deepEqual(
    { days: store.getState().days, hasHydrated: store.getState().hasHydrated, period: store.getState().period },
    { days: 14, hasHydrated: true, period: { type: "preset", weeks: 12 } }
  );
});

test("falls back to the defaults for stored values the page no longer offers", async () => {
  const store = await rehydrate({ days: 5, period: { from: "2026-01-01", to: "2026-12-01", type: "custom" } });
  assert.deepEqual({ days: store.getState().days, period: store.getState().period }, {
    days: 7,
    period: { type: "preset", weeks: 4 },
  });

  await rehydrate({ period: { type: "preset", weeks: 3 } });
  assert.deepEqual({ days: store.getState().days, period: store.getState().period }, {
    days: 7,
    period: { type: "preset", weeks: 4 },
  });
});
