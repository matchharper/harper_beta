import assert from "node:assert/strict";
import test from "node:test";
import { formatCompanyFill } from "./searchOutput";

test("a search says which companies near the top were brought up to date and which are still being gathered", () => {
  const numbers = new Map([["a", 3], ["b", 7], ["c", 20]]);
  const numberOf = (id: string) => numbers.get(id);
  assert.equal(formatCompanyFill(undefined, numberOf), "");
  assert.equal(formatCompanyFill({ ready: ["a", "b"], pending: ["c"], failed: [], deferred: ["d"], judgedAgain: 2 }, numberOf), [
    "Company overview and hiring signals brought up to date before ranking: [3] [7].",
    "Still being gathered, so judged with what was on record (a later search uses what is found): [20].",
    "Not gathered within this search's time, so judged with what was on record: 1 company.",
  ].join("\n"));
  // Without option numbers (no matching), a count.
  assert.equal(formatCompanyFill({ ready: [], pending: ["x", "y"] }, () => undefined),
    "Still being gathered, so judged with what was on record (a later search uses what is found): 2 companies.");
  assert.equal(formatCompanyFill({ error: "provider down" }, numberOf), "Company information near the top could not be updated: provider down");
});

test("each employer's overview and standing join its first option; the option lines keep their facts", async () => {
  const { withEmployerCards } = await import("./searchOutput");
  const card = (overview: string, standing = "") => ({ companyWorkspaceId: "", name: "", overview, sources: [] as string[], description: "", facts: "", standing,
    personal: "", site: "", topics: [] });
  const lines = withEmployerCards([
    "[1] Acme · Backend Engineer · 82 · new\n  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)\n  This person and the company: Memory [4]",
    "[2] Acme · Platform Engineer · 75\n  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)",
    "[3] Robo · company · 70\n  Warehouse robotics · open roles 2",
    "[4] Unknown · Data Engineer · 60",
  ], ["acme", "acme", "robo", undefined], new Map([
    ["acme", card("Acme builds payment APIs.", "National Pension (Korea): 132 enrolled employees as of 2026-10")],
    ["robo", card("")],
  ]));
  assert.equal(lines[0], [
    "[1] Acme · Backend Engineer · 82 · new", "  Acme builds payment APIs.", "  National Pension (Korea): 132 enrolled employees as of 2026-10",
    "  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)", "  This person and the company: Memory [4]",
  ].join("\n"));
  // The same employer's later option stays one compact entry; nothing to add leaves a line as it was.
  assert.equal(lines[1], "[2] Acme · Platform Engineer · 75\n  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)");
  assert.equal(lines[2], "[3] Robo · company · 70\n  Warehouse robotics · open roles 2");
  assert.equal(lines[3], "[4] Unknown · Data Engineer · 60");
});

