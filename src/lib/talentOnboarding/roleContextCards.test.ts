import assert from "node:assert/strict";
import test from "node:test";

// Modules on this path build clients on load; the in-memory admin below answers every read.
process.env.OPENAI_API_KEY ??= "synthetic-no-network";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://fixture.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "fixture-only";

test("get_role_context gives each employer its card once and says hiring once for the list", async () => {
  const { executeTalentTool } = await import("./tools");
  const { companyFixture, ids, memoryAdmin } = await import("@/lib/career/companies/card.testSupport");
  const { tables, rpcs } = companyFixture();
  const role = (roleId: string, name: string) => ({
    role_id: roleId, name, source_type: "external", status: "active", company_workspace_id: ids.acme, location_text: "Seoul",
    company_workspace: { company_name: "Acme", company_db: { name: "Acme", short_description: "Payments", location: "Seoul" } },
  });
  tables.company_roles = [role(ids.backend, "Backend Engineer"), role(ids.platform, "Platform Engineer")];
  rpcs.career_read_public_company_targets_v1 = args => (args.p_refs as unknown[]).map(targetRef => ({
    targetRef, status: "found", name: "Acme", website: "https://acme.example", companyRef: { kind: "company_workspace", id: ids.acme },
  }));
  const { admin, calls } = memoryAdmin(tables, rpcs);
  const read = async (roleIds: string[]) => ((await executeTalentTool({
    name: "get_role_context", input: { roleIds, jd: "skip" }, context: { admin, userId: ids.user, responseLocale: "en" } as any,
    logging: false, persistTelemetry: false,
  })) as { modelOutput: string }).modelOutput;

  const several = await read([ids.backend, ids.platform]);
  assert.match(several, /^Role context \(times: Asia\/Seoul; hiring\)\./);
  assert.equal(several.match(/; hiring\)/g)?.length, 1);
  assert.doesNotMatch(several, /Status:/);
  // Two roles, one employer: the card once, with the facts the overview's first paragraph alone lacked.
  assert.equal(several.split("Acme builds payment APIs").length - 1, 1);
  for (const fact of ["recent joiners on record came from Toss 3", "founders, CEO or CTO on record: CEO", "hiring signals as of 2026-11-10",
    "headcount 132 as of 2026-10", "This person and the company: Memory [4]"])
    assert.ok(several.includes(fact), fact);
  assert.doesNotMatch(several, /Founders and products in detail|Read saved label bodies|read_companies|cache window|USD 4M/);

  const one = await read([ids.backend]);
  // One role reads its employer in detail: the whole overview with its sources, said once, beside the card's facts.
  assert.equal(one.split("Acme builds payment APIs").length - 1, 1);
  assert.match(one, /Founders and products in detail/);
  assert.match(one, /Evidence: observation:summary-acme-source/);
  assert.match(one, /Saved company labels: summary \(1 entry/);
  assert.match(one, /headcount 132 as of 2026-10/);
  // The overview is current, so nothing was researched.
  assert.ok(!calls.some(call => /claim_company_summary|company_data$/.test(call.name)), JSON.stringify(calls.map(call => call.name)));
});
