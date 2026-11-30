import assert from "node:assert/strict";
import Module, { register } from "node:module";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

// get_role_context reads what doesn't depend on each other at the same time.
const log: string[] = [];
const step = async <T,>(name: string, value: T) => {
  log.push(`start ${name}`);
  await delay(15);
  log.push(`end ${name}`);
  return value;
};
const together = (first: string, second: string) =>
  assert.ok(log.indexOf(`start ${second}`) !== -1 && log.indexOf(`start ${second}`) < log.indexOf(`end ${first}`), log.join(", "));

// The executor loads these with import(), which only a loader hook can replace.
const dynamicMocks: Record<string, string[]> = {
  "@/lib/career/resources/companyData": ["readCompanyProjections", "formatCompanyTargets"],
  "@/lib/career/companies/card": ["readCompanyCards"],
  "@/lib/career/companies/reactedStanding": ["readReactedStanding"],
};
(globalThis as any).__roleContextFakes = {
  "@/lib/career/resources/companyData": {
    readCompanyProjections: () => step("company records", new Map([["role-ext", { companyRef: { id: "w1" } }]])),
    formatCompanyTargets: () => "company facts",
  },
  "@/lib/career/companies/card": { readCompanyCards: () => step("cards", new Map([["w1", {}]])) },
  "@/lib/career/companies/reactedStanding": { readReactedStanding: () => step("standing", "reacted standing") },
};
register(`data:text/javascript,${encodeURIComponent(`
const mocks = ${JSON.stringify(dynamicMocks)};
export async function resolve(specifier, context, next) {
  return mocks[specifier] ? { url: "role-context-fake:" + encodeURIComponent(specifier), shortCircuit: true } : next(specifier, context);
}
export async function load(url, context, next) {
  if (!url.startsWith("role-context-fake:")) return next(url, context);
  const name = decodeURIComponent(url.slice("role-context-fake:".length));
  const source = mocks[name].map((key) =>
    "export const " + key + " = (...args) => globalThis.__roleContextFakes[" + JSON.stringify(name) + "]." + key + "(...args);").join("\\n");
  return { format: "module", source, shortCircuit: true };
}
`)}`);

const EXTERNAL = "11111111-1111-4111-8111-111111111111";
const INTERNAL = "22222222-2222-4222-8222-222222222222";

test("history and company-written roles are read together, then the cards beside the reacted companies", async (t) => {
  const modules = Module as any;
  const original = modules._load;
  t.mock.method(modules, "_load", function (this: unknown, name: string, ...args: any[]) {
    if (name !== "@/lib/talentOpportunity") return original.call(this, name, ...args);
    return { ...original.call(this, name, ...args), fetchTalentOpportunityHistoryByIds: () => step("history", []) };
  });
  const { getEnabledTalentTools } = await import("./tools");
  const tool = getEnabledTalentTools("chat").find((entry) => entry.name === "get_role_context")!;
  const rows: Record<string, unknown[]> = {
    company_roles: [{ role_id: EXTERNAL, name: "Engineer", source_type: "external" }, { role_id: INTERNAL, name: "PM", source_type: "internal" }],
    talent_opportunity_recommendation: [{ id: "rec-1", role_id: EXTERNAL }],
  };
  const admin = {
    from(table: string) {
      const builder: any = { select: () => builder, in: () => builder, eq: () => builder, order: () => builder,
        then: (resolve: any, reject: any) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve, reject) };
      return builder;
    },
    rpc: () => step("company-written role", { data: { name: "PM", companyName: "Acme" }, error: null }),
  };
  const result: any = await tool.execute!({ roleIds: [EXTERNAL, INTERNAL] }, { admin, userId: "u1" } as never);
  together("history", "company-written role");
  together("cards", "standing");
  assert.ok(log.indexOf("start cards") > log.indexOf("end company records"), "cards follow any research the records read did");
  assert.match(result.modelOutput, /company facts\n\nreacted standing$/);
  assert.deepEqual(result.companiesShown, ["w1"]);
});
