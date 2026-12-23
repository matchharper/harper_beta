/**
 * In-memory stand-in for the Supabase admin client, used only by the Harper redesign comparison
 * (docs/evaluation/harper-redesign-comparison). Both runtimes read and write the same seeded rows,
 * so the comparison measures the runtime, not the store. Tables are created on first use; an RPC
 * without a handler fails the way PostgREST does and is recorded as a gap of this fixture.
 */
import { randomUUID } from "node:crypto";

export type Row = Record<string, any>;
export type Rpc = (args: Row, admin: EvalAdmin) => unknown;

function columnValue(row: Row, column: string): any {
  const json = /^(\w+)->>?(\w+)$/.exec(column);
  if (json) {
    const value = row[json[1]]?.[json[2]];
    return value === undefined || value === null ? null : column.includes("->>") ? String(value) : value;
  }
  // A filter on an embedded resource ("company_roles.status") reads the joined row.
  const dot = column.indexOf(".");
  if (dot > 0 && !(column in row)) {
    const inner = row[column.slice(0, dot)];
    if (Array.isArray(inner)) return inner.map(item => columnValue(item ?? {}, column.slice(dot + 1))).find(value => value != null) ?? null;
    return inner && typeof inner === "object" ? columnValue(inner, column.slice(dot + 1)) : null;
  }
  return row[column];
}

/** Identity column of the tables the app embeds; every other table uses `id`. */
const IDENTITY: Record<string, string> = {
  company_roles: "role_id", company_workspace: "company_workspace_id", talent_users: "user_id",
  talent_setting: "user_id", company_users: "user_id", company_db: "id",
};

type Embed = { alias: string; table: string; inner: string; hint?: string };

function splitTop(text: string) {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of text) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function embedsOf(columns: string | undefined): Embed[] {
  if (!columns) return [];
  return splitTop(columns.replace(/\s+/g, " ")).flatMap(part => {
    const match = /^(?:(\w+):)?(\w+)((?:!\w+)*)\s*\(([\s\S]*)\)$/.exec(part);
    const hint = match?.[3]?.split("!").find(item => item && item !== "inner" && item !== "left");
    return match ? [{ alias: match[1] ?? match[2], table: match[2], inner: match[4], hint }] : [];
  });
}

function likeRegex(pattern: string) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
  return new RegExp(`^${escaped}$`, "is");
}

function compare(a: unknown, b: unknown) {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
  const left = String(a), right = String(b);
  const numeric = /^-?\d+(\.\d+)?$/;
  if (numeric.test(left) && numeric.test(right)) return Number(left) < Number(right) ? -1 : 1;
  return left < right ? -1 : 1;
}

function contains(container: unknown, value: unknown): boolean {
  if (Array.isArray(container)) {
    const items = Array.isArray(value) ? value : [value];
    return items.every(item => container.some(entry => JSON.stringify(entry) === JSON.stringify(item) || (typeof item === "object" && item && contains(entry, item))));
  }
  if (container && typeof container === "object" && value && typeof value === "object")
    return Object.entries(value as Row).every(([key, inner]) => {
      const current = (container as Row)[key];
      return inner && typeof inner === "object" ? contains(current, inner) : JSON.stringify(current) === JSON.stringify(inner);
    });
  return false;
}

function parseList(raw: string) {
  return String(raw).replace(/^\(|\)$/g, "").split(",").map(item => item.trim().replace(/^"|"$/g, ""));
}

const INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
/** Equal as Postgres compares them: two spellings of one instant ("…Z", "…+00:00") are the same timestamptz. */
function sameValue(left: unknown, right: unknown) {
  if (String(left) === String(right)) return true;
  return typeof left === "string" && typeof right === "string" && INSTANT.test(left) && INSTANT.test(right) && Date.parse(left) === Date.parse(right);
}

