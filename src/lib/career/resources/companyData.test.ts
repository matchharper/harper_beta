import assert from "node:assert/strict";
import test from "node:test";
import type { WebSearchResponse } from "@/lib/tools/webSearch";
import { formatCompanyTargets, readCompanyDetails } from "./companyData";
import { memoryAdmin } from "../companies/card.testSupport";

const workspace = "00000000-0000-4000-8000-000000000301";
const user = "00000000-0000-4000-8000-000000000001";
const DAY = 86_400_000;

/** One company whose saved overview is `saved` (null: none yet); a finished refresh saves a new one. */
function company(saved: { content: string; checkedAt: string } | null) {
  let current = saved;
  const rpcs: Record<string, (args: any) => unknown> = {
    career_read_public_company_targets_v1: args => (args.p_refs as unknown[]).map(targetRef => ({
      targetRef, status: "found", name: "Acme", website: "https://acme.example", companyRef: { kind: "company_workspace", id: workspace },
    })),
    career_read_company_datas_v2: args => (args.p_workspaces as string[]).map(requestedId => ({
      companyRef: { kind: "company_workspace", id: workspace }, requestedId, name: "Acme",
      labels: [...(current ? [{ label: "summary", count: 1, checkedAt: current.checkedAt }] : []), { label: "markets", count: 1, checkedAt: "2026-11-01T00:00:00Z" }],
      summary: current && { dataRef: { kind: "company_datum", id: "summary", revision: "1" }, label: "summary", content: current.content,
        checkedAt: current.checkedAt, sourceRefs: [] },
      items: [], total: 0,
    })),
    career_claim_company_summary_v1: () => true,
    career_finish_company_summary_v1: args => {
      if (args.p_content) current = { content: args.p_content, checkedAt: new Date().toISOString() };
      return { status: "saved" };
    },
  };
  return memoryAdmin({ career_company_summary_leases: [] }, rpcs);
}

const answer: WebSearchResponse = {
  query: "Acme", coverage: "fixture", structuredContent: "Fresh overview.\n\nFresh detail.",
  structuredSourceUrls: ["https://acme.example/about"],
  results: [{ title: "About", url: "https://acme.example/about", highlights: [], resourceRef: { kind: "web_resource", id: "1", revision: "observation-1" } }],
};

test("a stale overview answers now and is refreshed after the response; nothing calls it outdated", async () => {
  const { admin } = company({ content: "Saved overview.\n\nSaved detail.", checkedAt: new Date(Date.now() - 60 * DAY).toISOString() });
  let searches = 0;
  const deferred: (() => Promise<unknown>)[] = [];
  const { projections } = await readCompanyDetails({ admin, userId: user }, [{ kind: "role", id: "role-1" }], {
    mode: "detail", refresh: true, search: async () => { searches++; return answer; }, defer: task => { deferred.push(task); },
  });
  const [stale] = projections.values();
  // The reply did not wait for research.
  assert.equal(searches, 0);
  assert.equal(deferred.length, 1);
  assert.equal(stale.summary?.content, "Saved overview.\n\nSaved detail.");
  assert.equal(stale.refreshing, true);
  assert.equal(stale.refreshNote, undefined);
  const model = formatCompanyTargets(projections);
  assert.match(model, /Saved overview\./);
  assert.match(model, /Saved company labels: summary \(1 entry/);
  assert.doesNotMatch(model, /cache window|background|outdated|read_companies/i);
  // After the response, the refresh runs once and saves the newer overview.
  await deferred[0]();
  assert.equal(searches, 1);
  const [fresh] = (await readCompanyDetails({ admin, userId: user }, [{ kind: "role", id: "role-1" }], { mode: "list" })).projections.values();
  assert.match(fresh.summary?.content ?? "", /^Fresh overview\./);
});

test("a company with no overview at all is researched before the response", async () => {
  const { admin } = company(null);
  let searches = 0;
  const deferred: unknown[] = [];
  const { projections } = await readCompanyDetails({ admin, userId: user }, [{ kind: "role", id: "role-1" }], {
    mode: "detail", refresh: true, search: async () => { searches++; return answer; }, defer: task => { deferred.push(task); },
  });
  assert.equal(searches, 1);
  assert.equal(deferred.length, 0);
  assert.match([...projections.values()][0].summary?.content ?? "", /^Fresh overview\./);
});

test("a list read never researches, whatever the overview's age", async () => {
  const { admin, calls } = company({ content: "Saved overview.", checkedAt: new Date(Date.now() - 60 * DAY).toISOString() });
  let searches = 0;
  await readCompanyDetails({ admin, userId: user }, [{ kind: "role", id: "role-1" }, { kind: "role", id: "role-2" }], {
    mode: "list", refresh: true, search: async () => { searches++; return answer; }, defer: () => assert.fail("no refresh from a list read"),
  });
  assert.equal(searches, 0);
  assert.ok(!calls.some(call => call.name === "career_claim_company_summary_v1"));
});
