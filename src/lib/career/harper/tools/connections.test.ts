/**
 * The tools that cross from one person to another, driven the way two people's Harpers would use them:
 * what each receipt says, what stays hidden until a yes, whose word each step needs, and who is woken with what.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import type { ConnectionRunPayload } from "@/lib/connections/types";
import type { Wake } from "@/lib/connections/requests";
import type { InvitationMail } from "@/lib/connections/meetings";
import type { HarperToolContext } from "./registry";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const modules = Promise.all([
  import("./connections"), import("../connectionWakes"), import("@/lib/connections/store"),
  import("@/lib/connections/localStore"), import("@/lib/connections/requests"), import("@/lib/career/workspace/offloads"),
  import("@/lib/career/workspace"), import("@/lib/connections/meetings"), import("../crossingNote"),
  import("@/lib/connections/guests"), import("../guestTurn"),
]);

const ARA = "aaaaaaaa-0000-4000-a000-000000000001"; // asks
const BORA = "bbbbbbbb-0000-4000-a000-000000000002";
const CHAN = "cccccccc-0000-4000-a000-000000000003";
const DAN = "dddddddd-0000-4000-a000-000000000004"; // works where Ara works
const EUN = "eeeeeeee-0000-4000-a000-000000000005"; // no connections

function tables() {
  return {
    talent_users: [
      { user_id: ARA, name: "Ara Kim", email: "ara@acme.test", headline: "Founder at Acme", location: "Seoul" },
      { user_id: BORA, name: "Bora Lee", email: "bora@mail.test", headline: "Product designer", location: "Seoul" },
      { user_id: CHAN, name: "Chan Park", email: "chan@mail.test", headline: "Brand designer", location: "Busan" },
      { user_id: DAN, name: "Dan Choi", email: "dan@acme.test", headline: "Designer at Acme", location: "Seoul" },
      { user_id: EUN, name: "Eun Seo", email: "eun@mail.test", headline: "Designer", location: "Seoul" },
    ],
    talent_setting: [ARA, BORA, CHAN, DAN, EUN].map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [
      { talent_id: ARA, role: "Founder", company_name: "Acme", start_date: "2024-01-01", end_date: null, description: "" },
      { talent_id: DAN, role: "Designer", company_name: "ACME.", start_date: "2025-01-01", end_date: null, description: "" },
      { talent_id: CHAN, role: "Brand designer", company_name: "Studio Dam", start_date: "2022-01-01", end_date: null, description: "Identity design" },
    ],
    talent_educations: [],
    // Harper reaches a person through their own conversation.
    talent_conversations: [ARA, BORA, CHAN, DAN].map(user_id => ({ id: `conversation-${user_id}`, user_id })),
    talent_agent_schedules: [],
  };
}

async function setup() {
  const [tools, wakes, stores, local, requests, offloads, workspace, meetings, crossing, guests, guestTurn] = await modules;
  const root = mkdtempSync(join(tmpdir(), "connections-tools-"));
  const store = new local.LocalConnectionStore(root);
  stores.setConnectionStore(store);
  for (const person of [ARA, BORA, CHAN, DAN]) await stores.turnConnectionsOn(store, person);
  const admin = new FakeAdmin(tables());
  const delivered: Array<{ wake: Wake; payload: ConnectionRunPayload }> = [];
  wakes.setWakeDelivery(async (_admin, wake, payload) => { delivered.push({ wake, payload }); });
  /** The Meet rooms opened and the invitations mailed. `mail.fails`: the mail service is down. */
  const invitations: InvitationMail[] = [];
  const mail = { fails: false, rooms: 0 };
  meetings.setMeetingWorld({
    openRoom: async () => `https://meet.google.com/room-${++mail.rooms}`,
    invite: async sent => { if (mail.fails) throw new Error("mail service down"); invitations.push(sent); },
  });
  guestTurn.setGuestTurn(null);
  /** The call that words a note (crossingNote.ts): what it was given, and what it answers (the draft itself unless set). */
  const notes = { asked: [] as string[], answer: null as string | null };
  crossing.setCrossingNoteWriter(async ({ user }) => {
    notes.asked.push(user);
    if (notes.answer === "fails") throw new Error("model down");
    return notes.answer ?? user.split("## The draft\n")[1];
  });
  /** `present`: a message of theirs is behind the turn (their chat); without it the run is Harper's own. */
  const context = (userId: string, options: { present?: boolean; connections?: boolean } = {}) => ({
    admin: admin.asClient(), userId, conversationId: "22222222-2222-4222-8222-222222222222", toolCallId: "call_1",
    userMessageId: options.present === false ? 0 : 41, harperChannel: options.present === false ? "background" : "web_chat", delegated: false,
    offloads: new offloads.OffloadStore("reply_1"),
    workspace: { scope: { connections: options.connections ?? true } },
  }) as unknown as HarperToolContext;
  const call = async (name: string, input: Record<string, unknown>, who: HarperToolContext) => {
    const tool = tools.CONNECTION_TOOLS.find(item => item.name === name)!;
    return await tool.execute(input, who) as { ok: boolean; status?: string; modelOutput: string };
  };
  const request = await requests.makeRequest(store, { home: { kind: "person", id: ARA }, actorId: ARA, slug: "brand-designer" });
  await store.writeFile(requests.requestFile(request.id, requests.REQUEST_FILE), "A brand designer for a two-week identity refresh. Budget 3M KRW. Do not mention the rebrand's new name.", null, ARA);
  /** SHARE.md written and, unless `yes` is false, the looking started on Ara's word. */
  const share = async (yes = true) => {
    await store.writeFile(requests.requestFile(request.id, requests.SHARE_FILE), "Acme's founder is looking for a brand designer for a two-week identity refresh, 3M KRW, remote.", null, ARA);
    if (yes) await requests.startLooking(store, { requestId: request.id, reach: "asked", actorId: ARA, byPerson: true });
  };
  /** What the person's Harper reads at a path of their own workspace. */
  const read = (userId: string, path: string) => new workspace.WorkspaceSession({
    admin: admin.asClient(), userId, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections: true,
  }, { offloads: new offloads.OffloadStore("reply_1") }).read({ path });
  return { store, root, admin, context, call, delivered, request, share, requests, read, wakes, invitations, mail, notes, guests, guestTurn, meetings };
}

