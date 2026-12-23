/**
 * Boundaries between two people that hold whatever a model or a page sends: what a card may say before a yes,
 * steps cut off half way, two things at once, invitations, and names that become paths.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { LocalConnectionStore } from "./localStore";
import { renderPersonCard, type PersonCard } from "./people";
import { REQUEST_FILE, SHARE_FILE, answerAsk, answerPerson, askPeople, closeRequest, loadRequest, makeRequest, outsideName, passNote, requestFile, startLooking } from "./requests";
import { acceptInvites, inviteToRoom, leaveRoom, loadRoom, makeRoom } from "./rooms";
import { screenAct, type ScreenAction } from "./screens";
import { pairStage } from "./state";
import type { ConnectionStore, NewFact } from "./types";

const A = "aaaaaaaa-0000-4000-a000-000000000001";
const B = "bbbbbbbb-0000-4000-a000-000000000002";
const C = "cccccccc-0000-4000-a000-000000000003";

const newStore = () => new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-boundaries-")));

/** A request of A's that others may be asked about. */
async function shared(store: ConnectionStore) {
  const request = await makeRequest(store, { home: { kind: "person", id: A }, actorId: A, slug: "replace-the-cto-quietly" });
  await store.writeFile(requestFile(request.id, REQUEST_FILE), "Replace the CTO, quietly.", null, A);
  await store.writeFile(requestFile(request.id, SHARE_FILE), "A founder would like to meet engineering leaders.", null, A);
  await startLooking(store, { requestId: request.id, reach: "asked", actorId: A, byPerson: true });
  return request;
}
const ask = (store: ConnectionStore, requestId: string, personId: string) =>
  askPeople(store, { requestId, actorId: A, people: [{ personId, why: "Led a team of ten." }], mayReach: async () => null });
const pairOf = async (store: ConnectionStore, requestId: string, personId: string) =>
  (await loadRequest(store, requestId))!.pairs.find(pair => pair.personId === personId)!;

const card = (over: Partial<PersonCard>): PersonCard => ({
  personId: B, ref: "p_bbbbbbbb", name: null, email: null, headline: "", location: "", bio: "", openTo: [], experience: [], education: [],
  currentCompanies: [], matching: "", visibility: "open", deleted: false, ...over,
});

test("before a yes a card says nothing that names the person, whatever they wrote about themselves", () => {
  const seoyun = card({
    name: "한서윤", email: "seoyun@mail.test", headline: "Senior PM · linkedin.com/in/seoyun-han",
    bio: "안녕하세요, 한서윤입니다. 문의는 seoyun@mail.test 또는 010-1234-5678, https://seoyun.dev 로 주세요. 결제 제품을 7년 맡았습니다.",
    matching: "서윤님은 초기 창업팀과 커피챗을 좋아한다.",
  });
  const hidden = renderPersonCard(seoyun, "none");
  for (const own of ["한서윤", "서윤", "seoyun", "010-1234-5678"]) assert.ok(!hidden.toLowerCase().includes(own), own);
  for (const kept of ["결제 제품을 7년 맡았습니다", "초기 창업팀과 커피챗을 좋아한다", "p_bbbbbbbb"]) assert.ok(hidden.includes(kept), kept);
  assert.match(renderPersonCard(seoyun, "name"), /한서윤/);

  const hannah = renderPersonCard(card({ name: "Hannah Lee", bio: "Hannah runs sleep research. Previously Leeway Labs. github.com/hlee" }), "none");
  assert.doesNotMatch(hannah, /Hannah|hlee/);
  assert.match(hannah, /runs sleep research\. Previously Leeway Labs/, "a word that only contains a name stays");
});

