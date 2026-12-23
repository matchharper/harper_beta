/** The categories of a person's opportunities page: the files, what is kept beside them, and whose turn it is to be filled. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import {
  CATEGORY_NUMBERS, beginFill, categoriesOf, categoryAt, categoryPage, categoryStandings, deleteCategories, editCategory, endFill, isFilling, itemsSince,
  makeCategory, openCategory, placeInCategory, placesToFill, removeCategory, setCategorySearch, shareOut, takePlaces, type Category,
} from "./categories";
import { LocalConnectionStore } from "./localStore";
import { ConnectionError, askPeople, answerAsk, makeRequest, outsideName, requestFile, startLooking } from "./requests";
import { setConnectionStore, turnConnectionsOn } from "./store";

const ARA = "aaaaaaaa-0000-4000-a000-000000000001";
const BORA = "bbbbbbbb-0000-4000-a000-000000000002";
const ROLE = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", COMPANY = "33333333-3333-4333-8333-333333333333";

const setup = () => {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "categories-")));
  setConnectionStore(store);
  return store;
};
const make = (store: LocalConnectionStore, title: string, text = "") => makeCategory(store, { personId: ARA, title, text });

test("a category is a file whose first line is its name; the file's name stays when the title changes", async () => {
  const store = setup();
  const made = await make(store, "  주말에  하는 일 ", "토·일 오전, 원격.");
  assert.deepEqual([made.name, made.title, made.text, made.madeBy], ["주말에-하는-일", "주말에 하는 일", "토·일 오전, 원격.", "person"]);
  const second = await make(store, "주말에 하는 일");
  assert.equal(second.name, "주말에-하는-일-2", "a second one with the same name gets its own file");
  await editCategory(store, { personId: ARA, name: made.name, title: "가벼운 일", text: "짧은 유급 일", revision: made.revision });
  const [edited] = await categoriesOf(store, ARA);
  assert.deepEqual([edited.name, edited.title, edited.text, edited.madeAt], [made.name, "가벼운 일", "짧은 유급 일", made.madeAt]);
  await assert.rejects(editCategory(store, { personId: ARA, name: made.name, title: "늦은 저장", text: "", revision: made.revision }), ConnectionError);
  assert.equal((await categoryAt(store, ARA, "가벼운 일")).name, made.name, "a title names it too");
  await assert.rejects(categoryAt(store, ARA, "categories/nope.md"), /They have categories\/주말에-하는-일\.md/);
  await assert.rejects(make(store, "   "), ConnectionError);
  assert.deepEqual(await categoriesOf(store, BORA), []);
});

test("what is put in a category is kept once, with its latest reason, and removing the category only takes the division away", async () => {
  const store = setup();
  const { name } = await make(store, "AI Engineer");
  assert.equal(await placeInCategory(store, { personId: ARA, name, items: [{ ref: `role:${ROLE}` }, { ref: "open/request-1.md", why: "한 시간" }] }), 2);
  const between = new Date().toISOString();
  assert.equal(await placeInCategory(store, { personId: ARA, name, items: [{ ref: "open/request-1.md", why: "토요일 한 시간" }] }), 0);
  const held = await categoryAt(store, ARA, name);
  assert.deepEqual(held.items.map(item => [item.ref, item.why]), [[`role:${ROLE}`, undefined], ["open/request-1.md", "토요일 한 시간"]]);
  assert.equal(itemsSince(held, held.items[0].at) >= 1, true);
  assert.equal(itemsSince(held, new Date(Date.parse(between) + 1000).toISOString()), 0);
  assert.equal(await setCategorySearch(store, { personId: ARA, name, matchingId: "m1" }), "m1");
  assert.equal(await setCategorySearch(store, { personId: ARA, name, matchingId: "m2" }), "m1", "the first search stays its own");
  await removeCategory(store, { personId: ARA, name, by: "person" });
  assert.deepEqual(await categoriesOf(store, ARA), []);
  assert.deepEqual((await categoryPage(store, ARA)).removed.map(item => [item.title, item.by]), [["AI Engineer", "person"]]);
  assert.equal(await placeInCategory(store, { personId: ARA, name, items: [{ ref: "role:x" }] }), 0, "a removed category takes nothing");
  await make(store, "ML Researcher");
  await deleteCategories(store, ARA);
  assert.deepEqual([await categoriesOf(store, ARA), (await categoryPage(store, ARA)).removed], [[], []]);
});

test("one fill at a time in a place; one that never came back stops counting", async () => {
  const store = setup();
  const { name } = await make(store, "AI Engineer");
  for (const place of [name, null]) {
    assert.equal(await beginFill(store, { personId: ARA, name: place, runId: "r1" }), true);
    assert.equal(await beginFill(store, { personId: ARA, name: place, runId: "r2" }), false);
    await endFill(store, { personId: ARA, name: place, runId: "r2", added: 4 });
    const during = place ? await categoryAt(store, ARA, place) : await categoryPage(store, ARA);
    assert.equal(isFilling(during), true, "a run that is not the one filling ends nothing");
    assert.equal(isFilling(during, Date.now() + (CATEGORY_NUMBERS.fillLapsesMinutes + 1) * 60_000), false);
    await endFill(store, { personId: ARA, name: place, runId: "r1", added: 0 });
    const after = place ? await categoryAt(store, ARA, place) : await categoryPage(store, ARA);
    assert.deepEqual([after.filling, after.lastFill?.added, Boolean(after.filledAt)], [null, 0, true]);
  }
  assert.equal(await beginFill(store, { personId: ARA, name, runId: "r3" }), true);
  await endFill(store, { personId: ARA, name, runId: "r3", added: null });
  assert.equal((await categoryAt(store, ARA, name)).lastFill?.added, null, "a run that could not be done says nothing about what there is");
});

test("the default run takes up to three places, the longest unfilled first, and leaves the full and the forgotten ones", async () => {
  const now = new Date("2026-12-22T00:00:00Z"), day = (ago: number) => new Date(now.getTime() - ago * 86_400_000).toISOString();
  const category = (name: string, set: Partial<Category> = {}): Category => ({
    name, title: name, text: "", revision: 1, updatedAt: day(3), madeBy: "person", madeAt: day(3), openedAt: null, matchingId: null, items: [], filledAt: null, filledBy: null, filling: null, lastFill: null, ...set,
  });
  const pick = (categories: Category[], page: { filledAt: string | null; filledBy: string | null } = { filledAt: day(2), filledBy: "old" }, unanswered = new Map<string, number>(), answeredAt = new Map<string, string>()) =>
    placesToFill({ categories, page, unanswered, answeredAt, runId: "now", now }).map(place => place?.name ?? null);
  assert.deepEqual(pick([]), [null]);
  assert.deepEqual(pick([category("a", { filledAt: day(1) }), category("b")]), ["b", null, "a"]);
  assert.deepEqual(pick([category("a", { filledAt: day(5) }), category("b"), category("c"), category("d", { filledAt: day(4) })]), ["b", "c", "a"]);
  assert.deepEqual(pick([category("full"), category("b")], undefined, new Map([["full", 5]])), ["b", null]);
  const old = { madeAt: day(40) };
  assert.deepEqual(pick([category("forgotten", old), category("opened", { ...old, openedAt: day(10) }), category("answered", old)], undefined, undefined, new Map([["answered", day(9)]])), ["opened", "answered", null]);
  // A run that starts over keeps the places it took, whatever has changed since.
  assert.deepEqual(pick([category("a", { filledBy: "now", filledAt: day(0) }), category("b")]), ["a"]);
  assert.deepEqual([shareOut(15, 1), shareOut(15, 2), shareOut(15, 3)], [[15], [8, 7], [5, 5, 5]]);
  const store = setup();
  const { name } = await make(store, "a");
  await takePlaces(store, { personId: ARA, names: [name, null], runId: "now" });
  assert.deepEqual([(await categoryAt(store, ARA, name)).filledBy, (await categoryPage(store, ARA)).filledBy], ["now", "now"]);
  await openCategory(store, { personId: ARA, name });
  assert.ok((await categoryAt(store, ARA, name)).openedAt);
});

test("what still waits for the person counts postings, companies and requests; an answer to any of them is one", async () => {
  const store = setup();
  for (const person of [ARA, BORA]) await turnConnectionsOn(store, person);
  const admin = new FakeAdmin({
    talent_users: [{ user_id: ARA, name: "Ara", email: "ara@a.test" }, { user_id: BORA, name: "Bora", email: "bora@b.test" }],
    talent_experiences: [], talent_educations: [], talent_setting: [],
    talent_opportunity_recommendation: [
      { talent_id: ARA, role_id: ROLE, company_workspace_id: COMPANY, feedback: "positive", feedback_at: "2026-12-20T00:00:00Z", saved_stage: null },
      { talent_id: ARA, role_id: OTHER, company_workspace_id: COMPANY, feedback: null, saved_stage: null },
      { talent_id: ARA, role_id: null, company_workspace_id: COMPANY, feedback: null, saved_stage: null },
    ],
  });
  const request = await makeRequest(store, { home: { kind: "person", id: BORA }, actorId: BORA, slug: "one-hour" });
  await store.writeFile(requestFile(request.id, "SHARE.md"), "한 시간만 이야기를 들려주실 분", null, BORA);
  await startLooking(store, { requestId: request.id, reach: "asked", actorId: BORA, byPerson: true });
  await askPeople(store, { requestId: request.id, actorId: BORA, mayReach: async () => null, people: [{ personId: ARA, why: "이 일을 해 보신 분" }] });
  const { name } = await make(store, "가벼운 일");
  await placeInCategory(store, { personId: ARA, name, items: [{ ref: `role:${ROLE}` }, { ref: `role:${OTHER}` }, { ref: `company:${COMPANY}` }, { ref: `asks/${outsideName(request)}.md` }, { ref: "role:44444444-4444-4444-8444-444444444444" }] });
  const read = async () => categoryStandings(admin.asClient(), store, ARA, await categoriesOf(store, ARA));
  const before = await read();
  assert.equal(before.unanswered.get(name), 3, "the answered posting and the one that is gone do not wait");
  assert.equal(before.answeredAt.get(name), "2026-12-20T00:00:00Z");
  await answerAsk(store, { requestId: request.id, personId: ARA, answer: "no", by: "person", note: "" });
  const after = await read();
  assert.equal(after.unanswered.get(name), 2);
  assert.ok(after.answeredAt.get(name)! > "2026-12-20");
});
