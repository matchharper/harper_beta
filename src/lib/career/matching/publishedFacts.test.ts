import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { describePublishedOpportunities } from "./publishedFacts";

test("a publication's pay lines and employer cards are read together", async () => {
  const log: string[] = [];
  const rows: Record<string, Record<string, unknown>[]> = {
    talent_opportunity_recommendation: [{ id: "rec-1", role_id: "role-1", company_workspace_id: null }],
    company_roles: [{ role_id: "role-1", name: "Backend Engineer", source_type: "external", company_workspace_id: "w1", salary_range: "USD 100k" }],
    company_workspace: [{ company_workspace_id: "w1", company_name: "Acme" }],
  };
  const admin = {
    from(table: string) {
      const builder: any = {
        select: () => builder, eq: () => builder, in: () => builder, gte: () => builder, order: () => builder,
        then: (resolve: any, reject: any) => delay(15).then(() => { log.push(`answered ${table}`); return { data: rows[table] ?? [], error: null }; }).then(resolve, reject),
      };
      return new Proxy(builder, { get: (target, key) => { if (key === "select") log.push(`read ${table}`); return target[key as string]; } });
    },
    rpc: async () => ({ data: [], error: null }),
  };
  const text = await describePublishedOpportunities({ admin: admin as never, userId: "u1" }, ["rec-1"]);
  assert.match(text ?? "", /Backend Engineer @ Acme: Pay disclosed by the employer: USD 100k/);
  // The employer-card read of the same publication starts before the pay-line role read answers.
  const reads = log.map((entry, index) => [entry, index] as const).filter(([entry]) => entry === "read talent_opportunity_recommendation");
  assert.equal(reads.length, 2);
  assert.ok(reads[1][1] < log.indexOf("answered company_roles"), log.join(", "));
});
