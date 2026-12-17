/**
 * The SQL side of the Harper redesign comparison. Raw SQL and the Career SQL functions run in PGlite
 * against the migrations' own definitions (src/lib/career/resources/databaseFixture.ts plus tables
 * created from supabase/migrations on demand). Before each call the in-memory rows are copied in;
 * afterwards rows the SQL wrote are copied back, so both stores show one state.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { EvalAdmin, Row } from "./admin";

const MIGRATIONS = "supabase/migrations";
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const TEXT_ARRAYS = new Set(["type", "resume_links", "engagement_types", "blocked_companies", "tags", "labels"]);
const KEYS: Record<string, string[]> = {
  company_roles: ["role_id"], company_workspace: ["company_workspace_id"], talent_users: ["user_id"], talent_setting: ["user_id"],
};

/** Statement starting at `start` up to its terminating semicolon outside parentheses, quotes and dollar quotes. */
function statementAt(sql: string, start: number) {
  let depth = 0, quote = false, dollar: string | null = null;
  for (let i = start; i < sql.length; i++) {
    const char = sql[i];
    if (dollar) { if (sql.startsWith(dollar, i)) { i += dollar.length - 1; dollar = null; } continue; }
    if (quote) { if (char === "'") quote = false; continue; }
    // A semicolon in a comment does not end the statement.
    if (char === "-" && sql[i + 1] === "-") { const end = sql.indexOf("\n", i); i = end < 0 ? sql.length : end; continue; }
    if (char === "/" && sql[i + 1] === "*") { const end = sql.indexOf("*/", i + 2); i = end < 0 ? sql.length : end + 1; continue; }
    if (char === "'") { quote = true; continue; }
    if (char === "$") { const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i)); if (tag) { dollar = tag[0]; i += tag[0].length - 1; continue; } }
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === ";" && depth === 0) return sql.slice(start, i + 1);
  }
  return sql.slice(start);
}

/**
 * The latest CREATE TABLE and later ADD COLUMN statements per table, in migration order. Tables created
 * before the migrations folder begins come from a schema-only dump when one is given (HARPER_EVAL_SCHEMA_SQL).
 */