const ref = (id: string) => `p_${id.replace(/-/g, "").slice(0, 8)}`;

test("find_people shows people without names, and never the asking side, its colleagues or people without connections", async () => {
  const { call, context } = await setup();
  const found = await call("find_people", { request: "requests/brand-designer/", query: "brand designer" }, context(ARA, { present: false }));
  assert.equal(found.ok, true);
  assert.match(found.modelOutput, new RegExp(`### ${ref(CHAN)}`));
  assert.match(found.modelOutput, new RegExp(`### ${ref(BORA)}`));
  assert.ok(found.modelOutput.indexOf(ref(CHAN)) < found.modelOutput.indexOf(ref(BORA)), "the closer profile comes first");
  for (const hidden of ["Chan Park", "Bora Lee", "chan@mail.test", ref(ARA), ref(DAN), ref(EUN), "Dan Choi", "Eun Seo"]) assert.ok(!found.modelOutput.includes(hidden), hidden);
  assert.match(found.modelOutput, /None of them has been told anything/);
  // Someone who does not have requests gets a plain refusal, and a request that is not theirs reads as missing.
  assert.match((await call("find_people", { request: "requests/brand-designer/" }, context(ARA, { present: false, connections: false }))).modelOutput, /^Not done: this person does not have requests and rooms\./);
  const others = await call("find_people", { request: "requests/brand-designer/" }, context(BORA, { present: false }));
  assert.equal(others.ok, false);
  assert.match(others.modelOutput, /^Not done: /);
});

test("asking needs SHARE.md, reaches only people who may be asked, and wakes each asked person's side with their own file", async () => {
  const { call, context, delivered, share, request, requests, notes, read } = await setup();
  const people = [{ person: ref(CHAN), why: "Identity work at Studio Dam." }, { person: ref(DAN), why: "Designer." }, { person: "p_00000000", why: "?" }];
  const early = await call("ask_people", { request: "requests/brand-designer/", people }, context(ARA, { present: false }));
  assert.equal(early.ok, false);
  assert.match(early.modelOutput, /SHARE\.md/);
  assert.equal(delivered.length, 0);
  await share();
  const asked = await call("ask_people", { request: "requests/brand-designer/", people }, context(ARA, { present: false }));
  assert.equal(asked.ok, true);
  assert.match(asked.modelOutput, new RegExp(`Asked ${ref(CHAN)} for requests/brand-designer/`));
  assert.match(asked.modelOutput, new RegExp(`Not asked: ${ref(DAN)} — they are not someone Harper can ask for this request`));
  assert.match(asked.modelOutput, /Not asked: p_00000000 — not an id find_people gave/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[CHAN, "ask_received"]]);
  const { payload } = delivered[0];
  const file = `asks/${requests.outsideName(request)}.md`;
  assert.equal(payload.side, "ask");
  assert.ok(payload.refs.includes(file), payload.refs.join(","));
  // Why it was them is worded from what they read and their own profile; the call has none of the asker's files.
  assert.deepEqual(notes.asked.map(user => user.split("\n## The draft\n")[1]), ["Identity work at Studio Dam.", "Designer."]);
  assert.match(notes.asked[0], /## What the reader has read\nAcme's founder is looking[\s\S]*## The reader's profile\nBrand designer · Busan[\s\S]*Studio Dam/);
  assert.doesNotMatch(notes.asked.join("\n"), /new name|Chan Park|chan@mail/);
  assert.match(asked.modelOutput, /whom you asked and how many is not told them until someone says yes/);
  assert.match(await read(CHAN, file), /## Why they came to mind \(worded for this person\)\nIdentity work at Studio Dam\./);
  // The asked side learns the request, not what the asker kept to themselves.
  assert.doesNotMatch([payload.summary, ...payload.facts].join("\n"), /new name|3M KRW\. Do not/);
});

test("the looking starts in the turn where they asked, in a run of its own: that turn can neither find nor ask", async () => {
  const { call, context, delivered, share } = await setup();
  const folder = "requests/brand-designer/";
  const people = [{ person: ref(CHAN), why: "Identity work." }];
  assert.match((await call("set_request", { request: folder, state: "asking" }, context(ARA))).modelOutput, /^Not done: Write requests\/brand-designer\/SHARE\.md first/);
  await share(false);
  assert.match((await call("ask_people", { request: folder, people }, context(ARA, { present: false }))).modelOutput, /^Not done: requests\/brand-designer\/ is a draft of yours/);
  // A run without them changes nothing by setting it: it stays a draft.
  const unasked = (await call("set_request", { request: folder, state: "asking" }, context(ARA, { present: false }))).modelOutput;
  assert.doesNotMatch(unasked, /You look for people/);
  assert.match(unasked, /It is a draft of yours until they ask for it/);
  assert.equal(delivered.length, 0);
  const yes = await call("set_request", { request: folder, state: "asking" }, context(ARA));
  assert.match(yes.modelOutput, /in a run of your own that starts after this reply and takes a few minutes\. So nothing is known here yet[^\n]*Or nobody was[^\n]*hears that from you within minutes/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[ARA, "request_started"]]);
  assert.match(delivered[0].payload.facts.join("\n"), /requests\/brand-designer\/: SHARE\.md is what the people you ask are told\. Nobody has been asked yet\./);
  // Said again with the files as they are, nothing more starts.
  assert.match((await call("set_request", { request: folder, state: "asking" }, context(ARA))).modelOutput, /Looking was already going on with REQUEST\.md and SHARE\.md as they are/);
  assert.equal(delivered.length, 1);
  for (const [name, input] of [["find_people", { request: folder }], ["ask_people", { request: folder, people }]] as const)
    assert.match((await call(name, input, context(ARA))).modelOutput, /^Not done: you look for people and ask them in a run of your own/, name);
  assert.equal((await call("ask_people", { request: folder, people }, context(ARA, { present: false }))).ok, true);
});

test("when why it was them cannot be put into words, they are asked without it and the draft stays behind", async () => {
  const { call, context, delivered, share, request, requests, notes, read } = await setup();
  await share();
  notes.answer = "fails";
  const asked = await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Acme is renaming itself in secret." }] }, context(ARA, { present: false }));
  assert.equal(asked.ok, true);
  assert.equal(delivered.length, 1);
  const seen = await read(CHAN, `asks/${requests.outsideName(request)}.md`);
  assert.match(seen, /\(nothing written\)/);
  assert.doesNotMatch(seen, /renaming/);
});

