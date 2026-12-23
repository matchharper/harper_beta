/**
 * People ranked by what a request means: a request in one language finds a profile in another, common words bring
 * nobody forward, vectors are made once, and someone with requests waiting is moved down and never left out.
 * The embedder here knows four subjects by a few words each, in Korean and English.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { setDeskDb } from "./deskDb";
import { LocalConnectionStore } from "./localStore";
import { findPeopleForRequest, findRequestsForPerson, pendingAsks, rankOpenForPerson, type PersonCard } from "./people";
import { cardSearchText, cardVectors, rankByMeaning, setPeopleEmbedder, textVector, textVectors } from "./peopleSearch";
import { REQUEST_FILE, SHARE_FILE, askPeople, makeRequest, matchingPath, personRef, requestFile, startLooking, type OpenRequest } from "./requests";
import { turnConnectionsOn } from "./store";

const SUBJECTS = [
  ["payments", "payment", "settlement", "결제", "정산"],
  ["marketing", "marketer", "마케팅", "마케터"],
  ["robotics", "robot", "로봇"],
  ["design", "디자인"],
];
/** How often each subject's words occur in the text. */
const subjects = (text: string) => SUBJECTS.map(words => words.reduce((sum, word) => sum + text.toLowerCase().split(word).length - 1, 0));

/** Takes the place of OpenAI and keeps what it was asked. */
function embedder() {
  const calls: string[][] = [];
  setPeopleEmbedder(async texts => {
    calls.push(texts);
    return texts.map(subjects);
  });
  return calls;
}

const newStore = () => new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-search-")));

const card = (personId: string, over: Partial<PersonCard>): PersonCard => ({
  personId, ref: personRef(personId), name: null, email: null, headline: "", location: "", bio: "", openTo: [], experience: [], education: [],
  currentCompanies: [], matching: "", visibility: "open", deleted: false, ...over,
});

const PAY_EN = "a1000000-0000-4000-a000-000000000001";
const PAY_KO = "a1000000-0000-4000-a000-000000000002"; // kept in the same file of the index as PAY_EN
const MARKETER = "b2000000-0000-4000-a000-000000000003";
const ROBOT = "c3000000-0000-4000-a000-000000000004";
const DESIGNER = "d4000000-0000-4000-a000-000000000005";

/** Three of the five write of 시스템, 설계 and 경험; only the two payments people know payments. */
const people = () => [
  card(PAY_EN, { headline: "Backend engineer", experience: ["Engineer at a card network (2019-01–now) — Built the settlement ledger and payout reconciliation for payments."] }),
  card(PAY_KO, { headline: "핀테크 백엔드 개발자", bio: "PG 정산 배치를 만들었어요." }),
  card(MARKETER, { headline: "퍼포먼스 마케터", bio: "마케팅 자동화 시스템 설계 경험이 있어요." }),
  card(ROBOT, { headline: "로봇 제어 엔지니어", bio: "로봇 제어 시스템 설계 경험 5년." }),
  card(DESIGNER, { headline: "프로덕트 디자이너", bio: "디자인 시스템 설계 경험이 많아요." }),
];
const QUERY = "결제 정산 시스템 설계 경험";
const closenessOf = (ranked: Array<{ card: PersonCard; closeness: number }>, personId: string) => ranked.find(item => item.card.personId === personId)!.closeness;
const ids = (ranked: Array<{ card: PersonCard }>) => ranked.map(item => item.card.personId);

test("a request in Korean finds a profile in English, above someone who only shares the words everyone uses", async () => {
  embedder();
  const { ranked, method } = await rankByMeaning(newStore(), people(), { query: QUERY, requestText: "" });
  assert.equal(method, "meaning");
  assert.deepEqual(ids(ranked).slice(0, 2).sort(), [PAY_EN, PAY_KO]);
  // The English profile has none of the query's words; the marketer has three of the five.
  assert.equal(QUERY.split(" ").filter(word => cardSearchText(people()[0]).includes(word)).length, 0);
  assert.equal(QUERY.split(" ").filter(word => cardSearchText(people()[2]).includes(word)).length, 3);
  assert.equal(closenessOf(ranked, PAY_EN), 0.85);
  assert.equal(closenessOf(ranked, MARKETER), 0);
  // A card is compared without what would name the person.
  assert.doesNotMatch(cardSearchText(card(PAY_EN, { name: "Dana Roh", email: "dana@mail.test", bio: "Dana here, dana@mail.test" })), /Dana|mail\.test|p_a1000000/);
});