function migrationSchema() {
  const tables = new Map<string, { create: string; alters: string[] }>();
  const functions = new Map<string, string>();
  const types = new Map<string, string>();
  const views = new Map<string, string>();
  // Columns the database numbers itself; a dump declares them apart from the CREATE.
  const identities = new Map<string, Set<string>>();
  const dump = process.env.HARPER_EVAL_SCHEMA_SQL;
  if (dump) {
    const sql = readFileSync(dump, "utf8");
    for (const match of sql.matchAll(/^CREATE TABLE public\.([a-z_][a-z0-9_]*) \(/gm))
      tables.set(match[1], { create: statementAt(sql, match.index!), alters: [] });
    for (const match of sql.matchAll(/^ALTER TABLE (?:ONLY )?public\.([a-z_][a-z0-9_]*) ALTER COLUMN ([a-z_][a-z0-9_]*) (?:ADD GENERATED|SET DEFAULT nextval)/gm))
      identities.set(match[1], new Set([...(identities.get(match[1]) ?? []), match[2]]));
    // Keys a dump declares apart from the CREATE: ON CONFLICT in the SQL functions needs them.
    for (const match of sql.matchAll(/^ALTER TABLE ONLY public\.([a-z_][a-z0-9_]*)\s+ADD CONSTRAINT "?[a-z_0-9]+"? (PRIMARY KEY|UNIQUE(?: NULLS NOT DISTINCT)?) (\([^)]*\))/gm))
      tables.get(match[1])?.alters.push(`alter table public."${match[1]}" add ${match[2].toLowerCase()} ${match[3]}`);
    for (const match of sql.matchAll(/^CREATE UNIQUE INDEX "?[a-z_0-9]+"? ON public\.([a-z_][a-z0-9_]*) /gm))
      tables.get(match[1])?.alters.push(statementAt(sql, match.index!));
    // Functions older than the migrations folder (internal role search uses some); a migration's later definition wins.
    for (const match of sql.matchAll(/^CREATE FUNCTION public\.([a-z_][a-z0-9_]*)\(/gm))
      functions.set(match[1], statementAt(sql, match.index!));
  }
  // The legacy arm runs on the migrations production has; the redesign's own migration is left out there.
  const skipped = new Set((process.env.HARPER_EVAL_SKIP_MIGRATIONS ?? "").split(",").map(name => name.trim()).filter(Boolean));
  for (const file of readdirSync(MIGRATIONS).filter(name => name.endsWith(".sql") && !skipped.has(name)).sort()) {
    const sql = readFileSync(`${MIGRATIONS}/${file}`, "utf8");
    for (const match of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi))
      tables.set(match[1].toLowerCase(), { create: statementAt(sql, match.index!), alters: [] });
    // Every ALTER TABLE: an ADD COLUMN can follow other actions, and COLUMN may be left out.
    for (const match of sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s/gi)) {
      const entry = tables.get(match[1].toLowerCase());
      if (entry) entry.alters.push(statementAt(sql, match.index!));
    }
    // Functions in file order: a renamed function (ALTER FUNCTION … RENAME TO) keeps the body it had then.
    const steps = [
      ...[...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi)]
        .map(match => ({ index: match.index!, name: match[1].toLowerCase(), to: "" })),
      ...[...sql.matchAll(/alter\s+function\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\([^)]*\)\s*rename\s+to\s+"?([a-z_][a-z0-9_]*)"?/gi)]
        .map(match => ({ index: match.index!, name: match[1].toLowerCase(), to: match[2].toLowerCase() })),
    ].sort((a, b) => a.index - b.index);
    for (const step of steps) {
      if (!step.to) { functions.set(step.name, statementAt(sql, step.index)); continue; }
      const body = functions.get(step.name);
      if (body) functions.set(step.to, body.replace(new RegExp(`(function\\s+(?:public\\.)?"?)${step.name}("?\\s*\\()`, "i"), `$1${step.to}$2`));
    }
    for (const match of sql.matchAll(/create\s+type\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s+as\b/gi))
      types.set(match[1].toLowerCase(), statementAt(sql, match.index!));
    for (const match of sql.matchAll(/create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi))
      views.set(match[1].toLowerCase(), statementAt(sql, match.index!));
    // ON CONFLICT targets need the unique indexes a table got after its CREATE.
    for (const match of sql.matchAll(/create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(?:concurrently\s+)?"?[a-z_0-9]+"?\s+on\s+(?:only\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      const entry = tables.get(match[1].toLowerCase());
      if (entry) entry.alters.push(statementAt(sql, match.index!));
    }
  }
  return { tables, functions, types, views, identities };
}

/** Columns only: constraints, references, checks and generated expressions are dropped. */
function columnsOnly(create: string, table: string) {
  const open = create.indexOf("(");
  const body = create.slice(open + 1, create.lastIndexOf(")"));
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of body) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  const keys: string[] = [];
  const columns = parts.flatMap(part => {
    const line = part.replace(/--[^\n]*/g, "").trim();
    // Primary keys and unique constraints stay: SQL functions write with ON CONFLICT on them.
    const key = /^(?:constraint\s+"?[a-z_0-9]+"?\s+)?(primary\s+key|unique)\s*(\([^)]*\))/i.exec(line);
    if (key) { keys.push(`${key[1]} ${key[2]}`); return []; }
    if (!line || /^(constraint|primary\s+key|unique|foreign\s+key|check|exclude|like)\b/i.test(line)) return [];
    const match = /^"?([a-z_][a-z0-9_]*)"?\s+([\s\S]+)$/i.exec(line);
    if (!match) return [];
    let type = match[2].split(/\s+(?=default\b|not\b|null\b|references\b|check\b|generated\b|primary\b|unique\b|constraint\b|collate\b)/i)[0].trim();
    type = type.replace(/\bpublic\./gi, "").replace(/\bextensions\./gi, "");
    if (/^(vector|halfvec)\b/i.test(type)) type = type.replace(/^halfvec/i, "vector");
    else if (!/^(uuid|text|varchar|character|char|bigint|integer|int|int2|int4|int8|smallint|numeric|decimal|real|double|float|boolean|bool|jsonb|json|date|time|timestamp|timestamptz|interval|tsvector|bytea|serial|bigserial|inet|citext)\b/i.test(type))
      type = "text";
    const serial = /^(big)?serial\b/i.test(type);
    type = type.replace(/\bbigserial\b/i, "bigint").replace(/\bserial\b/i, "integer");
    const defaultMatch = /\bdefault\s+([\s\S]+?)(?:\s+(?:not\s+null|null|references|check|generated|primary|unique|constraint)\b|$)/i.exec(match[2]);
    const fallback = defaultMatch && !/public\.|nextval|auth\./i.test(defaultMatch[1]) ? ` default ${defaultMatch[1].trim()}` : "";
    // Serial columns and nextval defaults number rows like an identity does.
    const identity = serial || /generated\s+(always|by\s+default)\s+as\s+identity|nextval\(/i.test(match[2]) ? " generated by default as identity" : "";
    const inlineKey = /\bprimary\s+key\b/i.test(match[2]) ? " primary key" : /\bunique\b/i.test(match[2]) ? " unique" : "";
    return [`"${match[1].toLowerCase()}" ${type}${identity || fallback}${inlineKey}`];
  });
  return `create table if not exists public."${table}" (${[...columns, ...keys].join(", ")})`;
}

