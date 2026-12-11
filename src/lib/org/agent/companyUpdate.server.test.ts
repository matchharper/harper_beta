import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

/** composeCompanyUpdate with fakes for the database, the company-side writer and the rest of its imports. */
function harness(workspace: { company_name: string; published_name: string | null }) {
  const prompts: Array<Record<string, unknown>> = [];
  const replies: Array<Record<string, unknown>> = [];
  const admin = {
    from(table: string) {
      assert.equal(table, "company_workspace");
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: workspace, error: null }),
      };
      return query;
    },
  };
  const unused = () => {
    throw new Error("Not used by composeCompanyUpdate");
  };
  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "../requestScope.server": { deferOrgResponseWork: unused },
    "@/lib/server/candidateAccess": { getSupabaseAdmin: () => admin },
    "./webActionTurn": { enqueueOrgAgentWebActionTurn: unused, dispatchOrgAgentWebActionJob: unused },
    "../server": { assertOrgWorkspacePermission: unused },
    "../workspaceLocale.server": { getOrgWorkspaceLocale: async () => "ko" },
    "./companyUpdate": {
      buildCompanyUpdatePrompt: (context: Record<string, unknown>) => {
        prompts.push(context);
        return "company update prompt";
      },
    },
    "../slackHarper": {
      getHarperSlackMessagePermalink: unused,
      resolveHarperSlackInteractionContext: unused,
      sendHarperWorkspaceSlackMessage: unused,
    },
    "../onboarding": { buildSlackChannelLinks: unused },
    "./modelConfig": { getSlackOrgAgentModel: () => "slack-model" },
    "./chat": {
      generateOrgAgentBackgroundResultReply: async (args: Record<string, unknown>) => {
        replies.push(args);
        return { text: "reply" };
      },
    },
  };
  const source = ts.transpileModule(
    readFileSync(new URL("./companyUpdate.server.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText;
  const loaded = { exports: {} as { composeCompanyUpdate: (args: Record<string, unknown>) => Promise<unknown> } };
  vm.runInNewContext(source, {
    module: loaded,
    exports: loaded.exports,
    console,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });
  return { compose: loaded.exports.composeCompanyUpdate, prompts, replies };
}

test("the company's own update calls it by its real name, not the alias its postings carry outside", async () => {
  const h = harness({ company_name: "Northwind Labs", published_name: "Seoul AI agent startup" });
  await h.compose({
    workspaceId: "00000000-0000-4000-8000-000000000301",
    roleIds: [],
    purpose: "Tell the company that new candidates are ready.",
    facts: {},
    candidateTargets: [],
  });
  assert.equal(h.prompts.length, 1);
  assert.equal(h.prompts[0].companyName, "Northwind Labs");
  assert.equal(h.replies.length, 1);
  assert.equal(h.replies[0].companyName, "Northwind Labs");
  assert.equal((h.replies[0].companyUpdateContext as { companyName: string }).companyName, "Northwind Labs");
});