test("without an embedder the ranking is by words, and a rare shared word counts where common ones do not", async t => {
  const warned = t.mock.method(console, "warn", () => {});
  setPeopleEmbedder(async () => { throw new Error("no embeddings today"); });
  const { ranked, method, median } = await rankByMeaning(newStore(), people(), { query: QUERY, requestText: "" });
  assert.equal(method, "words");
  assert.deepEqual(warned.mock.calls.map(call => call.arguments), [["[connections] people are ranked by words only", "no embeddings today"]]);
  // 정산 is in one card of five and 결제 in none: ln(1 + 5/2) / (ln(1 + 5/2) + ln(1 + 5/1)). 시스템, 설계 and 경험 are in three of five and weigh nothing.
  assert.deepEqual(ranked.map(item => [item.card.personId, item.closeness]), [[PAY_KO, 0.41], [PAY_EN, 0], [MARKETER, 0], [ROBOT, 0], [DESIGNER, 0]]);
  assert.equal(median, 0);
  // With nothing asked in Harper's own words, the request's text is what is looked for.
  const byText = await rankByMeaning(newStore(), people(), { query: " ", requestText: "로봇 팔 제어" });
  assert.deepEqual([byText.ranked[0].card.personId, byText.ranked[0].closeness > 0, byText.ranked[1].closeness], [ROBOT, true, 0]);
});

test("a vector is made once and kept in the store; only a card whose text changed is made again", async () => {
  const calls = embedder();
  const store = newStore();
  const args = { query: QUERY, requestText: "A payments company looks for a backend engineer." };
  const first = await rankByMeaning(store, people(), args);
  assert.deepEqual(calls.map(texts => texts.length).sort(), [2, 5], "the five cards in one call, what is looked for in another");
  calls.length = 0;
  const again = await rankByMeaning(store, people(), args);
  assert.deepEqual(calls, [[args.query, args.requestText]]);
  assert.deepEqual(again, first);

  const kept = JSON.parse((await store.readFile("index/people/a1.json"))!.body) as Record<string, { hash: string; vector: string }>;
  assert.deepEqual(Object.keys(kept).sort(), [PAY_EN, PAY_KO]);
  assert.match(kept[PAY_EN].hash, /^[\da-f]{16}$/);
  const vector = new Float32Array(new Uint8Array(Buffer.from(kept[PAY_KO].vector, "base64")).buffer);
  assert.deepEqual([...vector], [1, 0, 0, 0], "kept with length one");

  calls.length = 0;
  const changed = people().map(person => (person.personId === MARKETER ? { ...person, matching: "결제 회사의 마케팅 일을 반겨요." } : person));
  const after = await rankByMeaning(store, changed, args);
  assert.deepEqual(calls.map(texts => texts.length).sort(), [1, 2]);
  assert.match(calls.find(texts => texts.length === 1)![0], /결제 회사의 마케팅 일을 반겨요/);
  assert.ok(closenessOf(after.ranked, MARKETER) > closenessOf(first.ranked, MARKETER));

  // A text that is not a person is kept the same way, under the key it was given.
  calls.length = 0;
  const one = await textVector(store, "open:r1:abc", "로봇 팔을 만들 분");
  assert.deepEqual([...(await textVector(store, "open:r1:abc", "로봇 팔을 만들 분"))], [...one]);
  assert.equal(calls.length, 1);
  assert.equal((await store.listFiles("index/texts/")).length, 1);
});