test("a yes and a meeting are each person's own word; names cross only after the yes, contacts only after the meeting", async () => {
  const { call, context, delivered, share, request, requests, read, invitations } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  assert.doesNotMatch(file, /brand-designer/, "the asker's own folder name does not travel");
  // Before the yes, neither side's files name the other person.
  assert.doesNotMatch(await read(ARA, "requests/brand-designer/people.md"), /Chan Park|chan@mail\.test/);
  // Chan's Harper alone can decline for them, but cannot say yes for them.
  const alone = await call("answer_ask", { ask: file, answer: "yes" }, context(CHAN, { present: false }));
  assert.equal(alone.ok, false);
  assert.match(alone.modelOutput, /^Not done: /);
  delivered.length = 0;
  const yes = await call("answer_ask", { ask: file, answer: "yes", note: "Free from January." }, context(CHAN));
  assert.equal(yes.ok, true);
  assert.match(yes.modelOutput, /name and profile, not their contact/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[ARA, "answer_received"]]);
  const news = [delivered[0].payload.summary, ...delivered[0].payload.facts].join("\n");
  assert.match(news, /Chan Park/);
  assert.doesNotMatch(news, /chan@mail\.test/);
  assert.ok(delivered[0].payload.refs.some(item => item.startsWith("requests/brand-designer/")));
  // Ara's Harper alone can neither connect them nor turn Chan away.
  const unattended = await call("answer_person", { request: "requests/brand-designer/", person: ref(CHAN), decision: "meet" }, context(ARA, { present: false }));
  assert.equal(unattended.ok, false);
  assert.equal((await call("answer_person", { request: "requests/brand-designer/", person: ref(CHAN), decision: "pass" }, context(ARA, { present: false }))).ok, false);
  delivered.length = 0;
  const meet = await call("answer_person", { request: "requests/brand-designer/", person: ref(CHAN), decision: "meet" }, context(ARA));
  assert.equal(meet.ok, true);
  assert.match(meet.modelOutput, /Connected on requests\/brand-designer\/: Chan Park, chan@mail\.test/);
  // Connecting sends nothing to either of them: the receipt says so, and Chan's Harper is woken to tell them.
  assert.match(meet.modelOutput, /no meeting is set, and nothing has been sent to either of them about it/);
  assert.equal(invitations.length, 0);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[CHAN, "connected"]]);
  assert.ok(delivered[0].payload.refs.includes(file));
  assert.match(delivered[0].payload.facts.join("\n"), /No meeting is set|no meeting is set/);
  assert.match(await read(CHAN, file), /## Meeting\nNone is set\./);
  assert.match(await read(ARA, "requests/brand-designer/people.md"), /Meeting: none is set\./);
  const theirs = await read(CHAN, file);
  assert.match(theirs, /Ara Kim/);
  assert.match(theirs, /ara@acme\.test/);
  assert.match(await read(ARA, "requests/brand-designer/people.md"), /chan@mail\.test/);
});

test("a meeting between two connected people gets one Meet room, an invitation to both and a wake for the other side", async () => {
  const { call, context, delivered, share, request, requests, read, invitations, mail, store } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  await call("answer_ask", { ask: file, answer: "yes" }, context(CHAN));
  const start = new Date(Date.now() + 3 * 86_400_000);
  start.setUTCHours(6, 0, 0, 0);
  // Not before the two are connected.
  const early = await call("set_meeting", { about: "requests/brand-designer/", person: ref(CHAN), start: start.toISOString() }, context(ARA, { present: false }));
  assert.match(early.modelOutput, /^Not done: /);
  await call("answer_person", { request: "requests/brand-designer/", person: ref(CHAN), decision: "meet" }, context(ARA));
  // A time without its offset is not a time two people in different zones share.
  await assert.rejects(call("set_meeting", { about: "requests/brand-designer/", person: ref(CHAN), start: "2030-01-01T15:00:00" }, context(ARA)), /UTC offset/);
  delivered.length = 0;
  // Harper sets it once both said the time works, in a run of its own too.
  const set = await call("set_meeting", { about: "requests/brand-designer/", person: ref(CHAN), start: start.toISOString(), minutes: 45 }, context(ARA, { present: false }));
  assert.equal(set.ok, true, set.modelOutput);
  assert.match(set.modelOutput, /is set: [^]*on Google Meet at https:\/\/meet\.google\.com\/room-1\./);
  assert.match(set.modelOutput, /A calendar invitation with the link went by mail to the person on your side \(ara@acme\.test\) and the other person \(chan@mail\.test\)/);
  assert.match(set.modelOutput, /You are woken 24 hours before it starts and 30 minutes after it ends/);
  assert.deepEqual(invitations.map(item => item.to).sort(), ["ara@acme.test", "chan@mail.test"]);
  assert.match(invitations[0].ics, /BEGIN:VEVENT[^]*METHOD:REQUEST|METHOD:REQUEST[^]*BEGIN:VEVENT/);
  assert.match(invitations[0].ics, /https:\/\/meet\.google\.com\/room-1/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[CHAN, "meeting_set"]]);
  assert.match(delivered[0].payload.facts.join("\n"), /room-1[^]*The calendar invitation went to both by mail\./);
  for (const [who, path] of [[ARA, "requests/brand-designer/people.md"], [CHAN, file]] as const) {
    assert.match(await read(who, path), /Meeting[^]*https:\/\/meet\.google\.com\/room-1[^]*It is ahead\. The calendar invitation went to both by mail\./);
  }
  // The same time again changes nothing and mails nobody.
  const again = await call("set_meeting", { about: file, start: start.toISOString(), minutes: 45 }, context(CHAN));
  assert.match(again.modelOutput, /already stands at that time[^]*Nothing changed and nothing was sent/);
  assert.equal(invitations.length, 2);
  // Either side can move it: the room stays, the invitation goes again, and the first side's Harper is woken.
  delivered.length = 0;
  const later = new Date(start.getTime() + 3_600_000);
  const moved = await call("set_meeting", { about: file, start: later.toISOString() }, context(CHAN));
  assert.match(moved.modelOutput, /is moved: [^]*room-1 \(the same link as before\)/);
  assert.equal(mail.rooms, 1);
  assert.equal(invitations.length, 4);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[ARA, "meeting_set"]]);
  assert.match(delivered[0].payload.summary, /moved the meeting with Chan Park/);
  // When the mail fails the meeting still stands, and the record says who has it only from Harper.
  mail.fails = true;
  const failed = await call("set_meeting", { about: file, start: new Date(later.getTime() + 3_600_000).toISOString() }, context(CHAN));
  assert.equal(failed.ok, true);
  assert.match(failed.modelOutput, /No mail went to the asking side or this person/);
  assert.match(await read(ARA, "requests/brand-designer/people.md"), /No calendar invitation was mailed/);
  mail.fails = false;
  // Calling it off keeps the two connected.
  delivered.length = 0;
  const off = await call("set_meeting", { about: "requests/brand-designer/", person: ref(CHAN), cancel: true }, context(ARA));
  assert.match(off.modelOutput, /is called off\. The cancellation went by mail to/);
  assert.match(invitations.at(-1)!.ics, /METHOD:CANCEL/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[CHAN, "meeting_cancelled"]]);
  assert.match(await read(CHAN, file), /## Meeting\nNone is set\./);
  assert.equal((await requests.loadRequest(store, request.id))!.pairs[0].connectedAt !== null, true);
});

