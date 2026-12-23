/**
 * The screens' data and buttons, followed the way two people would use them: what each side is shown at each
 * step, and what a button may and may not do.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { LocalConnectionStore } from "./localStore";
import { categoriesOf, placeInCategory } from "./categories";
import { ConnectionError, REQUEST_FILE, SHARE_FILE, answerAsk, askPeople, closeRequest, makeRequest, markWeighed, matchingPath, requestFile, startLooking } from "./requests";
import { mayReachPerson, pendingAsks, unansweredBefore } from "./people";
import { askViews, renderAskFile, renderPeopleFile, requestViewById } from "./views";
import { openScreens, screenAct, screenOverview, screenRoom, screenRoomMessages, screenSession, splitTitle, type ScreenOverview } from "./screens";
import { setConnectionStore, turnConnectionsOn } from "./store";

const ARA = "aaaaaaaa-0000-4000-a000-000000000001"; // asks
const BORA = "bbbbbbbb-0000-4000-a000-000000000002";
const CHAN = "cccccccc-0000-4000-a000-000000000003";
const DAN = "dddddddd-0000-4000-a000-000000000004"; // works where Ara works
const EUN = "eeeeeeee-0000-4000-a000-000000000005"; // no connections

const EMAIL: Record<string, string> = {
  [ARA]: "ara@acme.test", [BORA]: "bora@mail.test", [CHAN]: "chan@mail.test", [DAN]: "dan@acme.test", [EUN]: "eun@mail.test",
};

async function setup() {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-screens-")));
  setConnectionStore(store);
  for (const person of [ARA, BORA, CHAN, DAN]) await turnConnectionsOn(store, person);
  const admin = new FakeAdmin({
    talent_users: [
      { user_id: ARA, name: "Ara Kim", email: EMAIL[ARA], headline: "Founder at Acme", location: "Seoul" },
      { user_id: BORA, name: "Bora Lee", email: EMAIL[BORA], headline: "Product designer", location: "Seoul" },
      { user_id: CHAN, name: "Chan Park", email: EMAIL[CHAN], headline: "Brand designer", location: "Busan" },
      { user_id: DAN, name: "Dan Choi", email: EMAIL[DAN], headline: "Designer at Acme", location: "Seoul" },
      { user_id: EUN, name: "Eun Seo", email: EMAIL[EUN], headline: "Designer", location: "Seoul" },
    ],
    talent_setting: [ARA, BORA, CHAN, DAN, EUN].map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [
      { talent_id: ARA, role: "Founder", company_name: "Acme", start_date: "2024-01-01", end_date: null, description: "" },
      { talent_id: DAN, role: "Designer", company_name: "ACME.", start_date: "2025-01-01", end_date: null, description: "" },
    ],
    talent_educations: [],
  }).asClient();
  const as = async (personId: string) => {
    const session = await screenSession(admin, personId);
    assert.ok(session, "connections are on for this person");
    return session;
  };
  const page = async (personId: string) => {
    const overview = await screenOverview(await as(personId), EMAIL[personId]);
    assert.ok(overview.on);
    return overview as Extract<ScreenOverview, { on: true }>;
  };
  const request = await makeRequest(store, { home: { kind: "person", id: ARA }, actorId: ARA, slug: "brand-designer" });
  await store.writeFile(requestFile(request.id, REQUEST_FILE), "A brand designer for two weeks. Budget 3M KRW. Do not name the rebrand.", null, ARA);
  await store.writeFile(requestFile(request.id, SHARE_FILE), "Brand designer for a two-week identity refresh\n\nA founder of a small company, 3M KRW, remote.", null, ARA);
  await startLooking(store, { requestId: request.id, reach: "asked", actorId: ARA, byPerson: true });
  const ask = (personId: string) => askPeople(store, {
    requestId: request.id, actorId: ARA, mayReach: async () => null,
    people: [{ personId, why: "Led identity work at a studio; this is her kind of project." }],
  });
  return { store, admin, as, page, request, ask };
}

test("a request's title is its first line, and a heading that repeats the file's name is not one", async () => {
  const { store, page, request } = await setup();
  const path = requestFile(request.id, REQUEST_FILE);
  const now = await store.readFile(path);
  await store.writeFile(path, "# REQUEST.md\n\n## A brand designer for two weeks\n\nBudget 3M KRW.", now!.revision, ARA);
  assert.equal((await page(ARA)).requests[0].title, "A brand designer for two weeks");
  await store.writeFile(path, "- **Why**: a brand designer for two weeks", (await store.readFile(path))!.revision, ARA);
  assert.equal((await page(ARA)).requests[0].title, "Why: a brand designer for two weeks");
});

test("a text written as one paragraph is on the page whole, not only what fits in a title", () => {
  const paragraph = "결제 회사 PM님이 가맹점 이탈 예측 데이터를 주말에 2~3주간 함께 봐주실 데이터 사이언티스트를 찾고 있어요. 시급은 10만 원이고, 원격으로 진행해요.";
  assert.deepEqual(splitTitle(paragraph), { title: "결제 회사 PM님이 가맹점 이탈 예측 데이터를 주말에 2~3주간 함께 봐주실 데이터 사이언티스트를 찾고 있어요.", body: paragraph });
  assert.deepEqual(splitTitle("# 주말 데이터 분석\n\n2~3주, 원격이에요."), { title: "주말 데이터 분석", body: "2~3주, 원격이에요." });
});

test("a person without connections has no screens", async () => {
  const { admin } = await setup();
  assert.equal(await screenSession(admin, EUN), null);
});

test("an ask goes from 받은 제안 to a connection, and each side sees only what the step has opened", async () => {
  const { store, as, page, ask, request } = await setup();
  await ask(BORA);

  // Her own Harper reads it for her first: until it has, or a day has gone by, nothing is on her page.
  assert.equal((await page(BORA)).asks.length, 0);
  await markWeighed(store, { requestId: request.id, personId: BORA });

  // Bora reads the text written for her and why it was her that came to mind, and nothing of who asks.
  const received = (await page(BORA)).asks;
  assert.equal(received.length, 1);
  assert.deepEqual([received[0].stage, received[0].title, received[0].other], ["waiting_for_them", "Brand designer for a two-week identity refresh", null]);
  assert.match(received[0].text, /3M KRW, remote/);
  assert.match(received[0].why, /Led identity work/);
  assert.doesNotMatch(JSON.stringify(received[0]), /Ara|Acme|Budget/);

  // Ara sees that one person was asked, and nobody by name.
  const before = (await page(ARA)).requests[0];
  // One person asked: the page learns that someone was, not how many, and nothing about who has not answered.
  assert.deepEqual([before.reached, before.asked, before.connected], [true, null, 0]);
  assert.ok(!("counts" in before));
  assert.deepEqual(before.people, []);
  assert.doesNotMatch(JSON.stringify(await page(ARA)), /Bora/);

  // Bora says yes on the page: Ara is woken, and now sees who, without a way to reach her.
  const yes = await screenAct(await as(BORA), { action: "answer_ask", name: received[0].name, answer: "yes" });
  assert.deepEqual(yes.wakes.map(wake => wake.personId), [ARA]);
  const waiting = (await page(ARA)).requests[0];
  assert.deepEqual(waiting.people.map(person => [person.name, person.stage, person.contact]), [["Bora Lee", "waiting_for_requester", null]]);
  assert.equal((await page(BORA)).asks[0].stage, "waiting_for_requester");

  // Ara presses 만나 볼게요: both get the other's name and mail.
  const meet = await screenAct(await as(ARA), { action: "decide", request: waiting.path, person: waiting.people[0].ref, decision: "meet" });
  assert.deepEqual(meet.wakes.map(wake => wake.personId), [BORA]);
  assert.deepEqual((await page(ARA)).requests[0].people.map(person => [person.stage, person.contact]), [["connected", EMAIL[BORA]]]);
  const connected = (await page(BORA)).asks[0];
  assert.deepEqual([connected.stage, connected.other], ["connected", { name: "Ara Kim", email: EMAIL[ARA] }]);

  // The mail that introduces the two is said on both pages once it went out, and not before.
  assert.deepEqual([connected.introduced, (await page(ARA)).requests[0].people[0].introduced], [false, false]);
  await store.addFact({ kind: "introduced", requestId: request.id, personId: BORA, body: "Identity refresh\n\nAra, Bora: here is why you should talk." });
  assert.deepEqual([(await page(BORA)).asks[0].introduced, (await page(ARA)).requests[0].people[0].introduced], [true, true]);
});

test("someone who said yes keeps the request on their page when it is closed before a decision", async () => {
  const { store, as, page, ask, request } = await setup();
  await ask(BORA);
  await answerAsk(store, { requestId: request.id, personId: BORA, answer: "yes", by: "person", note: "" });
  await closeRequest(store, { requestId: request.id, actorId: ARA, why: "The project moved to spring." });
  const mine = (await page(BORA)).asks[0];
  assert.deepEqual([mine.stage, mine.other, mine.closedWhy], ["closed_after_yes", null, "The project moved to spring."]);
});

test("an ask their own Harper turned down is not on their page", async () => {
  const { store, page, ask, request } = await setup();
  await ask(BORA);
  await answerAsk(store, { requestId: request.id, personId: BORA, answer: "no", by: "harper", note: "She stopped taking freelance work." });
  assert.deepEqual((await page(BORA)).asks, []);
  // What her Harper wrote down is its own reason, not words of hers: the asking side gets the no and nothing else.
  assert.doesNotMatch(JSON.stringify(await page(ARA)), /freelance/);
});

test("an open request is shown to anyone but the asking side's colleagues, and a raised hand reaches the requester", async () => {
  const { as, page } = await setup();
  const own = (await page(ARA)).requests[0];
  await screenAct(await as(ARA), { action: "set_request", request: own.path, state: "open" });
  assert.equal((await page(ARA)).requests[0].reach, "open");
  assert.deepEqual((await page(ARA)).open, [], "their own request is not offered back to them");
  assert.deepEqual((await page(DAN)).open, [], "a colleague of the asking side is not shown it");
  // Anyone may answer it, and it is still on nobody's page until their Harper judged it to be for them.
  assert.deepEqual((await page(CHAN)).open, [], "an open request is not on a page by itself");
  const { openViews } = await import("./views");
  const { placeOnPage } = await import("./categories");
  const session = await as(CHAN);
  const [view] = await openViews(session.admin, session.store, CHAN);
  await placeOnPage(session.store, { personId: CHAN, items: [{ ref: `open/${view.name}.md`, why: "You did two identity projects last year." }] });
  await placeOnPage(session.store, { personId: DAN, items: [{ ref: `open/${view.name}.md`, why: "x" }] });
  assert.deepEqual((await page(DAN)).open, [], "a colleague of the asking side is not shown it wherever it was put");
  const shown = (await page(CHAN)).open;
  assert.deepEqual(shown.map(open => [open.title, open.why]), [["Brand designer for a two-week identity refresh", "You did two identity projects last year."]]);

  // Dan cannot raise a hand by naming it either.
  await assert.rejects(screenAct(await as(DAN), { action: "answer_ask", name: shown[0].name, answer: "yes" }), ConnectionError);
  const raised = await screenAct(await as(CHAN), { action: "answer_ask", name: shown[0].name, answer: "yes" });
  assert.deepEqual(raised.wakes.map(wake => wake.personId), [ARA]);
  assert.deepEqual((await page(ARA)).requests[0].people.map(person => [person.name, person.origin]), [["Chan Park", "raised"]]);
  assert.deepEqual((await page(CHAN)).open, [], "once they answered it is under their asks");

  // Closed, it leaves everyone's list; reopened by the page it is asked one by one again.
  await screenAct(await as(ARA), { action: "set_request", request: own.path, state: "closed" });
  assert.equal((await page(ARA)).requests[0].closed, true);
  assert.deepEqual((await page(BORA)).open, []);
  await screenAct(await as(ARA), { action: "set_request", request: own.path, state: "asking" });
  assert.deepEqual([(await page(ARA)).requests[0].closed, (await page(ARA)).requests[0].reach], [false, "asked"]);
});

test("a room holds its own people, files and conversation, and only members reach it", async () => {
  const { store, as, page } = await setup();
  const made = await screenAct(await as(ARA), { action: "make_room", name: "Acme hiring" });
  const slug = String(made.data.slug);
  await screenAct(await as(ARA), { action: "invite", room: slug, email: "Bora@Mail.test" });
  assert.deepEqual((await screenRoom(await as(ARA), slug)).invited.map(invite => [invite.email, invite.role]), [[EMAIL[BORA], "admin"]]);
  await assert.rejects(screenRoom(await as(CHAN), slug), ConnectionError);

  // Bora opens her pages with the invited address: she is in.
  assert.deepEqual((await page(BORA)).rooms.map(room => [room.slug, room.members]), [[slug, 2]]);
  const written = await screenAct(await as(BORA), { action: "write_file", room: slug, name: "How we hire", body: "Two interviews, one paid task." });
  assert.equal(written.data.revision, 1);
  await assert.rejects(screenAct(await as(ARA), { action: "write_file", room: slug, name: "How we hire", body: "Other text." }), /already there/);
  await screenAct(await as(ARA), { action: "write_file", room: slug, name: "How we hire.md", body: "Two interviews.", revision: 1 });

  const room = await screenRoom(await as(BORA), slug);
  assert.deepEqual(room.members.map(member => [member.name, member.me]).sort(), [["Ara Kim", false], ["Bora Lee", true]]);
  assert.deepEqual(room.files.map(file => [file.name, file.body, file.revision]), [["How we hire.md", "Two interviews.", 2]]);
  assert.deepEqual(room.invited, []);

  const roomId = (await store.listFiles("rooms/")).map(file => file.path.split("/")[1])[0];
  await store.addRoomMessage({ roomId, authorId: ARA, body: "We need a brand designer." });
  await store.addRoomMessage({ roomId, authorId: null, body: "For how long, and what budget?" });
  assert.deepEqual(
    (await screenRoomMessages(await as(BORA), slug)).map(message => [message.author, message.mine, message.body]),
    [["Ara Kim", false, "We need a brand designer."], [null, false, "For how long, and what budget?"]],
  );

  await screenAct(await as(BORA), { action: "leave_room", room: slug });
  assert.deepEqual((await page(BORA)).rooms, []);
  await assert.rejects(screenRoomMessages(await as(BORA), slug), ConnectionError);
});

test("an owner decides who is in a room and what each may do; a viewer reads it and changes nothing", async () => {
  const { store, as, page } = await setup();
  const slug = String((await screenAct(await as(ARA), { action: "make_room", name: "Acme hiring" })).data.slug);
  await screenAct(await as(ARA), { action: "invite", room: slug, email: EMAIL[BORA] });
  await screenAct(await as(ARA), { action: "invite", room: slug, email: EMAIL[CHAN], role: "viewer" });
  await screenAct(await as(ARA), { action: "invite", room: slug, email: EMAIL[DAN] });
  assert.deepEqual((await page(BORA)).rooms.map(room => [room.role, room.names]), [["admin", ["Ara Kim", "Bora Lee"]]]);
  assert.equal((await page(CHAN)).rooms[0].role, "viewer");

  const seen = await screenRoom(await as(CHAN), slug);
  assert.equal(seen.role, "viewer");
  assert.deepEqual(seen.members.map(member => [member.name, member.role, member.email]), [
    ["Ara Kim", "owner", EMAIL[ARA]], ["Bora Lee", "admin", EMAIL[BORA]], ["Chan Park", "viewer", EMAIL[CHAN]],
  ]);
  assert.deepEqual(seen.invited.map(invite => invite.email), [EMAIL[DAN]]);
  const ref = (name: string) => seen.members.find(member => member.name === name)!.ref;

  // An admin changes the room and not who is in it; a viewer changes neither.
  await screenAct(await as(BORA), { action: "rename_room", room: slug, name: "Acme design hiring" });
  await assert.rejects(screenAct(await as(BORA), { action: "invite", room: slug, email: "new@mail.test" }), /owner/);
  await assert.rejects(screenAct(await as(BORA), { action: "set_role", room: slug, person: ref("Chan Park"), role: "admin" }), /owner/);
  await assert.rejects(screenAct(await as(BORA), { action: "remove_member", room: slug, person: ref("Chan Park") }), /owner/);
  await assert.rejects(screenAct(await as(BORA), { action: "cancel_invite", room: slug, email: EMAIL[DAN] }), /owner/);
  await assert.rejects(screenAct(await as(CHAN), { action: "rename_room", room: slug, name: "Mine" }), /viewer/);
  await assert.rejects(screenAct(await as(CHAN), { action: "write_file", room: slug, name: "Notes", body: "x" }), /viewer/);

  // A viewer does not decide for the room's requests either.
  const roomId = (await store.listFiles("rooms/")).map(file => file.path.split("/")[1])[0] ?? (await store.facts({ kinds: ["room_made"] }))[0].roomId!;
  const request = await makeRequest(store, { home: { kind: "room", id: roomId }, actorId: ARA, slug: "illustrator" });
  await store.writeFile(requestFile(request.id, SHARE_FILE), "An illustrator for a week", null, ARA);
  const folder = `rooms/${slug}/requests/illustrator/`;
  await assert.rejects(screenAct(await as(CHAN), { action: "set_request", request: folder, state: "open" }), ConnectionError);
  await screenAct(await as(BORA), { action: "set_request", request: folder, state: "open" });
  // Nobody on the asking side raises a hand on their own room's request, a viewer included.
  assert.deepEqual((await page(CHAN)).open, []);
  const outside = (await store.listFiles("open/"))[0].body.split("\n")[0];
  await assert.rejects(screenAct(await as(CHAN), { action: "answer_ask", name: outside, answer: "yes" }), ConnectionError);

  // The invitation taken back no longer lets that address in.
  await screenAct(await as(ARA), { action: "cancel_invite", room: slug, email: EMAIL[DAN] });
  assert.deepEqual((await page(DAN)).rooms, []);
  assert.deepEqual((await screenRoom(await as(ARA), slug)).invited, []);

  // The only owner stays until another member is one.
  await assert.rejects(screenAct(await as(ARA), { action: "leave_room", room: slug }), /only owner/);
  await assert.rejects(screenAct(await as(ARA), { action: "set_role", room: slug, person: ref("Ara Kim"), role: "admin" }), /only owner/);
  await screenAct(await as(ARA), { action: "set_role", room: slug, person: ref("Chan Park"), role: "admin" });
  await screenAct(await as(CHAN), { action: "write_file", room: slug, name: "Notes", body: "x" });
  await screenAct(await as(ARA), { action: "set_role", room: slug, person: ref("Bora Lee"), role: "owner" });
  await screenAct(await as(BORA), { action: "remove_member", room: slug, person: ref("Chan Park") });
  assert.deepEqual((await page(CHAN)).rooms, []);
  await screenAct(await as(ARA), { action: "leave_room", room: slug });
  assert.deepEqual((await screenRoom(await as(BORA), slug)).members.map(member => [member.name, member.role]), [["Bora Lee", "owner"]]);
});

test("an invited address without connections gets them when it opens its screens, and is in the room", async () => {
  const { admin, as } = await setup();
  const eun = { id: EUN, email: EMAIL[EUN] };
  assert.equal(await openScreens(admin, eun), null);
  const slug = String((await screenAct(await as(ARA), { action: "make_room", name: "Acme hiring" })).data.slug);
  await screenAct(await as(ARA), { action: "invite", room: slug, email: EMAIL[EUN] });
  // Signed in with another address, the invitation is not theirs.
  assert.equal(await openScreens(admin, { id: EUN, email: "other@mail.test" }), null);
  const session = await openScreens(admin, eun);
  assert.ok(session);
  const overview = await screenOverview(session, eun.email);
  assert.deepEqual(overview.on && overview.rooms.map(room => room.slug), [slug]);
});

test("the person divides their opportunities page: a category they make asks to be filled, and what is in it stays theirs", async () => {
  const { store, as, page, ask, request } = await setup();
  assert.deepEqual((await page(BORA)).categories, []);
  const made = await screenAct(await as(BORA), { action: "make_category", title: "주말에 하는 일", text: "토요일 오전에 할 수 있는 짧은 디자인 일." });
  const name = String(made.data.name);
  // The caller starts the fill: the page itself never calls a model.
  assert.deepEqual(made.fill, { name, why: "made_on_the_page" });
  assert.deepEqual((await page(BORA)).categories.map(({ title, text, revision }) => [title, text, revision]), [["주말에 하는 일", "토요일 오전에 할 수 있는 짧은 디자인 일.", 1]]);
  // Nobody else has it, on their page or by its name.
  assert.deepEqual((await page(CHAN)).categories, []);
  await assert.rejects(screenAct(await as(CHAN), { action: "remove_category", name }), ConnectionError);

  await screenAct(await as(BORA), { action: "edit_category", name, title: "주말 일", text: "토요일 오전이나 일요일.", revision: 1 });
  await assert.rejects(screenAct(await as(BORA), { action: "edit_category", name, title: "옛 화면", text: "", revision: 1 }), ConnectionError);
  assert.deepEqual((await page(BORA)).categories.map(({ name: file, title }) => [file, title]), [[name, "주말 일"]]);

  // 더보기, in a category and on the page as a whole.
  assert.deepEqual((await screenAct(await as(BORA), { action: "more", name })).fill, { name, why: "asked_for_more" });
  assert.deepEqual((await screenAct(await as(BORA), { action: "more", name: null })).fill, { name: null, why: "asked_for_more" });

  // An ask Harper put in the category is in it, and stays on the page after the category is taken away.
  await ask(BORA);
  await markWeighed(store, { requestId: request.id, personId: BORA });
  const received = (await page(BORA)).asks[0].name;
  await placeInCategory(store, { personId: BORA, name, items: [{ ref: `asks/${received}.md`, why: "토요일에 할 수 있는 일이에요." }] });
  assert.equal((await page(BORA)).categories[0].items.length, 1);
  await screenAct(await as(BORA), { action: "open_category", name });
  await screenAct(await as(BORA), { action: "remove_category", name });
  assert.deepEqual([(await page(BORA)).categories.length, (await page(BORA)).asks.length], [0, 1]);
  assert.deepEqual(await categoriesOf(store, BORA), []);
});

test("turning a request down can say why: their own side reads it, the asking side only what several people said", async () => {
  const { store, admin, as, page, ask, request } = await setup();
  for (const person of [BORA, CHAN, DAN]) { await ask(person); await markWeighed(store, { requestId: request.id, personId: person }); }
  const decline = async (person: string, reason?: "terms" | "stop") =>
    screenAct(await as(person), { action: "answer_ask", name: (await page(person)).asks[0].name, answer: "no", reason });
  const first = await decline(BORA, "terms");
  // The asking side is not woken by a no; her own Harper is, to learn from the reason.
  assert.deepEqual(first.wakes.map(wake => [wake.personId, wake.kind]), [[BORA, "turned_down"]]);
  assert.match(renderAskFile((await askViews(admin, store, BORA))[0], value => value), /Their reason[^:]*: the terms \(time, pay, place\) do not work for them/);
  const asking = async () => renderPeopleFile((await requestViewById(admin, store, request.id))!, "requests/brand-designer/people.md", value => value);
  await decline(CHAN, "terms");
  assert.doesNotMatch(await asking(), /terms/, "two people: a reason would point at someone");
  // An unknown reason is dropped, and without one their own Harper is not woken. (Ara is: nobody is left to wait for.)
  assert.deepEqual((await screenAct(await as(DAN), { action: "answer_ask", name: (await page(DAN)).asks[0].name, answer: "no", reason: "because" as never })).wakes.map(wake => [wake.personId, wake.kind]), [[ARA, "answer_received"]]);
  const together = await asking();
  assert.match(together, /gave as the reason, together: the terms \(time, pay, place\) do not work for them \(2\)/);
  assert.doesNotMatch(together, /Bora|Chan|Dan/);
});

test("what other people's requests read about a person is theirs to change, and a change Harper made meanwhile is not written over", async () => {
  const { store, as, page } = await setup();
  assert.deepEqual((await page(BORA)).matching, { text: "", revision: null });
  const saved = await screenAct(await as(BORA), { action: "write_matching", text: "Paid hours on weekends are welcome.", revision: null });
  assert.equal(saved.matchingChanged, true);
  const now = (await page(BORA)).matching;
  assert.equal(now.text, "Paid hours on weekends are welcome.");
  await store.writeFile(matchingPath(BORA), "Harper's line.", now.revision, BORA);
  await assert.rejects(async () => screenAct(await as(BORA), { action: "write_matching", text: "Old view.", revision: now.revision }), /changed meanwhile/);
  assert.equal((await page(BORA)).matching.text, "Harper's line.");
  const latest = (await page(BORA)).matching.revision;
  await store.writeFile(matchingPath(BORA), "# MATCHING.md\n\n## What they said\nPaid hours.", latest, BORA);
  assert.equal((await page(BORA)).matching.text, "## What they said\nPaid hours.", "the file's own name is no heading for the person");
});

test("neither requests waiting for a person nor ones they left unanswered keep others from asking them; how the last ones went is counted for their own Harper", async () => {
  const { store, admin, request, ask } = await setup();
  // Harper has a conversation to wake her in, so whether she can be asked turns on the requests alone.
  (admin as unknown as FakeAdmin).tables.talent_conversations = [{ user_id: BORA }];
  const more = async (slug: string) => {
    const made = await makeRequest(store, { home: { kind: "person", id: CHAN }, actorId: CHAN, slug });
    await store.writeFile(requestFile(made.id, SHARE_FILE), "A chat about design.", null, CHAN);
    await startLooking(store, { requestId: made.id, reach: "asked", actorId: CHAN, byPerson: true });
    await askPeople(store, { requestId: made.id, actorId: CHAN, mayReach: async () => null, people: [{ personId: BORA, why: "Design." }] });
    return made;
  };
  const after = (days: number) => new Date(Date.now() + days * 86_400_000);
  const unanswered = async () => (await unansweredBefore(store, BORA))?.count ?? 0;
  await ask(BORA);
  const second = await more("chat-one");
  assert.equal((await pendingAsks(store)).get(BORA), 2, "two wait for her");
  assert.equal(await mayReachPerson(admin, store, BORA), null, "and she can still be asked");
  assert.equal((await pendingAsks(store, after(15))).get(BORA), undefined, "two old ones no longer wait");
  await closeRequest(store, { requestId: second.id, actorId: CHAN, why: "" });
  assert.equal((await pendingAsks(store)).get(BORA), 1, "a closed request does not wait");
  const third = await more("chat-two");
  assert.equal(await unanswered(), 0, "three without an answer, none of them put before her yet");
  for (const made of [request, second, third]) await markWeighed(store, { requestId: made.id, personId: BORA });
  assert.equal(await unanswered(), 3, "three in a row her Harper let stand, without an answer");
  assert.equal(await mayReachPerson(admin, store, BORA), null, "which is hers and her Harper's to weigh: she can still be asked");
  await answerAsk(store, { requestId: third.id, personId: BORA, answer: "no", by: "person", note: "" });
  assert.equal(await unanswered(), 0, "an answer to the latest ends the row");
});