test("two readers who make vectors for the same file of the index at once both leave theirs in it", async () => {
  embedder();
  const store = newStore();
  const [en, ko] = people();
  await Promise.all([cardVectors(store, [en]), cardVectors(store, [ko])]);
  assert.deepEqual(Object.keys(JSON.parse((await store.readFile("index/people/a1.json"))!.body)).sort(), [PAY_EN, PAY_KO]);
});

test("OpenAI is asked for at most 96 texts at a time, each cut to 3,500 characters, and not at all without a key of its own", async t => {
  setPeopleEmbedder(null);
  const key = process.env.OPENAI_API_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  const sent: Array<{ url: string; key: string | null; model: string; input: string[] }> = [];
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { model: string; input: string[] };
    sent.push({ url: String(url), key: new Headers(init?.headers).get("authorization"), ...body });
    // Answered in another order than asked, which the index of each row puts right.
    return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: subjects(text) })).reverse() }), { status });
  });
  const store = newStore();
  const items = Array.from({ length: 100 }, (_, index) => ({ key: `text-${index}`, text: index ? `로봇 ${index}` : "결제".repeat(3500) }));

  process.env.OPENAI_API_KEY = "test-openai-key";
  await assert.rejects(textVectors(store, items), /OPENAI_API_KEY/);
  assert.equal(sent.length, 0, "the placeholder key of a test sends nothing out");

  process.env.OPENAI_API_KEY = "sk-test";
  const vectors = await textVectors(store, items);
  assert.deepEqual(sent.map(request => [request.url, request.key, request.model, request.input.length]), [
    ["https://api.openai.com/v1/embeddings", "Bearer sk-test", "text-embedding-3-small", 96],
    ["https://api.openai.com/v1/embeddings", "Bearer sk-test", "text-embedding-3-small", 4],
  ]);
  assert.equal(sent[0].input[0].length, 3500);
  assert.deepEqual([[...vectors.get("text-0")!], [...vectors.get("text-99")!]], [[1, 0, 0, 0], [0, 0, 1, 0]]);
  // A hundred texts are in more files of the index than are read one by one: the folder is listed, and nothing is asked again.
  assert.deepEqual([...(await textVectors(store, items)).get("text-99")!], [0, 0, 1, 0]);
  assert.equal(sent.length, 2);

  status = 429;
  await assert.rejects(textVector(store, "new", "디자인"), /embedding request failed: 429/);
});

test("closeness is 0.85 of the meaning and 0.15 of the rare words, the query counts 0.6 beside the request's text, and the median is the middle", async () => {
  embedder();
  const store = newStore();
  const four = [
    card(ROBOT, { headline: "로봇" }), card(MARKETER, { headline: "마케팅" }),
    card(PAY_EN, { headline: "로봇 마케팅" }), card(DESIGNER, { headline: "디자인" }),
  ];
  const scores = (result: { ranked: Array<{ card: PersonCard; closeness: number }> }) => result.ranked.map(item => [item.card.personId, item.closeness]);
  // 0.6 of robotics and 0.4 of marketing, at length one: (0.832, 0.555). Nobody's card has the word "robotics".
  const both = await rankByMeaning(store, four, { query: "robotics", requestText: "marketing" });
  assert.deepEqual(scores(both), [[PAY_EN, 0.83], [ROBOT, 0.71], [MARKETER, 0.47], [DESIGNER, 0]]);
  assert.equal(both.median, 0.59);
  const five = await rankByMeaning(store, [...four, card(PAY_KO, { headline: "결제" })], { query: "robotics", requestText: "marketing" });
  assert.equal(five.median, 0.47);
  assert.deepEqual(ids(five.ranked).slice(3), [DESIGNER, PAY_KO], "people who are equally close stay in the order given");
  // Either one alone is all of what is looked for.
  assert.deepEqual(scores(await rankByMeaning(store, four, { query: "robotics", requestText: "" })).slice(0, 2), [[ROBOT, 0.85], [PAY_EN, 0.6]]);
  assert.deepEqual(scores(await rankByMeaning(store, four, { query: "", requestText: "marketing" })).slice(0, 2), [[MARKETER, 0.85], [PAY_EN, 0.6]]);
  // 로봇 is in two cards of four, which is not more than half, so the word itself adds its 0.15.
  assert.deepEqual(scores(await rankByMeaning(store, four, { query: "로봇", requestText: "" })).slice(0, 2), [[ROBOT, 1], [PAY_EN, 0.75]]);
  assert.deepEqual(await rankByMeaning(store, [], { query: "로봇", requestText: "" }), { ranked: [], method: "meaning", median: 0 });
});

