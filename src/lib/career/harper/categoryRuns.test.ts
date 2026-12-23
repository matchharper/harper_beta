/** Filling a person's opportunities page: what starts a run, what it is told and starts from, and what the default run is given. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import type { ConnectionRunPayload } from "@/lib/connections/types";
import type { CareerBackgroundRun } from "@/lib/career/background/types";
import type { WorkspaceScope } from "@/lib/career/workspace/types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const modules = Promise.all([
  import("./categoryRuns"), import("@/lib/connections/categories"), import("@/lib/connections/store"), import("@/lib/connections/localStore"),
  import("@/lib/career/workspace"), import("@/lib/career/background/categoryCandidates"), import("@/lib/career/events/builders"),
  import("@/lib/career/skills/preload"), import("@/lib/career/background/periodicInput"),
]);
const ARA = "aaaaaaaa-0000-4000-a000-000000000001";
const EUN = "eeeeeeee-0000-4000-a000-000000000005"; // no connections

async function setup() {
  const [runs, categories, stores, local, workspace, candidates, events, preload, periodic] = await modules;
  const store = new local.LocalConnectionStore(mkdtempSync(join(tmpdir(), "category-runs-")));
  stores.setConnectionStore(store);
  await stores.turnConnectionsOn(store, ARA);
  const admin = new FakeAdmin({
    talent_users: [{ user_id: ARA, name: "Ara Kim", email: "ara@a.test" }], talent_setting: [{ user_id: ARA, blocked_companies: [] }],
    talent_experiences: [], talent_educations: [], talent_opportunity_recommendation: [], talent_conversations: [{ id: "c1", user_id: ARA }],
  });
  const started: Array<{ id: string; personId: string; payload: ConnectionRunPayload }> = [];
  runs.setFillStart(async (_admin, args) => { started.push(args); return true; });
  const scope = (over: Partial<WorkspaceScope> = {}): WorkspaceScope => ({
    admin: admin.asClient(), userId: ARA, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections: true, ...over,
  });
  const session = (over: Partial<WorkspaceScope> = {}) => new workspace.WorkspaceSession(scope(over), { offloads: new workspace.OffloadStore("reply-1") });
  const run = (at = 0): CareerBackgroundRun => ({
    id: started[at].id, talent_id: ARA, conversation_id: "c1", trigger: "career_connection", status: "completed",
    created_at: new Date(Date.now() - 1000).toISOString(), trigger_payload: { connection: started[at].payload },
  }) as unknown as CareerBackgroundRun;
  return { runs, categories, store, admin, started, session, run, candidates, events, preload, periodic };
}

test("writing a new category in the conversation makes it and starts filling it; a run of Harper's own only makes it", async () => {
  const { session, started, categories, store } = await setup();
  const chat = session();
  const made = await chat.writeResult({ path: "categories/주말에-하는-일.md", content: "# 주말에 하는 일\n토·일 오전에 원격으로.\n" });
  assert.equal(made.ok, true, made.text);
  assert.match(made.text, /new category on their opportunities page/);
  assert.match(made.text, /starts filling it once this reply is out/);
  assert.equal(started.length, 1);
  assert.match(started[0].payload.summary, /You made the category "주말에 하는 일" with them/);
  assert.equal((await categories.categoryAt(store, ARA, "주말에-하는-일")).madeBy, "harper");
  assert.match(await chat.read({ path: "categories/" }), /"주말에 하는 일" · made .* by you · nothing in it yet · being filled by a run now/);
  assert.equal((await chat.writeResult({ path: "categories/주말에 하는 일.md", content: "# x" })).ok, false, "a path that is not a file name is refused");
  // Its text can be changed; nothing starts again.
  const read = await chat.read({ path: "categories/주말에-하는-일.md" });
  assert.match(read, /토·일 오전에 원격으로/);
  const edited = await chat.editResult({ path: "categories/주말에-하는-일.md", edits: [{ old: "토·일 오전에", new: "토요일 오전에" }] });
  assert.equal(edited.ok, true, edited.text);
  assert.equal(started.length, 1);
  const own = session({ runKind: "background" });
  const second = await own.writeResult({ path: "categories/ai-engineer.md", content: "AI Engineer\n시리즈 B 이상." });
  assert.match(second.text, /Nothing is in it yet\./);
  assert.equal(started.length, 1);
  // Written empty, it is off the page, and the next input says so.
  await chat.read({ path: "categories/ai-engineer.md" });
  const gone = await chat.writeResult({ path: "categories/ai-engineer.md", content: "" });
  assert.match(gone.text, /off their page/);
  assert.match(await chat.read({ path: "categories/" }), /주말에-하는-일/);
  assert.doesNotMatch(await chat.read({ path: "categories/" }), /ai-engineer/);
});

test("a person without connections has no categories folder, and their page is not divided", async () => {
  const { session, candidates, admin } = await setup();
  assert.match(await session({ connections: false }).read({ path: "categories/" }), /does not exist/);
  assert.equal(await candidates.readDividedCandidates({ admin: admin.asClient(), userId: EUN, blockedCompanies: [], runId: "r", now: new Date() }, { candidates: async () => "" }), null);
  assert.equal(await candidates.readDividedCandidates({ admin: admin.asClient(), userId: ARA, blockedCompanies: [], runId: "r", now: new Date() }, { candidates: async () => "" }), null, "nor is one with connections and no category");
});

test("a fill knows whose word it was, runs once at a time, and ends with what it added", async () => {
  const { runs, categories, store, admin, started, run, events, preload } = await setup();
  const { name } = await categories.makeCategory(store, { personId: ARA, title: "주말에 하는 일", text: "시간당 8만 원" });
  const start = (why: "asked_for_more" | "made_on_the_page", place: string | null = name) => runs.startCategoryFill(admin.asClient(), { personId: ARA, name: place, why });
  assert.equal(await start("made_on_the_page"), true);
  assert.equal(await start("asked_for_more"), false, "one at a time");
  const event = events.buildBackgroundRunEvent(run());
  assert.deepEqual([event.kind, event.scenario, event.channel, event.replyExpected], ["connection", "connection_category", "background", false]);
  assert.match(event.summary, /They made the category "주말에 하는 일" on their opportunities page just now/);
  assert.match(event.facts.join("\n"), /시간당 8만 원/);
  assert.match(event.facts.join("\n"), /What your files say about this kind of thing is older than that/);
  assert.match(event.facts.join("\n"), /sends no email or chat message/);
  assert.equal(event.theirWord, true, "they wrote it, so what they said before can change by it");
  assert.deepEqual([...preload.skillsForEvent(event, {} as Parameters<typeof preload.skillsForEvent>[1])].sort(), ["categories", "opportunity-search", "recommendation-writing"]);
  await categories.placeInCategory(store, { personId: ARA, name, items: [{ ref: "role:1" }, { ref: "role:2" }] });
  await runs.finishCategoryFill(admin.asClient(), run());
  const filled = await categories.categoryAt(store, ARA, name);
  assert.deepEqual([filled.filling, filled.lastFill?.added], [null, 2]);
  await runs.finishCategoryFill(admin.asClient(), run());
  // The page as a whole counts what was recommended since the run began.
  assert.equal(await start("asked_for_more", null), true);
  assert.match(started[1].payload.summary, /pressed the button for more on their opportunities page/);
  assert.equal(events.buildBackgroundRunEvent(run(1)).theirWord, undefined, "asking for more says nothing new about them");
  admin.tables.talent_opportunity_recommendation.push({ id: "x", talent_id: ARA, recommended_at: new Date().toISOString() }, { id: "y", talent_id: ARA, recommended_at: "2026-01-01T00:00:00Z" });
  await runs.finishCategoryFill(admin.asClient(), run(1));
  assert.equal((await categories.categoryPage(store, ARA)).lastFill?.added, 1);
  // A start that fails frees the place.
  runs.setFillStart(async () => { throw new Error("the queue is down"); });
  await assert.rejects(start("asked_for_more"));
  runs.setFillStart(async () => false);
  assert.equal(await start("asked_for_more"), false);
  assert.equal((await categories.categoryAt(store, ARA, name)).filling, null);
});

test("the default run's candidates are shared among the places whose turn it is, each from its own search", async () => {
  const { categories, store, admin, candidates, periodic } = await setup();
  const ai = await categories.makeCategory(store, { personId: ARA, title: "AI Engineer", text: "시리즈 B 이상" });
  await categories.setCategorySearch(store, { personId: ARA, name: ai.name, matchingId: "m-ai" });
  await categories.makeCategory(store, { personId: ARA, title: "주말에 하는 일", text: "" });
  const asked: Array<Record<string, unknown>> = [], recent: Array<Record<string, unknown>> = [];
  const readers = {
    candidates: async (args: Record<string, any>) => {
      asked.push(args);
      args.onFacts({ source: "matching", shown: args.limit, remaining: 20, topFit: args.matchingId ? 81 : 77, recentShown: args.recentLimit });
      await args.recent?.(args.matchingId ?? "m-default");
      return `${args.heading}\nshowing ${args.limit} of 20`;
    },
    recentPostings: async (args: Record<string, unknown>) => { recent.push(args); return null; },
  } as unknown as Parameters<typeof candidates.readDividedCandidates>[1];
  const read = (runId: string) => candidates.readDividedCandidates({ admin: admin.asClient(), userId: ARA, blockedCompanies: ["x"], runId, now: new Date() }, readers);
  const found = await read("run-1");
  assert.ok(found);
  assert.match(found.text, /This run fills 3 places/);
  assert.match(found.text, /### categories\/ai-engineer\.md\n> # AI Engineer\n> 시리즈 B 이상/);
  assert.match(found.text, /### categories\/주말에-하는-일\.md\n> # 주말에 하는 일\nNothing has been searched for it yet/);
  assert.match(found.text, /### What belongs to none of the categories/);
  assert.deepEqual(asked.map(args => [args.matchingId ?? null, args.excludeMatchingIds ?? null, args.limit, args.recentLimit]), [["m-ai", null, 4, 1], [null, ["m-ai"], 4, 1]]);
  assert.deepEqual(recent.map(args => args.part), [{ name: "ai-engineer", scoreLimit: 10 }, { name: "uncategorised", scoreLimit: 10 }]);
  assert.deepEqual(found.facts, { source: "matching", shown: 8, remaining: 40, topFit: 81, recentShown: 2 });
  const [first] = periodic.periodicWorkBundle({ candidates: found.text, candidateFacts: found.facts, sharedFeed: [], stalled: [], followChanges: [], hiringSignals: [], closingSoon: [], unchangedStalledCount: 0,
    previousConclusion: "", settings: [], everyDays: 3, stalledNotShown: 0, companyCards: [], recentRecommendations: [], activity: [], linkedin: null, since: null });
  assert.match(first, /8 candidates not yet recommended \(of 40 evaluated\); 2 more roles/);
  // The same run again takes the same places.
  assert.match((await read("run-1"))!.text, /This run fills 3 places/);
});
