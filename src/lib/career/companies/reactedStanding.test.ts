import assert from "node:assert/strict";
import test from "node:test";
import { readReactedStanding } from "./reactedStanding";

test("a reacted company's role shows pay stored only as amounts, with its currency and period", async () => {
  const role = (id: string, company: string, extra: Record<string, unknown> = {}) => ({
    role_id: id, name: id, company_workspace_id: company, source_type: "external",
    salary_min: 80000000, salary_max: 110000000, salary_currency: "KRW", salary_period: "year", ...extra,
  });
  const rows: Record<string, unknown[]> = {
    company_roles: [role("asked", "target"), role("amounts", "a"), role("no-currency", "b", { salary_currency: null })],
    talent_opportunity_recommendation: [{ role_id: "amounts", feedback: "like" }, { role_id: "no-currency", feedback: "like" }],
    company_workspace: [{ company_workspace_id: "target", company_name: "Target" }, { company_workspace_id: "a", company_name: "Amounts Co" },
      { company_workspace_id: "b", company_name: "Bare Co" }],
  };
  const admin = {
    rpc: async () => ({ data: [], error: null }),
    from(table: string) {
      const q: any = { then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve); } };
      for (const step of ["select", "eq", "or", "order", "limit", "in", "gte"]) q[step] = () => q;
      return q;
    },
  };
  const text = await readReactedStanding(admin as any, "user", ["asked"]);
  assert.match(text, /^- Amounts Co, amounts \(liked\): posted pay year 80000000-110000000 KRW · /m);
  assert.doesNotMatch(text, /Bare Co, no-currency \(liked\): posted pay/);
});