/**
 * A function that answers `exception when others` would hide an object this copy has not created yet (and say
 * "unavailable" where production finds it). Missing objects are raised instead, so the call creates them and runs again.
 */
function surfaceMissingObjects(definition: string) {
  return definition.replace(/\bexception(\s+)when\s+others\s+then\b/gi,
    "exception$1when undefined_function or undefined_table or undefined_object or undefined_column then raise; when others then");
}

function splitColumns(body: string) {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of body) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function inferType(column: string, values: unknown[]) {
  const value = values.find(item => item !== null && item !== undefined);
  if (TEXT_ARRAYS.has(column) && (value === undefined || Array.isArray(value))) return "text[]";
  if (value === undefined) return /_at$/.test(column) ? "timestamptz" : /(^id$|_id$)/.test(column) ? "uuid" : "text";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "bigint" : "double precision";
  if (typeof value === "object") return "jsonb";
  if (UUID.test(String(value))) return "uuid";
  if (TIME.test(String(value))) return "timestamptz";
  return "text";
}

function arrayLiteral(values: unknown[]) {
  return `{${values.map(item => `"${String(item).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

/** A column default the in-memory tables can apply themselves; identity and other expressions stay with the database. */
function constantDefault(expression: string): (() => unknown) | undefined {
  const text = expression.trim();
  if (/^(true|false)$/i.test(text)) { const value = text.toLowerCase() === "true"; return () => value; }
  if (/^-?\d+(\.\d+)?$/.test(text)) { const value = Number(text); return () => value; }
  if (/^\(?-?\d+(\.\d+)?\)?::(integer|bigint|smallint|numeric|real|double precision)$/i.test(text)) { const value = Number(text.replace(/[()]/g, "").split("::")[0]); return () => value; }
  if (/^(now\(\)|CURRENT_TIMESTAMP|timezone\('utc'(::text)?, now\(\)\))$/i.test(text)) return () => new Date().toISOString();
  if (/^gen_random_uuid\(\)$/i.test(text)) return () => randomUUID();
  if (/^ARRAY\[\]::/i.test(text)) return () => [];
  const literal = /^'((?:[^']|'')*)'::([a-z ]+)(\[\])?$/i.exec(text);
  if (!literal) return undefined;
  const raw = literal[1].replace(/''/g, "'");
  if (literal[3]) return raw === "{}" ? () => [] : undefined;
  if (/^jsonb?$/i.test(literal[2])) { try { const value = JSON.parse(raw); return () => structuredClone(value); } catch { return undefined; } }
  if (/^(text|character varying|character|citext)$/i.test(literal[2])) return () => raw;
  return undefined;
}

export class SqlSide {
  private db!: PGlite;
  private readonly schema = migrationSchema();
  private columns = new Map<string, Map<string, string>>();
  private functions = new Set<string>();
  readonly errors: string[] = [];

