/**
 * Found work from Harper's side to the person's page: the folder Harper lists, reads and searches, putting one on the
 * page with upsert_opportunities, what the page then shows, and the person's answer taking it off the waiting list.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { categoriesOf, categoryPage, categoryStandings, makeCategory } from "@/lib/connections/categories";
import { answerFound, foundName, foundPath, foundState } from "@/lib/connections/found";
import { LocalConnectionStore } from "@/lib/connections/localStore";
import { setPeopleEmbedder } from "@/lib/connections/peopleSearch";
import { screenAct, screenOverview } from "@/lib/connections/screens";
import { setConnectionStore, turnConnectionsOn } from "@/lib/connections/store";
import { executeHarperTool, type HarperToolContext } from "@/lib/career/harper/tools/registry";
import { USER, toolContext } from "@/lib/career/harper/tools/testSupport";
import { FakeAdmin } from "../testSupport";
import type { WorkspaceScope } from "../types";
import { FOUND_INDEX_LINE, foundAdapter, foundForDefaultRun, foundSeen, foundToWeigh } from "./found";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

type Row = Record<string, any>;
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const ref = (n: number) => foundPath(foundName(id(n)));

const item = (n: number, over: Row = {}): Row => ({
  id: id(n), source: "wishket", source_url: `https://board.test/${n}`, canonical_url: null, apply_url: null, stage: "itemized", status: "open",
  title: `Work ${n}`, kind: "freelance", poster_type: "company", poster_name: `Poster ${n}`, summary: null, pay: { text: "시급 3만원" }, pay_min: 30000, pay_max: 30000,
  pay_currency: "KRW", pay_period: "hour", location_text: null, work_mode: "remote", country_code: "KR", countries: [], worldwide: null,
  hours_per_week: 8, time_slots: ["weekend"], duration_text: null, deadline: null, deadline_open_ended: true, posted_at: "2026-12-20T03:00:00Z",
  member_view: "apply_link", platform: "위시켓", language: "ko", requirements: null, role_id: null, extra: {}, ...over,
});

async function setup(rows: Row[]) {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "found-adapter-")));
  setConnectionStore(store);
  await turnConnectionsOn(store, USER);
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const tables: Record<string, Row[]> = {
    talent_users: [{ user_id: USER, name: "Ara Kim", email: "ara@a.test", headline: "Data analyst", location: "Seoul" }],
    talent_setting: [{ user_id: USER, profile_visibility: "open", engagement_types: ["fractional"], blocked_companies: [] }],
    talent_experiences: [], talent_educations: [], talent_location_facets: [{ talent_id: USER, country_code: "KR" }],
    talent_opportunity_recommendation: [], found_posts: rows,
  };
  // The database filters and orders (connections/found.database.test.ts); here it leaves out what the SQL names and keeps the order given.
  const rpcs = { search_external_roles_v2: (args: Row) => rows.filter(row => !String(args.p_sql).includes(`'${foundName(row.id)}'`) && row.status === "open")
    .filter(row => !/ILIKE/.test(String(args.p_sql)) || new RegExp(`ILIKE '%${row.title.split(" ")[0]}%'`, "i").test(String(args.p_sql)))
    .map((row, index) => ({ ...row, closeness: 0.9 - index * 0.1 })) };
  const admin = new FakeAdmin(tables, rpcs);
  const scope = (connections = true): WorkspaceScope => ({
    admin: admin.asClient(), userId: USER, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections, inlineViews: true,
  });
  const run = async (name: string, input: Row) => {
    const context = toolContext({ tables }) as unknown as Row;
    // The workspace's stand-in answers the filters and the SQL function found work is read with.
    context.admin = admin.asClient();
    context.workspace.scope = { connections: true };
    return await executeHarperTool(name, input, context as HarperToolContext) as Row;
  };
  return { store, admin, scope, run, tables };
}

test("the folder: closest first without what is on the page, a file by name, words by search, and none of it without connections", async () => {
  const { store, scope } = await setup([item(1, { title: "Dashboard work" }), item(2, { title: "Translation of a manual" }), item(3, { status: "closed" })]);
  const listed = await foundAdapter.list!(scope(), "found/");
  assert.deepEqual(listed.entries.map(entry => entry.path), [ref(1), ref(2)]);
  assert.match(listed.entries[0].description, /^Dashboard work · Poster 1 · freelance project · pay: KRW 30,000 an hour/);
  const file = await foundAdapter.read(scope(), ref(1));
  assert.equal(file.writable, "none");
  assert.match(file.text, /## Dashboard work\n- Kind: freelance project\n- Posted by: Poster 1\n- Pay: KRW 30,000 an hour\n- Time: about 8 hours a week · weekends\n/);
  assert.match(file.text, /Posted 2026-12-20 · open until filled/);
  await assert.rejects(foundAdapter.read(scope(), ref(3)), /not found|does not exist|no such/i);
  const hits = await foundAdapter.search!(scope(), { query: "Translation" });
  assert.deepEqual(hits.map(hit => hit.path), [ref(2)]);
  assert.equal(foundAdapter.hidden!(scope(false)), true);
  await assert.rejects(foundAdapter.list!(scope(false), "found/"));
  assert.deepEqual(await foundAdapter.search!(scope(false), { query: "Translation" }), []);
  assert.deepEqual(await foundSeen(store, USER), []);
  // The line every input carries reads nothing, and says nothing of how Harper looks for people.
  assert.doesNotMatch(FOUND_INDEX_LINE, /\d|beyond|not members|widen|wider|headhunt|outside Harper/i);
  assert.doesNotMatch(`${foundAdapter.description}\n${file.text}`, /beyond|not members|widen|wider|headhunt|outside Harper/i);
  setPeopleEmbedder(null);
});

test("Harper puts one on the page with why it is for them; the page shows it; their answer takes it off and it is not offered again", async () => {
  const { store, admin, scope, run } = await setup([item(1, { title: "Dashboard work" }), item(2, { title: "Translation of a manual" })]);
  const category = await makeCategory(store, { personId: USER, title: "주말에 하는 일", text: "토·일 원격" });
  // Without a line on why, with a posting's parameters, or for one that is not open: refused with what to do instead.
  const refused = await run("upsert_opportunities", { items: [{ target: ref(1) }, { target: ref(2), explanation: "x", rank: 1 }, { target: "found/ffffffffffff.md", explanation: "x" }] });
  assert.equal(refused.ok, false);
  assert.match(refused.modelOutput, /goes on their page with explanation/);
  assert.match(refused.modelOutput, /rank does not apply to it/);
  assert.match(refused.modelOutput, /is not found work that is open now/);
  const placed = await run("upsert_opportunities", { items: [
    { target: ref(1), explanation: "주말에 원격으로 할 수 있는 대시보드 일이에요.", category: `categories/${category.name}.md` },
    { target: `/${ref(2)}`, explanation: "영어 매뉴얼 번역, 시급이 적혀 있어요." },
  ] });
  assert.equal(placed.ok, true, placed.modelOutput);
  assert.match(placed.modelOutput, new RegExp(`In categories/${category.name}\\.md\\.`));
  assert.match(placed.modelOutput, /On the list of everything on their opportunities page\./);
  assert.deepEqual((await categoriesOf(store, USER))[0].items.map(entry => entry.ref), [ref(1)]);
  assert.deepEqual((await categoryPage(store, USER)).items?.map(entry => entry.ref), [ref(2)]);
  assert.equal((admin.tables.talent_opportunity_recommendation ?? []).length, 0, "no recommendation row is written for found work");

  const session = { admin: admin.asClient(), store, personId: USER };
  const overview = await screenOverview(session, "ara@a.test");
  assert.ok(overview.on);
  assert.deepEqual(overview.found.map(entry => entry.title).sort(), ["Dashboard work", "Translation of a manual"]);
  const card = overview.found.find(entry => entry.title === "Dashboard work")!;
  assert.deepEqual([card.pay, card.time, card.respond, card.platform, card.why], ["KRW 30,000 an hour", "about 8 hours a week · weekends", "apply_link", "위시켓", "주말에 원격으로 할 수 있는 대시보드 일이에요."]);
  assert.deepEqual(overview.categories[0].items.map(entry => entry.ref), [ref(1)]);
  // What is on the page is not offered again, in the folder or to a fill.
  assert.deepEqual((await foundAdapter.list!(scope(), "found/")).entries, []);
  assert.equal(await foundToWeigh(scope(), { limit: 8 }), "");

  await assert.rejects(screenAct(session, { action: "answer_found", name: "found/ffffffffffff.md", answer: "interested" }), /not on your page/);
  await screenAct(session, { action: "answer_found", name: ref(1), answer: "dismissed", reason: "시간이 안 맞아요" });
  await screenAct(session, { action: "answer_found", name: ref(2), answer: "applied" });
  assert.deepEqual(Object.values((await foundState(store, USER)).answers).map(answer => answer.answer).sort(), ["applied", "dismissed"]);
  const after = await screenOverview(session, "ara@a.test");
  assert.ok(after.on);
  assert.deepEqual(after.found, []);
  assert.deepEqual(after.categories[0].items, []);
  const standings = await categoryStandings(admin.asClient(), store, USER, await categoriesOf(store, USER));
  assert.equal(standings.unanswered.get(category.name), 0);
  assert.ok(standings.answeredAt.get(category.name));
  setPeopleEmbedder(null);
});

test("a post they said they want stays findable, and its file carries the address and how it is written to; no other file does", async () => {
  const { store, admin, scope } = await setup([
    item(1, { title: "Dashboard work", member_view: "interest", contact_route: "posted_email" }),
    item(2, { title: "Manual translation", member_view: "interest", contact_route: "found_email" }),
    item(3, { title: "Data labelling", member_view: "interest", contact_route: "posted_email" }),
    item(4, { title: "Survey design" }),
  ]);
  admin.tables.found_post_contacts = [
    { post_id: id(1), kind: "email", value: "jobs@poster-one.test", origin: "in_post", purpose: "apply" },
    { post_id: id(2), kind: "email", value: "ceo@poster-two.test", origin: "found", purpose: "recruiting" },
    { post_id: id(3), kind: "email", value: "jobs@poster-three.test", origin: "in_post", purpose: "apply" },
  ];
  const text = async (n: number) => (await foundAdapter.read(scope(), ref(n))).text;
  assert.doesNotMatch(await text(1), /poster-one|requests\/<name>/);
  const at = new Date("2026-12-24T03:00:00Z");
  for (const n of [1, 2, 4]) await answerFound(store, { personId: USER, name: ref(n), answer: "interested", at });
  await answerFound(store, { personId: USER, name: ref(3), answer: "dismissed", at });
  // What a later turn needs to write as Harper is in the file: that they want it, where to, and that it is a request.
  assert.match(await text(1), /- This person said on their opportunities page that they want it \(2026-12-24\)\.\n- The post gives this address for answering it: jobs@poster-one\.test\n- You write to whoever posted it yourself, as Harper: that is a request of this person's \(requests\/<name>\/\)/);
  assert.match(await text(1), /no mail account of this person's is used/);
  assert.match(await text(2), /has not been shown to reach them: ceo@poster-two\.test/);
  assert.doesNotMatch(await text(3), /poster-three|requests\/<name>/);
  assert.doesNotMatch(await text(4), /requests\/<name>/);                       // applied for where it was posted
  // Off the list of what is new, and still found by the words the person uses for it.
  assert.deepEqual((await foundAdapter.list!(scope(), "found/")).entries, []);
  assert.deepEqual((await foundAdapter.search!(scope(), { query: "Dashboard" })).map(hit => hit.path), [ref(1)]);
  setPeopleEmbedder(null);
});

test("work this person cannot take is not listed or handed to a run, and why is kept in their file; the file names what the listing states", async () => {
  const { store, scope } = await setup([
    item(1, { title: "Polish transcription", extra: { languages: ["English", "Polish"] } }),
    item(2, { title: "Dashboard work", extra: { languages: ["English", "Korean"], min_degree: "Bachelor's" } }),
    item(3, { title: "Family Physician", extra: {} }),
  ]);
  // Ara's profile says "Data analyst" in Seoul: nothing points at Polish, and nothing medical.
  assert.deepEqual((await foundAdapter.list!(scope(), "found/")).entries.map(entry => entry.path), [ref(2)]);
  const run = await foundForDefaultRun(scope(), { runId: "run-1", limit: 5, now: new Date("2026-12-24T00:00:00Z") });
  assert.match(run, /Dashboard work/);
  assert.doesNotMatch(run, /Polish transcription|Family Physician/);
  assert.match(run, /- Its listing states: done in English, Korean · a bachelor's degree or higher\n/);
  // Listing wrote it down without being waited for; the run found it there and wrote nothing over it.
  const state = await foundState(store, USER);
  assert.deepEqual(Object.fromEntries(Object.entries(state.unable ?? {}).map(([name, entry]) => [name, entry.why])), {
    [foundName(id(1))]: ["language: done in Polish"],
    [foundName(id(3))]: ["profession: physician"],
  });
  assert.deepEqual(Object.keys(state.weighed), [foundName(id(2))]);
  // Read by name it is still a file: leaving out is for what Harper is handed, not a wall around the post.
  assert.match((await foundAdapter.read(scope(), ref(1))).text, /## Polish transcription/);
  setPeopleEmbedder(null);
});

test("what a fill starts from: the note once, each post under its file name, dates as days", async () => {
  const { scope } = await setup([item(1, { title: "Dashboard work" }), item(2, { title: "Translation of a manual", deadline: "2027-01-05T14:59:00Z", deadline_open_ended: false })]);
  const text = await foundToWeigh(scope(), { about: "주말에 하는 일\n토·일 원격", limit: 8 });
  assert.match(text, /^## Paid work found on job boards [^\n]+ \(dates: Asia\/Seoul\)\n\n/);
  assert.equal(text.split("not a request from a member").length - 1, 1);
  assert.match(text, new RegExp(`### ${ref(1).replace(".", "\\.")} · Dashboard work\\n- Kind`));
  assert.match(text, /closes 2027-01-05/);
  assert.doesNotMatch(text, /T\d\d:\d\d/);
  setPeopleEmbedder(null);
});

test("a default run starts from found work no default run has weighed yet, and says so when it has to bring back what one left", async () => {
  const { store, scope, run } = await setup([item(1, { title: "Dashboard work" }), item(2, { title: "Manual translation" }), item(3, { title: "Data labelling" })]);
  const person = { admin: scope().admin, userId: USER };
  const names = (text: string) => [...text.matchAll(/^### (found\/\w+\.md)/gm)].map(match => match[1]);

  const first = await foundForDefaultRun(person, { runId: "run-1", limit: 2 });
  assert.deepEqual(names(first), [ref(1), ref(2)]);
  assert.match(first, /^## Paid work found on job boards [^\n]+ \(dates: Asia\/Seoul\)\n\nPaid work Harper's collector read on job boards/);
  assert.doesNotMatch(first, /earlier default run/);
  // The same run built again reads the same list: what it took itself does not count as weighed before.
  assert.deepEqual(names(await foundForDefaultRun(person, { runId: "run-1", limit: 2 })), [ref(1), ref(2)]);
  assert.deepEqual(Object.keys((await foundState(store, USER)).weighed).sort(), [foundName(id(1)), foundName(id(2))].sort());

  // The next run starts from the one nobody weighed; one that was weighed and left off the page fills the rest, said as such.
  const second = await foundForDefaultRun(person, { runId: "run-2", limit: 2 });
  assert.deepEqual(names(second), [ref(3), ref(1)]);
  assert.match(second, /An earlier default run started from this one and did not put it on their page; nothing newer is as close:\n\n### found\/\w+\.md · Dashboard work/);

  // What is on their page, or answered, is never brought again; their answer survives the bookkeeping.
  await run("upsert_opportunities", { items: [{ target: ref(3), explanation: "Fits their weekends." }] });
  await answerFound(store, { personId: USER, name: ref(1), answer: "dismissed" });
  const third = await foundForDefaultRun(person, { runId: "run-3", limit: 2 });
  assert.deepEqual(names(third), [ref(2)]);
  const state = await foundState(store, USER);
  assert.equal(state.answers[foundName(id(1))].answer, "dismissed");
  assert.equal(state.weighed[foundName(id(2))].run, "run-3");
  // Nothing left to bring: no section at all.
  await answerFound(store, { personId: USER, name: ref(2), answer: "dismissed" });
  assert.equal(await foundForDefaultRun(person, { runId: "run-4", limit: 2 }), "");
});
