import assert from "node:assert/strict";
import Module, { register } from "node:module";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

// Tools answer once their own write is done. Work nothing in the answer reads
// (indexing, queue publishing, background evaluation) continues afterwards.
const never = () => new Promise<never>(() => {});
const within = async (work: Promise<unknown>) =>
  Promise.race([work.then((value) => ({ done: true, value })), delay(1000).then(() => ({ done: false, value: undefined }))]);


// Module._load covers static imports. The paths below load theirs with import(), which only a loader hook can replace.
const dynamicMocks: Record<string, string[]> = {
  "../resources/companyData": ["refreshCompanySummaryIfDue"],
  "./discovery": ["indexCompanies"],
  "@/lib/agentContacts/store": ["sendAgentContact"],
  "@/lib/agentContacts/contracts": ["agentContactReceipt"],
  "@/lib/org/agent/webActionTurn": ["dispatchOrgAgentWebActionJob"],
};
const fakes: Record<string, Record<string, unknown>> = ((globalThis as any).__detachedFakes = {});
register(`data:text/javascript,${encodeURIComponent(`
const mocks = ${JSON.stringify(dynamicMocks)};
export async function resolve(specifier, context, next) {
  return mocks[specifier] ? { url: "detached-fake:" + encodeURIComponent(specifier), shortCircuit: true } : next(specifier, context);
}
export async function load(url, context, next) {
  if (!url.startsWith("detached-fake:")) return next(url, context);
  const name = decodeURIComponent(url.slice("detached-fake:".length));
  const source = mocks[name].map((key) =>
    "export const " + key + " = (...args) => globalThis.__detachedFakes[" + JSON.stringify(name) + "]." + key + "(...args);").join("\\n");
  return { format: "module", source, shortCircuit: true };
}
`)}`);

function mockModules(t: test.TestContext, mocks: Record<string, Record<string, unknown>>) {
  const modules = Module as any;
  const original = modules._load;
  t.mock.method(modules, "_load", function (this: unknown, name: string, ...args: any[]) {
    if (mocks[name]) {
      let real = {};
      try { real = original.call(this, name, ...args); } catch { /* a module the mock replaces entirely */ }
      // __esModule makes dynamic import() hand back these named exports.
      return Object.defineProperty({ ...real, ...mocks[name] }, "__esModule", { value: true });
    }
    return original.call(this, name, ...args);
  });
}

test("company preparation does not wait for the search index", async (t) => {
  const indexed: string[][] = [];
  mockModules(t, { "./signals": { checkCompanySignals: async () => "checked" } });
  fakes["../resources/companyData"] = { refreshCompanySummaryIfDue: async () => "refreshed" };
  fakes["./discovery"] = { indexCompanies: (_admin: unknown, options: { ids: string[] }) => { indexed.push(options.ids); return never(); } };
  const { prepareCompany } = await import("./companies/fill");
  const result = await within(prepareCompany({ admin: {} as never, userId: "u1" }, "company-1", new AbortController().signal));
  assert.equal(result.done, true);
  assert.deepEqual(result.value, { summary: "refreshed", signals: "checked" });
  await delay(20);
  assert.deepEqual(indexed, [["company-1"]]);
});

test("contact_company answers once the message is saved, then publishes the job", async (t) => {
  const published: string[] = [];
  fakes["@/lib/agentContacts/store"] = { sendAgentContact: async () => ({ reused: false,
    message: { id: "m1", root_id: "m1", receiver_kind: "company", receiver_job_id: "job-1" } }) };
  fakes["@/lib/agentContacts/contracts"] = { agentContactReceipt: () => ({ modelOutput: "Sent." }) };
  fakes["@/lib/org/agent/webActionTurn"] = { dispatchOrgAgentWebActionJob: (args: { jobId: string }) => { published.push(args.jobId); return never(); } };
  const { getEnabledTalentTools } = await import("@/lib/talentOnboarding/tools");
  const tool = getEnabledTalentTools("chat").find((entry) => entry.name === "contact_company")!;
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) };
  const admin = { rpc: async () => ({ data: null, error: null }), from: () => query };
  const result = await within(Promise.resolve(tool.execute!(
    { recommendationId: "rec-1", relayContent: "Please review." },
    { admin, userId: "11111111-1111-4111-8111-111111111111", conversationId: "22222222-2222-4222-8222-222222222222", userMessageId: 42 } as never
  )));
  assert.equal(result.done, true);
  assert.equal((result.value as { ok: boolean }).ok, true);
  await delay(20);
  assert.deepEqual(published, ["job-1"]);
});

test("saving a requested internal role does not wait for its background evaluation", async (t) => {
  const requested: unknown[] = [];
  mockModules(t, {
    "../profiles/tools": { profileToolContext: (context: any) => ({ admin: context.admin, userId: context.userId, operationId: "op-1", source: {} }) },
    "../roleMaterials/store": { readRoleMaterials: async () => ({ current: null }) },
    "../profiles/store": { readProfileSnapshot: async () => ({ profileId: "p1", revision: 3 }) },
    "../matching/internalEvaluation": { requestInternalRoleEvaluation: (args: unknown) => { requested.push(args); return never(); } },
  });
  const { executeApplyToInternalRole } = await import("./internalApplications/tools");
  const admin = { rpc: async () => ({ data: { recommendationId: "rec-1" }, error: null }) };
  const result = await within(executeApplyToInternalRole({ roleId: "role-1" },
    { admin, userId: "u1", conversationId: "c1" } as never));
  assert.equal(result.done, true);
  assert.equal((result.value as { recommendationId: string }).recommendationId, "rec-1");
  assert.equal((result.value as { assignedMaterial: unknown }).assignedMaterial, null);
  await delay(20);
  assert.equal(requested.length, 1);
  assert.deepEqual([(requested[0] as any).profileId, (requested[0] as any).profileRevision], ["p1", 3]);
});

test("a caller that describes the publication itself can add to a list without reading it twice", async () => {
  const { upsertOpportunities } = await import("./matching/store");
  const reads: string[] = [];
  const admin = {
    rpc: async () => ({ data: { recommendationIds: ["rec-1"] }, error: null }),
    from: (table: string) => { reads.push(table); throw new Error("unexpected read"); },
  };
  const result = await upsertOpportunities({ admin: admin as never, userId: "u1", operationId: "op-1", action: "add",
    matchingId: "m1", items: [{ roleId: "role-1" }], describePublished: false });
  assert.deepEqual(result, { recommendationIds: ["rec-1"] });
  assert.deepEqual(reads, []);
});