  async init() {
    const { createCareerResourceFixture } = await import("@/lib/career/resources/databaseFixture");
    this.db = await createCareerResourceFixture();
    // Production sessions run in UTC. PGlite takes the host's zone, so a default such as timezone('utc', now())
    // stored the UTC wall clock as local time, nine hours early on a Seoul machine.
    await this.db.exec("set timezone to 'UTC'");
    await this.refresh();
    // The resource fixture creates some tables with only the columns its own tests read.
    for (const table of [...this.columns.keys()]) await this.completeTable(table).catch(error => this.errors.push(`complete ${table}: ${error.message}`));
    for (const table of ["talent_opportunity_memberships", "company_intro_candidates", "talent_opportunity_tag", "talent_progress",
      "talent_educations", "talent_experiences", "talent_extras", "career_company_signal_checks"])
      await this.ensureTable(table).catch(error => this.errors.push(`ensure ${table}: ${error.message}`));
    // The resource fixture's own functions (test stubs such as read_career_internal_role_v1 returning null, and functions
    // as of the migrations it replays) give way to the definitions production runs today.
    for (const name of [...this.functions]) if (this.schema.functions.has(name))
      await this.replaceFunction(name).catch(error => this.errors.push(`replace ${name}: ${error.message}`));
    await this.surfaceFixtureFunctions();
    await this.refresh();
  }