/** A database that records when each request starts and ends, and can hold one table's reads. */
function recordingAdmin(options: { hold?: string; gate?: Promise<void> } = {}) {
  const log: string[] = [];
  const runId = "00000000-0000-4000-8000-000000000001", matchingId = "00000000-0000-4000-8000-000000000002";
  const userId = "00000000-0000-4000-8000-000000000003";
  const roleId = (i: number) => `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`;
  const evaluations = Array.from({ length: 250 }, (_, i) => ({ id: `e${i}`, role_id: roleId(i), company_workspace_id: null, assessment: { rank: 250 - i } }));
  const tables: Record<string, any[]> = {
    external_recommendation_runs: [{ id: runId, talent_id: userId, matching_id: matchingId, status: "completed", created_at: "2026-11-28T00:00:00Z",
      evaluation_ids: evaluations.map(e => e.id), metrics: {}, request: {}, input_snapshot: {} }],
    talent_external_evaluations: evaluations,
    talent_matching_candidates: [],
  };
  const request = async <T,>(label: string, run: () => T) => {
    log.push(`start:${label}`);
    if (label === options.hold) await options.gate;
    const value = run();
    log.push(`end:${label}`);
    return value;
  };
  const from = (table: string) => {
    const filters: ((row: any) => boolean)[] = [];
    let patch: any, single = false;
    const query: any = new Proxy({}, { get: (_t, key: string) => {
      if (key === "then") return (resolve: any, reject: any) => request(patch ? `update:${table}` : table, () => {
        const rows = (tables[table] ?? []).filter(row => filters.every(f => f(row)));
        if (patch) rows.forEach(row => Object.assign(row, structuredClone(patch)));
        return { data: structuredClone(single ? rows[0] ?? null : rows), error: null };
      }).then(resolve, reject);
      return (...args: any[]) => {
        if (key === "eq") filters.push(row => !(args[0] in row) || row[args[0]] === args[1]);
        if (key === "in") filters.push(row => !(args[0] in row) || args[1].includes(row[args[0]]));
        if (key === "update") patch = args[0];
        if (key === "single" || key === "maybeSingle") single = true;
        return query;
      };
    } });
    return query;
  };
  // Raw SQL is either the result page or the run's evaluations, read where their IDs are stored.
  const label = (name: string, args: any) => name !== "set_timeout_and_execute_raw_sql" || /evaluationCount|optionCount/.test(String(args.sql_query))
    ? name : "talent_external_evaluations";
  const rpc = (name: string, args: any) => request(label(name, args), () => {
    if (name === "career_record_matching_candidates_v1") {
      tables.talent_matching_candidates = args.p_items.map((item: any, i: number) => ({ number: i + 1, matching_id: args.p_matching, role_id: item.roleId,
        company_workspace_id: item.companyWorkspaceId, first_run_id: args.p_run, latest_score: item.score, angles: item.angles }));
      // Like the database function, it answers with the matching's options after recording.
      return { data: tables.talent_matching_candidates.map(({ number, role_id, company_workspace_id, first_run_id, latest_score }) =>
        ({ number, role_id, company_workspace_id, first_run_id, latest_score })), error: null };
    }
    if (label(name, args) === "talent_external_evaluations") return { error: null, data: structuredClone(evaluations) };
    if (name === "set_timeout_and_execute_raw_sql") return { error: null, data: [{ evaluations: [], leads: [], optionCount: 0, evaluationCount: 0, remainingEvaluationCount: 0,
      expiredRoleCount: 0, previouslyRecommendedCount: 0, cursorValid: true }] };
    return { data: [], error: null };
  });
  return { admin: { from, rpc } as any, log, runId, userId, savedLedger: () => tables.external_recommendation_runs[0].metrics?.ledger };
}
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 5));
};
const count = (log: string[], entry: string) => log.filter(line => line === entry).length;

test("numbering a search's options reads its evaluations together and does not hold back reading the results", async () => {
  const { renderSearch } = await import("./searchOutput");
  let release!: () => void;
  const fixture = recordingAdmin({ hold: "talent_external_evaluations", gate: new Promise<void>(resolve => { release = resolve; }) });
  const rendering = renderSearch(fixture.admin, { userId: fixture.userId, runId: fixture.runId });
  try {
    await until(() => count(fixture.log, "start:talent_external_evaluations") === 1
      && count(fixture.log, "start:set_timeout_and_execute_raw_sql") === 1 && count(fixture.log, "end:talent_matching_candidates") === 1);
    // The run's evaluations (one read), the pool before this search and the result page are under way at once.
    assert.equal(count(fixture.log, "start:talent_external_evaluations"), 1);
    assert.equal(count(fixture.log, "start:set_timeout_and_execute_raw_sql"), 1);
    assert.equal(count(fixture.log, "end:talent_matching_candidates"), 1);
    // Nothing is written to the matching until the evaluations are in.
    assert.equal(count(fixture.log, "start:career_record_matching_candidates_v1"), 0);
  } finally {
    release();
  }
  const result: any = await rendering;
  assert.equal(result.ledger.evaluated, 250);
  assert.equal(result.ledger.fresh, 250);
  assert.deepEqual(result.ledger.bestNew, { number: 1, rank: 1, of: 250 });
  // The route line includes this search, and its ledger is saved before the result returns.
  assert.match(result.modelOutput, /Routes so far.*postings 1×/);
  assert.deepEqual(fixture.savedLedger(), result.ledger);
});