test("a meeting cut off before the two were connected is finished by saying it again, on the person's word only", async () => {
  const store = newStore();
  const request = await shared(store);
  await ask(store, request.id, B);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  const cutOff = new Proxy(store, {
    get(target, name) {
      if (name === "addFact") return async (fact: NewFact) => { if (fact.kind === "connected") throw new Error("connection lost"); return target.addFact(fact); };
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as ConnectionStore;
  const meet = { requestId: request.id, personId: B, decision: "meet", actorId: A, note: "" } as const;
  await assert.rejects(answerPerson(cutOff, { ...meet, byPerson: true }), /connection lost/);
  assert.equal((await pairOf(store, request.id, B)).connectedAt, null);
  await assert.rejects(answerPerson(store, { ...meet, byPerson: false }), /decides that/);
  const again = await answerPerson(store, { ...meet, byPerson: true });
  assert.ok(again.pair.connectedAt);
  assert.deepEqual(again.wakes.map(wake => [wake.personId, wake.kind]), [[B, "connected"]]);
  await assert.rejects(answerPerson(store, { ...meet, byPerson: true }), /already connected/, "a third time tells nobody again");
});

test("a hand raised while Harper was asking the same person counts as their yes", async () => {
  const store = newStore();
  const request = await shared(store);
  await startLooking(store, { requestId: request.id, reach: "open", actorId: A, byPerson: true });
  let raced = false;
  const racing = new Proxy(store, {
    get(target, name) {
      if (name === "addFact") return async (fact: NewFact) => {
        if (fact.kind === "raised" && !raced) { raced = true; await ask(target, request.id, B); }
        return target.addFact(fact);
      };
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as ConnectionStore;
  await answerAsk(racing, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "Free on Saturdays." });
  assert.equal((await pairOf(store, request.id, B)).answer, "yes");
});

test("refusing to look again leaves a closed request closed, and someone who had said yes is not told they never answered", async () => {
  const store = newStore();
  const bare = await makeRequest(store, { home: { kind: "person", id: A }, actorId: A, slug: "no-share-yet" });
  await closeRequest(store, { requestId: bare.id, actorId: A, why: "" });
  await assert.rejects(startLooking(store, { requestId: bare.id, reach: "open", actorId: A, byPerson: true }), /SHARE\.md first/);
  assert.ok((await loadRequest(store, bare.id))!.request.closedAt);

  const request = await shared(store);
  await ask(store, request.id, B);
  await ask(store, request.id, C);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  await closeRequest(store, { requestId: request.id, actorId: A, why: "Found someone." });
  assert.equal(pairStage(await pairOf(store, request.id, B), true), "closed_after_yes");
  assert.equal(pairStage(await pairOf(store, request.id, C), true), "closed");
});

test("the asking side's folder name and private words do not travel with the request", async () => {
  const store = newStore();
  const request = await shared(store);
  assert.match(outsideName(request), /^request-[0-9a-f]{8}$/);
  await startLooking(store, { requestId: request.id, reach: "open", actorId: A, byPerson: true });
  const [open] = await store.listFiles("open/");
  assert.doesNotMatch(`${open.path}\n${open.body}`, /cto|quietly/i);
});

test("an invitation is an address, never a path, and someone who left can be invited again", async () => {
  const store = newStore();
  const room = await makeRoom(store, { name: "우리 팀 채용", actorId: A });
  for (const email of ["v@x.com/../y.z", "../b@mail.test", "a/b@mail.test", "b@mail", "b @mail.test"])
    await assert.rejects(inviteToRoom(store, { roomId: room.id, email, actorId: A }), /is not an email address/, email);
  assert.equal((await loadRoom(store, room.id))!.invited.length, 0);
  const invite = () => inviteToRoom(store, { roomId: room.id, email: "Bora+work@Mail.test", actorId: A });
  assert.equal((await invite()).invited, true);
  assert.equal((await invite()).invited, false, "still waiting");
  assert.equal((await acceptInvites(store, { personId: B, email: "bora+work@mail.test" })).length, 1);
  await leaveRoom(store, { roomId: room.id, personId: B });
  assert.ok(!(await loadRoom(store, room.id))!.members.has(B));
  assert.equal((await invite()).invited, true);
  assert.equal((await acceptInvites(store, { personId: B, email: "bora+work@mail.test" })).length, 1);
  assert.ok((await loadRoom(store, room.id))!.members.has(B));
  assert.deepEqual((await loadRoom(store, room.id))!.invited, []);
});

test("the page's buttons accept only the answers they show", async () => {
  const store = newStore();
  const request = await shared(store);
  await ask(store, request.id, B);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  const admin = new FakeAdmin({ talent_users: [], talent_setting: [], talent_experiences: [], talent_educations: [] }).asClient();
  const session = { admin, store, personId: A } as unknown as Parameters<typeof screenAct>[0];
  const act = (action: Record<string, unknown>) => screenAct(session, action as unknown as ScreenAction);
  const path = "requests/replace-the-cto-quietly/";
  await assert.rejects(act({ action: "decide", request: path, person: "p_bbbbbbbb", decision: "maybe" }), /meet or pass/);
  await assert.rejects(act({ action: "set_request", request: path, state: "paused" }), /asking, open or closed/);
  await assert.rejects(act({ action: "answer_ask", name: outsideName(request), answer: "later" }), /yes or no/);
  const pair = await pairOf(store, request.id, B);
  assert.deepEqual([pair.answer, pair.decision], ["yes", null]);
});

test("a note reaches someone who has not answered yet, and nobody once they said not now", async () => {
  const store = newStore();
  const request = await shared(store);
  await ask(store, request.id, B);
  const sent = await passNote(store, { requestId: request.id, personId: B, from: "requester", actorId: A, note: "The date moved to Friday." });
  assert.deepEqual(sent.wakes.map(wake => [wake.personId, wake.kind]), [[B, "note_received"]]);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "no", by: "person", note: "" });
  await assert.rejects(passNote(store, { requestId: request.id, personId: B, from: "requester", actorId: A, note: "Any thoughts?" }), /ended/);
});

test("deleting an account ends that person's requests, tells who was waiting, and leaves their room to the others", async () => {
  const { leaveConnections } = await import("./leaving");
  const { turnConnectionsOn, peopleWithConnections } = await import("./store");
  const store = newStore();
  await turnConnectionsOn(store, A);
  const request = await shared(store);
  await ask(store, request.id, B);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  await store.writeFile(`people/${A}/MATCHING.md`, "Glad to advise for an hour.", null, A);
  const room = await makeRoom(store, { name: "Payments", actorId: A });
  await inviteToRoom(store, { roomId: room.id, email: "c@mail.test", actorId: A });
  await acceptInvites(store, { personId: C, email: "c@mail.test" });
  const wakes = await leaveConnections(store, A);
  assert.deepEqual(wakes.map(wake => [wake.personId, wake.kind]), [[B, "request_closed"]]);
  assert.ok((await loadRequest(store, request.id))!.request.closedAt);
  assert.deepEqual([...(await loadRoom(store, room.id))!.members.keys()], [C]);
  assert.equal(await store.readFile(`people/${A}/MATCHING.md`), null);
  assert.deepEqual(await peopleWithConnections(store), []);
});

test("an account that goes takes its yes back, so nobody decides to meet someone who is gone", async () => {
  const { leaveConnections } = await import("./leaving");
  const store = newStore();
  const request = await shared(store);
  await ask(store, request.id, B);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  assert.deepEqual((await leaveConnections(store, B)).map(wake => [wake.personId, wake.kind]), [[A, "answer_withdrawn"]]);
  assert.equal((await loadRequest(store, request.id))!.pairs[0].answer, "no");
});

test("the dev server has connections on for every account, and still only people turned on can be asked", async () => {
  const { connectionsOn, peopleWithConnections, setConnectionStore, turnConnectionsOn } = await import("./store");
  const { mayReachPerson } = await import("./people");
  const admin = new FakeAdmin({}) as never;
  const store = newStore();
  setConnectionStore(store);
  await turnConnectionsOn(store, A);
  const env = process.env as Record<string, string | undefined>;
  const before = { NODE_ENV: env.NODE_ENV, NEXT_RUNTIME: env.NEXT_RUNTIME };
  try {
    assert.deepEqual([await connectionsOn(admin, A), await connectionsOn(admin, B)], [true, false]);
    Object.assign(env, { NODE_ENV: "development", NEXT_RUNTIME: "nodejs" });
    assert.deepEqual([await connectionsOn(admin, B), await connectionsOn(admin, null)], [true, false]);
    assert.deepEqual(await peopleWithConnections(store), [A]);
    assert.ok(await mayReachPerson(admin, store, B));
  } finally {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete env[name]; else env[name] = value;
    setConnectionStore(null);
  }
});
