/**
 * What a reply's input holds for a person with connections on and for one without (src/lib/connections).
 * The person without must get exactly what they got before: same prompt, skills index, files and tools.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const modules = Promise.all([
  import("./input"), import("../events/builders"), import("./tools/registry"),
  import("@/lib/connections/store"), import("@/lib/connections/localStore"), import("@/lib/connections/requests"),
]);

const ON = "aaaaaaaa-0000-4000-a000-000000000001";
const OFF = "bbbbbbbb-0000-4000-a000-000000000002";
const OTHER = "cccccccc-0000-4000-a000-000000000003";
const NOW = new Date("2026-12-22T03:00:00Z");
const CONNECTION_TOOLS = ["answer_ask", "answer_person", "pass_note", "set_meeting", "set_request"];
/** Offered only in runs the person is not in: the profiles these read are of people who have agreed to nothing yet. */
const APART_TOOLS = ["find_people", "ask_people"];

function tables() {
  return {
    talent_users: [
      { user_id: ON, name: "Ara Kim", email: "ara@acme.test", headline: "Founder at Acme", location: "Seoul" },
      { user_id: OFF, name: "Bora Lee", email: "bora@gmail.com", headline: "Frontend engineer", location: "Seoul" },
      { user_id: OTHER, name: "Chan Park", email: "chan@gmail.com", headline: "Designer", location: "Busan" },
    ],
    talent_setting: [ON, OFF, OTHER].map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [],
    talent_educations: [],
  };
}

async function setup(on: string[] = [ON, OTHER]) {
  const [input, events, registry, stores, local, requests] = await modules;
  const store = new local.LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-input-")));
  stores.setConnectionStore(store);
  for (const person of on) await stores.turnConnectionsOn(store, person);
  const admin = new FakeAdmin(tables());
  const prepare = (userId: string, extra: Record<string, unknown> = {}) => input.prepareHarperInput({
    admin: admin.asClient(), userId, conversationId: "00000000-0000-4000-a000-0000000000c1", channel: "web_chat", runKind: "chat",
    locale: "ko", timeZone: "Asia/Seoul", requestTime: NOW, onboardingActive: false, userChatTurnCount: 6,
    event: events.buildChatMessageEvent({ messageId: 1, timeZone: "Asia/Seoul" }), workspaceDeps: { now: () => NOW },
    ...extra,
  } as never);
  const block = (prepared: Awaited<ReturnType<typeof prepare>>, key: string) => prepared.blocks.find(item => item.key === key)?.text ?? "";
  return { store, admin, prepare, block, input, events, registry, requests };
}

