/**
 * The two stores must answer the same calls the same way, so every check in `both` runs against each of them.
 *
 * The Supabase store runs as it does in production: the real supabase-js client, the real migration file, and SQL
 * in PGlite under the role the server uses. Only the server between them is ours (`postgrest` below). It reads the
 * URL the client really sends, so escaping, URL length and the row cap are part of what is checked. Nothing here
 * opens a connection to anything.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { LocalConnectionStore } from "./localStore";
import { SupabaseConnectionStore } from "./supabaseStore";
import { FACT_KINDS, StoreConflict, type ConnectionStore, type Fact, type NewFact, type RoomMessage } from "./types";

const migration = readFileSync(new URL("../../../supabase/migrations/20261222120000_harper_connections.sql", import.meta.url), "utf8");

// --- a PostgREST over PGlite -----------------------------------------------------

/** `max_rows` in supabase/config.toml, and the default of a hosted project: longer answers are cut without a word. */
const MAX_ROWS = 1000;
/** Past this length the client itself warns that a gateway may refuse the request (postgrest-js urlLengthLimit). */
const MAX_URL = 8000;

type Sent = { method: string; url: string };

/** Answers the requests supabaseStore.ts makes, and throws on anything else so that nothing is quietly ignored. */
function postgrest(db: PGlite, sent: Sent[], beforeEach: () => Promise<void>): typeof fetch {
  const ident = (name: string) => {
    if (!/^[a-z_]+$/.test(name)) throw new Error(`Unexpected identifier ${name}`);
    return `"${name}"`;
  };
  const operators: Record<string, string> = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  return async (input, init) => {
    const href = String(input);
    const url = new URL(href);
    const method = init?.method ?? "GET";
    await beforeEach();
    sent.push({ method, url: href });
    if (href.length > MAX_URL) return new Response("Request-URI Too Large", { status: 414 });

    const table = ident(url.pathname.slice("/rest/v1/".length));
    const values: unknown[] = [];
    const bind = (value: unknown) => `$${values.push(value)}`;
    const body = init?.body ? String(init.body) : "";
    const written = body ? Object.keys(JSON.parse(body) as object).map(ident).join(",") : "";
    // As PostgREST does it: the database reads the values out of the JSON text, with each column's own type.
    const source = body ? `(select ${written} from json_populate_record(null::${table}, ${bind(body)}::json)) as sent` : "";

    const where: string[] = [];
    let columns = `${table}.*`;
    let order = "";
    let limit = MAX_ROWS;
    let offset = 0;
    for (const [key, value] of url.searchParams) {
      if (key === "select") columns = value === "*" ? `${table}.*` : value.split(",").map(name => `${table}.${ident(name)}`).join(",");
      else if (key === "limit") limit = Math.min(MAX_ROWS, Number(value));
      else if (key === "offset") offset = Number(value);
      else if (key === "order")
        order = ` order by ${value.split(",").map(item => {
          const [name, direction] = item.split(".");
          return `${table}.${ident(name)} ${direction === "desc" ? "desc" : "asc"}`;
        }).join(",")}`;
      else {
        const dot = value.indexOf(".");
        const operator = value.slice(0, dot);
        const operand = value.slice(dot + 1);
        const column = `${table}.${ident(key)}`;
        if (operators[operator]) where.push(`${column} ${operators[operator]} ${bind(operand)}`);
        // `*` is PostgREST's other spelling of `%`, and it has no escape.
        else if (operator === "like") where.push(`${column} like ${bind(operand.replaceAll("*", "%"))}`);
        else if (operator === "in") {
          const items = operand.slice(1, -1).match(/"[^"]*"|[^,]+/g) ?? [];
          where.push(items.length ? `${column} in (${items.map(item => bind(item.replace(/^"|"$/g, ""))).join(",")})` : "false");
        } else throw new Error(`Unexpected filter ${key}=${value}`);
      }
    }
    const filter = where.length ? ` where ${where.join(" and ")}` : "";
    const returning = new Headers(init?.headers).get("prefer")?.includes("return=representation") ?? false;
    const change = method === "POST" ? `insert into ${table} (${written}) select ${written} from ${source}`
      : method === "PATCH" ? `update ${table} set ${written.split(",").map(name => `${name}=sent.${name}`).join(",")} from ${source}${filter}`
        : method === "DELETE" ? `delete from ${table}${filter}`
          : null;
    const rows = change === null ? `(select ${columns} from ${table}${filter}${order} limit ${limit} offset ${offset}) as answer` : "answer";
    const sql = change !== null && !returning ? change
      : `${change === null ? "" : `with answer as (${change} returning ${columns}) `}select coalesce(json_agg(answer), '[]')::text as body from ${rows}`;
    try {
      const result = await db.transaction(async tx => {
        await tx.exec("set local role service_role");
        return tx.query<{ body: string }>(sql, values);
      });
      return change !== null && !returning ? new Response(null, { status: 204 }) : new Response(result.rows[0].body, { status: 200 });
    } catch (error) {
      const { code, message } = error as { code?: string; message: string };
      return Response.json({ code: code ?? "", message, details: null, hint: null }, { status: code === "23505" ? 409 : 400 });
    }
  };
}

