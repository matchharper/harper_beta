import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { classifyOpportunityId } from "./shared";
import { executeRoleContext } from "./opportunities";
import { recordLegacyCalls, toolContext, USER } from "./testSupport";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Slows every table read and counts how many are in flight at once. */
function slowReads(context: ReturnType<typeof toolContext>) {
  const admin = context.admin as any;
  const from = admin.from.bind(admin);
  const seen = { inFlight: 0, peak: 0, reads: [] as string[] };
  admin.from = (name: string) => {
    const builder = from(name);
    const then = builder.then.bind(builder);
    builder.then = (resolve: any, reject: any) => {
      seen.reads.push(name);
      seen.peak = Math.max(seen.peak, ++seen.inFlight);
      return delay(15).then(() => { seen.inFlight--; return then(resolve, reject); });
    };
    const single = builder.maybeSingle.bind(builder);
    builder.maybeSingle = () => {
      seen.reads.push(name);
      seen.peak = Math.max(seen.peak, ++seen.inFlight);
      return delay(15).then(() => { seen.inFlight--; return single(); });
    };
    return builder;
  };
  return seen;
}

test("upsert_company resolves its entries together and each company or source once", async () => {
  const { calls } = recordLegacyCalls();
  const { COMPANY_TOOLS } = await import("./companies");
  const upsert = COMPANY_TOOLS.find((tool) => tool.name === "upsert_company")!;
  const context = toolContext({ tables: {
    documents: [{ id: id(90), url: "https://a.example/about", source_scope: "public", markdown: "About A", current_observation_id: "o1" }],
    company_workspace: [{ company_workspace_id: id(1) }, { company_workspace_id: id(2) }],
  } });
  const seen = slowReads(context);
  const entry = (company: string, label: string, source = "https://a.example/about") =>
    ({ company, label, content: `${label} text`, sources: [source] });

  const result: any = await upsert.execute({ entries: [
    entry(id(1), "summary"), entry(id(1), "funding"), entry(id(2), "summary"),
    entry(id(2), "team", "https://unread.example/page"),
  ] }, context);

  assert.deepEqual(calls[0].input.entries.map((e: any) => [e.target.id, e.label]),
    [[id(1), "summary"], [id(1), "funding"], [id(2), "summary"], [id(2), "team"]], "entry order is kept");
  // A URL with no saved page is still a source: its version records the URL alone.
  assert.deepEqual(calls[0].input.entries[3].sourceRefs,
    [{ kind: "web_resource", id: "501", revision: "observation:https://unread.example/page" }]);
  assert.doesNotMatch(String(result.modelOutput), /not saved/);
  assert.ok(seen.peak > 1, "independent lookups run together");
  assert.equal(seen.reads.filter((name) => name === "company_workspace").length, 2, "one lookup per company");
  assert.equal(seen.reads.filter((name) => name === "documents").length, 2, "one lookup per source");
});

test("classifying an ID reads the three places together and keeps their priority", async () => {
  const context = toolContext({ tables: {
    talent_opportunity_recommendation: [{ id: id(5), talent_id: USER }],
    company_roles: [{ role_id: id(5) }, { role_id: id(6) }],
    company_workspace: [{ company_workspace_id: id(7) }],
  } });
  const seen = slowReads(context);
  assert.equal(await classifyOpportunityId(context, id(5)), "recommendation");
  assert.equal(seen.peak, 3);
  assert.equal(await classifyOpportunityId(context, id(6)), "role");
  assert.equal(await classifyOpportunityId(context, id(7)), "company");
  assert.equal(await classifyOpportunityId(context, id(8)), undefined);
});

test("posting URLs are looked up together and keep the order they were given", async () => {
  const { calls } = recordLegacyCalls();
  const context = toolContext({ tables: { company_roles: [
    { role_id: id(1), external_jd_url: "https://jobs.example/1" }, { role_id: id(2), external_jd_url: "https://jobs.example/2" },
  ] } });
  const seen = slowReads(context);
  const result: any = await executeRoleContext({ roles: ["https://jobs.example/2", "nothing", "https://jobs.example/1", "https://jobs.example/9"] }, context);
  assert.deepEqual(calls[0].input.roleIds, [id(2), id(1)]);
  assert.match(result.modelOutput, /"nothing": not a role ID[\s\S]*jobs\.example\/9: no saved posting/);
  assert.equal(seen.peak, 3);
});
