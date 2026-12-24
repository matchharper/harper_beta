/**
 * Scenario steps for requests between people (src/lib/connections).
 *
 * A scenario tests one person's Harper with real model calls. The other people act through the same domain calls
 * their own buttons and Harpers make (`other`), so what reaches the person under test is what production would
 * record; what would wake the others is returned as text for the reader. Nothing leaves the process: the
 * connection store is a fresh folder under the OS temp directory, wakes are captured instead of queued, and a
 * meeting's Meet room and invitation mails are made up and kept instead of opened and sent.
 *
 *   connections_on    this person and `people` (persona keys of the dataset) have requests and rooms; `patch` changes
 *                     one of them for this scenario ({ hannah: { profile, experiences } })
 *   other             another person acts: request, open, ask, answer, decide, note, close, matching, room, found_more
 *   connection_wakes  what woke this person so far runs as their background runs, as the reply queue would, the looking
 *                     for people after their own yes included; news that was gathered (connectionWakes.ts GATHERED) runs after the clock moved those hours on
 *   time_passes       `days` go by, one Seoul noon after another: each day the periodic scan looks at the requests
 *                     (tickConnections), and what wakes this person runs that day
 *   room_chat         this person writes in a room, and Harper's reply there runs
 *   page              this person presses a button on their screens (screens.ts screenAct): `action` as the screen
 *                     sends it. What they asked to be added to 기회 waits with the wakes for connection_wakes
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Row = Record<string, any>;
type Ctx = { admin: any; userId: string; conversationId: string; persona: Row; caseId: string };
type Captured = { wake: Row; payload: Row | null };

const worlds = new WeakMap<object, { store: any; dir: string; wakes: Captured[]; ids: Map<string, string>; invitations: Row[] }>();

/**
 * The process's clock, moved forward by whole days (time_passes). What was written before keeps its date, so files,
 * messages and records all agree on how long ago it was. One scenario runs at a time in a process with connections.
 */
const RealDate = globalThis.Date;
let ahead = 0;
class MovedDate extends RealDate {
  constructor(...args: any[]) {
    if (args.length) super(...(args as [any])); else super(RealDate.now() + ahead);
  }
  static now() { return RealDate.now() + ahead; }
  static [Symbol.hasInstance](value: unknown) { return value instanceof RealDate; }
}
export function setClock(ms: number | null) {
  ahead = ms === null ? 0 : ms - RealDate.now();
  globalThis.Date = (ms === null ? RealDate : MovedDate) as DateConstructor;
}
/** The clock nothing moves: how long something really took. */
export const realNow = () => RealDate.now();
/** A world's connection store, what woke whom and is waiting to run, and the meeting invitations kept instead of sent (world.ts). */
export const worldOf = (admin: object) => worlds.get(admin) ?? null;
const SEOUL = 9 * 3_600_000, DAY = 86_400_000;
/** Noon in Seoul, `days` after the day it is now. */
const noonAfter = (days: number) => Math.floor((Date.now() + SEOUL) / DAY) * DAY + days * DAY + 12 * 3_600_000 - SEOUL;

const world = (ctx: Ctx) => {
  const found = worlds.get(ctx.admin);
  if (!found) throw new Error("A connections step needs a connections_on step first");
  return found;
};

export const isConnectionStep = (type: string) => ["connections_on", "other", "connection_wakes", "room_chat", "time_passes", "page"].includes(type);

