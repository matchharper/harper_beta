import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalConnectionStore } from "./localStore";
import {
  ConnectionError, answerAsk, answerPerson, askPeople, asksFor, closeRequest, findRequest, loadRequest, makeRequest, noticeQuiet,
  openRequests, passNote, requestFile, requestsAt, setReach, startLooking, syncOpenCopy, SHARE_FILE,
} from "./requests";
import { acceptInvites, inviteToRoom, makeRoom, roomsOf } from "./rooms";
import { pairStage } from "./state";
import { StoreConflict } from "./types";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";

function freshStore() {
  return new LocalConnectionStore(fs.mkdtempSync(path.join(os.tmpdir(), "harper-connections-")));
}
const anyone = async () => null;

async function requestWithShare(store: LocalConnectionStore, slug = "weekend-frontend") {
  const request = await makeRequest(store, { home: { kind: "person", id: A }, slug, actorId: A });
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Weekend frontend help for a small team.", null, A);
  await startLooking(store, { requestId: request.id, reach: "asked", actorId: A, byPerson: true });
  return request;
}

test("a file is created once and replaced only at the revision the writer read", async () => {
  const store = freshStore();
  const first = await store.writeFile("requests/x/REQUEST.md", "one", null, A);
  assert.equal(first.revision, 1);
  await assert.rejects(store.writeFile("requests/x/REQUEST.md", "again", null, A), StoreConflict);
  const second = await store.writeFile("requests/x/REQUEST.md", "two", 1, A);
  assert.equal(second.revision, 2);
  await assert.rejects(store.writeFile("requests/x/REQUEST.md", "stale", 1, A), StoreConflict);
  assert.deepEqual((await store.listFiles("requests/x/")).map(file => [file.path, file.body]), [["requests/x/REQUEST.md", "two"]]);
});

test("a request's folder name is taken once per person", async () => {
  const store = freshStore();
  const first = await makeRequest(store, { home: { kind: "person", id: A }, slug: "Weekend Frontend", actorId: A });
  const again = await makeRequest(store, { home: { kind: "person", id: A }, slug: "weekend-frontend", actorId: A });
  assert.equal(first.slug, "weekend-frontend");
  assert.equal(again.id, first.id);
  const other = await makeRequest(store, { home: { kind: "person", id: B }, slug: "weekend-frontend", actorId: B });
  assert.notEqual(other.id, first.id);
  assert.equal((await requestsAt(store, { kind: "person", id: A })).length, 1);
});

test("nobody is asked for a request its person has not asked for; once they have, SHARE.md goes out as it stands", async () => {
  const store = freshStore();
  const request = await makeRequest(store, { home: { kind: "person", id: A }, slug: "advisor", actorId: A });
  const ask = (people = [{ personId: B, why: "Ran growth at two startups." }]) =>
    askPeople(store, { requestId: request.id, actorId: A, people, mayReach: anyone });
  const yes = () => startLooking(store, { requestId: request.id, reach: "asked", actorId: A, byPerson: true });
  await assert.rejects(ask(), /SHARE\.md first/);
  await assert.rejects(yes(), /SHARE\.md first/);
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Looking for a growth advisor.", null, A);
  await assert.rejects(ask(), /draft of yours/);
  // A run without them starts nothing by setting the same state.
  assert.deepEqual((await startLooking(store, { requestId: request.id, reach: "asked", actorId: A, byPerson: false })).wakes, []);
  await assert.rejects(ask(), /draft of yours/);
  // They asked: their own Harper is woken, and looks and asks apart from the conversation.
  assert.deepEqual((await yes()).wakes, [{ personId: A, kind: "request_started", requestId: request.id, otherId: null }]);
  // Said again with nothing changed, it starts nothing more.
  assert.deepEqual((await yes()).wakes, []);
  const first = await ask();
  assert.deepEqual(first.outcomes, [{ personId: B, asked: true }]);
  assert.deepEqual(first.wakes, [{ personId: B, kind: "ask_received", requestId: request.id, otherId: null }]);
  // The same person is not asked twice, and the requester is never asked.
  const second = await ask([{ personId: B, why: "again" }, { personId: A, why: "self" }, { personId: C, why: "Built pricing at a marketplace." }]);
  assert.deepEqual(second.outcomes.map(outcome => outcome.asked), [false, false, true]);
  // SHARE.md changed: whoever is asked next reads it as it stands, and nothing waits for a word of theirs.
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Looking for a growth advisor, paid.", 1, A);
  const other = [{ personId: "dddddddd-0000-4000-8000-000000000004", why: "x" }];
  assert.deepEqual((await ask(other)).outcomes.map(outcome => outcome.asked), [true]);
  // Asked for again after the change, it is looked for again with the new text.
  assert.equal((await yes()).wakes.length, 1);
  assert.deepEqual((await yes()).wakes, []);
});

