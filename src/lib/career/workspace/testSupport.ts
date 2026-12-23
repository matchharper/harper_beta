/**
 * An in-memory stand-in for the Supabase admin client in workspace tests: tables of rows, the
 * PostgREST filters the adapters use, and RPCs as functions. Never used outside tests.
 */
import { randomUUID } from "node:crypto";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

type Row = Record<string, any>;
type Rpc = (args: Row, admin: FakeAdmin) => unknown;

function columnValue(row: Row, column: string) {
  const json = /^(\w+)->>(\w+)$/.exec(column);
  if (json) {
    const value = row[json[1]]?.[json[2]];
    return value === undefined || value === null ? null : String(value);
  }
  return row[column];
}

function likeRegex(pattern: string) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
  return new RegExp(`^${escaped}$`, "is");
}

function compare(a: unknown, b: unknown) {
  // A filter's value arrives as text, so 41 and "41" are the same value.
  if (a === b || (a != null && b != null && String(a) === String(b))) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  // Numbers order as numbers, as they do in Postgres: message 10 comes after message 9.
  const numeric = /^-?\d+(\.\d+)?$/;
  if (numeric.test(String(a)) && numeric.test(String(b))) return Number(a) < Number(b) ? -1 : 1;
  return String(a) < String(b) ? -1 : 1;
}

function condition(column: string, op: string, raw: string): (row: Row) => boolean {
  const value = raw === "null" ? null : raw;
  switch (op) {
    case "eq": return row => String(columnValue(row, column)) === String(value);
    case "neq": return row => String(columnValue(row, column)) !== String(value);
    case "is": return row => value === null ? columnValue(row, column) == null : String(columnValue(row, column)) === String(value);
    case "ilike": return row => likeRegex(String(value)).test(String(columnValue(row, column) ?? ""));
    case "gte": return row => compare(columnValue(row, column), value) >= 0;
    case "lte": return row => compare(columnValue(row, column), value) <= 0;
    case "in": {
      const values = String(value).replace(/^\(|\)$/g, "").split(",").map(item => item.trim());
      return row => values.includes(String(columnValue(row, column)));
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
      const inner = orFilter(and[1]);
      const pieces = and[1].split(",");
      return (row: Row) => pieces.every(piece => orFilter(piece)(row)) && inner(row);
    }
    const match = /^([^.]+)\.(\w+)\.(.*)$/.exec(part);
    return match ? condition(match[1], match[2], match[3]) : () => true;
  });
  return row => tests.some(test => test(row));
}