test("a person without connections gets the input they got before, whoever else has them on", async () => {
  const { prepare, block, registry } = await setup();
  const prepared = await prepare(OFF);
  assert.deepEqual(prepared.toolNames, registry.resolveHarperTools({ channel: "web_chat", delegated: false }).tools.map(tool => tool.function.name));
  for (const name of [...CONNECTION_TOOLS, ...APART_TOOLS]) assert.ok(!prepared.toolNames.includes(name), name);
  const everything = prepared.blocks.map(item => item.text).join("\n");
  assert.doesNotMatch(everything, /MATCHING\.md|SHARE\.md|"type":"share"|## People and requests|people-request|skills\/asks|skills\/rooms|\brooms\/|\basks\/|\bopen\//);
  assert.ok(block(prepared, "harper").startsWith("You are Harper"));
  // Nobody having them on changes nothing for this person either.
  const { prepare: alone, block: aloneBlock } = await setup([]);
  const before = await alone(OFF);
  for (const key of ["harper", "skills_index", "workspace", "event_channel"]) assert.equal(block(prepared, key), aloneBlock(before, key), key);
  assert.deepEqual(prepared.toolNames, before.toolNames);
});

test("a person with connections on gets the prompt pieces, the three skills, their files and the tools", async () => {
  const { prepare, block, registry } = await setup();
  const prepared = await prepare(ON);
  const ordinary = registry.resolveHarperTools({ channel: "web_chat", delegated: false }).tools.map(tool => tool.function.name);
  assert.deepEqual(prepared.toolNames, [...ordinary, ...CONNECTION_TOOLS]);
  assert.ok(APART_TOOLS.every(name => registry.resolveHarperTools({ channel: "background", delegated: false, connections: true }).names.includes(name)));
  for (const channel of ["web_chat", "email"] as const)
    assert.ok(!APART_TOOLS.some(name => registry.resolveHarperTools({ channel, delegated: false, connections: true }).names.includes(name)), channel);
  assert.match(block(prepared, "harper"), /\n## People and requests\n/);
  // A reply shows the text people will read as the file itself, never written out again (career/inlineUi.ts).
  assert.match(block(prepared, "event_channel"), /\{"type":"share","request":"requests\/<name>\/"\}/);
  const skills = block(prepared, "skills_index");
  for (const name of ["people-request", "asks", "rooms"]) assert.ok(skills.includes(`- ${name} — `), name);
  // In web chat the two that can come up in any words are there whole; rooms is read when a room is at hand.
  assert.match(skills, /<skill name="people-request" path="skills\/people-request\/SKILL\.md">/);
  assert.match(skills, /<skill name="asks" path="skills\/asks\/SKILL\.md">/);
  assert.doesNotMatch(skills, /<skill name="rooms"/);
  // How Harper looks for people (whom to ask, people outside Harper) is not in a reply to the person who asked: neither
  // as a skill to read nor in the text, since what a reply has at hand it says.
  assert.doesNotMatch(skills, /people-search|look outside|outside Harper|not be on Harper/);
  const workspace = block(prepared, "workspace");
  assert.match(workspace, /MATCHING\.md/);
  // An unwritten MATCHING.md says, where Harper meets it, who reads it and what stays out of it.
  assert.match(workspace, /### MATCHING\.md\nNot written yet\. Other people's side reads this file/);
  assert.match(workspace, /Their job search, their pay, what they think of their employer, and which requests were brought to them and how they answered are not written here\./);
  assert.match(workspace, /requests\/ · they have not asked you to find anyone/);
  assert.match(workspace, /asks\/ · no request from anyone else is waiting on them/);
  // The session behind the tools sees the same person: the root lists the new folders.
  const root = await prepared.workspace.read({ path: "/" });
  assert.match(root, /requests\//);
  assert.match(root, /MATCHING\.md/);
});

test("the workspace read starts without waiting for the connections flag", async t => {
  const { prepare, admin } = await setup();
  const from = t.mock.method(admin, "from");
  const pending = prepare(ON);
  assert.ok(from.mock.calls.length > 0, "the first reads were issued before anything was awaited");
  await pending;
});

test("outside web chat the two skills come with a run only when something is open on that side", async () => {
  const { store, prepare, block, events, requests } = await setup();
  const background = (userId: string) => prepare(userId, {
    channel: "background", runKind: "background", userChatTurnCount: 6,
    event: events.buildBackgroundRunEvent({ id: "run-1", trigger: "career_periodic", trigger_payload: {}, created_at: NOW.toISOString() } as never, { timeZone: "Asia/Seoul" }),
  });
  const quiet = block(await background(ON), "work_bundle");
  assert.doesNotMatch(quiet, /<skill name="(people-request|asks)"/);
  // ON asks for someone, and OTHER is asked: each side's next run starts with its own skill.
  const made = await requests.makeRequest(store, { home: { kind: "person", id: ON }, actorId: ON, slug: "designer" });
  await store.writeFile(requests.requestFile(made.id, requests.REQUEST_FILE), "A designer for two weeks.", null, ON);
  await store.writeFile(requests.requestFile(made.id, requests.SHARE_FILE), "Acme is looking for a designer for two weeks.", null, ON);
  await requests.startLooking(store, { requestId: made.id, reach: "asked", actorId: ON, byPerson: true });
  await requests.askPeople(store, { requestId: made.id, actorId: ON, people: [{ personId: OTHER, why: "Their portfolio." }], mayReach: async () => null });
  assert.match(block(await background(ON), "work_bundle"), /<skill name="people-request"/);
  // A run without them is where the looking is done, so how to look comes with it.
  assert.match(block(await background(ON), "work_bundle"), /<skill name="people-search"[^>]*>[\s\S]*look outside in the same run/);
  assert.doesNotMatch(block(await background(ON), "work_bundle"), /<skill name="asks"/);
  assert.match(block(await background(OTHER), "work_bundle"), /<skill name="asks"/);
  assert.doesNotMatch(block(await background(OTHER), "work_bundle"), /<skill name="(people-request|people-search)"/);
});

test("an open request is named in the starting input of everyone who could answer it, and brings the asks skill", async () => {
  const { store, prepare, block, events, requests } = await setup([ON, OFF, OTHER]);
  const background = (userId: string) => prepare(userId, {
    channel: "background", runKind: "background", userChatTurnCount: 6,
    event: events.buildBackgroundRunEvent({ id: "run-1", trigger: "career_periodic", trigger_payload: {}, created_at: NOW.toISOString() } as never, { timeZone: "Asia/Seoul" }),
  });
  assert.match(block(await background(OFF), "workspace"), /open\/ · no request is open to anyone on Harper/);
  const made = await requests.makeRequest(store, { home: { kind: "person", id: ON }, actorId: ON, slug: "saturday-speaker" });
  await store.writeFile(requests.requestFile(made.id, requests.REQUEST_FILE), "A speaker for a Saturday study group.", null, ON);
  await store.writeFile(requests.requestFile(made.id, requests.SHARE_FILE), "A speaker for a Saturday study group\n\nOne hour on design systems, 100,000 KRW.", null, ON);
  await requests.setReach(store, { requestId: made.id, reach: "open", actorId: ON, byPerson: true });
  const other = await background(OFF);
  assert.match(block(other, "workspace"), /open\/ · 1 request open to anyone on Harper:\n- open\/request-[0-9a-f]{8}\.md · opened \S+ · A speaker for a Saturday study group/);
  assert.match(block(other, "work_bundle"), /<skill name="asks"/);
  // The default run and the first search's results get it whole, with whether it is on their page: it is there only
  // once their Harper put it there.
  const whole = async (trigger: string, payload: object = {}) => block(await prepare(OFF, {
    channel: "background", runKind: "background", userChatTurnCount: 6,
    event: events.buildBackgroundRunEvent({ id: "run-2", trigger, trigger_payload: payload, created_at: NOW.toISOString() } as never, { timeZone: "Asia/Seoul" }),
  }), "work_bundle");
  const listed = /## Requests from other people[^]*open\/request-[0-9a-f]{8}\.md · open to anyone since \S+ · not on their opportunities page\n  A speaker for a Saturday study group[^]*100,000 KRW\./;
  assert.match(await whole("career_first_recommendations"), listed);
  assert.match(await whole("career_schedule_due", { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", revision: 1, scheduleKey: "career_check_in", intervalDays: 3 }] }), listed);
  const { placeOnPage } = await import("@/lib/connections/categories");
  await placeOnPage(store, { personId: OFF, items: [{ ref: `open/${requests.outsideName(made)}.md`, why: "They ran a design system guild." }] });
  assert.match(await whole("career_first_recommendations"), /open to anyone since \S+ · on their opportunities page\n/);
  // Its owner sees it among their own requests, not as something to answer.
  const owner = await background(ON);
  assert.match(block(owner, "workspace"), /open\/ · no request is open to anyone on Harper/);
  assert.doesNotMatch(block(owner, "work_bundle"), /<skill name="asks"/);
});

test("the default periodic run's event says the run covers other people's requests, only with connections on", async () => {
  const { store, requests, prepare, block, events } = await setup([ON, OTHER]);
  const checkIn = (userId: string) => prepare(userId, {
    channel: "background", runKind: "background", userChatTurnCount: 6,
    event: events.buildBackgroundRunEvent({
      id: "run-1", trigger: "career_schedule_due", created_at: NOW.toISOString(),
      trigger_payload: { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", revision: 1, scheduleKey: "career_check_in", intervalDays: 3 }] },
    } as never, { timeZone: "Asia/Seoul" }),
  });
  const on = block(await checkIn(ON), "event");
  assert.match(on, /Harper's default periodic run for this person came due\./);
  assert.match(on, /what other people ask through you, which is an opportunity for them like a posting/);
  assert.doesNotMatch(on, /explore the job market for them so they don't miss a good opportunity, and email them/, "one base, not two");
  assert.doesNotMatch(block(await checkIn(OFF), "event"), /other people ask|MATCHING\.md/);
  // The requests stand whole beside the job candidates: chosen for them, or open to anyone.
  assert.doesNotMatch(block(await checkIn(ON), "work_bundle"), /Requests from other people/);
  const made = await requests.makeRequest(store, { home: { kind: "person", id: OTHER }, actorId: OTHER, slug: "batch-advice" });
  await store.writeFile(requests.requestFile(made.id, requests.SHARE_FILE), "An hour on settlement batches\n\n150,000 KRW, by video.", null, OTHER);
  await requests.startLooking(store, { requestId: made.id, reach: "asked", actorId: OTHER, byPerson: true });
  await requests.askPeople(store, { requestId: made.id, actorId: OTHER, people: [{ personId: ON, why: "They ran one for three years." }], mayReach: async () => null });
  assert.match(block(await checkIn(ON), "work_bundle"), /## Requests from other people[^]*asks\/request-[0-9a-f]{8}\.md · chosen for them[^]*They ran one for three years\.[^]*150,000 KRW, by video\./);
  await requests.answerAsk(store, { requestId: made.id, personId: ON, answer: "no", by: "person", note: "" });
  assert.doesNotMatch(block(await checkIn(ON), "work_bundle"), /Requests from other people/);
  // Another kind of run keeps its own event.
  const other = await prepare(ON, {
    channel: "background", runKind: "background", userChatTurnCount: 6,
    event: events.buildBackgroundRunEvent({ id: "run-2", trigger: "career_daily_due", trigger_payload: {}, created_at: NOW.toISOString() } as never, { timeZone: "Asia/Seoul" }),
  });
  assert.doesNotMatch(block(other, "event"), /other people ask/);
});

test("a first contact says which kind of mail address they signed up with, only with connections on", async () => {
  const { prepare, block, events } = await setup();
  const first = (userId: string) => prepare(userId, {
    userChatTurnCount: 0,
    event: events.buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: false, timeZone: "Asia/Seoul" }),
  });
  assert.match(block(await first(ON), "event"), /signed up with a mail address at acme\.test, which is not a personal mail provider/);
  assert.match(block(await first(OTHER), "event"), /signed up with a personal mail address/);
  assert.doesNotMatch(block(await first(OFF), "event"), /signed up with/);
  // Their first-conversation skill is the one written for them.
  assert.match(block(await first(ON), "work_bundle"), /## More than jobs/);
  assert.doesNotMatch(block(await first(OFF), "work_bundle"), /## More than jobs/);
});