test("someone who is not on Harper is asked by mail, answers in their own mail and is connected without signing up", async () => {
  const { call, context, delivered, share, request, requests, read, store, guests, guestTurn, invitations, admin } = await setup();
  await share();
  // The asker is a test account here, so the outside address has to be a test address too (people.ts apart).
  admin.tables.talent_test_accounts = [{ user_id: ARA, email: "ara@acme.test" }];
  const sent: Array<{ to: string; replyTo: string; subject: string; text: string; headers: Record<string, string> }> = [];
  /** What the guest's Harper does in each turn: a list of tool calls, then the mail. */
  const script: Array<{ calls?: Array<[string, Record<string, unknown>]>; mail: string }> = [];
  const seen: string[] = [];
  const results: string[] = [];
  guestTurn.setGuestTurn({
    write: async (input, tool) => {
      seen.push([...input.systemBlocks.map(block => block.text), ...input.messages.map(message => `${message.role}: ${message.content}`)].join("\n\n"));
      const step = script.shift()!;
      for (const [name, args] of step.calls ?? []) results.push((await tool(name, args)).modelOutput);
      return step.mail;
    },
    send: async mail => { sent.push(mail); },
  });
  // In the asker's own conversation nobody is asked; in Harper's run apart from them, an address is enough.
  const asked = await call("ask_people", { request: "requests/brand-designer/", people: [{ email: "Hana@Studio.test", name: "Hana Jung", why: "Ara named her: she did the Dam identity." }] }, context(ARA, { present: false }));
  assert.equal(asked.ok, true, asked.modelOutput);
  assert.match(asked.modelOutput, /not on Harper: you write to them by mail/);
  const guest = (await guests.guestFor(store, { email: "hana@studio.test", addedBy: ARA }));
  assert.equal(guest.name, "Hana Jung");
  // Their Harper is woken like anyone's. It runs on the mail thread, since there is no conversation.
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[guest.id, "ask_received"]]);
  const file = `asks/${requests.outsideName(request)}.md`;
  const notice = [delivered[0].payload.summary, ...delivered[0].payload.facts].join(" ");
  script.push({ mail: "Subject: A two-week identity refresh\n\nHana, I'm Harper. A founder is looking for a brand designer…" });
  const first = await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "wake-1", notice });
  assert.equal(first?.subject, "A two-week identity refresh");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "hana@studio.test");
  assert.match(sent[0].replyTo, /^ask\+[a-z0-9]{16,64}@/);
  assert.match(sent[0].headers["List-Unsubscribe"], /^<mailto:ask\+[a-z0-9]+@[^?]+\?subject=unsubscribe>$/);
  assert.match(sent[0].text, /A founder is looking[^]*수신거부/);
  // What the run was given: the request as an ask file, how the address is known, the notice, and none of the asker's own notes.
  assert.match(seen[0], /The requests that reached this person[^]*two-week identity refresh, 3M KRW, remote[^]*Ara named her/);
  assert.match(seen[0], /user: \[Notice, not written by this person\]/);
  assert.match(seen[0], /<skill name="outside-people"/);
  assert.doesNotMatch(seen[0], /Do not mention|new name|Ara Kim|ara@acme\.test/);
  // The same wake again writes nothing.
  assert.equal(await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "wake-1", notice }), null);
  assert.equal(sent.length, 1);
  // A yes is theirs to say: a run nobody wrote to cannot record it, the run that answers their mail can.
  script.push({ calls: [["answer_ask", { ask: file, answer: "yes" }]], mail: "PASS" });
  assert.equal(await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "wake-2", notice: "Nothing new." }), null);
  assert.match(results[0], /^Not done: /);
  assert.equal(sent.length, 1);
  delivered.length = 0;
  await guests.addGuestMail(store, guest.id, { at: new Date().toISOString(), from: "guest", subject: "Re: A two-week identity refresh", text: "Yes, happy to talk. Weekday afternoons KST.", messageId: "<m1@studio.test>", key: "in:mail:job-1" });
  script.push({ calls: [["answer_ask", { ask: file, answer: "yes", note: "Weekday afternoons KST work." }]], mail: "Thank you. I've told them, and I'll write when they have decided." });
  const second = await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "mail:job-1" });
  assert.equal(second?.subject, "Re: A two-week identity refresh");
  assert.match(results[1], /name and profile, not their contact/);
  assert.equal(sent[1].headers["In-Reply-To"], "<m1@studio.test>");
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[ARA, "answer_received"]]);
  assert.match([delivered[0].payload.summary, ...delivered[0].payload.facts].join("\n"), /Hana Jung/);
  // The asker sees who it is, as with a member, and their address only once they decide to meet.
  const before = await read(ARA, "requests/brand-designer/people.md");
  assert.match(before, /Hana Jung/);
  // That she is not a member is said only of someone the asker named; Harper found this one.
  assert.doesNotMatch(before, /not a member|Not a member/);
  delivered.length = 0;
  const meet = await call("answer_person", { request: "requests/brand-designer/", person: ref(guest.id), decision: "meet" }, context(ARA));
  assert.equal(meet.ok, true, meet.modelOutput);
  assert.match(meet.modelOutput, /Connected on requests\/brand-designer\/: Hana Jung, hana@studio\.test/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[guest.id, "connected"]]);
  // Once connected the guest's Harper sees the asker's name and address, and can set the meeting for them.
  const start = new Date(Date.now() + 2 * 86_400_000);
  script.push({ calls: [["set_meeting", { about: file, start: start.toISOString() }]], mail: "You're connected with Ara Kim. The invitation is in your inbox." });
  await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "wake-3", notice: [delivered[0].payload.summary, ...delivered[0].payload.facts].join(" ") });
  assert.match(seen.at(-1)!, /Ara Kim[^]*ara@acme\.test/);
  assert.match(results.at(-1)!, /is set: [^]*went by mail to the asking side \(ara@acme\.test\) and this person \(hana@studio\.test\)/);
  assert.deepEqual(invitations.map(item => item.to).sort(), ["ara@acme.test", "hana@studio.test"]);
  assert.match(invitations.find(item => item.to === "hana@studio.test")!.replyTo ?? "", /^ask\+/);
  // Asking not to be written to ends it: this mail confirms, and no turn runs for them after it.
  await guests.addGuestMail(store, guest.id, { at: new Date().toISOString(), from: "guest", subject: "Re:", text: "Please don't write to me again.", messageId: null, key: "in:mail:job-2" });
  admin.tables.external_contact_suppressions = [];
  process.env.EMAIL_REPLY_TOKEN_SECRET ||= "test-reply-token-secret";
  script.push({ calls: [["stop_mail", {}]], mail: "Understood. I won't write again." });
  const last = await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "mail:job-2" });
  assert.match(last?.text ?? "", /won't write again/);
  assert.equal(admin.tables.external_contact_suppressions.length, 1);
  assert.equal(await guestTurn.runGuestTurn({ admin: admin.asClient(), guestId: guest.id, key: "wake-4", notice: "Something." }), null);
  // Nobody is asked at that address again, for this request or another.
  const once = await call("ask_people", { request: "requests/brand-designer/", people: [{ email: "hana@studio.test", why: "Again." }] }, context(ARA, { present: false }));
  assert.doesNotMatch(once.modelOutput, /^Asked/);
});

