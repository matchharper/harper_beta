/**
 * The production store: three tables (supabase/migrations/20261222120000_harper_connections.sql).
 * `harper_files` holds every Markdown file, `harper_ledger` the facts, `harper_room_messages` a room's conversation.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { stripPostgresUnsafeChars, stripPostgresUnsafeCharsDeep } from "@/lib/textSanitization";
import { StoreConflict, type ConnectionStore, type Fact, type FactFilter, type NewFact, type RoomMessage, type StoredFile } from "./types";

type Row = Record<string, any>;

const table = (admin: TalentAdminClient, name: string) => admin.from(name as never) as any;

/** Times as the local store writes them (`…123Z`); the database answers `…123456+00:00`. */
const isoOf = (value: unknown) => new Date(String(value)).toISOString();

const fileOf = (row: Row): StoredFile => ({
  path: String(row.path),
  body: String(row.body ?? ""),
  revision: Number(row.revision),
  updatedAt: isoOf(row.updated_at),
  updatedBy: row.updated_by ?? null,
});

const factOf = (row: Row): Fact => ({
  id: String(row.id),
  kind: row.kind,
  requestId: row.request_id ?? null,
  roomId: row.room_id ?? null,
  personId: row.person_id ?? null,
  actorId: row.actor_id ?? null,
  body: String(row.body ?? ""),
  info: (row.info ?? {}) as Record<string, unknown>,
  key: row.key ?? null,
  at: isoOf(row.created_at),
});

const messageOf = (row: Row): RoomMessage => ({
  id: String(row.id),
  roomId: String(row.room_id),
  authorId: row.author_id ?? null,
  body: String(row.body ?? ""),
  at: isoOf(row.created_at),
});

/** `%` and `_` in a path are literal characters, not LIKE wildcards. */
const likePrefix = (prefix: string) => `${prefix.replace(/[\\%_]/g, "\\$&")}%`;

const UNIQUE_VIOLATION = "23505";
const FILE_COLUMNS = "path,body,revision,updated_at,updated_by";

/** Rows one request can bring: PostgREST cuts a longer answer here and does not say so. */
const PAGE = 1000;

/**
 * Every row, read a page at a time in the order of a unique column. Each page starts after the last row read, not
 * at a count, so rows written or deleted meanwhile neither hide nor repeat others.
 */
async function allRows(key: string, select: () => any): Promise<Row[]> {
  const pages: Row[][] = [];
  for (;;) {
    const last = pages.at(-1)?.at(-1);
    const query = last ? select().gt(key, last[key]) : select();
    const { data, error } = await query.order(key, { ascending: true }).limit(PAGE);
    if (error) throw new Error(error.message);
    pages.push(data ?? []);
    if (pages.at(-1)!.length < PAGE) return pages.flat();
  }
}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** Ids one `in (…)` carries. An id takes 39 characters of the URL, two columns can each have a list, and a gateway may refuse a URL past about 8000. */
const IDS_PER_REQUEST = 80;

/**
 * The id lists to ask for one after another; `[null]` when the column is not filtered. Text that is not an id is
 * left out: it matches nothing, while the uuid column would refuse the whole request.
 */
function idLists(value: string | readonly string[] | undefined): Array<string[] | null> {
  if (value === undefined) return [null];
  const ids = [...new Set(typeof value === "string" ? [value] : value)].filter(id => UUID.test(id));
  const lists: string[][] = [];
  for (let from = 0; from < ids.length; from += IDS_PER_REQUEST) lists.push(ids.slice(from, from + IDS_PER_REQUEST));
  return lists;
}

const matching = (query: any, column: string, ids: string[] | null) =>
  !ids ? query : ids.length === 1 ? query.eq(column, ids[0]) : query.in(column, ids);

export class SupabaseConnectionStore implements ConnectionStore {
  constructor(private readonly admin: TalentAdminClient) {}

  async readFile(path: string) {
    const { data, error } = await table(this.admin, "harper_files").select(FILE_COLUMNS).eq("path", path).limit(1);
    if (error) throw new Error(error.message);
    return data?.[0] ? fileOf(data[0]) : null;
  }

  async listFiles(prefix: string) {
    const rows = await allRows("path", () => table(this.admin, "harper_files").select(FILE_COLUMNS).like("path", likePrefix(prefix)));
    // PostgREST reads `*` as `%` and has no escape for it, so a prefix with one brings more than its own files.
    return rows.map(fileOf).filter(file => file.path.startsWith(prefix));
  }