function condition(column: string, op: string, raw: unknown): (row: Row) => boolean {
  const value = raw === "null" ? null : raw;
  switch (op) {
    case "eq": return row => sameValue(columnValue(row, column), value);
    case "neq": return row => !sameValue(columnValue(row, column), value);
    case "is": return row => value === null ? columnValue(row, column) == null : String(columnValue(row, column)) === String(value);
    case "like": case "ilike": return row => likeRegex(String(value)).test(String(columnValue(row, column) ?? ""));
    case "match": case "imatch": {
      // PostgREST regex (~ / ~*); a quoted value escapes \\ and \".
      const quoted = /^"(.*)"$/s.exec(String(value));
      const source = quoted ? quoted[1].replace(/\\(["\\])/g, "$1") : String(value);
      const regex = new RegExp(source, op === "imatch" ? "i" : "");
      return row => regex.test(String(columnValue(row, column) ?? ""));
    }
    case "gte": return row => compare(columnValue(row, column), value) >= 0;
    case "lte": return row => compare(columnValue(row, column), value) <= 0;
    case "gt": return row => compare(columnValue(row, column), value) > 0;
    case "lt": return row => compare(columnValue(row, column), value) < 0;
    case "in": {
      const values = Array.isArray(value) ? value.map(String) : parseList(String(value));
      return row => values.includes(String(columnValue(row, column)));
    }
    case "cs": return row => contains(columnValue(row, column), typeof value === "string" ? JSON.parse(value.replace(/^\{(.*)\}$/, "[$1]")) : value);
    case "ov": {
      const values = Array.isArray(value) ? value : parseList(String(value).replace(/^\{|\}$/g, ""));
      return row => {
        const current = columnValue(row, column);
        return Array.isArray(current) && current.some(item => values.map(String).includes(String(item)));
      };
    }
    default: return () => true;
  }
}

function orFilter(expression: string): (row: Row) => boolean {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of expression) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) { parts.push(current); current = ""; continue; }
    current += char;
  }
  if (current) parts.push(current);
  const tests = parts.map(part => {
    const and = /^and\((.*)\)$/.exec(part);
    if (and) {
      const inner: string[] = [];
      let d = 0, c = "";
      for (const char of and[1]) {
        if (char === "(") d++;
        if (char === ")") d--;
        if (char === "," && d === 0) { inner.push(c); c = ""; continue; }
        c += char;
      }
      if (c) inner.push(c);
      const all = inner.map(piece => orFilter(piece));
      return (row: Row) => all.every(test => test(row));
    }
    const negated = /^([^.]+)\.not\.(\w+)\.(.*)$/.exec(part);
    if (negated) {
      const test = condition(negated[1], negated[2], negated[3]);
      return (row: Row) => !test(row);
    }
    const match = /^([^.]+)\.(\w+)\.(.*)$/.exec(part);
    return match ? condition(match[1], match[2], match[3]) : () => true;
  });
  return row => tests.some(test => test(row));
}

type Result = { data: any; error: any; count?: number | null; status?: number };

async function fileBytes(body: unknown) {
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  return Buffer.from(String(body ?? ""));
}