test("an address that belongs to a member is that member, and an address is never asked from the asker's own conversation", async () => {
  const { call, context, delivered, share, store } = await setup();
  await share();
  const present = await call("ask_people", { request: "requests/brand-designer/", people: [{ email: "someone@studio.test", why: "Named." }] }, context(ARA));
  assert.match(present.modelOutput, /^Not done: /);
  const member = await call("ask_people", { request: "requests/brand-designer/", people: [{ email: "CHAN@mail.test", why: "Ara named him." }] }, context(ARA, { present: false }));
  assert.equal(member.ok, true, member.modelOutput);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[CHAN, "ask_received"]]);
  assert.deepEqual(await store.listFiles("guests/"), []);
});

test("a scheduled run decides nothing for the person: a schedule they once made is not their word on what came since", async () => {
  const { call, context, admin, share, request, requests } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  admin.tables.talent_agent_schedules = [{ id: "schedule-1", user_id: CHAN, source_message_id: 40 }];
  const scheduled = { ...context(CHAN, { present: false }), scheduleId: "schedule-1" } as unknown as HarperToolContext;
  assert.match((await call("answer_ask", { ask: file, answer: "yes" }, scheduled)).modelOutput, /^Not done: /);
  // Their own yes is not a run's to take back either.
  assert.equal((await call("answer_ask", { ask: file, answer: "yes" }, context(CHAN))).ok, true);
  assert.match((await call("answer_ask", { ask: file, answer: "no" }, context(CHAN, { present: false }))).modelOutput, /^Not done: They said yes to this themselves/);
  assert.equal((await call("answer_ask", { ask: file, answer: "no" }, context(CHAN))).ok, true);
});

test("someone Harper has no way to tell is neither found nor asked", async () => {
  const { call, context, admin, share } = await setup();
  await share();
  admin.tables.talent_conversations = admin.tables.talent_conversations.filter(row => row.user_id !== CHAN);
  const found = await call("find_people", { request: "requests/brand-designer/", query: "brand designer" }, context(ARA, { present: false }));
  assert.ok(!found.modelOutput.includes(ref(CHAN)));
  const asked = await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  assert.match(asked.modelOutput, /they are not someone Harper can ask for this request/);
});

test("a test account's request never reaches a member, nor a member's request a test account", async () => {
  const { call, context, admin, share } = await setup();
  await share();
  admin.tables.talent_test_accounts = [{ user_id: CHAN, email: "chan@mail.test" }];
  const found = await call("find_people", { request: "requests/brand-designer/", query: "brand designer" }, context(ARA, { present: false }));
  assert.ok(found.modelOutput.includes(ref(BORA)) && !found.modelOutput.includes(ref(CHAN)));
  const asked = await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  assert.match(asked.modelOutput, /they are not someone Harper can ask for this request/);
  admin.tables.talent_test_accounts.push({ user_id: ARA, email: "ara@acme.test" });
  assert.ok((await call("find_people", { request: "requests/brand-designer/", query: "brand designer" }, context(ARA, { present: false }))).modelOutput.includes(ref(CHAN)));
});