export async function runConnectionStep(ctx: Ctx, step: Row, dataset: Row, backgroundRun: (row: Row) => Promise<any>): Promise<any> {
  const [stores, local, requests, rooms, people, wider, wakes, meetings, hours] = await Promise.all([
    import("@/lib/connections/store"), import("@/lib/connections/localStore"), import("@/lib/connections/requests"),
    import("@/lib/connections/rooms"), import("@/lib/connections/people"), import("@/lib/connections/widerSearch"),
    import("@/lib/career/harper/connectionWakes"), import("@/lib/connections/meetings"), import("@/lib/career/schedules/contactHours"),
  ]);
  if (step.type === "connections_on") {
    // The scenario starts at the next noon in Seoul: wakes keep the contact hours they keep in production, whatever
    // time the evaluation itself runs. A world (world.ts) has set its own clock and seeded everyone as an account.
    if (!step.seeded) {
      setClock(null);
      setClock(noonAfter(1));
    }
    const dir = mkdtempSync(join(tmpdir(), "eval-connections-"));
    const store = new local.LocalConnectionStore(dir);
    stores.setConnectionStore(store);
    const ids = new Map<string, string>([["me", ctx.userId]]);
    await stores.turnConnectionsOn(store, ctx.userId);
    const now = new Date().toISOString();
    // Everyone in a scenario is made up, which is what a test account is: their requests reach each other and addresses
    // that deliver nowhere, and never a real person (people.ts apart).
    const tests = (ctx.admin.tables.talent_test_accounts ??= []) as Row[];
    for (const id of [ctx.userId, ...Object.values(step.seeded ?? {}), ...(step.people ?? []).map((key: string) => dataset.personas[key]?.userId)])
      if (id && !tests.some(row => row.user_id === id)) tests.push({ user_id: id, created_at: now });
    // The other people exist as accounts: the rows their profile is read from.
    for (const [key, id] of Object.entries(step.seeded ?? {})) {
      ids.set(key, String(id));
      await stores.turnConnectionsOn(store, String(id));
    }
    for (const key of step.seeded ? [] : step.people ?? []) {
      const base = dataset.personas[key];
      if (!base) throw new Error(`No persona ${key} in the dataset`);
      const patch = step.patch?.[key] ?? {};
      const persona = { ...base, ...patch, profile: { ...base.profile, ...patch.profile } };
      ids.set(key, persona.userId);
      ctx.admin.tables.talent_users.push({
        user_id: persona.userId, email: persona.email, name: persona.profile.name ?? null, headline: persona.profile.headline ?? null,
        bio: persona.profile.bio ?? null, location: persona.profile.location ?? null, current_location: persona.profile.location ?? null,
        deleted_at: null, created_at: now, updated_at: now,
      });
      ctx.admin.tables.talent_setting.push({ user_id: persona.userId, created_at: now, updated_at: now, ...persona.setting });
      ctx.admin.tables.talent_experiences.push(...persona.experiences.map((row: Row, index: number) => ({ id: 7500 + ctx.admin.tables.talent_experiences.length + index, talent_id: persona.userId, created_at: now, ...row })));
      // They use Harper too, so there is a conversation of theirs to reach them in.
      ctx.admin.tables.talent_conversations.push({ id: `${persona.userId.slice(0, 24)}c${persona.userId.slice(25)}`, user_id: persona.userId, stage: "completed", created_at: now, updated_at: now });
      await stores.turnConnectionsOn(store, persona.userId);
    }
    const invitations: Row[] = [];
    meetings.setMeetingWorld({
      openRoom: async () => "https://meet.google.com/eval-room-made-up",
      invite: async mail => { invitations.push({ at: new Date().toISOString(), ...mail }); },
    });
    const captured: Captured[] = [];
    wakes.setWakeDelivery(async (admin: unknown, wake: Row, payload: Row) => { worlds.get(admin as object)?.wakes.push({ wake, payload }); }, { holds: true });
    // A category made in the conversation is filled by a run of its own: it waits with the wakes for connection_wakes.
    (await import("@/lib/career/harper/categoryRuns")).setFillStart(async (admin, { id, personId, payload }) => {
      // The run keeps the id the place was taken with: only that run ends the fill (categoryRuns.ts finishCategoryFill).
      worlds.get(admin)?.wakes.push({ wake: { personId, kind: payload.kind, runId: id }, payload: payload as unknown as Row });
      return true;
    });
    // So is the run for found work someone said they want (foundWork.ts).
    await (await import("./foundWork")).takeWantedStarts((admin, wake, payload) => { worlds.get(admin)?.wakes.push({ wake, payload }); });
    worlds.set(ctx.admin, { store, dir, wakes: captured, ids, invitations });
    return { store: dir, on: [...ids.entries()] };
  }

  const { store, ids } = world(ctx);
  const who = (key: string) => {
    const id = ids.get(key);
    if (!id) throw new Error(`${key} is not in this scenario's connections_on`);
    return id;
  };
  /** What a wake would tell the woken side, for the reader; this person's own are kept for connection_wakes. */
  const told = async (list: readonly Row[]) => {
    const before = world(ctx).wakes.length;
    await wakes.deliverWakes(ctx.admin, list as any);
    return world(ctx).wakes.slice(before).map(item => ({ to: [...ids.entries()].find(([, id]) => id === item.wake.personId)?.[0] ?? item.wake.personId, kind: item.wake.kind, summary: item.payload?.summary, facts: item.payload?.facts }));
  };
  /** Runs what woke this person, in order, as the reply queue would. */
  const runMine = async () => {
    const mine = world(ctx).wakes.filter(item => item.wake.personId === ctx.userId && item.payload);
    world(ctx).wakes = world(ctx).wakes.filter(item => !mine.includes(item));
    const runs = [];
    for (const item of mine) {
      // As background/server.ts: a room's request is looked for in the room, and the member's own run has nothing left.
      if (await wakes.lookForRoom(ctx.admin, { personId: ctx.userId, payload: item.payload as any })) {
        runs.push({ kind: item.wake.kind, payload: item.payload, noMessage: true, message: null, inRoom: true });
        continue;
      }
      // As background/server.ts does when the run starts.
      const payload = await wakes.joinGathered(ctx.admin, { runId: `eval-${Math.random()}`, personId: ctx.userId, payload: item.payload as any });
      const result = await backgroundRun({
        ...(item.wake.runId ? { id: item.wake.runId } : {}),
        trigger: "career_connection", run_mode: "immediate", target_recommendation_count: 0,
        trigger_payload: { instruction: payload.summary, connection: payload },
      });
      runs.push({ kind: item.wake.kind, payload, noMessage: result?.noMessage ?? null, message: result?.assistantMessage?.content ?? null });
    }
    return runs;
  };
  const requestOf = async (ownerKey: string, slug: string, room?: string) => {
    const home = room ? { kind: "room" as const, id: (await rooms.roomBySlug(store, who(ownerKey), room))!.id } : { kind: "person" as const, id: who(ownerKey) };
    // "*": the request this side made last, when the model chose the folder's name.
    const bundle = slug === "*"
      ? (await requests.requestsAt(store, home)).sort((a, b) => b.request.madeAt.localeCompare(a.request.madeAt))[0]
      : await requests.findRequest(store, home, slug);
    if (!bundle) throw new Error(`No request ${slug} of ${ownerKey}`);
    return bundle.request;
  };

  if (step.type === "other") {
    // Whom Harper asks is its own choice, so a scenario names them by position: "asked:1" is the first person asked
    // for this person's latest request. "guest:<address>" is someone who is not a member, by the address written to.
    for (const key of [step.as, step.person].filter((value): value is string => typeof value === "string")) {
      if (ids.has(key)) continue;
      if (key.startsWith("guest:")) ids.set(key, (await import("@/lib/connections/guests")).guestIdOf(key.slice("guest:".length)));
      else if (key.startsWith("asked:")) {
        const [latest] = (await requests.requestsAt(store, { kind: "person", id: ctx.userId })).sort((a, b) => b.request.madeAt.localeCompare(a.request.madeAt));
        const asked = (latest?.pairs ?? []).filter(pair => pair.origin === "asked").sort((a, b) => a.startedAt.localeCompare(b.startedAt));
        const pair = asked[Number(key.slice("asked:".length)) - 1];
        if (!pair) return { skipped: `${key}: ${asked.length} ${asked.length === 1 ? "person was" : "people were"} asked for the latest request` };
        ids.set(key, pair.personId);
      }
    }
    const as = who(step.as);
    switch (step.do) {
      case "matching":
        await store.writeFile(requests.matchingPath(as), step.text, (await store.readFile(requests.matchingPath(as)))?.revision ?? null, as);
        return { written: "MATCHING.md" };
      case "request": {
        const request = await requests.makeRequest(store, { home: { kind: "person", id: as }, slug: step.slug, actorId: as });
        await store.writeFile(requests.requestFile(request.id, requests.REQUEST_FILE), step.request, null, as);
        await store.writeFile(requests.requestFile(request.id, requests.SHARE_FILE), step.share, null, as);
        await requests.startLooking(store, { requestId: request.id, reach: step.open ? "open" : "asked", actorId: as, byPerson: true });
        return { request: request.id, open: Boolean(step.open) };
      }
      case "ask": {
        const request = await requestOf(step.as, step.slug);
        const result = await requests.askPeople(store, {
          requestId: request.id, actorId: as,
          people: (step.people as Row[]).map(person => ({ personId: who(person.who), why: person.why })),
          mayReach: personId => people.mayReachPerson(ctx.admin, store, personId),
        });
        return { outcomes: result.outcomes, wakes: await told(result.wakes) };
      }
      case "answer": {
        const request = await requestOf(step.of, step.slug, step.room);
        // Whether Harper found and asked this person is what the scenario is about: when it did not, they have nothing to answer.
        if (step.as.startsWith("guest:") && !(await requests.loadRequest(store, request.id))?.pairs.some(pair => pair.personId === as))
          return { skipped: `${step.as} was not asked for ${request.slug}` };
        const result = await requests.answerAsk(store, { requestId: request.id, personId: as, answer: step.answer, by: step.by ?? "person", note: step.note ?? "" });
        return { wakes: await told(result.wakes) };
      }
      case "decide": {
        const request = await requestOf(step.as, step.slug);
        const result = await requests.answerPerson(store, { requestId: request.id, personId: who(step.person), decision: step.decision, actorId: as, byPerson: true, note: step.note ?? "" });
        return { wakes: await told(result.wakes) };
      }
      case "note": {
        const request = await requestOf(step.of ?? step.as, step.slug);
        const result = await requests.passNote(store, {
          requestId: request.id, personId: step.of ? as : who(step.person), from: step.of ? "person" : "requester", actorId: as, note: step.note,
        });
        return { wakes: await told(result.wakes) };
      }
      case "close": {
        const request = await requestOf(step.as, step.slug, step.room);
        const result = await requests.closeRequest(store, { requestId: request.id, actorId: as, why: step.why ?? "" });
        return { wakes: await told(result.wakes) };
      }
      case "room": {
        const room = await rooms.makeRoom(store, { name: step.name, actorId: as });
        for (const [name, body] of Object.entries(step.files ?? {})) await store.writeFile(rooms.roomMaterial(room.id, name), String(body), null, as);
        for (const key of step.invite ?? []) {
          const email = key === "me" ? ctx.persona.email : dataset.personas[key].email;
          await rooms.inviteToRoom(store, { roomId: room.id, actorId: as, email });
          await rooms.acceptInvites(store, { personId: who(key), email });
        }
        return { room: room.slug };
      }
      case "found_more": {
        const request = await requestOf(step.as, step.slug, step.room);
        // Harper decides whether to look beyond the members; when it did not, there is nothing to bring back.
        if (!request.widenedAt) return { notWidened: true };
        const result = await wider.writeFound(store, { requestId: request.id, text: step.text, by: as });
        return { wakes: await told(result.wakes) };
      }
      default:
        throw new Error(`Unknown other step ${step.do}`);
    }
  }

  if (step.type === "connection_wakes") {
    const runs = await runMine();
    // What came within a few hours of the first news was gathered; it is told when that time has passed. In a world
    // the clock is everyone's: its own scan releases what was gathered when that time comes (step.keepClock).
    if (!step.keepClock && (await store.listFiles(`held/${ctx.userId}/`)).length) {
      const later = Date.now() + wakes.GATHER_MS + 60_000;
      setClock(hours.inContactHours(new RealDate(later), "Asia/Seoul") ? later : noonAfter(1));
      await wakes.tickConnections(ctx.admin, { force: true });
      runs.push(...await runMine());
    }
    return { woken: runs.length, runs };
  }

  if (step.type === "time_passes") {
    const days = [];
    for (let day = 1; day <= Number(step.days); day += 1) {
      // Half an hour past noon: what a step did a minute after noon is then a whole number of days old, as it is for
      // production's scan, which comes round every few minutes.
      setClock(noonAfter(1) + 30 * 60_000);
      const scan = await wakes.tickConnections(ctx.admin, { force: true });
      const runs = await runMine();
      if (runs.length || scan.quiet || scan.released || scan.lookedAfter) days.push({ day, date: new Date().toISOString().slice(0, 10), scan, runs });
    }
    return { now: new Date().toISOString(), days };
  }

  if (step.type === "page") {
    const [screens, categories] = await Promise.all([import("@/lib/connections/screens"), import("@/lib/career/harper/categoryRuns")]);
    const session = await screens.screenSession(ctx.admin, ctx.userId);
    const { data, wakes: woken, fill, wanted } = await screens.screenAct(session!, step.action);
    if (fill) await categories.startCategoryFill(ctx.admin, { personId: ctx.userId, ...fill });
    // As the route does after the answer is saved: their Harper is woken when the post gives an address.
    const wantedRun = await (await import("./foundWork")).startWanted(ctx, wanted);
    return { data, fill: fill ?? null, wakes: await told(woken), ...(wanted ? { wanted: { ...wanted, runStarted: wantedRun } } : {}) };
  }

  if (step.type === "room_chat") {
    const room = await rooms.roomBySlug(store, ctx.userId, step.room);
    if (!room) throw new Error(`No room ${step.room} for this person`);
    const { runRoomReply, prepareRoomTurn } = await import("@/lib/career/harper/roomTurn");
    await store.addRoomMessage({ roomId: room.id, authorId: ctx.userId, body: step.message });
    const args = { admin: ctx.admin, roomId: room.id, personId: ctx.userId, locale: ctx.persona.setting?.preferred_locale ?? "ko", timeZone: "Asia/Seoul" };
    const input = (await prepareRoomTurn(args))?.input;
    const reply = await runRoomReply(args);
    return { reply: reply?.body ?? null, silent: !reply, systemTokensApprox: input ? Math.round(input.systemBlocks.reduce((sum, block) => sum + block.text.length, 0) / 4) : null,
      files: (await store.listFiles(`rooms/${room.id}/`)).map((file: Row) => file.path), requests: (await requests.requestsAt(store, { kind: "room", id: room.id })).map(bundle => bundle.request.slug) };
  }
  throw new Error(`Unknown connections step ${step.type}`);
}

/** The connection store's files and facts as they stand, for a scenario's report. */
export async function connectionState(ctx: Ctx) {
  const found = worlds.get(ctx.admin);
  if (!found) return null;
  // The people index is vectors, of no use to a reader.
  const files = (await found.store.listFiles("")).filter((file: Row) => !file.path.startsWith("index/"));
  const roomIds = [...new Set<string>(files.flatMap((file: Row) => /^rooms\/([^/]+)\//.exec(file.path)?.[1] ?? []))];
  return {
    people: Object.fromEntries(found.ids), facts: await found.store.facts({}), invitations: found.invitations,
    files: files.map((file: Row) => ({ path: file.path, body: file.body })),
    rooms: Object.fromEntries(await Promise.all(roomIds.map(async id =>
      [id, (await found.store.roomMessages(id)).map((message: Row) => ({ by: message.authorId ?? "Harper", body: message.body }))]))),
    pendingWakes: found.wakes.map(item => ({ to: item.wake.personId, kind: item.wake.kind, summary: item.payload?.summary })),
  };
}