  private async replaceFunction(name: string) {
    const sql = surfaceMissingObjects(this.schema.functions.get(name)!).replace(/^create\s+function\b/i, "create or replace function");
    const create = () => this.db.exec(`set check_function_bodies = off; ${sql}; set check_function_bodies = on;`.replace(/;\s*;/g, ";"));
    try { await create(); }
    catch {
      // Another return type or parameter names: the fixture's copy goes first.
      const copies = await this.db.query<{ signature: string }>(`select p.oid::regprocedure::text as signature from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [name]);
      for (const { signature } of copies.rows) await this.db.exec(`drop function if exists ${signature}`);
      await create();
    }
  }

  /** Adds the columns a table's full definition has and the fixture's copy lacks. */
  private async completeTable(table: string) {
    const entry = this.schema.tables.get(table);
    if (!entry) return;
    const definition = columnsOnly(entry.create, table);
    const have = this.columns.get(table) ?? new Map();
    for (const column of splitColumns(definition.slice(definition.indexOf("(") + 1, definition.lastIndexOf(")")))) {
      // Keys the fixture's copy lacks: ON CONFLICT in the SQL functions needs them (the table is empty here).
      if (/^(primary key|unique) \(/i.test(column)) {
        await this.db.exec(`alter table public."${table}" add ${column}`).catch(() => {});
        continue;
      }
      const name = /^"([^"]+)"/.exec(column)?.[1];
      if (!name) continue;
      const inline = / (primary key|unique)$/i.exec(column)?.[1];
      if (inline && have.has(name)) await this.db.exec(`alter table public."${table}" add ${inline} ("${name}")`).catch(() => {});
      // The fixture's own copy may type a JSON column as text; SQL that reads it with ->> needs jsonb.
      if (have.get(name) === "text" && /^"[^"]+" jsonb?\b/i.test(column))
        await this.db.exec(`alter table public."${table}" alter column "${name}" drop default, alter column "${name}" type jsonb using null`).catch(() => {});
      // A key the functions insert without (talent_profiles.id) needs the definition's default.
      const fallback = / default (.+)$/i.exec(column.replace(/ (primary key|unique)$/i, ""))?.[1];
      if (have.has(name) && fallback) await this.db.exec(`alter table public."${table}" alter column "${name}" set default ${fallback}`).catch(() => {});
      if (have.has(name)) continue;
      await this.db.exec(`alter table public."${table}" add column if not exists ${column.replace(" generated by default as identity", "").replace(/ (primary key|unique)$/, "")}`).catch(() => {});
    }
    await this.addAlteredColumns(table, entry.alters);
  }

  /** Later ADD COLUMNs and unique indexes of a table, in migration order; then the columns it numbers itself. */
  private async addAlteredColumns(table: string, alters: string[]) {
    await this.addAlters(table, alters);
    for (const column of this.schema.identities.get(table) ?? [])
      await this.db.exec(`alter table public."${table}" alter column "${column}" add generated by default as identity`).catch(() => {});
  }

  private async addAlters(table: string, alters: string[]) {
    for (const alter of alters) {
      if (/^alter table public\."[^"]+" add (primary key|unique)\b/i.test(alter)) {
        await this.db.exec(alter).catch(() => {});
        continue;
      }
      if (/^create\s+unique\s+index/i.test(alter)) {
        await this.db.exec(alter.replace(/\bconcurrently\b/i, "")).catch(() => {});
        continue;
      }
      for (const match of alter.matchAll(/\badd\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?!constraint\b|primary\b|unique\b|foreign\b|check\b|exclude\b)"?([a-z_][a-z0-9_]*)"?\s+([^,;]+)/gi)) {
        const created = columnsOnly(`(${match[1]} ${match[2]})`, table);
        const column = created.slice(created.indexOf("(") + 1, created.lastIndexOf(")")).replace(/ (primary key|unique)$/, "");
        if (column) await this.db.exec(`alter table public."${table}" add column if not exists ${column}`).catch(() => {});
      }
    }
  }

  private async refresh() {
    const result = await this.db.query<{ table_name: string; column_name: string; data_type: string; udt_name: string; column_default: string | null }>(
      `select c.table_name,c.column_name,c.data_type,c.udt_name,c.column_default from information_schema.columns c
        join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
        where c.table_schema='public'`);
    this.columns = new Map();
    this.defaults = new Map();
    for (const row of result.rows) {
      const table = this.columns.get(row.table_name) ?? new Map<string, string>();
      table.set(row.column_name, row.data_type === "ARRAY" ? `${row.udt_name.replace(/^_/, "")}[]` : row.data_type === "USER-DEFINED" ? row.udt_name : row.data_type);
      this.columns.set(row.table_name, table);
      const value = row.column_default == null ? undefined : constantDefault(row.column_default);
      if (value) this.defaults.set(row.table_name, { ...this.defaults.get(row.table_name), [row.column_name]: value });
    }
    const procs = await this.db.query<{ proname: string }>("select proname from pg_proc where pronamespace='public'::regnamespace");
    this.functions = new Set(procs.rows.map(row => row.proname));
    const keys = await this.db.query<{ table_name: string; column_name: string }>(`select tc.table_name, kcu.column_name
      from information_schema.table_constraints tc join information_schema.key_column_usage kcu
        on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema and kcu.table_name = tc.table_name
      where tc.table_schema = 'public' and tc.constraint_type = 'PRIMARY KEY' order by tc.table_name, kcu.ordinal_position`);
    this.primaryKeys = new Map();
    for (const row of keys.rows) this.primaryKeys.set(row.table_name, [...(this.primaryKeys.get(row.table_name) ?? []), row.column_name]);
  }

  private primaryKeys = new Map<string, string[]>();
  private defaults = new Map<string, Record<string, () => unknown>>();

  /** The values the database fills in for columns an insert leaves out (constant defaults, now(), gen_random_uuid()). */
  defaultsOf(table: string, row: Row): Row {
    const out: Row = {};
    for (const [column, value] of Object.entries(this.defaults.get(table) ?? {})) if (!(column in row)) out[column] = value();
    return out;
  }

  /** The columns that identify a row: known app keys, else the table's primary key, else `id`. */
  private keysOf(table: string, rows: Row[]) {
    return KEYS[table] ?? this.primaryKeys.get(table) ?? (rows.some(row => "id" in row) ? ["id"] : []);
  }

  canRun(name: string) {
    return this.functions.has(name) || this.schema.functions.has(name);
  }

  async close() {
    await this.db.close().catch(() => {});
  }

  private async ensureTable(table: string) {
    if (this.columns.has(table)) return;
    const entry = this.schema.tables.get(table);
    if (!entry) throw new Error(`no migration creates ${table}`);
    await this.db.exec(columnsOnly(entry.create, table));
    await this.addAlteredColumns(table, entry.alters);
    await this.refresh();
  }

  /** Bodies are checked when called, not when created: what they need is created on first use. */
  private async ensureFunction(name: string) {
    const sql = this.schema.functions.get(name);
    if (!sql) throw new Error(`no migration creates function ${name}`);
    await this.db.exec(`set check_function_bodies = off; ${surfaceMissingObjects(sql)}; set check_function_bodies = on;`.replace(/;\s*;/g, ";"));
    await this.refresh();
  }

  /** The same for the functions the resource fixture created itself. */
  private async surfaceFixtureFunctions() {
    const result = await this.db.query<{ definition: string }>(`select pg_get_functiondef(p.oid) as definition from pg_proc p
      join pg_language l on l.oid = p.prolang where p.pronamespace = 'public'::regnamespace and l.lanname = 'plpgsql' and p.prosrc ~* 'when\\s+others'`);
    for (const row of result.rows)
      await this.db.exec(`set check_function_bodies = off; ${surfaceMissingObjects(row.definition)}; set check_function_bodies = on;`)
        .catch(error => this.errors.push(`surface ${row.definition.slice(0, 80)}: ${error.message}`));
  }

  private async ensureType(name: string) {
    const sql = this.schema.types.get(name);
    if (!sql) throw new Error(`no migration creates type ${name}`);
    await this.db.exec(sql);
  }

  /**
   * Copies the in-memory rows of every table both stores have into PGlite. Foreign keys and triggers are
   * off while copying (replica role): the rows are a snapshot of one state, not a sequence of writes.
   */
  private async push(admin: EvalAdmin) {
    await this.db.exec("set session_replication_role = replica");
    try { await this.pushRows(admin); }
    finally { await this.db.exec("set session_replication_role = origin"); }
    await this.fillDerived();
  }

  /**
   * Tables production keeps from company_roles by trigger, which the replica copy skipped: role_search is what every
   * posting search reads, so without it each search came back with no postings (12/17 model comparison). Filled the
   * way production backfills it (role_search_fill, migration 20261130190000), one role-id prefix at a time.
   */
  private async fillDerived() {
    const exists = await this.db.query<{ ok: boolean }>("select to_regclass('public.role_search') is not null as ok");
    if (!exists.rows[0]?.ok || !this.schema.functions.has("role_search_fill")) return;
    for (const name of ["external_role_has_type", "role_search_fill"]) if (!this.functions.has(name)) {
      await this.replaceFunction(name).catch(error => this.errors.push(`replace ${name}: ${error.message}`));
      this.functions.add(name);
    }
    // The fill reads the keyword vector the posting writers keep; a store copied without it gets it as push makes it.
    if (!this.columns.get("company_roles")?.has("opportunity_search_tsv")) {
      await this.db.exec(`alter table public.company_roles add column if not exists opportunity_search_tsv tsvector;
        update public.company_roles set opportunity_search_tsv=to_tsvector('simple',coalesce(name,'')||' '||coalesce(description,'')||' '||coalesce(location_text,''))`)
        .then(() => this.columns.get("company_roles")?.set("opportunity_search_tsv", "tsvector"))
        .catch(error => this.errors.push(`company_roles keyword vector: ${error.message}`));
    }
    await this.db.exec("delete from public.role_search");
    for (const prefix of "0123456789abcdef")
      await this.db.query("select public.role_search_fill($1)", [prefix]).catch(error => this.errors.push(`role_search fill ${prefix}: ${error.message}`));
  }

  private async pushRows(admin: EvalAdmin) {
    for (const [table, columns] of this.columns) {
      const all = admin.tables[table];
      if (!all) continue;
      // One row per key: the in-memory store does not enforce primary keys.
      const keys = this.keysOf(table, all);
      const rows = keys.length ? [...new Map(all.map(row => [keys.map(key => String(row[key])).join("|"), row])).values()] : all;
      for (const row of rows) for (const [key, value] of Object.entries(row)) {
        if (columns.has(key) || value === undefined || /[^a-z0-9_]/.test(key)) continue;
        // An embedded resource (company_roles.company_workspace) is not a column.
        if (value && typeof value === "object" && !Array.isArray(value) && admin.tables[key]) continue;
        const type = inferType(key, rows.map(item => item[key]));
        await this.db.exec(`alter table public."${table}" add column if not exists "${key}" ${type}`);
        columns.set(key, type === "text[]" ? "text[]" : type);
      }
      await this.db.exec(`delete from public."${table}"`);
      for (const row of rows) {
        const names = Object.keys(row).filter(key => columns.has(key) && row[key] !== undefined);
        if (!names.length) continue;
        const values = names.map(key => {
          const value = row[key], type = columns.get(key)!;
          if (value === null) return null;
          if (type.endsWith("[]")) return arrayLiteral(Array.isArray(value) ? value : [value]);
          if (type === "jsonb" || type === "json") return JSON.stringify(value);
          if (type === "vector") return Array.isArray(value) ? `[${value.join(",")}]` : value;
          if (typeof value === "object") return JSON.stringify(value);
          return value;
        });
        await this.db.query(`insert into public."${table}" (${names.map(key => `"${key}"`).join(",")}) overriding system value values (${names.map((_, i) => `$${i + 1}`).join(",")})`, values)
          .catch(error => this.errors.push(`push ${table}: ${error.message}`));
      }
      // A row the SQL side adds next is numbered after every row copied in, as production's sequence would be.
      if (/^(integer|bigint|smallint)$/.test(columns.get("id") ?? ""))
        await this.db.exec(`select setval(pg_get_serial_sequence('public."${table}"', 'id'), greatest((select max(id) from public."${table}"), 1))`).catch(() => {});
      if (columns.has("opportunity_search_tsv"))
        await this.db.exec(`update public."${table}" set opportunity_search_tsv=to_tsvector('simple',coalesce(name,'')||' '||coalesce(description,'')||' '||coalesce(location_text,''))`).catch(() => {});
    }
  }

  /** Every keyed row PGlite holds, by table and key, as JSON: taken right after a push. */
  private async snapshot() {
    const out = new Map<string, Map<string, Row>>();
    for (const [table] of this.columns) {
      const result = await this.db.query<Row>(`select * from public."${table}"`, [], { parsers: { 1700: Number } });
      const rows = result.rows.map(row => JSON.parse(JSON.stringify(row)) as Row);
      const keys = this.keysOf(table, rows);
      if (!keys.length) continue;
      out.set(table, new Map(rows.map(row => [keys.map(key => String(row[key])).join("|"), row])));
    }
    return out;
  }

  /**
   * Copies back only what the SQL call changed (rows and fields that differ from the snapshot taken after
   * the push). Other work goes on in memory while a call runs; copying whole rows would undo it.
   */
  private async pull(admin: EvalAdmin, before: Map<string, Map<string, Row>>) {
    const after = await this.snapshot();
    for (const [table, rows] of after) {
      const earlier = before.get(table) ?? new Map<string, Row>();
      const keys = this.keysOf(table, [...rows.values()]);
      const matches = (row: Row, key: string) => keys.map(column => String(row[column])).join("|") === key;
      for (const [key, row] of rows) {
        const old = earlier.get(key);
        if (old && JSON.stringify(old) === JSON.stringify(row)) continue;
        const target = (admin.tables[table] ??= []);
        const existing = target.find(item => matches(item, key));
        if (!existing) {
          target.push(row);
          admin.log.push({ table, op: "insert(sql)", rows: [row] });
          continue;
        }
        const changed: Row = {};
        for (const [column, value] of Object.entries(row))
          if (!old || JSON.stringify(old[column]) !== JSON.stringify(value)) changed[column] = value;
        Object.assign(existing, changed);
        admin.log.push({ table, op: "update(sql)", rows: [existing], values: changed });
      }
      for (const [key] of earlier) if (!rows.has(key) && admin.tables[table])
        admin.tables[table] = admin.tables[table].filter(item => !matches(item, key));
    }
  }

  private async withRetry<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await work(); }
      catch (error: any) {
        const message = String(error?.message ?? error);
        if (process.env.HARPER_EVAL_DEBUG) console.error("[sql-retry]", attempt, message.slice(0, 200));
        const relation = /relation "(?:public\.)?([a-z_0-9]+)" does not exist/.exec(message)?.[1];
        const fn = /function (?:public\.)?([a-z_0-9]+)\(/.exec(message)?.[1];
        const type = /type "(?:public\.)?([a-z_0-9]+)" does not exist/.exec(message)?.[1];
        // Creating the missing object can itself need another one (a view over a table not built yet),
        // so each creation runs inside the same retry.
        if (attempt < 40 && relation && this.schema.tables.has(relation)) { await this.withRetry(() => this.ensureTable(relation)); continue; }
        if (attempt < 40 && relation && this.schema.views.has(relation)) {
          await this.withRetry(() => this.db.exec(`set check_function_bodies = off; ${this.schema.views.get(relation)}`));
          await this.refresh();
          continue;
        }
        if (attempt < 40 && type && this.schema.types.has(type)) { await this.withRetry(() => this.ensureType(type)); continue; }
        // A table's row type ("type public.external_recommendation_runs") exists once the table does.
        if (attempt < 40 && type && this.schema.tables.has(type) && !this.columns.has(type)) { await this.withRetry(() => this.ensureTable(type)); continue; }
        if (attempt < 40 && fn && message.includes("does not exist") && this.schema.functions.has(fn)) { await this.withRetry(() => this.ensureFunction(fn)); continue; }
        throw error;
      }
    }
  }

  /**
   * One call at a time: a model's parallel tool calls would otherwise interleave their copies. A call made
   * from inside a running one (a transaction callback that calls an RPC) runs in place instead of waiting.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly inside = new AsyncLocalStorage<boolean>();
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.inside.getStore()) return work();
    const run = () => this.inside.run(true, work);
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  /**
   * The direct Postgres clients send SQL here like the other SQL, with their driver's value parsing:
   * internalScoring/database.ts (agent contacts, internal scoring) by default, the `postgres` package
   * (internal role search, company pages) with its own parsers.
   */
  async direct<T>(admin: EvalAdmin, work: (query: (text: string, params?: unknown[]) => Promise<Row[]>) => Promise<T>, transactional: boolean,
    driverParsers?: Record<number, (value: string) => unknown>): Promise<T> {
    const { pythonTimestamp } = await import("@/lib/career/matching/internalScoring/database");
    const parsers = driverParsers ?? {
      1184: pythonTimestamp, 1082: (value: string) => value, 1700: Number, 20: Number,
      114: (value: string) => JSON.parse(value), 3802: (value: string) => JSON.parse(value),
    };
    const open = this.transactionScope.getStore();
    if (open) return work(async (text, params = []) => (await open.query<Row>(text, params as any[], { parsers })).rows);
    return this.exclusive(() => this.withRetry(async () => {
      await this.push(admin);
      const before = await this.snapshot();
      const result = transactional
        ? await this.db.transaction(async tx => this.transactionScope.run(tx, () =>
          work(async (text, params = []) => (await tx.query<Row>(text, params as any[], { parsers })).rows)))
        : await work(async (text, params = []) => (await this.db.query<Row>(text, params as any[], { parsers })).rows);
      await this.pull(admin, before);
      return result;
    }));
  }

  /**
   * SQL that code sends while a direct transaction is open (an RPC inside it) runs on that transaction, as one
   * PGlite connection cannot serve another query until the transaction ends; production sends it on another
   * connection. The rows were copied in when the transaction began and what changed is copied back when it ends.
   * A missing object fails the transaction, and the outer call creates it and runs again.
   */
  private readonly transactionScope = new AsyncLocalStorage<Transaction>();

  inTransaction() {
    return Boolean(this.transactionScope.getStore());
  }

  async rawSql(admin: EvalAdmin, sql: string, limit = 1000) {
    const query = (conn: PGlite | Transaction) =>
      conn.query<Row>(`select * from (${sql.replace(/;\s*$/, "")}) q limit ${Number(limit) || 1000}`, [], { parsers: { 1700: Number } });
    // execute_raw_sql returns one jsonb: the page's rows aggregated (jsonb_agg), as a one-element set.
    const open = this.transactionScope.getStore();
    if (open) return [JSON.parse(JSON.stringify((await query(open)).rows))];
    return this.exclusive(() => this.withRetry(async () => {
      await this.push(admin);
      const before = await this.snapshot();
      const result = await query(this.db);
      await this.pull(admin, before);
      return [JSON.parse(JSON.stringify(result.rows))];
    }));
  }

  async rpc(admin: EvalAdmin, name: string, args: Row) {
    const call = async (conn: PGlite | Transaction) => {
      const fields = Object.keys(args);
      const params = Object.values(args).map(value => value !== null && typeof value === "object" && !Array.isArray(value) ? JSON.stringify(value)
        : Array.isArray(value) && value.some(item => item && typeof item === "object") ? JSON.stringify(value) : value);
      const result = await conn.query<{ value: unknown }>(
        `select to_jsonb(public."${name}"(${fields.map((key, i) => `"${key}" := $${i + 1}`).join(",")})) as value`, params);
      const multiple = (await conn.query<{ multiple: boolean }>(
        "select bool_or(proretset) as multiple from pg_proc where pronamespace='public'::regnamespace and proname=$1", [name])).rows[0]?.multiple;
      return JSON.parse(JSON.stringify(multiple ? result.rows.map(row => row.value) : result.rows[0]?.value ?? null));
    };
    const open = this.transactionScope.getStore();
    if (open) return call(open);
    return this.exclusive(() => this.withRetry(async () => {
      if (!this.functions.has(name)) await this.ensureFunction(name);
      await this.push(admin);
      const before = await this.snapshot();
      const value = await call(this.db);
      await this.pull(admin, before);
      return value;
    }));
  }
}
