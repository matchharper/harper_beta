import test from "node:test";
import assert from "node:assert/strict";
import { getTalentSupabaseAdmin } from "../talentOnboarding/admin";
import { retrieveRoles } from "./retrieval";
import type { V2SearchPlan } from "./countries";

// These cases cover the HNSW path's timeouts and retries; the search table's path is tested at the end.
process.env.EXTERNAL_ROLE_SEARCH = "hnsw";

const plan: V2SearchPlan = {
  searchIntentSummary: "Backend work",
  roleTitles: ["Backend Engineer"],
  ftsKeywords: [],
  includeContract: false,
  includeIntern: false,
  includeParttime: false,
  includeRemote: true,
  remoteOnly: false,
  isPreferEntry: 0,
  countries: [{ countryCode: "KR", weight: 1, remoteOnly: false }],
  postingRecency: null,
};
const input = {
  plan,
  userId: "00000000-0000-4000-8000-000000000001",
  blockedCompanies: [],
  vectors: [Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0))],
};
const rows = [{ role_id: "00000000-0000-4000-8000-000000000002" }];
function stub(
  responses: any[],
  onRead?: (signal: AbortSignal, call: number) => void
) {
  const queries: string[] = [];
  const admin = {
    rpc(name: string, args: { p_sql: string }) {
      assert.equal(name, "search_external_roles_filter_first");
      queries.push(args.p_sql);
      return {
        abortSignal(signal: AbortSignal) {
          onRead?.(signal, queries.length);
          return Promise.resolve(
            responses[Math.min(queries.length - 1, responses.length - 1)]
          );
        },
      };
    },
  };
  return { admin: admin as any, queries };
}

test("role retrieval survives the admin client's 50s timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const controller = new AbortController();
    setTimeout(
      () => controller.abort(new DOMException("Timed out", "TimeoutError")),
      ms
    );
    return controller.signal;
  });
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://synthetic.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-service-key";
  let ready!: () => void;
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let finish!: (response: Response) => void;
  let signal!: AbortSignal;
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      signal = init.signal!;
      ready();
      return new Promise<Response>((resolve, reject) => {
        finish = resolve;
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    }
  );
  try {
    const pending = retrieveRoles({
      ...input,
      admin: getTalentSupabaseAdmin(),
    });
    await started;
    t.mock.timers.tick(51_000);
    assert.equal(signal.aborted, false);
    finish(
      new Response(JSON.stringify(rows), {
        headers: { "Content-Type": "application/json" },
      })
    );
    assert.deepEqual((await pending).rows, rows);
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
  }
});

test("transient DB and transport timeouts retry the same read once", async () => {
  for (const error of [
    { code: "57014", message: "canceling statement due to statement timeout" },
    { code: "", message: "AbortError: This operation was aborted" },
  ]) {
    const { admin, queries } = stub([{ error }, { data: rows, error: null }]);
    assert.deepEqual((await retrieveRoles({ ...input, admin })).rows, rows);
    assert.equal(queries.length, 2);
    assert.equal(queries[0], queries[1]);
  }
});

test("persistent timeout is bounded and unrelated errors are not retried", async () => {
  for (const [code, expectedCalls] of [
    ["57014", 2],
    ["42501", 1],
  ] as const) {
    const { admin, queries } = stub([
      { error: { code, message: "database failure" } },
    ]);
    await assert.rejects(
      retrieveRoles({ ...input, admin }),
      /External role retrieval: database failure/
    );
    assert.equal(queries.length, expectedCalls);
  }
});

test("caller cancellation never starts a retry", async () => {
  const caller = new AbortController();
  const { admin, queries } = stub(
    [{ error: { code: "57014", message: "statement timeout" } }],
    () => caller.abort()
  );
  await assert.rejects(
    retrieveRoles({ ...input, admin, signal: caller.signal }),
    { name: "AbortError" }
  );
  assert.equal(queries.length, 1);
});

test("the total retrieval deadline includes retries", async (t) => {
  const budget = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms: number) =>
    ms === 110_000 ? budget.signal : new AbortController().signal
  );
  const { admin, queries } = stub(
    [{ error: { code: "57014", message: "statement timeout" } }],
    (_signal, call) => {
      if (call === 2)
        budget.abort(new DOMException("Timed out", "TimeoutError"));
    }
  );
  await assert.rejects(retrieveRoles({ ...input, admin }), {
    name: "TimeoutError",
  });
  assert.equal(queries.length, 2);
});

test("the search table reads ranked IDs, then their text in slices, in search order", async () => {
  process.env.EXTERNAL_ROLE_SEARCH = "table";
  try {
    const ids = Array.from({ length: 120 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const calls: string[] = [];
    const admin = {
      rpc(name: string, args: { p_sql: string }) {
        assert.equal(name, "career_search_role_table_v1");
        calls.push(args.p_sql);
        const ranked = !args.p_sql.includes("cr.role_id = ANY");
        const asked = ranked ? [] : [...args.p_sql.matchAll(/'([0-9a-f-]{36})'::uuid/g)].map((m) => m[1]);
        // The text of one posting has gone missing since the search; it is left out, not invented.
        const data = ranked
          ? ids.map((role_id, i) => ({ role_id, search_rank: 120 - i }))
          : asked.filter((id) => id !== ids[5]).reverse().map((role_id) => ({ role_id, role_name: `R ${role_id.slice(-3)}` }));
        return { abortSignal: () => Promise.resolve({ data, error: null }) };
      },
    };
    const { rows: found } = await retrieveRoles({ ...input, admin: admin as any, limit: 120 });
    assert.equal(calls.length, 1 + Math.ceil(120 / 50));
    assert.match(calls[0], /FROM selected s ORDER BY/);
    assert.deepEqual(found.map((row) => row.role_id), ids.filter((_, i) => i !== 5));
    assert.equal((found[0] as any).search_rank, 120);
    assert.equal((found[0] as any).role_name, `R ${ids[0].slice(-3)}`);
    assert.match(calls[1], /left\(cr\.description, 12000\) AS description/);

    // An evaluation in Korean scores a posting with a Korean summary from it, so its text is not read.
    calls.length = 0;
    await retrieveRoles({ ...input, admin: admin as any, limit: 120, summaryLanguage: "ko" });
    for (const sql of calls.slice(1))
      assert.match(sql, /CASE WHEN cr\.summary->'ko'->>'content' ~ '\\S' THEN NULL ELSE left\(cr\.description, 12000\) END AS description/);
  } finally {
    process.env.EXTERNAL_ROLE_SEARCH = "hnsw";
  }
});