test("opening, narrowing and reopening: what starts the looking and what does not", async () => {
  const store = freshStore();
  const request = await requestWithShare(store);
  const set = (reach: "open" | "asked", byPerson = true) => startLooking(store, { requestId: request.id, reach, actorId: A, byPerson });
  const opened = await set("open");
  assert.equal(opened.request.reach, "open");
  assert.deepEqual(opened.wakes, [], "Harper was already looking: opening it adds the people who raise a hand");
  const narrowed = await set("asked");
  assert.equal(narrowed.request.reach, "asked");
  assert.deepEqual(narrowed.wakes, [], "keeping it to the people asked asks nobody new");
  await closeRequest(store, { requestId: request.id, actorId: A, why: "" });
  await assert.rejects(set("asked", false), /Ask them first/);
  assert.deepEqual((await set("asked")).wakes.map(wake => wake.kind), ["request_started"]);
  // Closed before there was a text: it opens again as the draft it was, and nobody is looked for.
  const draft = await makeRequest(store, { home: { kind: "person", id: A }, slug: "no-text-yet", actorId: A });
  await closeRequest(store, { requestId: draft.id, actorId: A, why: "" });
  const again = await startLooking(store, { requestId: draft.id, reach: "asked", actorId: A, byPerson: true });
  assert.equal(again.request.closedAt, null);
  assert.deepEqual(again.wakes, []);
});

test("yes is the person's own, a no from their Harper stays possible, and meet connects both sides", async () => {
  const store = freshStore();
  const request = await requestWithShare(store);
  await askPeople(store, { requestId: request.id, actorId: A, mayReach: anyone, people: [{ personId: B, why: "w" }, { personId: C, why: "w" }] });
  await assert.rejects(answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "harper", note: "" }), ConnectionError);
  // One no while another person is still deciding does not wake the requester.
  const no = await answerAsk(store, { requestId: request.id, personId: C, answer: "no", by: "harper", note: "" });
  assert.deepEqual(no.wakes, []);
  const yes = await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "Free on Saturdays." });
  assert.deepEqual(yes.wakes, [{ personId: A, kind: "answer_received", requestId: request.id, otherId: B }]);
  assert.equal(pairStage(yes.pair, false), "waiting_for_requester");
  await assert.rejects(answerPerson(store, { requestId: request.id, personId: C, decision: "meet", actorId: A, byPerson: true, note: "" }), /has not said yes/);
  await assert.rejects(answerPerson(store, { requestId: request.id, personId: B, decision: "meet", actorId: A, byPerson: false, note: "" }), /decides that/);
  const met = await answerPerson(store, { requestId: request.id, personId: B, decision: "meet", actorId: A, byPerson: true, note: "" });
  assert.equal(pairStage(met.pair, false), "connected");
  assert.deepEqual(met.wakes, [{ personId: B, kind: "connected", requestId: request.id, otherId: A }]);
  const asks = await asksFor(store, B);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].pair.connectedAt !== null, true);
  // The last pending person saying no wakes the requester: nobody is left to wait for.
  const store2 = freshStore();
  const request2 = await requestWithShare(store2);
  await askPeople(store2, { requestId: request2.id, actorId: A, mayReach: anyone, people: [{ personId: B, why: "w" }] });
  const lastNo = await answerAsk(store2, { requestId: request2.id, personId: B, answer: "no", by: "person", note: "" });
  assert.equal(lastNo.wakes.length, 1);
});

test("a hand can be raised only on an open request, and opening is the requester's decision", async () => {
  const store = freshStore();
  const request = await requestWithShare(store);
  await assert.rejects(answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" }), /does not exist/);
  await assert.rejects(setReach(store, { requestId: request.id, reach: "open", actorId: A, byPerson: false }), /decides that/);
  await setReach(store, { requestId: request.id, reach: "open", actorId: A, byPerson: true });
  const listed = await openRequests(store);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].body, "Weekend frontend help for a small team.");
  const raised = await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "I live nearby." });
  assert.equal(raised.pair.origin, "raised");
  assert.deepEqual(raised.wakes, [{ personId: A, kind: "hand_raised", requestId: request.id, otherId: B }]);
  // SHARE.md edits follow into the open copy; closing removes it and tells the person who is waiting.
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Weekend frontend help, Seoul.", 1, A);
  await syncOpenCopy(store, (await loadRequest(store, request.id))!.request);
  assert.equal((await openRequests(store))[0].body, "Weekend frontend help, Seoul.");
  const closed = await closeRequest(store, { requestId: request.id, actorId: A, why: "Found someone." });
  assert.deepEqual(closed.wakes, [{ personId: B, kind: "request_closed", requestId: request.id, otherId: null }]);
  assert.equal((await openRequests(store)).length, 0);
});

