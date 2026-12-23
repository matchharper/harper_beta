/**
 * When a wake starts: at once, held until the person's contact hours, or gathered with what came shortly before.
 * The deliveries here keep the holding rules of production (`holds`), with the clock passed in.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import type { ConnectionRunPayload } from "@/lib/connections/types";
import type { Wake } from "@/lib/connections/requests";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const modules = Promise.all([
  import("./connectionWakes"), import("@/lib/connections/store"), import("@/lib/connections/localStore"), import("@/lib/connections/requests"),
]);

const ARA = "aaaaaaaa-0000-4000-a000-000000000001"; // asks
const BORA = "bbbbbbbb-0000-4000-a000-000000000002";
const CHAN = "cccccccc-0000-4000-a000-000000000003";
const DAN = "dddddddd-0000-4000-a000-000000000004";

/** A time in Seoul on 2026-12-22 (or `day`). */
const seoul = (clock: string, day = "2026-12-22") => new Date(`${day}T${clock}:00+09:00`);

async function setup() {
  const [wakes, stores, local, requests] = await modules;
  const store = new local.LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-wakes-")));
  stores.setConnectionStore(store);
  const people = [ARA, BORA, CHAN, DAN];
  for (const person of people) await stores.turnConnectionsOn(store, person);
  const admin = new FakeAdmin({
    talent_users: people.map((user_id, index) => ({ user_id, name: ["Ara Kim", "Bora Lee", "Chan Park", "Dan Choi"][index], email: `${index}@mail.test`, headline: "Designer", location: "Seoul", time_zone: "Asia/Seoul" })),
    talent_setting: people.map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [], talent_educations: [],
  }).asClient();
  const started: Array<{ wake: Wake; payload: ConnectionRunPayload }> = [];
  wakes.setWakeDelivery(async (_admin, wake, payload) => { started.push({ wake, payload }); }, { holds: true });
  const request = await requests.makeRequest(store, { home: { kind: "person", id: ARA }, slug: "brand-designer", actorId: ARA });
  await store.writeFile(requests.requestFile(request.id, requests.REQUEST_FILE), "A brand designer.", null, ARA);
  await store.writeFile(requests.requestFile(request.id, requests.SHARE_FILE), "A founder looks for a brand designer.", null, ARA);
  await requests.startLooking(store, { requestId: request.id, reach: "asked", actorId: ARA, byPerson: true });
  const ask = (...ids: string[]) => requests.askPeople(store, {
    requestId: request.id, actorId: ARA, people: ids.map(personId => ({ personId, why: "Brand work." })), mayReach: async () => null,
  });
  const answer = (personId: string, value: "yes" | "no") => requests.answerAsk(store, { requestId: request.id, personId, answer: value, by: "person", note: "" });
  return { wakes, store, admin, requests, request, started, ask, answer };
}

test("someone else's request waits for the person's contact hours, and is dropped when it was answered meanwhile", async () => {
  const { wakes, admin, started, ask, answer, store } = await setup();
  await wakes.deliverWakes(admin, (await ask(BORA, CHAN)).wakes, seoul("22:30"));
  assert.equal(started.length, 0);
  assert.equal((await store.listFiles("held/")).length, 2);
  // Chan answers on the page before morning: there is nothing left to tell.
  await answer(CHAN, "yes");
  await wakes.tickConnections(admin, { now: seoul("23:30"), force: true });
  assert.equal(started.length, 0);
  await wakes.tickConnections(admin, { now: seoul("08:10", "2026-12-23"), force: true });
  assert.deepEqual(started.map(item => [item.wake.personId, item.wake.kind]), [[BORA, "ask_received"]]);
  assert.equal((await store.listFiles("held/")).length, 0);
});

