import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { indexCareerJobLink } from "./jobLinkImportServer";

const ROLE_ID = "5de53c9d-48ab-460c-82aa-5b2f9ba81e40";
const URL_ = "https://boards.greenhouse.io/example/jobs/123";
const VECTOR = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));

/** The directory has no earlier copy; the index RPC creates the role without a vector. */
function directory() {
  const writes: { name: string; args: Record<string, unknown> }[] = [];
  const unvectored: { role_id: string; name: string }[] = [];
  const admin = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const result = () => {
        const wanted = filters.role_id as string[] | undefined;
        return {
          data:
            table === "company_roles" && filters.title_embedding === null
              ? unvectored.filter(
                  (role) => !wanted || wanted.includes(role.role_id)
                )
              : [],
          error: null,
        };
      };
      const query: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
        abortSignal: async () => result(),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(result()).then(resolve),
      };
      for (const method of [
        "select",
        "eq",
        "like",
        "ilike",
        "not",
        "order",
        "limit",
        "gt",
      ])
        query[method] = () => query;
      for (const method of ["in", "is"])
        query[method] = (column: string, value: unknown) => {
          filters[column] = value;
          return query;
        };
      return query;
    },
    rpc(name: string, args: Record<string, unknown>) {
      writes.push({ name, args });
      let data: unknown = null;
      if (name === "career_capture_public_source_v1")
        data = { documentId: 1, observationId: "observation" };
      if (name === "career_index_public_job_v1") {
        const posting = args.p_role as { title: string };
        unvectored.push({ role_id: ROLE_ID, name: posting.title });
        data = { roleId: ROLE_ID, createdRole: true };
      }
      if (name === "save_role_title_embeddings") data = 1;
      if (name === "career_company_for_talent_v1")
        data = { status: "private", companyRef: { kind: "company_workspace", id: "workspace" } };
      const response = { data, error: null };
      return {
        abortSignal: async () => response,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(response).then(resolve),
      };
    },
  } as unknown as TalentAdminClient;
  return { admin, writes };
}

function network(t: TestContext, embeddingStatus = 200) {
  const previous = {
    exa: process.env.EXA_API_KEY,
    openai: process.env.OPENAI_API_KEY,
  };
  delete process.env.EXA_API_KEY;
  process.env.OPENAI_API_KEY = "unit-test";
  t.after(() => {
    if (previous.exa === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = previous.exa;
    if (previous.openai === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous.openai;
  });
  const embedded: string[][] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: unknown, init?: RequestInit) => {
      if (String(url).startsWith("https://boards-api.greenhouse.io/"))
        return new Response(
          JSON.stringify({
            title: "Platform Engineer",
            company_name: "Example",
            content: "Build the platform.",
            location: { name: "Seoul" },
          })
        );
      assert.equal(String(url), "https://api.openai.com/v1/embeddings");
      const input = JSON.parse(String(init?.body)).input as string[];
      embedded.push(input);
      if (embeddingStatus !== 200)
        return new Response("{}", { status: embeddingStatus });
      return new Response(
        JSON.stringify({
          data: input.map((_title, index) => ({ index, embedding: VECTOR })),
          usage: {},
        })
      );
    }
  );
  return embedded;
}

test("directory indexing saves the title vector of the indexed role", async (t) => {
  const { admin, writes } = directory();
  const embedded = network(t);
  const indexed = await indexCareerJobLink({ admin, talentId: "00000000-0000-4000-a000-000000000001", url: URL_ });
  assert.equal(indexed.roleId, ROLE_ID);
  assert.deepEqual(embedded, [["Platform Engineer"]]);
  assert.deepEqual(
    writes.map((write) => write.name),
    [
      "career_capture_public_source_v1",
      "career_company_for_talent_v1",
      "career_index_public_job_v1",
      "save_role_title_embeddings",
    ]
  );
  assert.equal(writes[1].args.p_talent_id, "00000000-0000-4000-a000-000000000001");
  assert.deepEqual(writes[3].args.p_rows, [
    { roleId: ROLE_ID, title: "Platform Engineer", embedding: VECTOR },
  ]);
});

test("a failed title vector keeps the indexed posting", async (t) => {
  const { admin, writes } = directory();
  const embedded = network(t, 401);
  const logged = t.mock.method(console, "error", () => {});
  const indexed = await indexCareerJobLink({ admin, talentId: "00000000-0000-4000-a000-000000000001", url: URL_ });
  assert.equal(indexed.roleId, ROLE_ID);
  assert.equal(embedded.length, 1);
  assert.ok(
    !writes.some((write) => write.name === "save_role_title_embeddings")
  );
  assert.equal(logged.mock.callCount(), 1);
});