class FakeQuery implements PromiseLike<{ data: any; error: any; count?: number | null }> {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private filters: Array<(row: Row) => boolean> = [];
  private orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }> = [];
  private from?: number;
  private to?: number;
  private max?: number;
  private count = false;
  private mode: "many" | "single" | "maybe" = "many";
  private payload: Row[] | Row | null = null;
  private returning = false;

  constructor(private readonly admin: FakeAdmin, private readonly table: string) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (this.op === "select") this.count = options?.count === "exact";
    else this.returning = true;
    return this;
  }
  insert(values: Row | Row[]) { this.op = "insert"; this.payload = values; return this; }
  update(values: Row) { this.op = "update"; this.payload = values; return this; }
  delete() { this.op = "delete"; return this; }
  eq(column: string, value: unknown) { this.filters.push(condition(column, "eq", value === null ? "null" : String(value))); return this; }
  neq(column: string, value: unknown) { this.filters.push(condition(column, "neq", String(value))); return this; }
  is(column: string, value: unknown) { this.filters.push(condition(column, "is", value === null ? "null" : String(value))); return this; }
  in(column: string, values: unknown[]) {
    const set = values.map(String);
    this.filters.push(row => set.includes(String(columnValue(row, column))));
    return this;
  }
  not(column: string, op: string, value: unknown) {
    const test = condition(column, op, value === null ? "null" : String(value));
    this.filters.push(row => !test(row));
    return this;
  }
  gte(column: string, value: unknown) { this.filters.push(condition(column, "gte", String(value))); return this; }
  lte(column: string, value: unknown) { this.filters.push(condition(column, "lte", String(value))); return this; }
  gt(column: string, value: unknown) { this.filters.push(row => compare(columnValue(row, column), value) > 0); return this; }
  lt(column: string, value: unknown) { this.filters.push(row => compare(columnValue(row, column), value) < 0); return this; }
  ilike(column: string, pattern: string) { this.filters.push(condition(column, "ilike", pattern)); return this; }
  or(expression: string) { this.filters.push(orFilter(expression)); return this; }
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending !== false, nullsFirst: options?.nullsFirst });
    return this;
  }
  range(from: number, to: number) { this.from = from; this.to = to; return this; }
  limit(count: number) { this.max = count; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }

  private rows() {
    return (this.admin.tables[this.table] ??= []);
  }

  private run() {
    const rows = this.rows();
    if (this.op === "insert") {
      const values = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
      const now = new Date().toISOString();
      const inserted = values.map(value => ({ id: randomUUID(), revision: 1, created_at: now, updated_at: now, ...value }));
      rows.push(...inserted);
      this.admin.log.push({ table: this.table, op: "insert", rows: inserted });
      return this.shape(inserted);
    }
    const matched = rows.filter(row => this.filters.every(filter => filter(row)));
    if (this.op === "update") {
      for (const row of matched) Object.assign(row, this.payload);
      this.admin.log.push({ table: this.table, op: "update", rows: matched, values: this.payload as Row });
      return this.returning ? this.shape(matched) : { data: null, error: null };
    }
    if (this.op === "delete") {
      this.admin.tables[this.table] = rows.filter(row => !matched.includes(row));
      this.admin.log.push({ table: this.table, op: "delete", rows: matched });
      return { data: null, error: null };
    }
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
    let page = sorted;
    if (this.from !== undefined) page = page.slice(this.from, (this.to ?? page.length) + 1);
    if (this.max !== undefined) page = page.slice(0, this.max);
    return { ...this.shape(page), ...(this.count ? { count: total } : {}) };
  }

  private shape(rows: Row[]) {
    const copies = rows.map(row => structuredClone(row));
    if (this.mode === "single") return copies.length === 1 ? { data: copies[0], error: null } : { data: null, error: { message: `expected one row, got ${copies.length}` } };
    if (this.mode === "maybe") return { data: copies[0] ?? null, error: null };
    return { data: copies, error: null };
  }

  then<A = { data: any; error: any; count?: number | null }, B = never>(
    resolve?: ((value: { data: any; error: any; count?: number | null }) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve().then(() => this.run()).then(resolve, reject);
  }
}

export class FakeAdmin {
  readonly log: Array<{ table: string; op: string; rows: Row[]; values?: Row }> = [];
  readonly rpcCalls: Array<{ name: string; args: Row }> = [];

  constructor(public tables: Record<string, Row[]> = {}, public rpcs: Record<string, Rpc> = {}) {}

  from(table: string) {
    return new FakeQuery(this, table);
  }

  async rpc(name: string, args: Row) {
    this.rpcCalls.push({ name, args });
    const handler = this.rpcs[name];
    if (!handler) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } };
    try {
      return { data: await handler(args, this), error: null };
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : String(error) } };
    }
  }

  asClient() {
    return this as unknown as TalentAdminClient;
  }
}

/** The note RPC's create and update paths, enough for the workspace's calls. */
export function fakeWriteCareerNote(args: Row, admin: FakeAdmin) {
  const notes = (admin.tables.talent_notes ??= []);
  if (args.p_action === "create") {
    if (!["think", "work"].includes(args.p_kind)) throw new Error("Choose kind think or work.");
    const now = new Date().toISOString();
    const row = {
      id: randomUUID(), talent_id: args.p_talent, kind: args.p_kind, title: String(args.p_title).trim(), content: args.p_content ?? "",
      matching_id: args.p_matching ?? null, company_workspace_id: args.p_company ?? null, source_refs: args.p_source_refs ?? [],
      revision: 1, created_at: now, updated_at: now,
    };
    notes.push(row);
    return row;
  }
  const note = notes.find(row => row.id === args.p_note && row.talent_id === args.p_talent);
  if (!note) throw new Error(`Note ${args.p_note} is unavailable.`);
  if (args.p_expected_revision !== null && args.p_expected_revision !== undefined && Number(note.revision) !== Number(args.p_expected_revision))
    throw new Error(`Note ${args.p_note} changed (expected revision ${args.p_expected_revision}, current revision ${note.revision}). Read it again.`);
  if (args.p_content !== null && args.p_content !== undefined) note.content = args.p_content;
  if (args.p_title) note.title = String(args.p_title).trim();
  note.revision = Number(note.revision) + 1;
  note.updated_at = new Date(Date.parse(note.updated_at) + 1000).toISOString();
  note.source_refs = [...(note.source_refs ?? []), ...(args.p_source_refs ?? [])];
  return note;
}