// --- the two stores ----------------------------------------------------------------

type Subject = {
  store: ConnectionStore;
  /** Puts many rows in at once, in this order. */
  seed(rows: { files?: string[]; facts?: NewFact[]; messages?: Array<Pick<RoomMessage, "roomId" | "authorId" | "body">> }): Promise<void>;
  /** Every fact and message written so far gets one and the same timestamp. */
  oneMoment(): Promise<void>;
};

const MOMENT = "2026-12-22T01:02:03.004Z";
const factRow = (fact: NewFact): Omit<Fact, "id" | "at"> => ({
  requestId: null, roomId: null, personId: null, actorId: null, body: "", info: {}, key: null, ...fact,
});

async function openLocal(t: TestContext): Promise<Subject> {
  const root = mkdtempSync(path.join(tmpdir(), "connections-store-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lines = (name: string, rows: unknown[]) => writeFileSync(path.join(root, name), rows.map(row => `${JSON.stringify(row)}\n`).join(""));
  const read = (name: string) => readFileSync(path.join(root, name), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as object);
  return {
    store: new LocalConnectionStore(root),
    async seed({ files, facts, messages }) {
      for (const stored of files ?? []) {
        mkdirSync(path.dirname(path.join(root, "files", stored)), { recursive: true });
        writeFileSync(path.join(root, "files", stored), stored);
      }
      if (facts) lines("ledger.jsonl", facts.map(fact => ({ id: randomUUID(), ...factRow(fact), at: MOMENT })));
      if (messages) lines("room-messages.jsonl", messages.map((message, index) => ({ id: String(index + 1), ...message, at: MOMENT })));
    },
    async oneMoment() {
      for (const name of ["ledger.jsonl", "room-messages.jsonl"]) lines(name, read(name).map(row => ({ ...row, at: MOMENT })));
    },
  };
}

let db: PGlite;
const sent: Sent[] = [];
/** What another writer does between two requests of one call; set by a test, cleared for the next. */
let meanwhile: () => Promise<void> = async () => {};

before(async () => {
  db = await PGlite.create();
  // A Supabase project's roles. anon and authenticated get every new table by default there, which the migration has
  // to take back; service_role is given nothing here, so what works below works by the migration's own grants.
  await db.exec(`
    set time zone 'UTC';
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated;
  `);
  await db.exec(migration);
});
after(() => db.close());

async function openSupabase(): Promise<Subject> {
  await db.exec("truncate harper_files, harper_ledger, harper_room_messages restart identity");
  sent.length = 0;
  meanwhile = async () => {};
  const admin = createClient("http://pglite.test", "not-a-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: postgrest(db, sent, () => meanwhile()) },
  }) as unknown as TalentAdminClient;
  const insert = (table: string, columns: string, rows: unknown[]) =>
    db.query(`insert into ${table} (${columns}) select ${columns} from json_populate_recordset(null::${table}, $1::json)`, [JSON.stringify(rows)]);
  return {
    store: new SupabaseConnectionStore(admin),
    async seed({ files, facts, messages }) {
      if (files) await insert("harper_files", "path,body,revision,updated_at", files.map(stored => ({ path: stored, body: stored, revision: 1, updated_at: MOMENT })));
      if (facts) await insert("harper_ledger", "kind,request_id,room_id,person_id,actor_id,body,info,key,created_at", facts.map(factRow).map(fact => ({
        kind: fact.kind, request_id: fact.requestId, room_id: fact.roomId, person_id: fact.personId, actor_id: fact.actorId,
        body: fact.body, info: fact.info, key: fact.key, created_at: MOMENT,
      })));
      if (messages) await insert("harper_room_messages", "room_id,author_id,body,created_at",
        messages.map(message => ({ room_id: message.roomId, author_id: message.authorId, body: message.body, created_at: MOMENT })));
    },
    async oneMoment() {
      await db.query("update harper_ledger set created_at = $1", [MOMENT]);
      await db.query("update harper_room_messages set created_at = $1", [MOMENT]);
    },
  };
}

function both(title: string, check: (subject: Subject) => Promise<void>) {
  test(`local: ${title}`, async t => check(await openLocal(t)));
  test(`supabase: ${title}`, async () => check(await openSupabase()));
}

const ids = (count: number) => Array.from({ length: count }, () => randomUUID());
const [ARA, BORA] = ids(2);
const bodies = (rows: readonly { body: string }[]) => rows.map(row => row.body);
const paths = (rows: readonly { path: string }[]) => rows.map(row => row.path);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// --- files ---------------------------------------------------------------------------

both("a file is created once, replaced at its revision, and refused at any other", async ({ store }) => {
  const stored = "requests/x/REQUEST.md";
  const conflict = (error: unknown) => error instanceof StoreConflict && error.path === stored;
  assert.equal(await store.readFile(stored), null);
  await assert.rejects(store.writeFile(stored, "no file yet", 1, ARA), conflict);

  const first = await store.writeFile(stored, "one", null, ARA);
  assert.deepEqual([first.path, first.body, first.revision, first.updatedBy], [stored, "one", 1, ARA]);
  assert.match(first.updatedAt, ISO);
  assert.deepEqual(await store.readFile(stored), first);
  await assert.rejects(store.writeFile(stored, "again", null, ARA), conflict);

  const second = await store.writeFile(stored, "two", 1, null);
  assert.deepEqual([second.body, second.revision, second.updatedBy], ["two", 2, null]);
  await assert.rejects(store.writeFile(stored, "stale", 1, ARA), conflict);
  await assert.rejects(store.writeFile(stored, "ahead", 3, ARA), conflict);
  assert.deepEqual(await store.readFile(stored), second);
  assert.deepEqual(await store.listFiles("requests/x/"), [second]);
});

both("of several writers holding one revision, one wins", async ({ store }) => {
  await store.writeFile("scan/last", "0", null, null);
  const results = await Promise.allSettled(["a", "b", "c"].map(body => store.writeFile("scan/last", body, 1, null)));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal((await store.readFile("scan/last"))?.revision, 2);
});

both("a deleted file is gone, may be deleted twice, and can be written anew", async ({ store }) => {
  await store.writeFile("on/one", "", null, null);
  await store.writeFile("on/one-more", "", null, null);
  await store.deleteFile("on/one");
  await store.deleteFile("on/one");
  assert.equal(await store.readFile("on/one"), null);
  assert.deepEqual(paths(await store.listFiles("on/")), ["on/one-more"]);
  assert.equal((await store.writeFile("on/one", "back", null, ARA)).body, "back");
  assert.equal((await store.readFile("on/one"))?.body, "back");
});

both("a file someone wrote to meanwhile is not deleted by whoever read it before", async ({ store }) => {
  const read = await store.writeFile("held/one", "a", null, null);
  await store.writeFile("held/one", "a b", read.revision, null);
  await assert.rejects(store.deleteFile("held/one", read.revision), StoreConflict);
  assert.equal((await store.readFile("held/one"))?.body, "a b");
  await store.deleteFile("held/one", read.revision + 1);
  assert.equal(await store.readFile("held/one"), null);
});

both("a body comes back as written", async ({ store }) => {
  const body = `# 찾는 사람 🧑‍💻\r\n\n"quotes" 'single' \\back\\slash \\u0041 %_* \t tab\n${"긴 글 ".repeat(40_000)}`;
  await store.writeFile("requests/x/긴 글 (1).md", body, null, ARA);
  assert.equal((await store.readFile("requests/x/긴 글 (1).md"))?.body, body);
  await store.writeFile("requests/x/empty.md", "", null, ARA);
  assert.equal((await store.readFile("requests/x/empty.md"))?.body, "");
});

both("text a database cannot hold (NUL, half an emoji) is no reason to lose the rest", async ({ store }) => {
  const kept = (value: string) => value.replace(/[\u0000\ud83e\ufffd]/g, "");
  const pasted = "pasted\u0000 from a PDF, cut in an emoji \ud83e";
  const words = "pasted from a PDF, cut in an emoji ";
  await store.writeFile("rooms/r/files/cv.md", pasted, null, ARA);
  assert.equal(kept((await store.readFile("rooms/r/files/cv.md"))!.body), words);
  await store.writeFile("rooms/r/files/cv.md", pasted, 1, ARA);
  const [room] = ids(1);
  const fact = await store.addFact({ kind: "note", roomId: room, body: pasted, info: { from: pasted } });
  assert.deepEqual([kept(fact!.body), kept(String(fact!.info.from))], [words, words]);
  assert.equal(kept((await store.addRoomMessage({ roomId: room, authorId: ARA, body: pasted })).body), words);
});

both("a prefix is literal text, whatever it holds", async ({ store, seed }) => {
  const files = [
    "invites/a%b@x.com/1", "invites/a*b@x.com/1", "invites/a_b@x.com/1", "invites/a_b@x.com/2", "invites/axb@x.com/1", "invites/axxb@x.com/1",
    "rooms/r/files/소개서 2024.md", "rooms/r/files/소개서.md", "rooms/r/files/소득.md", "rooms/r2/files/소개서.md",
  ];
  await seed({ files });
  const listed = async (prefix: string) => paths(await store.listFiles(prefix));
  const expected = (prefix: string) => files.filter(file => file.startsWith(prefix));
  for (const prefix of [
    "invites/a_b@x.com/", "invites/a%b@x.com/", "invites/a*b@x.com/", "invites/axb@x.com/", "invites/a", "invites/%/", "invites/_xb@x.com/",
    "rooms/r/files/", "rooms/r/files/소개서", "rooms/r/", "rooms/", "없는 폴더/", "",
  ]) assert.deepEqual(await listed(prefix), expected(prefix), `prefix "${prefix}"`);
  assert.equal((await store.listFiles("rooms/r/files/소개서.md"))[0].body, "rooms/r/files/소개서.md");
});

both("files are listed in the order of their characters", async ({ store, seed }) => {
  const names = ["10.md", "9.md", "B.md", "SHARE.md", "_x.md", "a b.md", "a-b.md", "a.md", "zebra.md", "가나.md", "나.md"];
  await seed({ files: [...names].reverse().map(name => `rooms/r/files/${name}`) });
  assert.deepEqual(paths(await store.listFiles("rooms/r/files/")), names.map(name => `rooms/r/files/${name}`));
});

both("a listing is whole at and past the row cap", async ({ store, seed }) => {
  const files = Array.from({ length: 2300 }, (_, index) => `on/${String(index).padStart(5, "0")}`);
  await seed({ files: [...files, ...files.slice(0, 1000).map(file => `exact/${file}`)] });
  assert.deepEqual(paths(await store.listFiles("on/")), files);
  assert.equal((await store.listFiles("exact/")).length, 1000);
});

// --- facts ---------------------------------------------------------------------------

both("a fact is returned and read with every field, and with defaults for the rest", async ({ store }) => {
  const [request, room] = ids(2);
  const full = { kind: "note", requestId: request, roomId: room, personId: BORA, actorId: ARA, body: "말씀 전합니다\n둘째 줄", info: { from: "requester", 깊이: { list: [1, null, "둘"], yes: true } }, key: "note:1" } as const;
  const first = (await store.addFact(full))!;
  const second = (await store.addFact({ kind: "request_opened" }))!;
  const { id, at, ...fields } = first;
  assert.deepEqual(fields, full);
  assert.equal(typeof id, "string");
  assert.match(at, ISO);
  const { id: secondId, at: secondAt, ...defaults } = second;
  assert.deepEqual(defaults, { kind: "request_opened", requestId: null, roomId: null, personId: null, actorId: null, body: "", info: {}, key: null });
  assert.notEqual(secondId, id);
  assert.ok(secondAt >= at);
  assert.deepEqual(await store.facts({}), [first, second]);
});

both("every kind of fact can be written", async ({ store }) => {
  for (const kind of FACT_KINDS) assert.ok(await store.addFact({ kind }));
  assert.deepEqual((await store.facts({})).map(fact => fact.kind), [...FACT_KINDS]);
});

both("a key is recorded once, and facts without one as often as they happen", async ({ store }) => {
  const [request] = ids(1);
  const reach = { kind: "asked", requestId: request, personId: BORA, key: `reach:${request}:${BORA}` } as const;
  assert.ok(await store.addFact({ ...reach, body: "first" }));
  assert.equal(await store.addFact({ ...reach, body: "second" }), null);
  assert.equal(await store.addFact({ kind: "raised", key: reach.key }), null);
  assert.ok(await store.addFact({ kind: "note", requestId: request }));
  assert.ok(await store.addFact({ kind: "note", requestId: request, key: null }));
  assert.deepEqual((await store.facts({ requestId: request })).map(fact => [fact.kind, fact.body]), [["asked", "first"], ["note", ""], ["note", ""]]);
  const race = await Promise.all(Array.from({ length: 5 }, () => store.addFact({ kind: "room_made", key: "room:acme" })));
  assert.equal(race.filter(Boolean).length, 1);
});

both("facts match every given field", async ({ store }) => {
  const [r1, r2, r3, m1, m2, unknown] = ids(6);
  const rows: NewFact[] = [
    { kind: "request_made", requestId: r1, actorId: ARA },
    { kind: "request_made", requestId: r2, roomId: m1, actorId: ARA },
    { kind: "asked", requestId: r1, personId: BORA, actorId: ARA },
    { kind: "answered", requestId: r1, personId: BORA, actorId: BORA },
    { kind: "room_joined", roomId: m1, personId: BORA, actorId: BORA },
    { kind: "asked", requestId: r2, roomId: m1, personId: BORA },
    { kind: "request_made", requestId: r3, roomId: m2, actorId: BORA },
  ];
  for (const [index, row] of rows.entries()) await store.addFact({ ...row, body: String(index) });
  const found = async (filter: Parameters<ConnectionStore["facts"]>[0]) => bodies(await store.facts(filter)).map(Number);

  assert.deepEqual(await found({}), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(await found({ requestId: r1 }), [0, 2, 3]);
  assert.deepEqual(await found({ requestId: [r2, r1] }), [0, 1, 2, 3, 5]);
  assert.deepEqual(await found({ requestId: [r1, r1, unknown] }), [0, 2, 3]);
  assert.deepEqual(await found({ roomId: m1 }), [1, 4, 5]);
  assert.deepEqual(await found({ roomId: [m2, m1] }), [1, 4, 5, 6]);
  assert.deepEqual(await found({ personId: BORA }), [2, 3, 4, 5]);
  assert.deepEqual(await found({ actorId: ARA }), [0, 1, 2]);
  assert.deepEqual(await found({ kinds: ["asked"] }), [2, 5]);
  assert.deepEqual(await found({ kinds: ["room_joined", "answered"] }), [3, 4]);

  assert.deepEqual(await found({ requestId: r1, personId: BORA, actorId: BORA, kinds: ["asked", "answered"] }), [3]);
  assert.deepEqual(await found({ requestId: [r1, r2], roomId: [m1, m2] }), [1, 5]);
  assert.deepEqual(await found({ roomId: m1, kinds: ["request_made"] }), [1]);
  assert.deepEqual(await found({ personId: ARA }), []);

  assert.deepEqual(await found({ requestId: unknown }), []);
  assert.deepEqual(await found({ requestId: [] }), []);
  assert.deepEqual(await found({ roomId: [] }), []);
  assert.deepEqual(await found({ kinds: [] }), []);
  // An id somebody typed (scripts/connections.ts) matches nothing; it is not an error.
  assert.deepEqual(await found({ requestId: "not-an-id" }), []);
  assert.deepEqual(await found({ requestId: ["not-an-id", r1] }), [0, 2, 3]);
  assert.deepEqual(await found({ roomId: "", personId: "x" }), []);
  assert.deepEqual(await found({ actorId: "x" }), []);
});

both("facts of one moment stay in the order they were written", async ({ store, oneMoment }) => {
  const requests = ids(3);
  for (let index = 0; index < 30; index += 1) await store.addFact({ kind: "note", requestId: requests[index % 3], body: String(index) });
  await store.addRoomMessage({ roomId: requests[0], authorId: null, body: "" });
  await oneMoment();
  const facts = await store.facts({ requestId: requests });
  assert.deepEqual(new Set(facts.map(fact => fact.at)), new Set([MOMENT]));
  assert.deepEqual(bodies(facts).map(Number), Array.from({ length: 30 }, (_, index) => index));
});

both("more facts than one answer holds are read whole and in order", async ({ store, seed }) => {
  const [request] = ids(1);
  await seed({ facts: Array.from({ length: 2300 }, (_, index) => ({ kind: index % 2 ? "note" : "asked", requestId: request, actorId: ARA, body: String(index) })) });
  const all = Array.from({ length: 2300 }, (_, index) => index);
  assert.deepEqual(bodies(await store.facts({})).map(Number), all);
  assert.deepEqual(bodies(await store.facts({ requestId: request })).map(Number), all);
  assert.deepEqual(bodies(await store.facts({ actorId: ARA, kinds: ["note"] })).map(Number), all.filter(index => index % 2));
});

both("a filter of many ids is answered whole and in order", async ({ store, seed }) => {
  const requests = ids(450);
  const rooms = ids(250);
  // Each request's facts are spread over the ledger, and requests nobody asks for lie between them.
  const facts = Array.from({ length: 2700 }, (_, index): NewFact => ({ kind: "note", requestId: requests[(index * 7) % 450], roomId: rooms[index % 250], body: String(index) }));
  await seed({ facts });
  const expected = (wanted: readonly string[], homes: readonly string[] = rooms) =>
    facts.filter(fact => wanted.includes(fact.requestId!) && homes.includes(fact.roomId!)).map(fact => fact.body);
  assert.deepEqual(bodies(await store.facts({ requestId: requests })), expected(requests));
  assert.deepEqual(bodies(await store.facts({ requestId: requests.slice(0, 230) })), expected(requests.slice(0, 230)));
  assert.deepEqual(bodies(await store.facts({ requestId: [...requests, ...requests] })), expected(requests));
  assert.deepEqual(
    bodies(await store.facts({ requestId: requests.slice(0, 210), roomId: rooms.slice(0, 205), kinds: FACT_KINDS })),
    expected(requests.slice(0, 210), rooms.slice(0, 205)),
  );
});

// --- a room's messages ---------------------------------------------------------------

both("a room's messages come oldest first, later than one, and the newest few", async ({ store, oneMoment }) => {
  const [room, other] = ids(2);
  const said: RoomMessage[] = [];
  for (let index = 0; index < 6; index += 1) {
    said.push(await store.addRoomMessage({ roomId: room, authorId: index % 2 ? null : ARA, body: String(index) }));
    await store.addRoomMessage({ roomId: other, authorId: BORA, body: "elsewhere" });
  }
  assert.deepEqual([said[0].roomId, said[0].authorId, said[1].authorId], [room, ARA, null]);
  assert.match(said[0].at, ISO);
  assert.deepEqual(await store.roomMessages(room), said);
  assert.deepEqual(await store.roomMessages(room, { after: said[2].id }), said.slice(3));
  assert.deepEqual(await store.roomMessages(room, { after: said[5].id }), []);
  assert.deepEqual(await store.roomMessages(room, { limit: 2 }), said.slice(4));
  assert.deepEqual(await store.roomMessages(room, { limit: 100 }), said);
  assert.deepEqual(await store.roomMessages(room, { after: said[1].id, limit: 2 }), said.slice(4));
  assert.deepEqual(await store.roomMessages(randomUUID()), []);
  // Both come from an address someone can type (?after=).
  assert.deepEqual(await store.roomMessages(room, { after: "abc" }), []);
  assert.deepEqual(await store.roomMessages("not-an-id"), []);
  await store.addFact({ kind: "room_made", roomId: room });
  await oneMoment();
  assert.deepEqual(bodies(await store.roomMessages(room)), bodies(said));
});

both("a long conversation is read whole", async ({ store, seed }) => {
  const [room, other] = ids(2);
  await seed({ messages: Array.from({ length: 4600 }, (_, index) => ({ roomId: index % 2 ? other : room, authorId: null, body: String(index) })) });
  const all = Array.from({ length: 2300 }, (_, index) => index * 2);
  const read = async (options?: { after?: string; limit?: number }) => bodies(await store.roomMessages(room, options)).map(Number);
  assert.deepEqual(await read(), all);
  assert.deepEqual(await read({ limit: 200 }), all.slice(-200));
  assert.deepEqual(await read({ limit: 1500 }), all.slice(-1500));
  const { id } = (await store.roomMessages(room))[99];
  assert.deepEqual(await read({ after: id }), all.slice(100));
});

// --- what only the production store has ------------------------------------------------

test("supabase: rows deleted or added between two pages neither hide nor repeat the others", async () => {
  const { store, seed } = await openSupabase();
  const files = Array.from({ length: 1500 }, (_, index) => `held/${String(index).padStart(5, "0")}`);
  await seed({ files });
  let requests = 0;
  meanwhile = async () => {
    requests += 1;
    if (requests === 2) await db.exec("delete from harper_files where path < 'held/00010'; insert into harper_files (path) values ('held/00500a')");
  };
  assert.deepEqual(paths(await store.listFiles("held/")), files);
});

test("supabase: no request is longer than a gateway takes, and an ordinary read is one request", async () => {
  const { store } = await openSupabase();
  await store.facts({ requestId: ids(1000), roomId: ids(100), personId: ARA, actorId: BORA, kinds: FACT_KINDS });
  assert.ok(Math.max(...sent.map(request => request.url.length)) < MAX_URL);
  sent.length = 0;
  await store.facts({ requestId: randomUUID() });
  await store.listFiles("requests/x/");
  await store.roomMessages(randomUUID(), { limit: 200 });
  assert.equal(sent.length, 3);
});

test("supabase: the migration can run again, and only the server's role reads or writes the tables", async () => {
  const { store, seed } = await openSupabase();
  await seed({ files: ["on/one"], facts: [{ kind: "note" }], messages: [{ roomId: randomUUID(), authorId: null, body: "" }] });
  await db.exec(migration);
  assert.equal((await store.listFiles("on/")).length, 1);
  for (const role of ["anon", "authenticated"]) for (const table of ["harper_files", "harper_ledger", "harper_room_messages"]) {
    await assert.rejects(db.transaction(async tx => {
      await tx.exec(`set local role ${role}`);
      await tx.query(`select * from ${table}`);
    }), /permission denied/);
  }
  const { rows } = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where relname in ('harper_files', 'harper_ledger', 'harper_room_messages')");
  assert.deepEqual(rows.map(row => row.relrowsecurity), [true, true, true]);
});

test("supabase: paths compare by character in any database, so prefixes use the key's index and pages keep one order", async () => {
  // PGlite's default collation is already "C"; a project's may be a language's, where "B" sorts after "a".
  const { rows } = await db.query<{ collname: string }>(
    "select c.collname from pg_attribute a join pg_collation c on c.oid = a.attcollation where a.attrelid = 'harper_files'::regclass and a.attname = 'path'");
  assert.deepEqual(rows, [{ collname: "C" }]);
});
