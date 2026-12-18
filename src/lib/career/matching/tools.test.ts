import assert from "node:assert/strict";
import test from "node:test";

test("search_opportunities says postings arrived as text instead of reading the string's own properties", async () => {
  // The tool module constructs LLM and database clients on import; nothing calls them.
  process.env.OPENAI_API_KEY ??= "synthetic-no-network";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "synthetic-no-network";
  const { CAREER_MATCHING_TOOLS } = await import("./tools");
  const admin = { from: () => { throw new Error("no read expected"); } };
  // Observed from a scheduled run: the whole search, top-level fields included, sent as one string.
  const postings = JSON.stringify({ roleTitles: ["Strategic Sourcing Manager"], countries: { US: { weight: 1 } }, limit: 15 });
  for (const input of [{ action: "search", postings }, { action: "search", companies: "AI infrastructure startups" }])
    await assert.rejects(
      CAREER_MATCHING_TOOLS.search_opportunities.execute!(input, { admin, userId: "00000000-0000-0000-0000-000000000001", toolCallId: "call-1" } as never),
      /^Error: (postings|companies) must be an object, not text\. Top-level arguments stay outside it\.$/
    );
});

test("an archive without a list takes the opportunity off every list, so it leaves what the person sees (#191)", async () => {
  process.env.OPENAI_API_KEY ??= "synthetic-no-network";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "synthetic-no-network";
  const { CAREER_MATCHING_TOOLS } = await import("./tools");
  const commands: Record<string, any>[] = [];
  const admin = {
    from: () => { throw new Error("no read expected"); },
    rpc: async (name: string, input: Record<string, any>) => {
      assert.equal(name, "write_career_opportunities");
      commands.push(input.p_command);
      return { data: { action: input.p_command.action, recommendationIds: [] }, error: null };
    },
  };
  const context = { admin, userId: "00000000-0000-0000-0000-000000000001", toolCallId: "call-1", researchMatchingId: "working-matching" } as never;
  const write = (input: Record<string, unknown>) => CAREER_MATCHING_TOOLS.upsert_opportunities.execute!(input, context);
  const items = [{ roleId: "00000000-0000-4000-8000-000000000002" }];

  // Observed 12/17: the posting joined the list this request was working on, then an archive without a list
  // closed only the default list, and the history read shows a posting while any list still has it.
  await write({ action: "archive", items });
  assert.equal(commands[0].allLists, true, "the archive reaches the working list too");
  assert.equal(commands[0].matchingId, undefined);

  // A named list, a list snapshot, or an explicit choice stays as Harper wrote it.
  await write({ action: "archive", matchingId: "named-matching", items });
  assert.equal(commands[1].matchingId, "named-matching");
  assert.equal(commands[1].allLists, undefined);
  await write({ action: "archive", expectedRevision: "default-list-revision", items });
  assert.equal(commands[2].allLists, undefined, "a revision read for the default list is checked against that list");
  await write({ action: "archive", allLists: false, items });
  assert.equal(commands[3].allLists, false);

  // Adding is unchanged: it joins the list this request is working on.
  await write({ action: "add", items });
  assert.equal(commands[4].matchingId, "working-matching");
  assert.equal(commands[4].allLists, undefined);
});