// --- with the people read from the database -------------------------------------------------------------------------

const ASKER = "aaaaaaaa-0000-4000-a000-00000000000a";
const OTHER = "eeeeeeee-0000-4000-a000-00000000000e"; // asks one of them for things of their own
const FIRST = "b1000000-0000-4000-a000-000000000001";
const SECOND = "b2000000-0000-4000-a000-000000000002";

async function world(profiles: Array<{ id: string; headline: string; matching?: string }>) {
  setDeskDb({ query: async () => [], tx: work => work(async () => []) });
  const store = newStore();
  for (const { id, matching } of profiles) {
    await turnConnectionsOn(store, id);
    if (matching) await store.writeFile(matchingPath(id), matching, null, id);
  }
  const everyone = [ASKER, OTHER, ...profiles.map(profile => profile.id)];
  const admin = new FakeAdmin({
    talent_users: [
      { user_id: ASKER, name: "Ara Kim", email: "ara@mail.test", headline: "Founder" },
      { user_id: OTHER, name: "Oh Jun", email: "jun@mail.test", headline: "Founder" },
      ...profiles.map(({ id, headline }, index) => ({ user_id: id, name: `Person ${index}`, email: `person${index}@mail.test`, headline })),
    ],
    talent_setting: everyone.map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [],
    talent_educations: [],
    talent_conversations: everyone.map(user_id => ({ user_id })),
    talent_agent_schedules: [],
  }).asClient();
  const request = async (by: string, slug: string, text: string, asked: string[] = []) => {
    const made = await makeRequest(store, { home: { kind: "person", id: by }, actorId: by, slug });
    await store.writeFile(requestFile(made.id, REQUEST_FILE), text, null, by);
    await store.writeFile(requestFile(made.id, SHARE_FILE), text, null, by);
    await startLooking(store, { requestId: made.id, reach: "asked", actorId: by, byPerson: true });
    if (asked.length) await askPeople(store, { requestId: made.id, actorId: by, mayReach: async () => null, people: asked.map(personId => ({ personId, why: "Fits." })) });
    return made;
  };
  return { store, admin, request };
}

test("someone with requests waiting for their answer is moved down a little, never left out, and nothing returned says so", async () => {
  embedder();
  const { store, admin, request } = await world([
    { id: FIRST, headline: "Payments settlement engineer" },
    { id: SECOND, headline: "Payments settlement engineer" },
    { id: MARKETER, headline: "Performance marketer" },
  ]);
  const find = (over: { limit?: number; from?: number } = {}) =>
    findPeopleForRequest(admin, store, { query: "결제 정산 백엔드", requestText: "", exclude: [], askingSide: [ASKER], limit: 10, ...over });
  const shown = async (over?: { limit?: number; from?: number }) => (await find(over)).people.map(item => [item.card.personId, item.closeness]);

  assert.deepEqual(await shown(), [[FIRST, 0.85], [SECOND, 0.85], [MARKETER, 0]]);
  for (const slug of ["one", "two"]) await request(OTHER, slug, "A chat about payments.", [FIRST]);
  assert.equal((await pendingAsks(store)).get(FIRST), 2);
  // 0.85 × 0.93 × 0.93
  assert.deepEqual(await shown(), [[SECOND, 0.85], [FIRST, 0.74], [MARKETER, 0]]);
  for (const slug of ["three", "four"]) await request(OTHER, slug, "A chat about payments.", [FIRST]);
  assert.deepEqual(await shown(), [[SECOND, 0.85], [FIRST, 0.68], [MARKETER, 0]], "four waiting count as three");

  const found = await find({ limit: 1, from: 2 });
  assert.deepEqual(Object.keys(found).sort(), ["compared", "from", "median", "method", "people"]);
  assert.deepEqual({ ...found, people: found.people.map(item => Object.keys(item).sort()) }, { people: [["card", "closeness"]], compared: 3, median: 0.85, method: "meaning", from: 2 });
  assert.equal(found.people[0].card.personId, FIRST);
  assert.deepEqual(await shown({ from: 4 }), []);
});

