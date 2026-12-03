import assert from "node:assert/strict";
import test from "node:test";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const userId = id(1), companies = [id(21), id(22)];
const checkedAt = "2026-11-27T00:00:00Z";
const employer = id(23);
const enrollment = "사업장: 합성 · 국민연금\n| 2026-09 | 120 | 3 | 1 | 40000000 |\n| 2026-10 | 132 | 15 | 3 | 45000000 |";

/** A database whose companies each have a saved overview and a saved enrollment table. */
function companyAdmin(options: { failFirstSavedRead?: boolean; omitFromFirstSavedRead?: string } = {}) {
  const rpcCalls: { name: string; args: any }[] = [];
  let savedReads = 0;
  const bundle = (workspaceId: string, labels: string[] | null) => ({
    requestedId: workspaceId, companyRef: { kind: "company_workspace", id: workspaceId }, name: "Synthetic",
    labels: [{ label: "summary", count: 1, checkedAt }],
    summary: { label: "summary", dataRef: { kind: "company_datum", id: workspaceId }, content: "Builds payment APIs.\n\nSecond paragraph.", sourceRefs: [], checkedAt },
    items: labels ? [{ label: labels[0], dataRef: { kind: "company_datum", id: workspaceId }, content: enrollment, sourceRefs: [], checkedAt }] : [],
    total: labels ? 1 : 0,
  });
  const query: any = new Proxy({}, { get: (_t, key: string) => key === "then"
    ? (resolve: any) => resolve({ data: [], error: null })
    : () => query });
  const admin = {
    from: () => query,
    rpc: async (name: string, args: any) => {
      rpcCalls.push({ name, args });
      if (name === "set_timeout_and_execute_raw_sql") return { error: null, data: companies.map(company_workspace_id => ({
        company_workspace_id, company_name: "Synthetic", company_description: "", open_role_count: 0, open_role_titles: [] })) };
      if (name === "career_read_public_company_targets_v1") return { error: null, data: args.p_refs.map((targetRef: any) => ({
        targetRef, status: "found", companyRef: targetRef })) };
      if (name === "career_read_company_datas_v2") {
        const first = ++savedReads === 1;
        if (first && options.failFirstSavedRead) return { error: { message: "Synthetic read failure" }, data: null };
        return { error: null, data: args.p_workspaces.filter((w: string) => !(first && w === options.omitFromFirstSavedRead))
          .map((w: string) => bundle(w, args.p_labels)) };
      }
      return { error: null, data: [] };
    },
  };
  return { admin: admin as any, rpcCalls };
}

test("company material reads each company's saved research once and keeps the overview projection as before", async () => {
  // Postings' employers and companies judged themselves are read as each becomes known, so each side has its read.
  const { loadEvaluationMaterial } = await import("./evaluationInput");
  const { readCompanyProjections } = await import("../resources/companyData");
  const { formatCompanyStanding, readCompanyStanding } = await import("../companies/standing");
  const fixture = companyAdmin();
  const roleRows = [{ role_id: id(100), company_workspace_id: employer, role_name: "Engineer", company_name: "Employer" }];
  const material = await loadEvaluationMaterial({ admin: fixture.admin, userId, context: {}, roleRows, companyIds: companies });
  const savedReads = fixture.rpcCalls.filter(call => call.name === "career_read_company_datas_v2");
  assert.deepEqual(savedReads.flatMap(call => call.args.p_workspaces).sort(), [...companies, employer].sort());
  // The enrollment table from that read reaches the standing of the companies and of a posting's employer.
  for (const company of [...companies, employer]) assert.match(formatCompanyStanding(material.standing.get(company)), /average monthly pay KRW 3\.59M/);
  const byId = (entries: Iterable<[string, unknown]>) => [...entries].sort(([a], [b]) => a.localeCompare(b));
  assert.deepEqual(byId(material.standing), byId(await readCompanyStanding(fixture.admin, [...companies, employer])));
  // What a separate overview read gives: the first paragraph, and none of the table read for the company's standing.
  const separate = await readCompanyProjections({ admin: fixture.admin, userId },
    companies.map(company => ({ kind: "company_workspace", id: company })), { mode: "list" });
  assert.deepEqual([...material.companyOverviews.projections], [...separate]);
  assert.equal(material.companyOverviews.projections.get("company_workspace:" + companies[0])?.summary?.content, "Builds payment APIs.");

  const before = fixture.rpcCalls.length;
  await material.refresh([companies[1]]);
  assert.equal(fixture.rpcCalls.slice(before).filter(call => call.name === "career_read_company_datas_v2").length, 1);
});

test("when the shared read fails or misses a company, the overview and the standing still read it themselves", async () => {
  const { loadEvaluationMaterial } = await import("./evaluationInput");
  const { formatCompanyStanding } = await import("../companies/standing");
  for (const options of [{ failFirstSavedRead: true }, { omitFromFirstSavedRead: companies[1] }]) {
    const fixture = companyAdmin(options);
    const material = await loadEvaluationMaterial({ admin: fixture.admin, userId, context: {}, roleRows: [], companyIds: companies });
    for (const company of companies)
      assert.equal(material.companyOverviews.projections.get("company_workspace:" + company)?.summary?.content, "Builds payment APIs.", JSON.stringify(options));
    assert.equal(material.companyOverviews.unavailable, false);
    if (options.failFirstSavedRead)
      for (const company of companies) assert.match(formatCompanyStanding(material.standing.get(company)), /average monthly pay KRW 3\.59M/);
  }
});

test("a title hint is embedded once, and a failed embedding is tried again", async () => {
  const { embedHint } = await import("../companies/discovery");
  const original = globalThis.fetch;
  let requests = 0, fail = true;
  process.env.OPENAI_API_KEY ??= "test";
  globalThis.fetch = (async () => {
    requests++;
    if (fail) return new Response("{}", { status: 500 });
    return new Response(JSON.stringify({ data: [{ index: 0, embedding: Array(1536).fill(0.5) }] }), { status: 200 });
  }) as typeof fetch;
  try {
    assert.equal(await embedHint("Backend Engineer; Platform Engineer"), undefined);
    const requestsAfterFailure = requests;
    fail = false;
    const first = await embedHint("Backend Engineer; Platform Engineer");
    assert.ok(requests > requestsAfterFailure, "a failure is not remembered");
    assert.equal(first?.length, 1536);
    const requestsAfterSuccess = requests;
    const second = await embedHint("Backend Engineer; Platform Engineer");
    assert.equal(requests, requestsAfterSuccess);
    assert.deepEqual(second, first);
    await embedHint("Data Engineer");
    assert.equal(requests, requestsAfterSuccess + 1);
  } finally {
    globalThis.fetch = original;
  }
});