test("a request on which nothing happens wakes its asker, less and less often, until something happens", async () => {
  const { store, root, admin, share, delivered, wakes, request, requests, call, context } = await setup();
  const { ageLocalStore } = await import("@/lib/connections/testSupport");
  // The last midday in Seoul, whatever hour this test runs at. The store is aged against the real clock, so a midday
  // still to come would count hours that have not passed, and the second look fell due on mornings.
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T03:00:00Z`);
  const noon = today.getTime() <= Date.now() ? today : new Date(today.getTime() - 86_400_000);
  const look = async () => { delivered.length = 0; await wakes.tickConnections(admin.asClient(), { now: noon, force: true }); return delivered.map(item => item.wake.kind); };
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  assert.deepEqual(await look(), [], "just asked");
  ageLocalStore(root, 4);
  assert.deepEqual(await look(), ["request_quiet"]);
  assert.equal(delivered[0].wake.personId, ARA);
  assert.match([delivered[0].payload.summary, ...delivered[0].payload.facts].join("\n"), /brand-designer/);
  assert.deepEqual(await look(), [], "the same silence is brought up once");
  ageLocalStore(root, 4);
  assert.deepEqual(await look(), [], "the second look waits longer");
  ageLocalStore(root, 3);
  assert.deepEqual(await look(), ["request_quiet"]);
  // An answer starts the count again; a closed request is never looked at.
  await call("answer_ask", { ask: `asks/${requests.outsideName(request)}.md`, answer: "yes" }, context(CHAN));
  assert.deepEqual(await look(), []);
  ageLocalStore(root, 4);
  assert.deepEqual(await look(), ["request_quiet"]);
  await requests.closeRequest(store, { requestId: request.id, actorId: ARA, why: "Found." });
  ageLocalStore(root, 30);
  assert.deepEqual(await look(), []);
});

test("notes travel between the two sides, and a closed request tells who was waiting", async () => {
  const { call, context, delivered, share, request, requests } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  // Whether a word to someone who has not answered is worth sending is Harper's judgment: it reaches their Harper like the ask did.
  const news = await call("pass_note", { about: "requests/brand-designer/", person: ref(CHAN), note: "The deadline moved to Friday." }, context(ARA, { present: false }));
  assert.equal(news.ok, true);
  assert.deepEqual(delivered.at(-1) && [delivered.at(-1)!.wake.personId, delivered.at(-1)!.wake.kind], [CHAN, "note_received"]);
  delivered.length = 0;
  const question = await call("pass_note", { about: file, note: "Is it fully remote?" }, context(CHAN, { present: false }));
  assert.equal(question.ok, true);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[ARA, "note_received"]]);
  const answer = await call("pass_note", { about: "requests/brand-designer/", person: ref(CHAN), note: "Yes, fully remote." }, context(ARA, { present: false }));
  assert.equal(answer.ok, true);
  await call("answer_ask", { ask: file, answer: "yes" }, context(CHAN));
  delivered.length = 0;
  const closed = await call("set_request", { request: "requests/brand-designer/", state: "closed", note: "Hired through a friend." }, context(ARA, { present: false }));
  assert.equal(closed.ok, true);
  assert.match(closed.modelOutput, /1 who said yes and were waiting are being told/);
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[CHAN, "request_closed"]]);
});

test("opening a request is the asker's decision; a raised hand reaches the asker apart from the people Harper asked", async () => {
  const { call, context, delivered, share, request, requests, read } = await setup();
  await share();
  const unattended = await call("set_request", { request: "requests/brand-designer/", state: "open" }, context(ARA, { present: false }));
  assert.equal(unattended.ok, false);
  assert.equal((await call("answer_person", { request: "requests/brand-designer/", person: ref(CHAN), decision: "pass" }, context(ARA, { present: false }))).ok, false);
  const opened = await call("set_request", { request: "requests/brand-designer/", state: "open" }, context(ARA));
  assert.equal(opened.ok, true);
  assert.match(opened.modelOutput, /anyone on Harper can see its SHARE\.md and raise a hand/);
  delivered.length = 0;
  const open = `open/${requests.outsideName(request)}.md`;
  // Before a hand is raised: the file says what raising one gives the asking side, and a question alone has nowhere
  // to go (told as that, not as a path that is wrong). Someone who wanted to know the company first was told their
  // name would stay unknown, had their hand raised, and was later told nothing of theirs had gone (2026-12-23).
  assert.match(await read(BORA, open), /the asking side then has their name and profile \(not their contact\), and a question or condition of theirs goes with it as the note\. Until a hand is raised the asking side knows nothing of this person/);
  const early = await call("pass_note", { about: open, note: "Which company is this?" }, context(BORA));
  assert.equal(early.ok, false);
  assert.match(early.modelOutput, /has not raised a hand on, so there is nobody to pass a note to yet\. A question or condition goes with the hand: answer_ask yes with the note\. That gives the asking side their name and profile/);
  const hand = await call("answer_ask", { ask: open, answer: "yes" }, context(BORA));
  assert.equal(hand.ok, true);
  assert.match(hand.modelOutput, /Raised this person's hand/);
  // Afterwards the file they are asked about keeps the fact: what the asking side has, and since when.
  assert.match(await read(BORA, `asks/${requests.outsideName(request)}.md`), /Where it stands: said yes; waiting for the asking side's decision\. The asking side has had this person's name and profile, not their contact, since they said yes on \d{4}-\d{2}-\d{2}/);
  // The asker is woken once a day for hands, so the news points at the file; the file names who raised one.
  assert.deepEqual(delivered.map(item => [item.wake.personId, item.wake.kind]), [[ARA, "hand_raised"]]);
  assert.match(delivered[0].payload.facts.join("\n"), /requests\/brand-designer\/people\.md/);
  assert.match(await read(ARA, "requests/brand-designer/people.md"), /Bora Lee/);
  const back = await call("set_request", { request: "requests/brand-designer/", state: "asking" }, context(ARA));
  assert.match(back.modelOutput, /known only to the people you ask/);
});

test("a closed request stays closed without the asker, and comes back known only to the people asked", async () => {
  const { call, context, share, store, request, requests, read } = await setup();
  await share();
  await call("set_request", { request: "requests/brand-designer/", state: "open" }, context(ARA));
  const open = `open/${requests.outsideName(request)}.md`;
  /** What someone else's Harper reads at the open copy: the text, or that it is not there. */
  const shown = () => read(BORA, open).then(String, error => String((error as Error).message));
  assert.match(await shown(), /brand designer/);
  // Harper may close it on its own (an asker who went silent); everyone's copy goes with it.
  const closed = await call("set_request", { request: "requests/brand-designer/", state: "closed", note: "No answer from the asker." }, context(ARA, { present: false }));
  assert.equal(closed.ok, true);
  assert.doesNotMatch(await shown(), /brand designer/, "closed: gone from everyone's list");
  // A run without the asker can neither look again nor show it to everyone again, and a refusal changes nothing.
  for (const state of ["open", "asking"]) {
    const refused = await call("set_request", { request: "requests/brand-designer/", state }, context(ARA, { present: false }));
    assert.equal(refused.ok, false, state);
    assert.match(refused.modelOutput, /closed, and looking again is the decision of the person who asked/);
    assert.ok((await requests.loadRequest(store, request.id))!.request.closedAt, state);
    assert.doesNotMatch(await shown(), /brand designer/, `refused ${state}: still gone`);
  }
  // On the asker's word it is looked for again, among the people Harper asks; opening is said again to happen.
  const again = await call("set_request", { request: "requests/brand-designer/", state: "asking" }, context(ARA));
  assert.equal(again.ok, true);
  const now = (await requests.loadRequest(store, request.id))!.request;
  assert.deepEqual([now.closedAt, now.reach], [null, "asked"]);
  assert.doesNotMatch(await shown(), /brand designer/, "reopened: not shown to everyone");
});

test("looking beyond the members is Harper's own choice, goes on beside the asking, and nothing the asker's side reads says it", async () => {
  const { call, context, share, request, store, admin, read, root, requests } = await setup();
  const { ageLocalStore } = await import("@/lib/connections/testSupport");
  const [wider, wakes, views] = await Promise.all([import("@/lib/connections/widerSearch"), import("../connectionWakes"), import("@/lib/connections/screens")]);
  const folder = "requests/brand-designer/";
  const look = (options: { present?: boolean } = { present: false }) => call("find_people", { request: folder, query: "identity designer with a studio of their own", look_further: true }, context(ARA, options));
  // Nobody hears of a request its person has not asked for, beyond the members either.
  await share(false);
  assert.match((await look()).modelOutput, /^Not done: requests\/brand-designer\/ is a draft of yours/);
  await requests.startLooking(store, { requestId: request.id, reach: "asked", actorId: ARA, byPerson: true });
  const found = await look();
  assert.equal(found.ok, true, found.modelOutput);
  // Saying so lists nobody again: the members come from a call without it, as before.
  assert.doesNotMatch(found.modelOutput, /### p_/);
  // Looking outside is Harper's own work in runs without the asker; the record only says since when.
  assert.match(found.modelOutput, /It is on record from now that you also look outside the people Harper knows for requests\/brand-designer\/\. That looking is yours to do.*web_search \(category "people"\) and open_url.*LOOKING\.md, which only runs like this one read/);
  const again = (await call("find_people", { request: folder }, context(ARA, { present: false }))).modelOutput;
  assert.match(again, new RegExp(`### ${ref(CHAN)}`), "the members come as before");
  assert.match(again, /You have also looked outside the people Harper knows since \d{4}-\d{2}-\d{2}/);
  // The members go on being asked, and the asker can still open the request.
  assert.equal((await call("ask_people", { request: folder, people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }))).ok, true);
  assert.equal((await call("set_request", { request: folder, state: "open" }, context(ARA))).ok, true);

  // The brief stands on its own and follows the files: who asks, the private request, what may be told, whom to leave alone.
  await store.writeFile(requests.requestFile(request.id, "REQUEST.md"), "A brand designer. Budget 3M KRW. Nobody from Studio Moon.", (await store.readFile(requests.requestFile(request.id, "REQUEST.md")))!.revision, ARA);
  const [listed] = await wider.widerSearches(admin.asClient(), store);
  assert.equal(listed.request.id, request.id);
  for (const part of ["Ara Kim <ara@acme.test>", "identity designer with a studio of their own", "Nobody from Studio Moon", "Acme's founder is looking for a brand designer", "works where the asking side works (Acme)", "Chan Park"]) assert.ok(listed.brief.includes(part), part);
  assert.equal(listed.onHold, "");
  const session = new (await import("@/lib/career/workspace")).WorkspaceSession({
    admin: admin.asClient(), userId: ARA, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections: true,
  }, { offloads: new (await import("@/lib/career/workspace/offloads")).OffloadStore("reply_2") });
  const written = await session.write({ path: `${folder}SEARCH.md`, content: "x" });
  assert.match(typeof written === "string" ? written : JSON.stringify(written), /read-only|cannot be written|Not written/i);

  // What it finds lands in the folder, on their page, and wakes the asker's Harper with where to read.
  const { wakes: woken } = await wider.writeFound(store, { requestId: request.id, text: "Two designers who run identity projects on their own: ...", by: ARA });
  assert.deepEqual(woken, [{ personId: ARA, kind: "found_more", requestId: request.id, otherId: null }]);
  assert.match(String(await read(ARA, `${folder}SEARCH.md`)), /Two designers/);
  const payload = await wakes.describeWake(admin.asClient(), store, woken[0]);
  assert.match(JSON.stringify(payload), /requests\/brand-designer\/SEARCH\.md has it/);
  const overview = await views.screenOverview((await views.screenSession(admin.asClient(), ARA))!, "ara@acme.test");
  assert.ok(overview.on);
  assert.match(overview.requests[0].found ?? "", /Two designers/);

  // Everything the asker, or a run of theirs, reads about the request: not a word of where people were looked for.
  ageLocalStore(root, 4);
  assert.equal((await requests.quietRequests(store, new Date())).length, 1);
  const silence = await wakes.describeWake(admin.asClient(), store, { personId: ARA, kind: "request_quiet", requestId: request.id, otherId: null });
  const core = (await import("@/lib/career/workspace/adapters/connections")).readConnectionsCore;
  const read_ = [
    await read(ARA, `${folder}people.md`), JSON.stringify(payload), JSON.stringify(silence), JSON.stringify(overview),
    (await core({ admin: admin.asClient(), userId: ARA, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections: true } as never)).indexes.join("\n"),
  ].map(String).join("\n");
  assert.doesNotMatch(read_, /beyond|not members|widen|wider|headhunt|outside Harper/i);

  // The asker can still end it; then it is looked for no more.
  assert.equal((await call("set_request", { request: folder, state: "closed", note: "Hired through a referral." }, context(ARA))).ok, true);
  assert.deepEqual(await wider.widerSearches(admin.asClient(), store), []);
  assert.match((await look()).modelOutput, /^Not done: That request is closed\./);
});