test("notes cross only between the two sides of a living pair", async () => {
  const store = freshStore();
  const request = await requestWithShare(store);
  await assert.rejects(passNote(store, { requestId: request.id, personId: B, from: "requester", actorId: A, note: "hi" }), /has not reached/);
  await askPeople(store, { requestId: request.id, actorId: A, mayReach: anyone, people: [{ personId: B, why: "w" }] });
  await assert.rejects(passNote(store, { requestId: request.id, personId: B, from: "requester", actorId: C, note: "hi" }), ConnectionError);
  const question = await passNote(store, { requestId: request.id, personId: B, from: "person", actorId: B, note: "Is it paid?" });
  assert.deepEqual(question.wakes, [{ personId: A, kind: "note_received", requestId: request.id, otherId: B }]);
  const answer = await passNote(store, { requestId: request.id, personId: B, from: "requester", actorId: A, note: "Yes, hourly." });
  assert.deepEqual(answer.wakes, [{ personId: B, kind: "note_received", requestId: request.id, otherId: null }]);
  assert.deepEqual(answer.pair.lines.map(line => [line.from, line.text]), [["harper", "w"], ["person", "Is it paid?"], ["requester", "Yes, hourly."]]);
});

test("a room's members share its requests, and an invitation waits for the address to sign in", async () => {
  const store = freshStore();
  const room = await makeRoom(store, { name: "Acme hiring", actorId: A });
  assert.equal(room.slug, "acme-hiring");
  assert.equal((await makeRoom(store, { name: "Acme hiring", actorId: B })).slug, "acme-hiring-2");
  assert.equal((await inviteToRoom(store, { roomId: room.id, actorId: A, email: " Carol@Example.com " })).invited, true);
  assert.equal((await inviteToRoom(store, { roomId: room.id, actorId: A, email: "carol@example.com" })).invited, false);
  assert.equal((await roomsOf(store, C)).length, 0);
  const joined = await acceptInvites(store, { personId: C, email: "carol@example.com" });
  assert.deepEqual(joined.map(item => item.slug), ["acme-hiring"]);
  assert.deepEqual((await roomsOf(store, C)).map(item => item.id), [room.id]);
  assert.deepEqual((await acceptInvites(store, { personId: C, email: "carol@example.com" })), []);
  // A request made in the room by one member can be acted on by another, and members are never asked.
  const request = await makeRequest(store, { home: { kind: "room", id: room.id }, slug: "backend", actorId: A });
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Backend engineer.", null, A);
  assert.equal((await findRequest(store, { kind: "room", id: room.id }, "backend"))!.request.id, request.id);
  // Any member's yes starts the looking; the wake goes to the member who made the request.
  assert.deepEqual((await startLooking(store, { requestId: request.id, reach: "asked", actorId: C, byPerson: true })).wakes.map(wake => wake.personId), [A]);
  const asked = await askPeople(store, { requestId: request.id, actorId: C, mayReach: anyone, people: [{ personId: A, why: "w" }, { personId: B, why: "w" }] });
  assert.deepEqual(asked.outcomes.map(outcome => outcome.asked), [false, true]);
});

test("taking back a yes reaches the asking side whoever else is still to answer, and turning someone away needs the asker", async () => {
  const store = freshStore();
  const request = await requestWithShare(store);
  await askPeople(store, { requestId: request.id, actorId: A, people: [B, C].map(personId => ({ personId, why: "" })), mayReach: anyone });
  const answer = (value: "yes" | "no") => answerAsk(store, { requestId: request.id, personId: B, answer: value, by: "person", note: "" });
  await answer("yes");
  await assert.rejects(answerPerson(store, { requestId: request.id, personId: B, decision: "pass", actorId: A, byPerson: false, note: "" }), /decision of the person who asked/);
  // C has not answered: a first no would wait for them, but A may be deciding on B right now.
  assert.deepEqual((await answer("no")).wakes.map(wake => [wake.personId, wake.kind, wake.otherId]), [[A, "answer_withdrawn", B]]);
  assert.deepEqual((await answer("yes")).wakes.map(wake => wake.kind), ["answer_received"]);
});

test("two members who decide to meet someone at the same moment connect them once", async () => {
  const store = freshStore();
  const request = await requestWithShare(store);
  await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: B, why: "" }], mayReach: anyone });
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  const meet = () => answerPerson(store, { requestId: request.id, personId: B, decision: "meet", actorId: A, byPerson: true, note: "" });
  const results = await Promise.allSettled([meet(), meet()]);
  assert.deepEqual(results.map(result => result.status).sort(), ["fulfilled", "rejected"]);
  assert.match(String((results.find(result => result.status === "rejected") as PromiseRejectedResult).reason), /already connected/);
});

test("saying news in the room does not start a request's silence over", async () => {
  const store = freshStore();
  const room = await makeRoom(store, { name: "Payments", actorId: A });
  const request = await makeRequest(store, { home: { kind: "room", id: room.id }, slug: "backend", actorId: A });
  const before = (await loadRequest(store, request.id))!.request;
  for (const look of [1, 2, 3]) {
    const living = (await loadRequest(store, request.id))!.request;
    assert.ok(await noticeQuiet(store, living, 3 * look));
    await store.addFact({ kind: "room_told", roomId: room.id, requestId: request.id, key: `room-told:run-${look}` });
    const now = (await loadRequest(store, request.id))!.request;
    assert.equal(now.quietLooks, look);
    assert.equal(now.movedAt, before.movedAt);
  }
});