  async writeFile(path: string, body: string, expected: number | null, by: string | null) {
    const row = { body: stripPostgresUnsafeChars(body), updated_by: by, updated_at: new Date().toISOString() };
    if (expected === null) {
      const { data, error } = await table(this.admin, "harper_files").insert({ path, revision: 1, ...row }).select(FILE_COLUMNS);
      if (error) {
        if (error.code === UNIQUE_VIOLATION) throw new StoreConflict(path);
        throw new Error(error.message);
      }
      return fileOf(data[0]);
    }
    // The revision in the filter is the lock: no row comes back when someone else wrote first.
    const { data, error } = await table(this.admin, "harper_files").update({ revision: expected + 1, ...row })
      .eq("path", path).eq("revision", expected).select(FILE_COLUMNS);
    if (error) throw new Error(error.message);
    if (!data?.[0]) throw new StoreConflict(path);
    return fileOf(data[0]);
  }

  async deleteFile(path: string, expected?: number) {
    const gone = table(this.admin, "harper_files").delete().eq("path", path);
    const { data, error } = await (expected === undefined ? gone : gone.eq("revision", expected).select("path"));
    if (error) throw new Error(error.message);
    if (expected !== undefined && !data?.[0]) throw new StoreConflict(path);
  }

  async addFact(fact: NewFact) {
    const { data, error } = await table(this.admin, "harper_ledger").insert({
      kind: fact.kind,
      request_id: fact.requestId ?? null,
      room_id: fact.roomId ?? null,
      person_id: fact.personId ?? null,
      actor_id: fact.actorId ?? null,
      body: stripPostgresUnsafeChars(fact.body ?? ""),
      info: stripPostgresUnsafeCharsDeep(fact.info ?? {}),
      key: fact.key ?? null,
    }).select("*");
    if (error) {
      if (error.code === UNIQUE_VIOLATION) return null;
      throw new Error(error.message);
    }
    return factOf(data[0]);
  }

  async facts(filter: FactFilter) {
    const [requests, rooms, persons, actors] = [filter.requestId, filter.roomId, filter.personId, filter.actorId].map(idLists);
    if (!persons.length || !actors.length || filter.kinds?.length === 0) return [];
    const parts = await Promise.all(requests.flatMap(requestIds => rooms.map(roomIds => allRows("id", () => {
      let query = table(this.admin, "harper_ledger").select("*");
      query = matching(query, "request_id", requestIds);
      query = matching(query, "room_id", roomIds);
      query = matching(query, "person_id", persons[0]);
      query = matching(query, "actor_id", actors[0]);
      return filter.kinds ? query.in("kind", [...filter.kinds]) : query;
    }))));
    // The id is the order of writing; timestamps can repeat.
    return parts.flat().sort((a, b) => Number(a.id) - Number(b.id)).map(factOf);
  }

  async addRoomMessage(message: Pick<RoomMessage, "roomId" | "authorId" | "body">) {
    const { data, error } = await table(this.admin, "harper_room_messages")
      .insert({ room_id: message.roomId, author_id: message.authorId, body: stripPostgresUnsafeChars(message.body) }).select("*");
    if (error) throw new Error(error.message);
    return messageOf(data[0]);
  }

  async roomMessages(roomId: string, options: { after?: string; limit?: number } = {}) {
    // Neither is an id of ours, so no message matches (`after` comes from the page's address).
    if (!UUID.test(roomId) || (options.after && !/^\d{1,18}$/.test(options.after))) return [];
    const wanted = options.limit || Infinity;
    const newestFirst: Row[] = [];
    // Read from the newest back, so that a limit keeps the latest messages; returned oldest first.
    for (;;) {
      const size = Math.min(PAGE, wanted - newestFirst.length);
      let query = table(this.admin, "harper_room_messages").select("*").eq("room_id", roomId);
      if (options.after) query = query.gt("id", options.after);
      if (newestFirst.length) query = query.lt("id", newestFirst.at(-1)!.id);
      const { data, error } = await query.order("id", { ascending: false }).limit(size);
      if (error) throw new Error(error.message);
      newestFirst.push(...((data ?? []) as Row[]));
      if ((data ?? []).length < size || newestFirst.length >= wanted) return newestFirst.reverse().map(messageOf);
    }
  }
}
