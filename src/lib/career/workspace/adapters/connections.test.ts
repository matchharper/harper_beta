import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "../testSupport";
import type { WorkspaceScope } from "../types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const workspace = import("../index");
const stores = import("@/lib/connections/store");
const local = import("@/lib/connections/localStore");
const requests = import("@/lib/connections/requests");
const rooms = import("@/lib/connections/rooms");

const ASKER = "aaaaaaaa-0000-4000-a000-000000000001";
const BORA = "bbbbbbbb-0000-4000-a000-000000000002";
const CHAN = "cccccccc-0000-4000-a000-000000000003";

function tables() {
  return {
    talent_users: [
      { user_id: ASKER, name: "Ara Kim", email: "ara@acme.test", headline: "Founder at Acme", location: "Seoul" },
      { user_id: BORA, name: "Bora Lee", email: "bora@mail.test", headline: "Frontend engineer", location: "Seoul" },
      { user_id: CHAN, name: "Chan Park", email: "chan@mail.test", headline: "Designer", location: "Busan" },
    ],
    talent_setting: [
      { user_id: ASKER, profile_visibility: "open", engagement_types: [] },
      { user_id: BORA, profile_visibility: "open", engagement_types: ["fractional"] },
      { user_id: CHAN, profile_visibility: "open", engagement_types: [] },
    ],
    talent_experiences: [{ talent_id: BORA, role: "Frontend engineer", company_name: "Toss", start_date: "2022-03-01", end_date: null, description: "Payments web" }],
    talent_educations: [],
  };
}

async function setup() {
  const { LocalConnectionStore } = await local;
  const { setConnectionStore, turnConnectionsOn } = await stores;
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-adapter-")));
  setConnectionStore(store);
  for (const person of [ASKER, BORA, CHAN]) await turnConnectionsOn(store, person);
  const admin = new FakeAdmin(tables());
  const scope = (userId: string, connections = true): WorkspaceScope => ({
    admin: admin.asClient(), userId, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat",
    provenance: { externalRead: false, sourceRefs: [] }, connections, inlineViews: true,
  });
  const { WorkspaceSession, OffloadStore } = await workspace;
  const session = (userId: string, connections = true) => new WorkspaceSession(scope(userId, connections), { offloads: new OffloadStore("reply-1") });
  /** A run of theirs without them: a periodic or woken run. */
  const unattended = (userId: string) => new WorkspaceSession({ ...scope(userId), runKind: "background", inlineViews: undefined }, { offloads: new OffloadStore("reply-2") });
  return { store, admin, scope, session, unattended };
}

test("without connections the files do not exist and the root does not list them", async () => {
  const { session } = await setup();
  const off = session(ASKER, false);
  const root = await off.read({ path: "/" });
  for (const name of ["MATCHING.md", "requests/", "asks/", "open/", "rooms/"]) assert.doesNotMatch(root, new RegExp(`(^|\\n)${name.replace("/", "\\/")}`));
  assert.match(await off.read({ path: "requests/" }), /does not exist/);
  assert.match(await off.read({ path: "MATCHING.md" }), /does not exist/);
  const written = await off.writeResult({ path: "requests/help/REQUEST.md", content: "x" });
  assert.equal(written.ok, false);
  const on = session(ASKER);
  const listed = await on.read({ path: "/" });
  for (const name of ["MATCHING.md", "requests/", "asks/", "open/", "rooms/"]) assert.match(listed, new RegExp(name.replace("/", "\\/")));
});

