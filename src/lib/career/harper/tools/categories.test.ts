/** Categories in the opportunity tools: who is offered the parameters, which postings `work` finds, and what goes into a category. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { categoriesOf, categoryAt, categoryPage, makeCategory } from "@/lib/connections/categories";
import { LocalConnectionStore } from "@/lib/connections/localStore";
import { makeRequest, outsideName, requestFile, startLooking } from "@/lib/connections/requests";
import { setConnectionStore, turnConnectionsOn } from "@/lib/connections/store";
import { besideJob, scoringScope } from "@/lib/career/matching/workBesideJob";
import { workConditions } from "./categories";
import { executeHarperTool, resolveHarperTools, type HarperToolContext } from "./registry";
import { USER, recordLegacyCalls, toolContext } from "./testSupport";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const ROLE = id("a"), ROLE2 = id("b"), REC = id("c"), COMPANY = id("d"), BORA = id("9");
type Row = Record<string, any>;

async function setup(options: { connections?: boolean; within?: string; tables?: Record<string, Row[]>; responses?: Record<string, (input: Row) => unknown> } = {}) {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "category-tools-")));
  setConnectionStore(store);
  await turnConnectionsOn(store, USER);
  const tables = {
    talent_opportunity_recommendation: [{ id: REC, talent_id: USER, role_id: ROLE, company_workspace_id: COMPANY }],
    company_roles: [{ role_id: ROLE, source_type: "external" }, { role_id: ROLE2, source_type: "external" }],
    company_workspace: [{ company_workspace_id: COMPANY }], talent_users: [{ user_id: USER, name: "Ara", email: "ara@a.test" }], talent_experiences: [], talent_setting: [],
    ...options.tables,
  };
  const recorder = recordLegacyCalls(options.responses);
  const run = async (name: string, input: Record<string, unknown>) => {
    const context = toolContext({ tables }) as unknown as Row;
    context.workspace.scope = { connections: options.connections ?? true, within: options.within };
    return await executeHarperTool(name, input, context as HarperToolContext) as Row;
  };
  return { store, run, calls: recorder.calls };
}

test("only a person with connections is offered categories and kinds of work", async () => {
  const offered = (connections: boolean) => Object.fromEntries(resolveHarperTools({ channel: "web_chat", delegated: false, connections }).tools
    .map(tool => [tool.function.name, tool.function as unknown as Row]));
  const off = offered(false), on = offered(true);
  assert.doesNotMatch(JSON.stringify([off.search_opportunities, off.upsert_opportunities]), /categor|"work"/);
  assert.deepEqual(on.search_opportunities.parameters.properties.work.items.enum, ["full_time", "part_time", "contract", "internship"]);
  assert.ok(on.upsert_opportunities.parameters.properties.items.items.properties.category);
  assert.ok(on.upsert_opportunities.description.startsWith(off.upsert_opportunities.description), "the rest of the tool reads the same");
  // Every other tool the two share is the same, byte for byte.
  for (const name of Object.keys(off)) if (!["search_opportunities", "upsert_opportunities"].includes(name)) assert.deepEqual(on[name], off[name], name);
});

test("work leaves full-time postings out only when it does not name them, and the scorer then reads another yardstick", async () => {
  const { buildRoleTableSearchSql } = await import("@/lib/externalRecommendationsV2/roleSearchSql");
  assert.deepEqual(workConditions([]), {});
  assert.deepEqual(workConditions(["full_time", "contract"]), { includeContract: true });
  assert.deepEqual(workConditions(["part_time", "contract"]), { includeContract: true, includeParttime: true, includeFulltime: false });
  assert.throws(() => workConditions(["freelance"]), /work takes full_time, part_time, contract, internship/);
  const plan = { countries: [{ countryCode: "KR", weight: 1, remoteOnly: false }], ftsKeywords: [{ terms: ["backend"], weight: 1 }], roleTitles: ["Backend"], includeRemote: true, remoteOnly: false,
    includeContract: false, includeParttime: false, includeIntern: false, isPreferEntry: 0 as const, searchIntentSummary: "", postingRecency: null };
  const sql = (over: object) => buildRoleTableSearchSql({ plan: { ...plan, ...over } as Parameters<typeof buildRoleTableSearchSql>[0]["plan"], vector: Array(1536).fill(0), userId: USER, blockedCompanies: [] });
  assert.doesNotMatch(sql({}), /s\.is_contract OR|\(s\.is_/);
  assert.match(sql(workConditions(["contract", "part_time"])), /NOT s\.is_intern[\s\S]*\(s\.is_parttime OR s\.is_contract\)/);
  assert.match(sql(workConditions(["internship"])), /NOT s\.is_parttime AND NOT s\.is_contract AND \(s\.is_intern\)/);
  assert.equal(besideJob(null), false);
  assert.equal(scoringScope({ includeFulltime: undefined }, "Seoul only"), "Seoul only");
  const beside = scoringScope({ includeFulltime: false }, "Seoul only")!;
  assert.ok(beside.endsWith("\n\nSeoul only"));
  assert.match(beside, /beside/i);
});

test("a published item goes into the category it names; one alone puts there what is already published", async () => {
  const { store, run, calls } = await setup();
  const { name } = await makeCategory(store, { personId: USER, title: "AI Engineer", text: "" });
  const both = await run("upsert_opportunities", { items: [
    { target: ROLE, explanation: "좋은 팀이에요", category: `categories/${name}.md` }, { target: COMPANY, explanation: "곧 뽑을 회사예요", category: "AI Engineer" },
  ] });
  // The recorded writer saves nothing, so what is placed is what the tables already hold: the role, not the company.
  assert.equal((await categoryAt(store, USER, name)).items.map(item => item.ref).join(), `role:${ROLE}`);
  assert.match(both.modelOutput, /In categories\/ai-engineer\.md\./);
  assert.match(both.modelOutput, /Not put in categories\/ai-engineer\.md: It is not among their opportunities yet/);
  assert.equal(calls.length, 1, "publishing is still one write");
  assert.equal(JSON.stringify(calls).includes("category"), false, "the writer never sees the category");
  await makeCategory(store, { personId: USER, title: "주말 일", text: "" });
  const alone = await run("upsert_opportunities", { items: [{ target: REC, category: "주말 일" }] });
  assert.match(alone.modelOutput, /In categories\/주말-일\.md\./);
  assert.equal(calls.length, 1, "nothing is published again");
  await assert.rejects(run("upsert_opportunities", { items: [{ target: ROLE2, category: "주말 일" }] }), /not among their opportunities yet/);
  // A category that does not exist stops the item before anything is published.
  await assert.rejects(run("upsert_opportunities", { items: [{ target: ROLE, explanation: "x", category: "없는 곳" }] }), /They have categories\/ai-engineer\.md, categories\/주말-일\.md/);
  assert.equal(calls.length, 1);
});

test("a request that is open or reached them goes in with its reason and nothing else", async () => {
  const { store, run, calls } = await setup({ tables: { talent_users: [{ user_id: USER, name: "Ara", email: "ara@a.test" }, { user_id: BORA, name: "Bora", email: "bora@b.test" }] } });
  await turnConnectionsOn(store, BORA);
  const request = await makeRequest(store, { home: { kind: "person", id: BORA }, actorId: BORA, slug: "one-hour" });
  await store.writeFile(requestFile(request.id, "SHARE.md"), "한 시간만 이야기를 들려주실 분", null, BORA);
  const { name } = await makeCategory(store, { personId: USER, title: "가벼운 일", text: "" });
  const file = `open/${outsideName(request)}.md`;
  const put = (over: object = {}) => run("upsert_opportunities", { items: [{ target: file, category: name, explanation: "이 일을 해 보셨어요", ...over }] });
  const refused = async (over: object | undefined, why: RegExp) => { const result = await put(over); assert.equal(result.ok, false); assert.match(result.modelOutput, why); };
  await refused(undefined, /is not a request waiting for this person/);
  await startLooking(store, { requestId: request.id, reach: "open", actorId: BORA, byPerson: true });
  assert.match((await put()).modelOutput, /In categories\/가벼운-일\.md\./);
  await refused({ rank: 1 }, /rank does not apply to it/);
  assert.deepEqual((await categoriesOf(store, USER))[0].items.map(item => [item.ref, item.why]), [[file, "이 일을 해 보셨어요"]]);
  // Without a category an open request goes on the list of everything, and only with why it is for them: the page shows no other open request.
  await refused({ category: undefined, explanation: "" }, /goes on their page with explanation/);
  assert.match((await put({ category: undefined })).modelOutput, /\nOn the list of everything/);
  assert.match((await put({ category: undefined })).modelOutput, /\nAlready on the list of everything/);
  assert.deepEqual((await categoryPage(store, USER)).items?.map(item => [item.ref, item.why]), [[file, "이 일을 해 보셨어요"]]);
  assert.equal(calls.length, 0);
});

test("without connections, or inside a room, a category is refused", async () => {
  for (const options of [{ connections: false }, { within: "rooms/hiring/" }]) {
    const { store, run } = await setup(options);
    await makeCategory(store, { personId: USER, title: "AI Engineer", text: "" });
    await assert.rejects(run("upsert_opportunities", { items: [{ target: REC, category: "AI Engineer" }] }), /has no categories/);
  }
});
