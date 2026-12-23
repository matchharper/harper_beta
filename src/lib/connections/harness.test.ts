import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalConnectionStore } from "./localStore";
import { askRates, ratesLine, RATES_FROM } from "./rates";
import {
  answerAsk, answerPerson, askPeople, asksFor, choseSomeoneElse, closeRequest, loadRequest, makeRequest, quietWaitDays, requestFile, startLooking, waitingForDecision, waitingOn, SHARE_FILE,
} from "./requests";
import { ageLocalStore } from "./testSupport";
import { renderAskFile } from "./views";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const person = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000009`;
const anyone = async () => null;

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harper-connections-"));
  return { root, store: new LocalConnectionStore(root) };
}

async function requestWithShare(store: LocalConnectionStore, slug = "weekend-frontend") {
  const request = await makeRequest(store, { home: { kind: "person", id: A }, slug, actorId: A });
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Weekend frontend help for a small team.", null, A);
  await startLooking(store, { requestId: request.id, reach: "asked", actorId: A, byPerson: true });
  return request;
}

test("how often asks are answered is said only from enough asks that are a week old", async () => {
  const { root, store } = fresh();
  const request = await requestWithShare(store);
  const people = Array.from({ length: RATES_FROM }, (_, index) => person(index + 1));
  await askPeople(store, { requestId: request.id, actorId: A, people: people.map(personId => ({ personId, why: "" })), mayReach: anyone });
  assert.equal(await askRates(store), null, "asks made today say nothing yet");
  assert.match(ratesLine(null), /Too few asks/);
  ageLocalStore(root, 1);
  // Five say yes and five not now, a day and a moment after they were asked (so within two days); ten never answer.
  for (const [index, personId] of people.slice(0, 10).entries())
    await answerAsk(store, { requestId: request.id, personId, answer: index < 5 ? "yes" : "no", by: "person", note: "" });
  ageLocalStore(root, 7);
  const rates = await askRates(store);
  assert.deepEqual(rates && [rates.settled, rates.yes, rates.notNow, rates.silent], [20, 5, 5, 10]);
  assert.equal(ratesLine(rates), "Of the 20 asks on Harper more than a week old, 25% got a yes, 25% a not now and 50% no answer; half of the answers came within 2 days.");
});

test("the wait for the next look is shorter while someone who said yes waits, and shortest once another was chosen", async () => {
  const { store } = fresh();
  const request = await requestWithShare(store);
  const [B, C] = [person(1), person(2)];
  await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: B, why: "" }, { personId: C, why: "" }], mayReach: anyone });
  const bundle = async () => (await loadRequest(store, request.id))!;
  assert.equal(waitingOn(await bundle()), "none");
  assert.deepEqual([0, 1, 2, 5].map(looks => quietWaitDays(looks)), [3, 4, 7, 7]);
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  await answerAsk(store, { requestId: request.id, personId: C, answer: "yes", by: "person", note: "" });
  assert.equal(waitingOn(await bundle()), "yes");
  assert.deepEqual([0, 1, 2].map(looks => quietWaitDays(looks, "yes")), [2, 3, 3]);
  await answerPerson(store, { requestId: request.id, personId: C, decision: "meet", actorId: A, byPerson: true, note: "" });
  const after = await bundle();
  assert.equal(waitingOn(after), "after_choice");
  assert.equal(quietWaitDays(0, "after_choice"), 1);
  assert.deepEqual(waitingForDecision(after).map(pair => pair.personId), [B]);
  const waiting = after.pairs.find(pair => pair.personId === B)!;
  assert.equal(choseSomeoneElse(after.pairs, waiting), after.pairs.find(pair => pair.personId === C)!.connectedAt);
  assert.equal(choseSomeoneElse(after.pairs, after.pairs.find(pair => pair.personId === C)!), null);
});

test("someone asked is told that others were asked too, and never who or how many", async () => {
  const { store } = fresh();
  const request = await requestWithShare(store);
  const [B, C] = [person(1), person(2)];
  const day = (value: string) => value.slice(0, 10);
  const fileFor = async (personId: string) => {
    const [ask] = await asksFor(store, personId);
    return renderAskFile({
      request: ask.request, name: "request-1", pair: ask.pair, stage: "waiting_for_them", shareText: "Weekend frontend help.", readBefore: null, toldClosedAt: null, other: null, others: ask.others, choseAnotherAt: ask.choseAnotherAt,
    }, day);
  };
  await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: B, why: "React." }], mayReach: anyone });
  assert.match(await fileFor(B), /brought to this person specifically; other people do not see it/);
  await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: C, why: "Vue." }], mayReach: anyone });
  const text = await fileFor(B);
  assert.match(text, /brought to this person and to other people chosen for it; nobody else sees it\. The asking side decides whom to meet among those who say yes/);
  assert.doesNotMatch(text, /Vue|p_0000000[12]|\b2 people\b/);
  // The asking side went ahead with the other one: this person's file says so, and not with whom.
  assert.doesNotMatch(text, /decided to meet another person/);
  await answerAsk(store, { requestId: request.id, personId: C, answer: "yes", by: "person", note: "" });
  await answerPerson(store, { requestId: request.id, personId: C, decision: "meet", actorId: A, byPerson: true, note: "" });
  const after = await fileFor(B);
  assert.match(after, /the asking side decided to meet another person who said yes to this request\. It has not closed the request\./);
  assert.doesNotMatch(after, /Vue|p_0000000[12]/);
});

test("an ask records whether the asking side named the person itself", async () => {
  const { store } = fresh();
  const request = await requestWithShare(store);
  const [B, C] = [person(1), person(2)];
  await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: B, why: "", named: true }, { personId: C, why: "" }], mayReach: anyone });
  const { pairs } = (await loadRequest(store, request.id))!;
  assert.deepEqual(pairs.map(pair => [pair.personId, pair.named]), [[B, true], [C, false]]);
});

test("someone who waited reads that the asking side did not answer when the request was closed for that, and nothing of the kind otherwise", async () => {
  const day = (value: string) => value.slice(0, 10);
  const closedFile = async (unanswered: boolean) => {
    const { store } = fresh();
    const request = await requestWithShare(store);
    const B = person(1);
    await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: B, why: "React." }], mayReach: anyone });
    await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
    const { request: closed, wakes } = await closeRequest(store, { requestId: request.id, actorId: A, why: "", unanswered });
    assert.deepEqual(wakes.map(wake => [wake.kind, wake.personId]), [["request_closed", B]]);
    assert.equal(closed.closedUnanswered, unanswered);
    const [ask] = await asksFor(store, B);
    return renderAskFile({
      request: ask.request, name: "request-1", pair: ask.pair, stage: "closed_after_yes", shareText: "Weekend frontend help.", readBefore: null, toldClosedAt: null, other: null, others: ask.others, choseAnotherAt: ask.choseAnotherAt,
    }, day);
  };
  assert.match(await closedFile(true), /closed because the asking side did not answer when the decision was brought to it; why it did not answer is not on record/);
  assert.doesNotMatch(await closedFile(false), /did not answer/);
});

test("the text can go out in the reply that wrote it, and someone who said yes can still be met after the request was closed", async () => {
  const { store } = fresh();
  // Written and started in one go: whether they have read it is Harper's to see to, not a refusal here.
  const request = await requestWithShare(store);
  const B = person(1);
  await askPeople(store, { requestId: request.id, actorId: A, people: [{ personId: B, why: "" }], mayReach: anyone });
  await answerAsk(store, { requestId: request.id, personId: B, answer: "yes", by: "person", note: "" });
  await closeRequest(store, { requestId: request.id, actorId: A, why: "" });
  const met = await answerPerson(store, { requestId: request.id, personId: B, decision: "meet", actorId: A, byPerson: true, note: "" });
  assert.ok(met.pair.connectedAt, "the asker's word to meet them is enough");
  assert.ok(met.request.closedAt, "and nobody new is looked for");
});