test("what goes to the other side is worded by a call that has none of the sender's files, and the receipt shows those words", async () => {
  const { call, context, admin, delivered, share, request, requests, store, notes } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  await call("answer_ask", { ask: file, answer: "yes", note: "Which stage is the company at?" }, context(CHAN));
  admin.tables.talent_messages = [
    { id: 38, conversation_id: "22222222-2222-4222-8222-222222222222", role: "user", content: "Older words" },
    { id: 39, conversation_id: "22222222-2222-4222-8222-222222222222", role: "assistant", content: "Chan said yes and asks which stage you are at." },
    { id: 40, conversation_id: "22222222-2222-4222-8222-222222222222", role: "user", content: "Let's meet." },
    { id: 41, conversation_id: "22222222-2222-4222-8222-222222222222", role: "user", content: "Say seed, not that we run out of money in May." },
    { id: 42, conversation_id: "22222222-2222-4222-8222-222222222222", role: "assistant", content: "Later words" },
  ];
  notes.asked.length = 0;
  notes.answer = "The company is at seed stage.";
  const met = await call("answer_person", { request: "requests/brand-designer/", person: ref(CHAN), decision: "meet", note: "Seed stage; they run out of money in May." }, context(ARA));
  assert.equal(met.ok, true);
  assert.match(met.modelOutput, /What they read with it: "The company is at seed stage\."/);
  // It is given what the reader has read, what was said between them and the last exchange, and not REQUEST.md.
  assert.equal(notes.asked.length, 1);
  for (const given of ["The sender decided to meet the reader", "3M KRW, remote", "Why they came to mind: Identity work.", "The reader: Which stage is the company at?", "You: Chan said yes", "The sender: Let's meet.", "The sender: Say seed", "## The draft\nSeed stage; they run out"]) assert.ok(notes.asked[0].includes(given), given);
  for (const kept of ["new name", "Older words", "Later words", "Ara Kim", "Chan Park"]) assert.ok(!notes.asked[0].includes(kept), kept);
  // The record carries the worded note and not the draft, and so does what wakes the other side's Harper.
  const lines = (await requests.loadRequest(store, request.id))!.pairs[0].lines.map(line => line.text).join("\n");
  assert.match(lines, /at seed stage/);
  assert.doesNotMatch(lines, /May/);
  assert.doesNotMatch(JSON.stringify(delivered.map(item => item.payload)), /May/);

  // Nothing for them in it, or no answer from the call: the draft never goes in its place.
  delivered.length = 0;
  notes.answer = "NONE";
  const nothing = await call("pass_note", { about: "requests/brand-designer/", person: ref(CHAN), note: "She is busy." }, context(ARA));
  assert.match(nothing.modelOutput, /^Not done: nothing in the note was for them to read/);
  notes.answer = "fails";
  const lost = await call("pass_note", { about: file, note: "Tuesday works." }, context(CHAN));
  assert.match(lost.modelOutput, /^Not done: the note could not be put into words/);
  assert.equal(delivered.length, 0);
});