test("writing REQUEST.md starts a request; people.md names a person only after their yes and gives a contact only once connected", async () => {
  const { session, store, unattended } = await setup();
  const { startLooking, askPeople, answerAsk, answerPerson, findRequest } = await requests;
  const ara = session(ASKER);
  const made = await ara.writeResult({ path: "requests/weekend-frontend/REQUEST.md", content: "# Weekend frontend help\nTwo weekends in January. Budget is private: 3M KRW.\n" });
  assert.equal(made.ok, true);
  assert.match(made.text, /new request; nobody outside knows of it yet/);
  assert.doesNotMatch(made.text, /goes to the people asked/);
  const share = await ara.writeResult({ path: "requests/weekend-frontend/SHARE.md", content: "# Weekend frontend help for a payments startup\nTwo weekends in January, paid.\n" });
  const bundle = (await findRequest(store, { kind: "person", id: ASKER }, "weekend-frontend"))!;
  assert.ok(bundle);
  // Where Harper has just written it is where it is told who reads it.
  // In a chat it also gets the line that shows the file itself in the reply; a run that ends in an email does not.
  assert.match(share.text, /It is what the people you ask are told, as it stands when they are asked\./);
  assert.ok(share.text.includes('[[career_ui:{"type":"share","request":"requests/weekend-frontend/"}]]'));
  const alone = await unattended(ASKER).writeResult({ path: "requests/other/SHARE.md", content: "# Another\nText\n" });
  assert.match(alone.text, /It is what the people you ask are told/);
  assert.doesNotMatch(alone.text, /career_ui/);

  const listing = await ara.read({ path: "requests/" });
  assert.match(listing, /requests\/weekend-frontend\//);
  assert.match(await ara.read({ path: "requests/weekend-frontend/" }), /REQUEST\.md[\s\S]*SHARE\.md[\s\S]*people\.md/);

  assert.doesNotMatch(await ara.read({ path: "requests/weekend-frontend/people.md" }), /Nobody can be asked with it now/);
  await startLooking(store, { requestId: bundle.request.id, reach: "asked", actorId: ASKER, byPerson: true });
  const asked = await askPeople(store, { requestId: bundle.request.id, actorId: ASKER, mayReach: async () => null,
    people: [{ personId: BORA, why: "Built payment screens at Toss" }, { personId: CHAN, why: "Designs and codes" }] });
  assert.deepEqual(asked.outcomes.map(item => item.asked), [true, true]);
  let people = await ara.read({ path: "requests/weekend-frontend/people.md" });
  assert.match(people, /p_bbbbbbbb · asked; no answer yet/);
  assert.doesNotMatch(people, /Bora|bora@mail\.test|Chan|payment screens|Designs and codes/);
  assert.equal((await ara.writeResult({ path: "requests/weekend-frontend/people.md", content: "x" })).ok, false);

  // The asked side sees SHARE.md and the reason, never REQUEST.md.
  const bora = session(BORA);
  const askPath = `asks/request-${bundle.request.id.replace(/-/g, "").slice(0, 8)}.md`;
  assert.match(await bora.read({ path: "asks/" }), new RegExp(askPath.replace(/[.]/g, "\\.")));
  const ask = await bora.read({ path: askPath });
  assert.match(ask, /Two weekends in January, paid\./);
  assert.match(ask, /Built payment screens at Toss/);
  assert.doesNotMatch(ask, /3M KRW|Ara|acme/);
  assert.match(await bora.read({ path: "requests/" }), /requests\/ · 0|Nothing here|empty|\(0\)|^requests\//m);

  await answerAsk(store, { requestId: bundle.request.id, personId: BORA, answer: "yes", by: "person", note: "Free both weekends" });
  await answerAsk(store, { requestId: bundle.request.id, personId: CHAN, answer: "no", by: "harper", note: "He said weekends are for family." });
  people = await ara.read({ path: "requests/weekend-frontend/people.md" });
  assert.match(people, /### Bora Lee \(p_bbbbbbbb\)/);
  assert.match(people, /why you thought of them: Built payment screens at Toss/);
  assert.match(people, /Frontend engineer at Toss/);
  assert.match(people, /Their answer: yes — Free both weekends/);
  assert.doesNotMatch(people, /bora@mail\.test|Chan/);
  assert.match(people, /p_cccccccc · not now/);

  await answerPerson(store, { requestId: bundle.request.id, personId: BORA, decision: "meet", actorId: ASKER, byPerson: true, note: "" });
  people = await ara.read({ path: "requests/weekend-frontend/people.md" });
  assert.match(people, /Contact: bora@mail\.test/);
  const connected = await bora.read({ path: askPath });
  assert.match(connected, /Ara Kim · ara@acme\.test/);
  // Chan's own side knows their Harper declined for them; the asking side cannot tell.
  assert.match(await session(CHAN).read({ path: askPath }), /answered not now for this person without bringing it to them[^]*only this side sees: He said weekends are for family\./);
  assert.doesNotMatch(people, /without bringing|family/);
});

test("an open request is listed to others, not to its owner or to people it already reached", async () => {
  const { session, store } = await setup();
  const { startLooking, askPeople, findRequest } = await requests;
  const ara = session(ASKER);
  await ara.writeResult({ path: "requests/booth-staff/REQUEST.md", content: "# Booth staff\n" });
  await ara.writeResult({ path: "requests/booth-staff/SHARE.md", content: "# Booth staff near COEX, Jan 12\nFour hours, paid.\n" });
  const bundle = (await findRequest(store, { kind: "person", id: ASKER }, "booth-staff"))!;
  await startLooking(store, { requestId: bundle.request.id, reach: "open", actorId: ASKER, byPerson: true });
  await askPeople(store, { requestId: bundle.request.id, actorId: ASKER, mayReach: async () => null, people: [{ personId: CHAN, why: "Lives nearby" }] });
  const name = `open/request-${bundle.request.id.replace(/-/g, "").slice(0, 8)}.md`;
  assert.match(await session(BORA).read({ path: "open/" }), /open\/request-/);
  assert.match(await session(BORA).read({ path: name }), /Booth staff near COEX, Jan 12/);
  assert.doesNotMatch(await ara.read({ path: "open/" }), /open\/request-/);
  assert.doesNotMatch(await session(CHAN).read({ path: "open/" }), /open\/request-/);
  // The copy others see follows SHARE.md.
  await ara.editResult({ path: "requests/booth-staff/SHARE.md", edits: [{ old: "Four hours", new: "Five hours" }] });
  assert.match(await session(BORA).read({ path: name }), /Five hours, paid\./);
});

test("a run without the asker can change a SHARE.md other people read, and is told that the asker has not seen the change", async () => {
  const { session, unattended, store } = await setup();
  const { askPeople, startLooking, findRequest } = await requests;
  // Before it reached anyone a run of Harper's own drafts freely: that is how it proposes a request.
  const alone = unattended(ASKER);
  assert.equal((await alone.writeResult({ path: "requests/advisor/REQUEST.md", content: "# A payments advisor\n" })).ok, true);
  assert.equal((await alone.writeResult({ path: "requests/advisor/SHARE.md", content: "# One hour with a payments founder\nPaid, online.\n" })).ok, true);
  assert.equal((await alone.editResult({ path: "requests/advisor/SHARE.md", edits: [{ old: "One hour", new: "An hour" }] })).ok, true);
  const bundle = (await findRequest(store, { kind: "person", id: ASKER }, "advisor"))!;
  await startLooking(store, { requestId: bundle.request.id, reach: "asked", actorId: ASKER, byPerson: true });
  await askPeople(store, { requestId: bundle.request.id, actorId: ASKER, mayReach: async () => null, people: [{ personId: BORA, why: "Built payment screens" }] });

  // Bora now reads the file as it is: a change is live at once, and the run is told the asker has not seen it.
  const askPath = `asks/request-${bundle.request.id.replace(/-/g, "").slice(0, 8)}.md`;
  assert.match(await session(BORA).read({ path: askPath }), /An hour with a payments founder\nPaid, online\./);
  const edited = await alone.editResult({ path: "requests/advisor/SHARE.md", edits: [{ old: "online", new: "online or in Seoul" }] });
  assert.equal(edited.ok, true);
  assert.match(edited.text, /so does everyone asked from now on\. The person who asked has not seen this change\./);
  assert.match(await session(BORA).read({ path: askPath }), /Paid, online or in Seoul\./);
  await alone.editResult({ path: "requests/advisor/SHARE.md", edits: [{ old: "online or in Seoul", new: "online" }] });
  // The private file stays Harper's to keep, and with the asker in the conversation the text changes for everyone.
  assert.equal((await alone.editResult({ path: "requests/advisor/REQUEST.md", edits: [{ old: "advisor", new: "advisor, by February" }] })).ok, true);
  assert.equal((await session(ASKER).editResult({ path: "requests/advisor/SHARE.md", edits: [{ old: "Paid", new: "Paid, 300k KRW" }] })).ok, true);
  assert.match(await session(BORA).read({ path: askPath }), /Paid, 300k KRW, online\./);

  // The same holds for a request open to everyone, where nobody was asked by name.
  await session(ASKER).writeResult({ path: "requests/booth/REQUEST.md", content: "# Booth staff\n" });
  await session(ASKER).writeResult({ path: "requests/booth/SHARE.md", content: "# Booth staff near COEX\nFour hours, paid.\n" });
  const booth = (await findRequest(store, { kind: "person", id: ASKER }, "booth"))!;
  await startLooking(store, { requestId: booth.request.id, reach: "open", actorId: ASKER, byPerson: true });
  assert.match((await alone.editResult({ path: "requests/booth/SHARE.md", edits: [{ old: "paid", new: "paid, with lunch" }] })).text, /The person who asked has not seen this change\./);
});

test("LOOKING.md is Harper's note across its runs without the asker, and the conversation with the asker does not have it", async () => {
  const { session, unattended } = await setup();
  const folder = "requests/weekend-frontend/";
  await session(ASKER).write({ path: `${folder}REQUEST.md`, content: "Weekend frontend help." });
  const apart = unattended(ASKER);
  const written = await apart.write({ path: `${folder}LOOKING.md`, content: "Left out p_cccccccc: no React since 2021. Looked on the web for Seoul React freelancers; next: ask the two with public addresses." });
  assert.doesNotMatch(typeof written === "string" ? written : JSON.stringify(written), /Not written|does not exist/);
  const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));
  assert.match(text(await apart.read({ path: `${folder}LOOKING.md` })), /Looked on the web/);
  assert.match(text(await apart.read({ path: folder })), /LOOKING\.md/);
  // The run that talks with the asker has no such file: not listed, not read, not found by search, not written.
  const chat = session(ASKER);
  assert.doesNotMatch(text(await chat.read({ path: folder })), /LOOKING\.md/);
  assert.match(text(await chat.read({ path: `${folder}LOOKING.md` })), /does not exist/);
  assert.doesNotMatch(text(await chat.search({ query: "freelancers" })), /LOOKING\.md/);
  assert.match(text(await chat.write({ path: `${folder}LOOKING.md`, content: "x" })), /not a file of this conversation/);
});

test("a room's files and requests are seen by its members only", async () => {
  const { session, store } = await setup();
  const { makeRoom, inviteToRoom, acceptInvites } = await rooms;
  const room = await makeRoom(store, { name: "Acme hiring", actorId: ASKER });
  await inviteToRoom(store, { roomId: room.id, actorId: ASKER, email: "bora@mail.test" });
  await acceptInvites(store, { personId: BORA, email: "bora@mail.test" });
  const ara = session(ASKER), bora = session(BORA), chan = session(CHAN);
  assert.equal((await ara.writeResult({ path: `rooms/${room.slug}/ROOM.md`, content: "# Acme hiring\nWe build payments.\n" })).ok, true);
  assert.equal((await bora.writeResult({ path: `rooms/${room.slug}/files/culture.md`, content: "# Culture\nSmall team.\n" })).ok, true);
  assert.equal((await ara.writeResult({ path: `rooms/${room.slug}/requests/backend-lead/REQUEST.md`, content: "# Backend lead\n" })).ok, true);
  assert.match(await bora.read({ path: `rooms/${room.slug}/` }), /ROOM\.md[\s\S]*members\.md[\s\S]*files\/[\s\S]*requests\//);
  assert.match(await bora.read({ path: `rooms/${room.slug}/requests/` }), /backend-lead\//);
  assert.match(await bora.read({ path: `rooms/${room.slug}/members.md` }), /Ara Kim[\s\S]*Bora Lee/);
  assert.match(await bora.read({ path: `rooms/${room.slug}/files/culture.md` }), /Small team\./);
  assert.match(await chan.read({ path: `rooms/${room.slug}/ROOM.md` }), /does not exist/);
  assert.doesNotMatch(await chan.read({ path: "rooms/" }), /acme-hiring/);
  // The room's request is not among anyone's own requests.
  assert.doesNotMatch(await ara.read({ path: "requests/" }), /backend-lead/);
});

test("the starting input carries MATCHING.md and one line per request, ask and room", async () => {
  const { scope, session, store } = await setup();
  const { startLooking, askPeople, findRequest } = await requests;
  const { readConnectionsCore } = await import("./connections");
  const ara = session(ASKER);
  await ara.writeResult({ path: "requests/weekend-frontend/REQUEST.md", content: "# Weekend frontend help\n" });
  await ara.writeResult({ path: "requests/weekend-frontend/SHARE.md", content: "# Weekend frontend help\n" });
  const bundle = (await findRequest(store, { kind: "person", id: ASKER }, "weekend-frontend"))!;
  await startLooking(store, { requestId: bundle.request.id, reach: "asked", actorId: ASKER, byPerson: true });
  await askPeople(store, { requestId: bundle.request.id, actorId: ASKER, mayReach: async () => null, people: [{ personId: BORA, why: "Toss" }] });
  // Writing the one file other people's side reads answers with what they now read.
  const wrote = await session(BORA).writeResult({ path: "MATCHING.md", content: "- 2026-12-22 said: open to weekend side work\n" });
  assert.match(wrote.text, /read on the side of anyone who asks for a person like them[^\n]*\n\n- 2026-12-22 said: open to weekend side work/);
  const asker = await readConnectionsCore(scope(ASKER));
  assert.equal(asker.matching.missing, true);
  assert.match(asker.indexes.join("\n"), /requests\/weekend-frontend\/ · shown only to people you ask · made 2026-\d\d-\d\d, last moved 2026-\d\d-\d\d · Weekend frontend help · no answer yet from the people asked/);
  const asked = await readConnectionsCore(scope(BORA));
  assert.match(asked.matching.text, /open to weekend side work/);
  assert.match(asked.indexes.join("\n"), /asks\/request-[0-9a-f]{8}\.md · asked; no answer yet/);
  assert.match(asked.indexes.join("\n"), /requests\/ · they have not asked you to find anyone/);
});