test("a request's asking side hears of someone who may fit now only when they would be among the five closest for it", async () => {
  embedder();
  const engineers = Array.from({ length: 5 }, (_, index) => ({ id: `f${index}000000-0000-4000-a000-00000000000${index}`, headline: "Payments settlement engineer" }));
  const { store, admin, request } = await world([
    ...engineers,
    { id: FIRST, headline: "Engineer who built payments and settlement at a bank; payments again", matching: "Payments work is welcome." },
    { id: MARKETER, headline: "Performance marketer", matching: "Weekend marketing work is welcome." },
  ]);
  const payments = await request(ASKER, "payments-engineer", "결제 정산 시스템을 만들어 본 백엔드 엔지니어를 찾아요.");
  const growth = await request(OTHER, "growth", "마케팅 캠페인을 봐 줄 마케터를 찾아요.");
  const fits = async (personId: string) => (await findRequestsForPerson(admin, store, { personId, limit: 3 })).map(bundle => bundle.request.id);
  assert.deepEqual(await fits(MARKETER), [growth.id], "seventh for the payments request, first for the other");
  assert.deepEqual(await fits(FIRST), [payments.id]);
  assert.deepEqual(await fits(engineers[4].id), [], "they have said nothing yet about what they welcome");
  // A request they are already on is not one to look at again.
  await askPeople(store, { requestId: growth.id, actorId: OTHER, mayReach: async () => null, people: [{ personId: MARKETER, why: "Fits." }] });
  assert.deepEqual(await fits(MARKETER), []);
});

test("open requests are ordered for a person by meaning, from vectors already kept, and by words when there is no embedder", async t => {
  const calls = embedder();
  const { store, admin } = await world([{ id: FIRST, headline: "Payments settlement engineer", matching: "정산 일을 반겨요." }]);
  const open: OpenRequest[] = [
    { requestId: "r-design", name: "request-1", body: "디자인 시스템을 봐 줄 분을 찾아요.", openedAt: "2026-12-22T00:00:00.000Z" },
    { requestId: "r-pay", name: "request-2", body: "결제 장애를 같이 봐 줄 분을 찾아요.", openedAt: "2026-12-20T00:00:00.000Z" },
    { requestId: "r-settle", name: "request-3", body: "정산 배치를 만들어 본 분을 찾아요.", openedAt: "2026-12-21T00:00:00.000Z" },
  ];
  const order = async () => (await rankOpenForPerson(admin, store, { personId: FIRST, open, limit: 3 })).map(request => request.requestId);
  assert.deepEqual(await order(), ["r-settle", "r-pay", "r-design"], "the two that suit alike: the newer first");
  assert.deepEqual(calls.map(texts => texts.length).sort(), [1, 3]);
  calls.length = 0;
  assert.deepEqual(await order(), ["r-settle", "r-pay", "r-design"]);
  assert.equal(calls.length, 0, "nothing is embedded once the vectors are kept");
  // A changed text is a new key.
  open[0] = { ...open[0], body: "결제와 정산 화면의 디자인을 봐 줄 분을 찾아요." };
  await order();
  assert.deepEqual(calls.map(texts => texts.length), [1]);

  const warned = t.mock.method(console, "warn", () => {});
  setPeopleEmbedder(async () => { throw new Error("no embeddings today"); });
  open[0] = { ...open[0], body: "디자인을 봐 줄 분을 찾아요. 처음 보는 글." };
  assert.deepEqual(await order(), ["r-settle", "r-design", "r-pay"], "정산 is the one word of theirs that a single request has");
  assert.equal(warned.mock.calls.length, 1);
});