class EvalQuery implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private filters: Array<(row: Row) => boolean> = [];
  private orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }> = [];
  private from?: number;
  private to?: number;
  private max?: number;
  private count = false;
  private head = false;
  private mode: "many" | "single" | "maybe" = "many";
  private payload: Row[] | Row | null = null;
  private returning = false;
  private conflict: string[] = ["id"];
  private ignoreDuplicates = false;

  constructor(private readonly admin: EvalAdmin, private readonly table: string) {}

  private columns?: string;

  select(columns?: string, options?: { count?: string; head?: boolean }) {
    this.columns = columns;
    if (this.op === "select") {
      this.count = Boolean(options?.count);
      this.head = Boolean(options?.head);
    } else this.returning = true;
    return this;
  }
  insert(values: Row | Row[]) { this.op = "insert"; this.payload = values; return this; }
  update(values: Row) { this.op = "update"; this.payload = values; return this; }
  upsert(values: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = "upsert";
    this.payload = values;
    if (options?.onConflict) this.conflict = options.onConflict.split(",").map(item => item.trim());
    this.ignoreDuplicates = Boolean(options?.ignoreDuplicates);
    return this;
  }
  delete() { this.op = "delete"; return this; }
  eq(column: string, value: unknown) { this.filters.push(condition(column, "eq", value === null ? "null" : value)); return this; }
  neq(column: string, value: unknown) { this.filters.push(condition(column, "neq", value)); return this; }
  is(column: string, value: unknown) { this.filters.push(condition(column, "is", value === null ? "null" : value)); return this; }
  in(column: string, values: unknown[]) { this.filters.push(condition(column, "in", values)); return this; }
  contains(column: string, value: unknown) { this.filters.push(row => contains(columnValue(row, column), value)); return this; }
  containedBy(column: string, value: unknown) { this.filters.push(row => { const current = columnValue(row, column); return current == null || contains(value, current); }); return this; }
  overlaps(column: string, values: unknown) { this.filters.push(condition(column, "ov", values)); return this; }
  not(column: string, op: string, value: unknown) {
    const test = condition(column, op, value === null ? "null" : value);
    this.filters.push(row => !test(row));
    return this;
  }
  filter(column: string, op: string, value: unknown) { this.filters.push(condition(column, op, value)); return this; }
  match(values: Row) { for (const [column, value] of Object.entries(values)) this.eq(column, value); return this; }
  gte(column: string, value: unknown) { this.filters.push(condition(column, "gte", value)); return this; }
  lte(column: string, value: unknown) { this.filters.push(condition(column, "lte", value)); return this; }
  gt(column: string, value: unknown) { this.filters.push(condition(column, "gt", value)); return this; }
  lt(column: string, value: unknown) { this.filters.push(condition(column, "lt", value)); return this; }
  like(column: string, pattern: string) { this.filters.push(condition(column, "like", pattern)); return this; }
  ilike(column: string, pattern: string) { this.filters.push(condition(column, "ilike", pattern)); return this; }
  textSearch(column: string, query: string) {
    const words = String(query).toLowerCase().split(/[\s&|!'():*]+/).filter(Boolean);
    this.filters.push(row => words.some(word => String(columnValue(row, column) ?? "").toLowerCase().includes(word)));
    return this;
  }
  or(expression: string) { this.filters.push(orFilter(expression)); return this; }
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean; foreignTable?: string; referencedTable?: string }) {
    if (!options?.foreignTable && !options?.referencedTable)
      this.orders.push({ column, ascending: options?.ascending !== false, nullsFirst: options?.nullsFirst });
    return this;
  }
  range(from: number, to: number) { this.from = from; this.to = to; return this; }
  limit(count: number, options?: { foreignTable?: string; referencedTable?: string }) {
    if (!options?.foreignTable && !options?.referencedTable) this.max = count;
    return this;
  }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }
  returns() { return this; }
  abortSignal() { return this; }
  throwOnError() { return this; }
  csv() { return this; }
  explain() { return this; }

  private rows() {
    const view = this.admin.views[this.table];
    if (view) return view(this.admin.tables);
    return (this.admin.tables[this.table] ??= []);
  }

  private stamp(value: Row): Row {
    const now = this.admin.now().toISOString();
    // A table keyed by its own column (company_workspace_id, role_id) gets it from the database's default, as `id` does.
    const key = IDENTITY[this.table];
    const own = key && key !== "id" && key !== "user_id" && value[key] === undefined ? { [key]: randomUUID() } : {};
    // Columns the insert leaves out take the database's defaults (is_deleted false, '{}' metadata, ...).
    const defaults = this.admin.sql?.defaultsOf(this.table, value) ?? {};
    return { id: this.admin.nextId(this.table), created_at: now, updated_at: now, ...defaults, ...own, ...structuredClone(value) };
  }

  private run(): Result {
    this.admin.touch(this.table, this.op);
    const rows = this.rows();
    if (this.op === "insert") {
      const values = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
      const inserted = values.map(value => this.stamp(value));
      rows.push(...inserted);
      this.admin.log.push({ table: this.table, op: "insert", rows: structuredClone(inserted) });
      return this.returning ? this.shape(inserted) : { data: null, error: null, status: 201 };
    }
    if (this.op === "upsert") {
      const values = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
      const written: Row[] = [];
      for (const value of values) {
        const existing = rows.find(row => this.conflict.every(column => value[column] !== undefined && String(row[column]) === String(value[column])));
        if (existing) {
          if (!this.ignoreDuplicates) Object.assign(existing, structuredClone(value), { updated_at: this.admin.now().toISOString() });
          written.push(existing);
        } else {
          const row = this.stamp(value);
          rows.push(row);
          written.push(row);
        }
      }
      this.admin.log.push({ table: this.table, op: "upsert", rows: structuredClone(written) });
      return this.returning ? this.shape(written) : { data: null, error: null, status: 201 };
    }
    if (this.op === "select") {
      const embeds = embedsOf(this.columns);
      const joined = embeds.length ? rows.map(row => this.admin.embed(row, this.table, embeds)) : rows;
      return this.read(joined.filter(row => this.filters.every(filter => filter(row))));
    }
    const matched = rows.filter(row => this.filters.every(filter => filter(row)));
    if (this.op === "update") {
      for (const row of matched) Object.assign(row, structuredClone(this.payload));
      // An update that matched nothing is kept with the table's rows: guarded writes (leases, revisions) fail this way.
      this.admin.log.push({ table: this.table, op: matched.length ? "update" : "update-miss", rows: structuredClone(matched.length ? matched : rows.slice(0, 5)), values: structuredClone(this.payload as Row) });
      return this.returning ? this.shape(matched) : { data: null, error: null, status: 204 };
    }
    if (this.op === "delete") {
      this.admin.tables[this.table] = rows.filter(row => !matched.includes(row));
      this.admin.log.push({ table: this.table, op: "delete", rows: structuredClone(matched) });
      return this.returning ? this.shape(matched) : { data: null, error: null, status: 204 };
    }
    return this.read(matched);
  }

  private read(matched: Row[]): Result {
    const sorted = [...matched].sort((a, b) => {
      for (const order of this.orders) {
        const left = columnValue(a, order.column), right = columnValue(b, order.column);
        if (left == null || right == null) {
          if (left == null && right == null) continue;
          const nullsFirst = order.nullsFirst ?? !order.ascending;
          return (left == null ? -1 : 1) * (nullsFirst ? 1 : -1);
        }
        const result = compare(left, right);
        if (result) return order.ascending ? result : -result;
      }
      return 0;
    });
    const total = sorted.length;
    if (this.head) return { data: null, error: null, count: total };
    let page = sorted;
    if (this.from !== undefined) page = page.slice(this.from, (this.to ?? page.length) + 1);
    if (this.max !== undefined) page = page.slice(0, this.max);
    return { ...this.shape(page), ...(this.count ? { count: total } : {}) };
  }

  private shape(rows: Row[]): Result {
    const copies = rows.map(row => structuredClone(row));
    if (this.mode === "single") return copies.length === 1 ? { data: copies[0], error: null }
      : { data: null, error: { code: "PGRST116", message: `JSON object requested, multiple (or no) rows returned (${copies.length})` } };
    if (this.mode === "maybe") return copies.length > 1
      ? { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple rows returned" } }
      : { data: copies[0] ?? null, error: null };
    return { data: copies, error: null };
  }

  then<A = Result, B = never>(
    resolve?: ((value: Result) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve().then(() => this.run()).then(resolve, reject);
  }
}

export class EvalAdmin {
  readonly log: Array<{ table: string; op: string; rows: Row[]; values?: Row }> = [];
  readonly rpcCalls: Array<{ name: string; args: Row; ok: boolean; error?: string }> = [];
  readonly gaps = new Set<string>();
  readonly tablesUsed = new Map<string, Set<string>>();
  private serial = 1_000_000;

  constructor(
    public tables: Record<string, Row[]>,
    public rpcs: Record<string, Rpc>,
    readonly now: () => Date,
    readonly authUsers: Record<string, Row> = {},
    readonly views: Record<string, (tables: Record<string, Row[]>) => Row[]> = {},
  ) {}

  /** Numeric ids for message rows (the app orders and cursors by them), UUIDs elsewhere. */
  nextId(table: string) {
    if (!["talent_messages", "logs", "career_action_items", "talent_contexts"].includes(table)) return randomUUID();
    // Rows the SQL side numbered come back here too; the next number follows both.
    this.serial = Math.max(this.serial, ...(this.tables[table] ?? []).map(row => Number(row.id) || 0)) + 1;
    return this.serial;
  }

  /** PostgREST resource embedding: a row of the table this one points to, or the rows that point to this one. */
  embed(row: Row, table: string, embeds: Embed[]): Row {
    const copy: Row = { ...row };
    for (const embed of embeds) {
      const related = this.tables[embed.table] ?? [];
      const identity = IDENTITY[embed.table] ?? "id";
      const nested = embedsOf(embed.inner);
      const own = IDENTITY[table] ?? "id";
      // A foreign-key hint names this row's column ("talent_agent_schedules_last_run_id_fkey" → last_run_id).
      const hinted = embed.hint?.startsWith(`${table}_`) && embed.hint.endsWith("_fkey") ? embed.hint.slice(table.length + 1, -5) : embed.hint;
      if (hinted && hinted in row) {
        const found = row[hinted] == null ? undefined : related.find(item => String(item[identity]) === String(row[hinted]));
        copy[embed.alias] = found ? this.embed(found, embed.table, nested) : null;
      } else if (row[identity] !== undefined && identity !== own) {
        const found = related.find(item => String(item[identity]) === String(row[identity]));
        copy[embed.alias] = found ? this.embed(found, embed.table, nested) : null;
      } else {
        const key = row[own] !== undefined && related.some(item => item[own] !== undefined) ? own
          : table === "talent_users" ? "talent_id" : `${table.replace(/s$/, "")}_id`;
        const value = row[own];
        copy[embed.alias] = related.filter(item => value !== undefined && String(item[key] ?? item[own]) === String(value))
          .map(item => this.embed(item, embed.table, nested));
      }
    }
    return copy;
  }

  touch(table: string, op: string) {
    const ops = this.tablesUsed.get(table) ?? new Set<string>();
    ops.add(op);
    this.tablesUsed.set(table, ops);
  }

  /** Like supabase-js, the table builder is reusable: each select, insert, update, upsert or delete starts a new query. */
  from(table: string) {
    const start = () => new EvalQuery(this, table);
    return {
      select: (columns?: string, options?: { count?: string; head?: boolean }) => start().select(columns, options),
      insert: (values: Row | Row[]) => start().insert(values),
      update: (values: Row) => start().update(values),
      upsert: (values: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) => start().upsert(values, options),
      delete: () => start().delete(),
    };
  }

  schema() {
    return this;
  }

  /** Raw SQL and SQL functions without an in-memory handler run here (sql.ts). */
  sql?: { rawSql(admin: EvalAdmin, sql: string, limit?: number): Promise<Row[]>; rpc(admin: EvalAdmin, name: string, args: Row): Promise<unknown>; canRun(name: string): boolean; inTransaction(): boolean; defaultsOf(table: string, row: Row): Row };

  /** Like supabase-js: the call is a builder (abortSignal, single, select …) that runs when awaited. */
  rpc(name: string, args: Row = {}) {
    let mode: "many" | "single" | "maybe" = "many";
    const run = () => this.callRpc(name, args).then(result => {
      if (mode === "many" || result.error) return result;
      const rows = Array.isArray(result.data) ? result.data : result.data === null ? [] : [result.data];
      if (mode === "single" && rows.length !== 1) return { data: null, error: { code: "PGRST116", message: `JSON object requested, ${rows.length} rows returned` } };
      return { data: rows[0] ?? null, error: null };
    });
    const builder: any = {
      abortSignal: () => builder, select: () => builder, returns: () => builder, throwOnError: () => builder, csv: () => builder,
      single: () => { mode = "single"; return builder; },
      maybeSingle: () => { mode = "maybe"; return builder; },
      then: (resolve: any, reject: any) => run().then(resolve, reject),
    };
    return builder;
  }

  private async callRpc(name: string, args: Row) {
    const handler = this.rpcs[name] ?? (this.sql && name === "set_timeout_and_execute_raw_sql"
      ? (input: Row) => this.sql!.rawSql(this, String(input.sql_query ?? ""), Number(input.limit_num ?? 1000))
      : this.sql?.canRun(name) ? (input: Row) => this.sql!.rpc(this, name, input) : undefined);
    if (!handler) {
      this.gaps.add(`rpc:${name}`);
      this.rpcCalls.push({ name, args, ok: false, error: "no fixture handler" });
      return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name} in the schema cache` } };
    }
    try {
      const data = await handler(args, this);
      this.rpcCalls.push({ name, args, ok: true });
      return { data: data === undefined ? null : structuredClone(data), error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.rpcCalls.push({ name, args, ok: false, error: message });
      // Inside a direct transaction a missing object has aborted it; the transaction's caller creates the object
      // and runs it again, which it can only do if the error reaches it (production has every object already).
      if (this.sql?.inTransaction() && /(function|relation|type) .*does not exist/.test(message)) throw error;
      return { data: null, error: { code: "P0001", message } };
    }
  }

  /** Files written during the case, by bucket/path. A document row's own file is its extracted text (seed.ts gives it a path). */
  readonly files = new Map<string, { bytes: Buffer; contentType?: string }>();

  readonly storage = {
    from: (bucket: string) => ({
      download: async (path: string) => {
        const stored = this.files.get(`${bucket}/${path}`);
        const document = stored ? undefined
          : (this.tables.talent_documents ?? []).find(row => row.storage_path === path && typeof row.extracted_text === "string");
        if (!stored && !document) { this.gaps.add(`storage:${bucket}/download`); return { data: null, error: { message: `fixture has no file ${path}` } }; }
        const bytes = stored?.bytes ?? Buffer.from(String(document!.extracted_text));
        return { data: new Blob([new Uint8Array(bytes)], { type: stored?.contentType ?? document?.content_type ?? "application/octet-stream" }), error: null };
      },
      upload: async (path: string, body: unknown, options?: { contentType?: string; upsert?: boolean }) => {
        const key = `${bucket}/${path}`;
        if (this.files.has(key) && !options?.upsert)
          return { data: null, error: { statusCode: "409", error: "Duplicate", message: "The resource already exists" } };
        this.files.set(key, { bytes: await fileBytes(body), contentType: options?.contentType });
        return { data: { path, fullPath: key }, error: null };
      },
      remove: async (paths: string[] = []) => {
        for (const path of paths) this.files.delete(`${bucket}/${path}`);
        return { data: [], error: null };
      },
      createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.evaluation.invalid/${bucket}/${path}` }, error: null }),
      createSignedUrls: async (paths: string[]) => ({ data: paths.map(path => ({ path, signedUrl: `https://storage.evaluation.invalid/${bucket}/${path}` })), error: null }),
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.evaluation.invalid/${bucket}/${path}` } }),
      list: async () => ({ data: [], error: null }),
    }),
  };

  readonly auth = {
    admin: {
      getUserById: async (id: string) => {
        const user = this.authUsers[id];
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "User not found" } };
      },
      listUsers: async () => ({ data: { users: Object.values(this.authUsers) }, error: null }),
    },
    getUser: async () => ({ data: { user: null }, error: { message: "no session in evaluation" } }),
  };

  readonly channel = () => ({ on() { return this; }, subscribe() { return this; }, send: async () => "ok", unsubscribe: async () => "ok" });
  readonly removeChannel = async () => "ok";
}
