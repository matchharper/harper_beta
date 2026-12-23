/**
 * A room's conversation: what the model is given for a turn, and that the turn stays inside the room — its files,
 * its requests, and none of the speaking member's own.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import type { HarperToolContext } from "./tools/registry";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const modules = Promise.all([
  import("./roomTurn"), import("./tools/connections"), import("@/lib/connections/store"), import("@/lib/connections/localStore"),
  import("@/lib/connections/requests"), import("@/lib/connections/rooms"),
]);

const ARA = "aaaaaaaa-0000-4000-a000-000000000001";
const BORA = "bbbbbbbb-0000-4000-a000-000000000002";
const CHAN = "cccccccc-0000-4000-a000-000000000003"; // not in the room

async function setup() {
  const [turn, tools, stores, local, requests, rooms] = await modules;
  const store = new local.LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-room-")));
  stores.setConnectionStore(store);
  for (const person of [ARA, BORA, CHAN]) await stores.turnConnectionsOn(store, person);
  const admin = new FakeAdmin({
    talent_users: [
      { user_id: ARA, name: "Ara Kim", email: "ara@acme.test", headline: "Founder at Acme", location: "Seoul" },
      { user_id: BORA, name: "Bora Lee", email: "bora@acme.test", headline: "Head of design at Acme", location: "Seoul" },
      { user_id: CHAN, name: "Chan Park", email: "chan@mail.test", headline: "Brand designer", location: "Busan" },
    ],
    talent_setting: [ARA, BORA, CHAN].map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [],
    talent_educations: [],
  }).asClient();
  const room = await rooms.makeRoom(store, { name: "Acme hiring", actorId: ARA });
  await rooms.inviteToRoom(store, { roomId: room.id, actorId: ARA, email: "bora@acme.test" });
  await rooms.acceptInvites(store, { personId: BORA, email: "bora@acme.test" });
  await store.writeFile(rooms.roomMaterial(room.id, "how-we-hire.md"), "Two interviews, then one paid task.", null, ARA);
  // A request of the room, and one that is Ara's own.
  const shared = await requests.makeRequest(store, { home: { kind: "room", id: room.id }, actorId: ARA, slug: "brand-designer" });
  await store.writeFile(requests.requestFile(shared.id, requests.REQUEST_FILE), "A brand designer for two weeks.", null, ARA);
  const own = await requests.makeRequest(store, { home: { kind: "person", id: ARA }, actorId: ARA, slug: "cofounder" });
  await store.writeFile(requests.requestFile(own.id, requests.REQUEST_FILE), "Ara is quietly looking for a cofounder.", null, ARA);
  await store.writeFile(requests.requestFile(own.id, requests.SHARE_FILE), "A founder is looking for a technical cofounder.", null, ARA);
  return { turn, tools, store, admin, room, shared, own };
}

test("a room's transcript names who spoke and keeps Harper's own turns apart", async () => {
  const { turn } = await modules.then(([turn]) => ({ turn }));
  const at = "2026-12-22T00:00:00.000Z";
  const message = (id: string, authorId: string | null, body: string) => ({ id, roomId: "r", authorId, body, at });
  const name = (id: string) => (id === ARA ? "Ara Kim" : "Bora Lee");
  assert.deepEqual(
    turn.roomTranscript([
      message("0", null, "An earlier answer with nothing before it."),
      message("1", ARA, "We need a brand designer."),
      message("2", BORA, "Two weeks, starting in January."),
      message("3", null, "What budget?"),
      message("4", ARA, "3M KRW."),
    ], name),
    [
      { role: "user", content: "Ara Kim: We need a brand designer.\n\nBora Lee: Two weeks, starting in January." },
      { role: "assistant", content: "What budget?" },
      { role: "user", content: "Ara Kim: 3M KRW." },
    ],
  );
});

test("a room turn is given the room's files and tools, and nothing of the speaking member's own", async () => {
  const { turn, store, admin, room } = await setup();
  await store.addRoomMessage({ roomId: room.id, authorId: BORA, body: "Can you start on the brand designer?" });
  const prepared = await turn.prepareRoomTurn({ admin, roomId: room.id, personId: BORA, locale: "ko", timeZone: "Asia/Seoul" });
  assert.ok(prepared);
  const { input, workspace } = prepared;
  assert.deepEqual(input.tools.map(tool => tool.function.name).sort(), [...turn.ROOM_TOOL_NAMES].sort());
  // The member's message, then the reply check, which the model reads last.
  assert.equal(input.messages.length, 1);
  assert.equal(input.messages[0].role, "user");
  assert.match(input.messages[0].content, /^Bora Lee: Can you start on the brand designer\?\n\n## Before this reply goes out\n/);
  assert.match(input.messages[0].content, /nothing carries a file name/);
  assert.doesNotMatch(input.messages[0].content, /\{label_/);

  const system = input.systemBlocks.map(block => block.text).join("\n\n");
  assert.match(system, new RegExp(`rooms/${room.slug}/`));
  assert.match(system, /Acme hiring/);
  assert.match(system, /Ara Kim/);
  assert.match(system, /brand-designer/);
  assert.doesNotMatch(system, /cofounder/, "a member's own request is not in the room");
  assert.doesNotMatch(system, /\{room_folder\}|\{output_language\}|\{label_/);
  // Each file comes with what the members see in its place on the room's page.
  assert.match(system, /`SHARE\.md` is exactly what a person who is asked gets to read; they see it on the request as "받는 분이 읽는 글"/);
  // The prompt and the skills are the same for every turn of every room member; only the files block changes.
  assert.deepEqual(input.systemBlocks.map(block => [block.key, block.cacheable]), [["room", true], ["room_skills", true], ["room_files", false]]);

  // Files: the room's are read and written; the member's own are not there.
  assert.match(await workspace.read({ path: `rooms/${room.slug}/files/how-we-hire.md` }), /Two interviews/);
  assert.match(await workspace.read({ path: `rooms/${room.slug}/requests/brand-designer/REQUEST.md` }), /two weeks/);
  for (const outside of ["MATCHING.md", "requests/cofounder/REQUEST.md", "asks/", "open/"]) {
    assert.match(await workspace.read({ path: outside }), /does not exist\. This conversation's files are in rooms\//, outside);
  }
  const refused = await workspace.write({ path: "requests/side-thing/REQUEST.md", content: "x" });
  assert.match(typeof refused === "string" ? refused : JSON.stringify(refused), /rooms\//);

  // Someone who is not a member gets no turn at all.
  assert.equal(await turn.prepareRoomTurn({ admin, roomId: room.id, personId: CHAN }), null);
});

test("news of a room's request reaches the room as a notice Harper speaks to first, once per run", async () => {
  const { turn, store, admin, room, shared } = await setup();
  const wakes = await import("./connectionWakes");
  // With members talking: the notice follows the member's unanswered words in the same turn, so roles still alternate.
  await store.addRoomMessage({ roomId: room.id, authorId: BORA, body: "Any news?" });
  const prepared = await turn.prepareRoomTurn({ admin, roomId: room.id, personId: ARA, notice: "Someone said yes." });
  assert.equal(prepared?.input.messages.length, 1);
  assert.match(prepared?.input.messages[0].content ?? "", /^Bora Lee: Any news\?\n\n\[Notice, not written by a member\] Someone said yes\.\n\n## Before this reply goes out\n/);
  await store.addRoomMessage({ roomId: room.id, authorId: null, body: "Nothing yet." });
  const after = await turn.prepareRoomTurn({ admin, roomId: room.id, personId: ARA, notice: "Someone said yes." });
  assert.equal(after?.input.messages.at(-1)?.role, "user");
  assert.match(after?.input.messages.at(-1)?.content ?? "", /^\[Notice, not written by a member\] Someone said yes\.\n\n## Before this reply goes out\n/);
  assert.match(after!.input.systemBlocks[0].text, /a notice in square brackets instead of a member's words/);

  // Only the turn a member's yes started looks for people, and no turn that answers a member does.
  const names = (turned: Awaited<ReturnType<typeof turn.prepareRoomTurn>>) => turned!.input.tools.map(tool => tool.function.name);
  assert.ok(!names(after).includes("find_people"));
  const looking = await turn.prepareRoomTurn({ admin, roomId: room.id, personId: ARA, notice: "It got its yes.", looking: true });
  assert.deepEqual(names(looking).sort(), [...turn.ROOM_TOOL_NAMES, "find_people", "ask_people"].sort());
  assert.ok(!names(await turn.prepareRoomTurn({ admin, roomId: room.id, personId: ARA, looking: true })).includes("find_people"));
  // A person's own request, and any other news, is that person's own run.
  assert.equal(await wakes.lookForRoom(admin, { personId: ARA, payload: { kind: "request_started" } }), false);

  // The wake of a room's request names its room; a person's own request has none, and nothing is posted for it.
  const payload = await wakes.describeWake(admin, store, { personId: ARA, kind: "hand_raised", requestId: shared.id, otherId: null });
  assert.deepEqual(payload?.room, { id: room.id, slug: room.slug, name: "Acme hiring" });
  assert.equal(await wakes.tellRoom(admin, { runId: "run-1", personId: ARA, payload: { ...payload!, room: undefined } }), "");
  assert.equal(await wakes.tellRoom(admin, { runId: "run-1", personId: ARA, payload: { ...payload!, kind: "person_available" } }), "");
  // The claim is taken before the post, so a run that starts over finds the room already told.
  await store.addFact({ kind: "room_told", roomId: room.id, requestId: shared.id, key: "room-told:run-2" });
  assert.match(await wakes.tellRoom(admin, { runId: "run-2", personId: ARA, payload }), /You already said this news in the conversation of the room "Acme hiring"/);
});

test("news of a room's request goes to a member who is in the room now, never to the maker who left", async () => {
  const { store, admin, room, shared } = await setup();
  const [wakes, rooms] = await Promise.all([import("./connectionWakes"), import("@/lib/connections/rooms")]);
  const delivered: { personId: string; kind: string; facts: string[] }[] = [];
  wakes.setWakeDelivery(async (_admin, wake, payload) => { delivered.push({ personId: wake.personId, kind: wake.kind, facts: payload.facts }); });
  try {
    const news = { personId: ARA, kind: "hand_raised" as const, requestId: shared.id, otherId: null };
    await wakes.deliverWakes(admin, [news]);
    assert.deepEqual(delivered.map(item => item.personId), [ARA]);
    assert.ok(!delivered[0].facts.some(fact => /has left the room/.test(fact)));

    // Ara made the room, so she owns it: she hands it to Bora before she can leave.
    await rooms.setRoomRole(store, { roomId: room.id, actorId: ARA, personId: BORA, role: "owner" });
    await rooms.leaveRoom(store, { roomId: room.id, personId: ARA });
    delivered.length = 0;
    await wakes.deliverWakes(admin, [news, { ...news, kind: "connected" as const, otherId: CHAN }]);
    assert.deepEqual(delivered.map(item => [item.personId, item.kind]), [[BORA, "hand_raised"]]);
    assert.match(delivered[0].facts.at(-1) ?? "", /The member who made this request has left the room/);
  } finally {
    wakes.setWakeDelivery(null);
  }
});

test("in a room the tools act on the room's requests only, and a member's word there counts as theirs", async () => {
  const { turn, tools, store, admin, room } = await setup();
  await store.addRoomMessage({ roomId: room.id, authorId: ARA, body: "Open it to everyone." });
  const prepared = await turn.prepareRoomTurn({ admin, roomId: room.id, personId: ARA });
  assert.ok(prepared);
  const context = {
    admin, userId: ARA, workspace: prepared.workspace, offloads: prepared.offloads, harperChannel: "web_chat", delegated: false,
    memberPresent: true, afterReply: [], toolCallId: "call_1",
  } as unknown as HarperToolContext;
  const call = async (name: string, input: Record<string, unknown>) =>
    await tools.CONNECTION_TOOLS.find(item => item.name === name)!.execute(input, context) as { ok: boolean; modelOutput: string };

  // Ara's own request cannot be worked from the room, even though it is hers.
  const own = await call("set_request", { request: "requests/cofounder/", state: "closed" });
  assert.equal(own.ok, false);
  assert.match(own.modelOutput, /not a request of this room/);
  assert.match((await call("answer_ask", { ask: "asks/anything.md", answer: "yes" })).modelOutput, /theirs alone and are not in a room/);

  // The room's request: opening needs SHARE.md, then the member's word in the room is enough.
  const path = `rooms/${room.slug}/requests/brand-designer/`;
  assert.match((await call("set_request", { request: path, state: "open" })).modelOutput, /SHARE\.md first/);
  await prepared.workspace.write({ path: `${path}SHARE.md`, content: "A small team is looking for a brand designer for two weeks." });
  const opened = await call("set_request", { request: path, state: "open" });
  assert.equal(opened.ok, true, opened.modelOutput);
  // The looking it starts waits until this turn's reply is in the room.
  assert.deepEqual(context.afterReply?.map(wake => [wake.personId, wake.kind]), [[ARA, "request_started"]]);
});