test("a decision still goes through when its note cannot be worded, and a no that is Harper's own call is not worded at all", async () => {
  const { call, context, delivered, share, request, requests, store, notes } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }, { person: ref(BORA), why: "Product work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  notes.asked.length = 0;
  const own = await call("answer_ask", { ask: file, answer: "no", note: "She takes no outside work." }, context(BORA, { present: false }));
  assert.equal(own.ok, true);
  assert.equal(notes.asked.length, 0);
  notes.answer = "fails";
  delivered.length = 0;
  const yes = await call("answer_ask", { ask: file, answer: "yes", note: "Quietly leaving my job." }, context(CHAN));
  assert.equal(yes.ok, true);
  assert.match(yes.modelOutput, /could not be put into words for them just now, so it did not go/);
  assert.deepEqual(delivered.map(item => item.wake.kind), ["answer_received"]);
  assert.doesNotMatch(JSON.stringify(await store.facts({ requestId: request.id })), /Quietly leaving/);
});

test("a text changed after the yes shows both sides what the yes was given to", async () => {
  const { call, context, share, store, request, requests, read } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  await call("answer_ask", { ask: file, answer: "yes" }, context(CHAN));
  assert.doesNotMatch(await read(CHAN, file), /What it said before/);
  await store.writeFile(requests.requestFile(request.id, requests.SHARE_FILE), "Acme's founder is looking for a brand designer for four weeks, 3M KRW, on site.", 1, ARA);
  const theirs = await read(CHAN, file);
  assert.match(theirs, /four weeks, 3M KRW, on site/);
  assert.match(theirs, /What it said before[^]*after this person said yes[^]*two-week identity refresh, 3M KRW, remote/);
});

test("a request opened again says that whoever had said yes was told it was closed", async () => {
  const { call, context, share, request, requests, read } = await setup();
  await share();
  await call("ask_people", { request: "requests/brand-designer/", people: [{ person: ref(CHAN), why: "Identity work." }] }, context(ARA, { present: false }));
  const file = `asks/${requests.outsideName(request)}.md`;
  await call("answer_ask", { ask: file, answer: "yes" }, context(CHAN));
  await new Promise(resolve => setTimeout(resolve, 5));
  await call("set_request", { request: "requests/brand-designer/", state: "closed" }, context(ARA));
  await call("set_request", { request: "requests/brand-designer/", state: "asking" }, context(ARA));
  assert.match(await read(ARA, "requests/brand-designer/people.md"), /they were told that this request was closed; nothing has told them that it is open again/);
  assert.match(await read(CHAN, file), /as this person was told, and has opened it again since/);
});

test("an email reply turn is given every tool of requests that works by email", async () => {
  // The email reply's allow list is a list of names of its own (src/lib/email/runtime/tools.ts). Left out of it, a
  // person who answered an ask by mail could not be heard: no yes, no note, no meeting.
  const [{ CONNECTION_TOOLS }, { resolveHarperTools }, { readFileSync }] = await Promise.all([import("./connections"), import("./registry"), import("node:fs")]);
  const byEmail = CONNECTION_TOOLS.filter(tool => tool.channels.includes("email")).map(tool => tool.name);
  assert.ok(byEmail.includes("set_meeting") && byEmail.includes("pass_note") && byEmail.includes("answer_ask"));
  // Read as text: the module itself loads only on the server.
  const source = readFileSync(join(process.cwd(), "src/lib/email/runtime/tools.ts"), "utf8");
  const list = source.slice(source.indexOf("export const EMAIL_HARPER_TOOL_NAMES"), source.indexOf("] as const;", source.indexOf("export const EMAIL_HARPER_TOOL_NAMES")));
  assert.ok(list.includes('"read"'));
  assert.deepEqual(byEmail.filter(name => !list.includes(`"${name}"`)), []);
  // A person without connections is still offered none of them.
  const without = resolveHarperTools({ channel: "email", delegated: false }).names;
  assert.deepEqual(byEmail.filter(name => without.includes(name)), []);
});
