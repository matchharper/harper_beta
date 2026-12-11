import assert from "node:assert/strict";
import test from "node:test";
import { formatResource, readResource } from "./read";

const workspaceId = "00000000-0000-4000-8000-000000000401";

test("a company workspace Harper reads is titled with the company's real name, not the alias its postings carry outside", async () => {
  const availability: unknown[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      assert.equal(name, "career_resource_available_v1");
      availability.push(args.p_ref);
      return { data: true, error: null };
    },
    from(table: string) {
      assert.equal(table, "company_workspace");
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({
          data: {
            company_name: "Northwind Labs",
            published_name: "Seoul AI agent startup",
            company_description: "Builds AI agents for logistics teams.",
            homepage_url: "https://northwind.example",
            linkedin_url: null,
          },
          error: null,
        }),
      };
      return query;
    },
  } as any;
  const item = await readResource(
    { admin, userId: "00000000-0000-4000-8000-000000000001" },
    { kind: "company_workspace", id: workspaceId }
  );
  assert.equal(availability.length, 1);
  assert.equal(item.status, "available");
  assert.equal(item.title, "Northwind Labs");
  assert.doesNotMatch(formatResource(item), /Seoul AI agent startup/);
});