test("the first answer is told at once, and the ones that follow within hours come together", async () => {
  const { wakes, admin, started, ask, answer, store, requests, request } = await setup();
  await ask(BORA, CHAN, DAN);
  await wakes.deliverWakes(admin, (await answer(BORA, "yes")).wakes, seoul("10:00"));
  assert.deepEqual(started.map(item => item.wake.otherId), [BORA]);
  await wakes.deliverWakes(admin, (await answer(CHAN, "yes")).wakes, seoul("10:03"));
  await wakes.deliverWakes(admin, (await answer(DAN, "yes")).wakes, seoul("11:20"));
  assert.equal(started.length, 1);
  await wakes.tickConnections(admin, { now: seoul("12:00"), force: true });
  assert.equal(started.length, 1);
  await wakes.tickConnections(admin, { now: seoul("13:05"), force: true });
  assert.equal(started.length, 2);
  const news = started[1].payload;
  assert.match(news.summary, /^2 things happened on this person's request/);
  assert.match(news.facts.join("\n"), /Chan Park/);
  assert.match(news.facts.join("\n"), /Dan Choi/);
  assert.doesNotMatch(news.facts.join("\n"), /Bora Lee/);
  assert.equal((await store.listFiles("held/")).length, 0);
  // Read back from the records, the request is what it was: gathering changes when Harper speaks, not what happened.
  assert.equal((await requests.loadRequest(store, request.id))?.pairs.filter(pair => pair.answer === "yes").length, 3);
});

test("a run takes the news gathered by the time it starts, and nobody hears it a second time", async () => {
  const { wakes, admin, started, ask, answer, store } = await setup();
  await ask(BORA, CHAN, DAN);
  await wakes.deliverWakes(admin, (await answer(BORA, "yes")).wakes, seoul("10:00"));
  await wakes.deliverWakes(admin, (await answer(CHAN, "yes")).wakes, seoul("10:00"));
  const join = (runId: string, clock: string) => wakes.joinGathered(admin, { runId, personId: ARA, payload: started[0].payload, now: seoul(clock) });
  const first = await join("run-1", "10:01");
  assert.match(first.facts.join("\n"), /Bora Lee[^]*Chan Park/);
  assert.equal((await store.listFiles("held/")).length, 0);
  // The run starts over: the same news again, not half of it.
  assert.deepEqual(await join("run-1", "10:04"), first);
  await wakes.tickConnections(admin, { now: seoul("13:30"), force: true });
  assert.equal(started.length, 1);
  // What comes after the run started is news of its own, counted from when the run spoke.
  await wakes.deliverWakes(admin, (await answer(DAN, "yes")).wakes, seoul("12:00"));
  assert.equal(started.length, 1);
  await wakes.tickConnections(admin, { now: seoul("13:05"), force: true });
  assert.equal(started.length, 2);
  assert.doesNotMatch(started[1].payload.facts.join("\n"), /Bora Lee|Chan Park/);
});

test("news whose run could not be started waits for the next scan", async () => {
  const { wakes, admin, started, ask, answer, store } = await setup();
  await ask(BORA, CHAN, DAN);
  await wakes.deliverWakes(admin, (await answer(BORA, "yes")).wakes, seoul("10:00"));
  await wakes.deliverWakes(admin, (await answer(CHAN, "yes")).wakes, seoul("10:03"));
  wakes.setWakeDelivery(async () => { throw new Error("the queue is down"); }, { holds: true });
  await wakes.tickConnections(admin, { now: seoul("13:10"), force: true });
  assert.equal((await store.listFiles("held/")).length, 1);
  wakes.setWakeDelivery(async (_admin, wake, payload) => { started.push({ wake, payload }); }, { holds: true });
  await wakes.tickConnections(admin, { now: seoul("16:20"), force: true });
  assert.match(started.at(-1)!.payload.facts.join("\n"), /Chan Park/);
});

test("gathered news waits for contact hours, and leaves out whom the asker already decided on", async () => {
  const { wakes, admin, started, ask, answer, requests, store, request } = await setup();
  await ask(BORA, CHAN, DAN);
  await wakes.deliverWakes(admin, (await answer(BORA, "yes")).wakes, seoul("21:00"));
  assert.equal(started.length, 1); // News of what they asked for goes at any hour, the first time.
  await wakes.deliverWakes(admin, (await answer(CHAN, "yes")).wakes, seoul("21:10"));
  await wakes.deliverWakes(admin, (await answer(DAN, "yes")).wakes, seoul("21:20"));
  await wakes.tickConnections(admin, { now: seoul("00:30", "2026-12-23"), force: true });
  assert.equal(started.length, 1);
  await requests.answerPerson(store, { requestId: request.id, personId: CHAN, decision: "pass", actorId: ARA, byPerson: true, note: "" });
  await wakes.tickConnections(admin, { now: seoul("09:00", "2026-12-23"), force: true });
  assert.equal(started.length, 2);
  assert.match(started[1].payload.facts.join("\n"), /Dan Choi/);
  assert.doesNotMatch(started[1].payload.facts.join("\n"), /Chan Park/);
});

test("each note wakes the other side, the same day too", async () => {
  const { wakes, admin, started, ask, answer, requests, store, request } = await setup();
  await ask(BORA);
  await answer(BORA, "yes");
  for (const [note, clock] of [["Which company is it?", "10:00"], ["And the budget?", "10:20"]] as const) {
    const { wakes: list } = await requests.passNote(store, { requestId: request.id, personId: BORA, from: "person", actorId: BORA, note });
    await wakes.deliverWakes(admin, list, seoul(clock));
  }
  assert.deepEqual(started.map(item => item.wake.kind), ["note_received", "note_received"]);
  assert.match(started[1].payload.facts.join("\n"), /And the budget\?/);
  const { wakeKey } = wakes;
  const note: Wake = { personId: ARA, kind: "note_received", requestId: request.id, otherId: BORA };
  assert.notEqual(wakeKey(note, seoul("10:00")), wakeKey(note, seoul("10:20")));
  // A scan that starts twice in a day does not.
  const quiet: Wake = { personId: ARA, kind: "request_quiet", requestId: request.id, otherId: null };
  assert.equal(wakeKey(quiet, seoul("10:00")), wakeKey(quiet, seoul("10:20")));
});

test("a yes taken back is told with the name, unless the asker never heard of it", async () => {
  const { wakes, admin, started, ask, answer } = await setup();
  await ask(BORA, CHAN, DAN);
  await wakes.deliverWakes(admin, (await answer(BORA, "yes")).wakes, seoul("10:00"));
  await wakes.deliverWakes(admin, (await answer(BORA, "no")).wakes, seoul("10:30"));
  // Chan's yes and its withdrawal both fall inside the hours in which news is gathered.
  await wakes.deliverWakes(admin, (await answer(CHAN, "yes")).wakes, seoul("11:00"));
  await wakes.deliverWakes(admin, (await answer(CHAN, "no")).wakes, seoul("11:10"));
  await wakes.tickConnections(admin, { now: seoul("13:05"), force: true });
  assert.deepEqual(started.map(item => item.wake.kind), ["answer_received", "answer_withdrawn"]);
  assert.match(started[1].payload.facts.join("\n"), /Bora Lee \(p_\w+\) had said yes and now says not now/);
  assert.doesNotMatch(started[1].payload.facts.join("\n"), /Chan/);
});

test("two people connected just before the process stopped have the asked one's Harper woken by the next scan, and once", async () => {
  const { wakes, admin, started, ask, answer, requests, request, store } = await setup();
  const decide = (personId: string) => requests.answerPerson(store, { requestId: request.id, personId, decision: "meet", actorId: ARA, byPerson: true, note: "" });
  await ask(BORA, CHAN);
  await answer(BORA, "yes");
  await answer(CHAN, "yes");
  // Chan: their Harper is woken with it at once, whatever the hour, and the scan has nothing to finish.
  await wakes.deliverWakes(admin, (await decide(CHAN)).wakes, seoul("23:10"));
  assert.deepEqual(started.map(item => [item.wake.personId, item.wake.kind, item.payload.side]), [[CHAN, "connected", "ask"]]);
  assert.match(started[0].payload.facts.join("\n"), /the two are connected[^]*no meeting is set, and nothing has been sent to either of them/);
  // Bora: decided, and nothing after that ran.
  await decide(BORA);
  started.length = 0;
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  assert.equal((await wakes.tickConnections(admin, { now: at(2), force: true })).connected, 0);
  assert.equal((await wakes.tickConnections(admin, { now: at(12), force: true })).connected, 1);
  assert.equal((await wakes.tickConnections(admin, { now: at(40), force: true })).connected, 0);
  assert.deepEqual(started.filter(item => item.wake.kind === "connected").map(item => item.wake.personId), [BORA]);
});

test("both sides of a meeting are woken a day before it and 30 minutes after it ends, once each and whatever the hour", async () => {
  const { wakes, admin, started, ask, answer, requests, request, store } = await setup();
  const meetings = await import("@/lib/connections/meetings");
  meetings.setMeetingWorld({ openRoom: async () => "https://meet.google.com/abc-defg-hij", invite: async () => {} });
  await ask(BORA);
  await answer(BORA, "yes");
  await requests.answerPerson(store, { requestId: request.id, personId: BORA, decision: "meet", actorId: ARA, byPerson: true, note: "" });
  // Set three days ahead, to end at 02:00 in Seoul: outside the hours other news waits for. Three and not two, so that
  // the first look below is more than a day after the two were connected at any hour the test runs: within that day
  // the news of the connection itself is still brought (from 00:30 to 09:00 in Seoul, two days ahead fell inside it).
  const start = new Date(Date.now() + 3 * 86_400_000);
  start.setUTCHours(16, 30, 0, 0);
  const set = await meetings.setMeeting(store, { requestId: request.id, personId: BORA, actorId: ARA, from: "requester", start, minutes: 30 });
  assert.deepEqual(set.wakes.map(wake => [wake.personId, wake.kind]), [[BORA, "meeting_set"]]);
  const end = start.getTime() + 30 * 60_000;
  const tick = async (at: number) => {
    started.length = 0;
    const result = await wakes.tickConnections(admin, { now: new Date(at) });
    return [result.meetings, ...started.map(item => `${item.wake.personId === ARA ? "Ara" : "Bora"}:${item.wake.kind}:${item.payload.side}`).sort()];
  };
  assert.deepEqual(await tick(start.getTime() - 25 * 3_600_000), [0]);
  assert.deepEqual(await tick(start.getTime() - 23 * 3_600_000), [2, "Ara:before_meeting:request", "Bora:before_meeting:ask"]);
  const before = started.find(item => item.wake.personId === BORA)!.payload;
  assert.match(before.summary, /meeting with Ara Kim starts in about 23 hours/);
  assert.match(before.facts.join("\n"), /https:\/\/meet\.google\.com\/abc-defg-hij[^]*You are woken again 30 minutes after it ends/);
  assert.deepEqual(await tick(start.getTime() - 22 * 3_600_000), [0], "once");
  // Not when it ends, not 29 minutes after: 30 minutes after, on the next call of the scan.
  assert.deepEqual(await tick(end + 29 * 60_000), [0]);
  assert.deepEqual(await tick(end + 30 * 60_000), [2, "Ara:after_meeting:request", "Bora:after_meeting:ask"]);
  const after = started.find(item => item.wake.personId === ARA)!.payload;
  assert.match(after.summary, /meeting with Bora Lee \(p_\w+\) was to end 30 minutes ago/);
  assert.match(after.facts.join("\n"), /Nobody from Harper was in it, so whether it took place and how it went is not on record/);
  assert.deepEqual(await tick(end + 45 * 60_000), [0], "once");
  // The meeting is what last happened on the request: its silence is counted from the meeting's end, not from the day it was set.
  const quiet = async (at: number) => (await requests.quietRequests(store, new Date(at))).map(item => item.days);
  assert.deepEqual(await quiet(end + 2 * 86_400_000), []);
  assert.deepEqual(await quiet(end + 3 * 86_400_000 + 3_600_000), [3]);
  // A meeting that stands is looked after by these two wakes, not by the one for connections nothing came of.
  started.length = 0;
  await wakes.tickConnections(admin, { now: new Date(end + 5 * 86_400_000), force: true });
  assert.deepEqual(started.map(item => item.wake.kind), []);
  meetings.setMeetingWorld(null);
});

test("a meeting moved after the day-before wake wakes both again for its new time, and one called off wakes nobody", async () => {
  const { wakes, admin, started, ask, answer, requests, request, store } = await setup();
  const meetings = await import("@/lib/connections/meetings");
  meetings.setMeetingWorld({ openRoom: async () => "https://meet.google.com/abc-defg-hij", invite: async () => {} });
  await ask(BORA);
  await answer(BORA, "yes");
  await requests.answerPerson(store, { requestId: request.id, personId: BORA, decision: "meet", actorId: ARA, byPerson: true, note: "" });
  const side = { requestId: request.id, personId: BORA, actorId: ARA, from: "requester" as const };
  const first = new Date(Date.now() + 2 * 86_400_000);
  await meetings.setMeeting(store, { ...side, start: first, minutes: 30 });
  assert.equal((await wakes.tickConnections(admin, { now: new Date(first.getTime() - 3_600_000) })).meetings, 2);
  const second = new Date(first.getTime() + 2 * 86_400_000);
  await meetings.setMeeting(store, { ...side, start: second, minutes: 30, now: new Date(first.getTime() - 1_800_000) });
  assert.equal((await wakes.tickConnections(admin, { now: new Date(first.getTime() + 3_600_000) })).meetings, 0, "the first time no longer stands");
  assert.equal((await wakes.tickConnections(admin, { now: new Date(second.getTime() - 3_600_000) })).meetings, 2);
  await meetings.cancelMeeting(store, side);
  started.length = 0;
  assert.equal((await wakes.tickConnections(admin, { now: new Date(second.getTime() + 3_600_000) })).meetings, 0);
  meetings.setMeetingWorld(null);
});

test("someone who is not a member is woken as a turn on their mail thread, with what a member's run is given", async () => {
  const { wakes, admin, store, request } = await setup();
  const guests = await import("@/lib/connections/guests");
  const guest = await guests.guestFor(store, { email: "hana@studio.test", name: "Hana Jung", addedBy: ARA, timeZone: "Asia/Seoul", locale: "ko" });
  const requests = (await modules)[3];
  const asked = await requests.askPeople(store, { requestId: request.id, actorId: ARA, people: [{ personId: guest.id, why: "Ara named her." }], mayReach: async () => null });
  const wake = asked.wakes.find(item => item.personId === guest.id)!;
  const payload = (await wakes.describeWake(admin, store, wake))!;
  assert.equal(payload.side, "ask");
  const job = wakes.guestWakeJob(wake, payload, seoul("10:00"));
  assert.deepEqual([job.userId, job.conversationId], [guest.id, guest.id]);
  assert.match(job.replyId, /^guest:/);
  assert.match(job.guestTurn!.notice!, /They have not been told about this\.$/);
  assert.match(job.guestTurn!.notice!, new RegExp(`asks/${requests.outsideName(request)}\\.md`));
  // The job is what the reply worker takes (agentReplyWorker.ts jobSchema): ids in the shape of a member's.
  assert.match(guest.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test("someone who may fit now is news for the day, not the night", async () => {
  const { wakes, admin, started, request } = await setup();
  await wakes.deliverWakes(admin, [{ personId: ARA, kind: "person_available", requestId: request.id, otherId: null }], seoul("02:00"));
  assert.equal(started.length, 0);
  await wakes.tickConnections(admin, { now: seoul("08:10"), force: true });
  assert.deepEqual(started.map(item => item.wake.kind), ["person_available"]);
});

test("whoever paused Harper's periodic contact is recognised by the same schedule key the schedules use", async () => {
  // Written twice so the connections code does not load the schedules; a drift would let requests reach people who stopped contact.
  const [{ DEFAULT_RUN_KEY }, { PERIODIC_RUN_KEY }] = await Promise.all([import("@/lib/connections/people"), import("@/lib/career/schedules/server")]);
  assert.equal(DEFAULT_RUN_KEY, PERIODIC_RUN_KEY);
});

test("a yes nobody decides on is looked after once, and so are two connected people with no meeting, on both sides", async () => {
  const { wakes, admin, started, ask, answer, requests, store, request } = await setup();
  await ask(BORA, CHAN);
  await answer(BORA, "yes");
  await answer(CHAN, "yes");
  await requests.answerPerson(store, { requestId: request.id, personId: CHAN, decision: "meet", actorId: ARA, byPerson: true, note: "" });
  const now = Date.now();
  // Noon counted from the last noon in Seoul, so that `days` later is never more than that many days after the answers
  // above, whatever the hour the test runs at (counted from today's date, a morning run was half a day ahead).
  const noon = (days: number, minutes = 0) => new Date(seoul("12:00", new Date(now - 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)).getTime() + minutes * 60_000);
  const news = async (days: number, minutes = 0) => {
    started.length = 0;
    await wakes.tickConnections(admin, { now: noon(days, minutes), force: true });
    return started.filter(item => ["after_connection", "still_waiting"].includes(item.wake.kind)).map(item => [item.wake.personId, item.wake.kind, item.payload.side]).sort();
  };
  assert.deepEqual(await news(1), []);
  // The asker has someone, so the other one who said yes is the one forgotten: they hear sooner than a yes nobody chose from.
  // The pass that brings the asker back to the request does not also tell the one who waits: the asker's run may
  // decide on them or close the request. The next pass does, when they still wait.
  assert.deepEqual(await news(3), []);
  assert.ok(started.some(item => item.wake.kind === "request_quiet" && item.wake.personId === ARA));
  assert.deepEqual(await news(3, 30), [[BORA, "still_waiting", "ask"]]);
  const waiting = started.find(item => item.wake.personId === BORA)!.payload.facts.join("\n");
  assert.match(waiting, /has not decided about them\. On \d{4}-\d{2}-\d{2} it decided to meet another person who had said yes/);
  assert.doesNotMatch(waiting, /Ara|Acme|Chan/, "who asks, and whom they chose, stays unsaid");
  assert.deepEqual(await news(4), [[ARA, "after_connection", "request"], [CHAN, "after_connection", "ask"]]);
  const [mine] = started.filter(item => item.wake.personId === CHAN);
  assert.match(mine.payload.facts.join("\n"), /this person and Ara Kim were connected on \d{4}-\d{2}-\d{2}\. No meeting is set, and nothing was passed between the two sides since\. Each has the other's address/);
  assert.deepEqual(await news(6), [], "the one passed over is not woken again for waiting");
  assert.deepEqual(await news(8), [], "once each");
  // Looking after them is nothing happening on the request: its silence is still counted from the decision.
  const { request: after } = (await requests.loadRequest(store, request.id))!;
  assert.ok(after.movedAt < (await store.facts({ requestId: request.id, kinds: ["looked_after"] }))[0].at);
});

/** Runs `work` with the clock moved: `at(day)` sets it to noon in Seoul that many days on, for the store's stamps and the scan alike. */
async function withMovedClock(work: (at: (day: number) => void) => Promise<void>) {
  const Real = Date;
  const start = seoul("12:00", new Real(Real.now() + 9 * 3_600_000).toISOString().slice(0, 10)).getTime();
  let shift = 0;
  class Moved extends Real {
    constructor(...args: unknown[]) {
      if (args.length) super(...(args as [number]));
      else super(Real.now() + shift);
    }
    static now() { return Real.now() + shift; }
  }
  globalThis.Date = Moved as unknown as DateConstructor;
  try {
    // A minute more each day, so that a day later is never a few milliseconds short of a day.
    await work(day => { shift = start + day * (86_400_000 + 60_000) - Real.now(); });
  } finally {
    globalThis.Date = Real;
  }
}

test("a yes nobody chose from is told where it stands on the fifth day, and the asker is brought back to it on the second, fifth and eighth", async () => {
  await withMovedClock(async at => {
    at(0);
    const { wakes, admin, started, ask, answer } = await setup();
    await ask(BORA);
    await answer(BORA, "yes");
    const woken: Array<[number, string, string]> = [];
    for (let day = 1; day <= 9; day += 1) {
      at(day);
      started.length = 0;
      await wakes.tickConnections(admin, { now: new Date(), force: true });
      // The one who waits is told in the pass after the one that woke the asker (half an hour on), not in the same one.
      assert.ok(!(started.some(item => item.wake.kind === "request_quiet") && started.some(item => item.wake.kind === "still_waiting")));
      at(day + 0.02);
      await wakes.tickConnections(admin, { now: new Date(), force: true });
      for (const item of started) if (["request_quiet", "still_waiting"].includes(item.wake.kind)) woken.push([day, item.wake.personId, item.wake.kind]);
      const quiet = started.find(item => item.wake.kind === "request_quiet");
      if (quiet) {
        assert.match(quiet.payload.summary, /waits for a decision that has not come/);
        assert.match(quiet.payload.facts.join("\n"), new RegExp(`p_bbbbbbbb said yes on \\d{4}-\\d{2}-\\d{2} and has waited ${day} days for this person's decision`));
        assert.match(quiet.payload.facts.join("\n"), /LOOKING\.md does not exist yet/);
      }
      const waits = started.find(item => item.wake.kind === "still_waiting");
      if (waits) assert.match(waits.payload.facts.join("\n"), /Why it has not decided is not on record\. Its Harper was brought back to the request/);
    }
    assert.deepEqual(woken.filter(item => item[2] === "request_quiet").map(item => item[0]), [2, 5, 8]);
    assert.deepEqual(woken.filter(item => item[2] === "still_waiting").map(item => [item[0], item[1]]), [[5, BORA]]);
  });
});

test("a request nobody answers comes back on days 3, 7 and 14, and asking more people does not start the count over", async () => {
  await withMovedClock(async at => {
    at(0);
    const { wakes, admin, started, ask, requests, store, request } = await setup();
    await ask(BORA);
    const looks: number[] = [];
    for (let day = 1; day <= 15; day += 1) {
      at(day);
      started.length = 0;
      await wakes.tickConnections(admin, { now: new Date(), force: true });
      const quiet = started.find(item => item.wake.kind === "request_quiet");
      if (!quiet) continue;
      looks.push(day);
      const facts = quiet.payload.facts.join("\n");
      assert.match(facts, new RegExp(`looking for people began on \\d{4}-\\d{2}-\\d{2}, ${day} days ago`));
      assert.match(facts, /Nobody has said yes so far\./);
      // On the first look Harper asks someone else, as it should: the silence is still the same one.
      if (looks.length === 1) {
        await ask(CHAN);
        assert.equal((await requests.loadRequest(store, request.id))!.request.quietLooks, 1);
      }
      if (looks.length === 2) assert.match(facts, /This is the second time silence wakes you for this request, and neither/);
    }
    assert.deepEqual(looks, [3, 7, 14]);
  });
});

test("nobody is woken for a connection nothing came of once the asker closed the request, except the one who was asked", async () => {
  const { wakes, admin, started, ask, answer, requests, store, request } = await setup();
  await ask(BORA);
  await answer(BORA, "yes");
  await requests.answerPerson(store, { requestId: request.id, personId: BORA, decision: "meet", actorId: ARA, byPerson: true, note: "" });
  await requests.closeRequest(store, { requestId: request.id, actorId: ARA, why: "Found." });
  const day = new Date(Date.now() + 9 * 3_600_000 + 4 * 86_400_000).toISOString().slice(0, 10);
  await wakes.tickConnections(admin, { now: seoul("12:00", day), force: true });
  assert.deepEqual(started.map(item => [item.wake.personId, item.wake.kind]), [[BORA, "after_connection"]]);
});

test("the run that read a request for its person puts it on their page, and a run of anything else does not", async () => {
  const { wakes, admin, ask, requests, store, request } = await setup();
  await ask(BORA);
  const weighed = async () => (await requests.loadRequest(store, request.id))!.pairs[0].weighedAt;
  await wakes.finishAskRun(admin, { talent_id: BORA, trigger_payload: { connection: { kind: "note_received", requestId: request.id } } });
  assert.equal(await weighed(), null);
  await wakes.finishAskRun(admin, { talent_id: BORA, trigger_payload: { connection: { kind: "ask_received", requestId: request.id } } });
  assert.ok(await weighed());
});

test("someone who left requests unanswered is still asked, and their own Harper reads how the last ones went", async () => {
  const { wakes, admin, started, ask, store, requests } = await setup();
  for (const slug of ["logo-review", "naming-help"]) {
    const earlier = await requests.makeRequest(store, { home: { kind: "person", id: ARA }, slug, actorId: ARA });
    await store.writeFile(requests.requestFile(earlier.id, requests.SHARE_FILE), "A founder looks for a second opinion.", null, ARA);
    await requests.startLooking(store, { requestId: earlier.id, reach: "asked", actorId: ARA, byPerson: true });
    await requests.askPeople(store, { requestId: earlier.id, actorId: ARA, people: [{ personId: BORA, why: "Brand work." }], mayReach: async () => null });
    await requests.markWeighed(store, { requestId: earlier.id, personId: BORA });
  }
  await wakes.deliverWakes(admin, (await ask(BORA)).wakes, seoul("10:00"));
  const [woken] = started;
  assert.deepEqual([woken.wake.personId, woken.wake.kind], [BORA, "ask_received"]);
  assert.match(woken.payload.facts.join(" "), /The last 2 requests that were put in front of them before this one, from \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d, have no answer from them\./);
});
