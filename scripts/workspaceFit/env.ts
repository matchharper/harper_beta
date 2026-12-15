/**
 * The frozen environment for docs/evaluation/career-workspace-fit: one real account read as it stood just
 * before the question, with every write held back.
 *
 * Installed as a fetch guard before any app module loads:
 * - Supabase GET/HEAD reads go to the database; rows made after the cutoff are left out and the workspace
 *   recommendation reads as it was recommended (not yet clicked).
 * - Supabase writes and unknown RPCs never leave the process. They answer with the row that was sent.
 * - Model calls go to the provider and are recorded per run.
 * - Other web reads are recorded the first time and replayed after (private/webcache). Other POSTs are refused.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

export const TASK_DIR = "docs/evaluation/career-workspace-fit";

export type Config = {
  userId: string;
  conversationId: string;
  roleId: string;
  companyWorkspaceId: string;
  recommendationId: string;
  recommendationMessageId: number;
  cutoff: string;
  recommendationBaseline: Record<string, string | null>;
  /** message_type defaults to "chat"; a button sends its own type (e.g. open_position_recommendation_request). */
  sourceMessage: { id: number; created_at: string; content: string; payload: Record<string, unknown>; message_type?: string };
  previousTurnRecord: Record<string, unknown> | null;
  questionTurnReplyIds: string[];
};

export const readConfig = (): Config => JSON.parse(readFileSync(`${TASK_DIR}/private/config.json`, "utf8"));

export type RunRecord = {
  modelCalls: Array<{ url: string; request: any; response: any; ms: number }>;
  heldWrites: Array<{ method: string; path: string; body: string }>;
  refused: string[];
  webMisses: number;
  webHits: number;
  /** Rows a run inserted (held back): later reads of the same run see them, as they would after a real write. */
  heldRows: Record<string, any[]>;
  heldForms: number;
};

export const runScope = new AsyncLocalStorage<RunRecord>();
export const newRecord = (): RunRecord => ({ modelCalls: [], heldWrites: [], refused: [], webMisses: 0, webHits: 0, heldRows: {}, heldForms: 0 });

/** A PostgREST ilike value (* or % for any run of characters) as a case-insensitive pattern over the whole value. */
const likePattern = (value: string) =>
  new RegExp(`^${value.split(/[*%]/).map(part => part.replace(/[\\^$.|?+()[\]{}]/g, "\\$&")).join(".*")}$`, "i");

/** Whether a held row passes a PostgREST filter list (eq, neq, in, is, ilike, gte, lte); select, order and paging aside. */
function matchesFilters(row: any, params: URLSearchParams) {
  for (const [column, expression] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(column)) continue;
    const dot = expression.indexOf(".");
    const op = expression.slice(0, dot);
    const value = expression.slice(dot + 1);
    // A column the insert left to its database default (is_deleted and the like) isn't known here: not a reason to drop it.
    if (!(column in row)) continue;
    const actual = row[column] === null ? null : String(row[column]);
    if (op === "eq" && actual !== value) return false;
    if (op === "neq" && actual === value) return false;
    if (op === "is" && !(value === "null" ? actual === null : actual === value)) return false;
    if (op === "in" && !value.replace(/^\(|\)$/g, "").split(",").map(item => item.replace(/^"|"$/g, "")).includes(actual ?? "")) return false;
    // saveFoundContacts looks a person up by name before it inserts or updates: without this every later person of
    // a lookup matched the first held row and was patched over it, so only one contact showed on the card.
    if (op === "ilike" && !(actual !== null && likePattern(value).test(actual))) return false;
    if (op === "gte" && !(actual !== null && actual >= value)) return false;
    if (op === "lte" && !(actual !== null && actual <= value)) return false;
  }
  return true;
}

/** Tables whose rows are dated by when they were made: nothing made after the cutoff is visible. */
const DATED = new Set([
  "talent_messages", "talent_external_operations", "talent_notes", "talent_contexts", "talent_context_revisions",
  "talent_opportunity_recommendation", "talent_conversation_summaries", "talent_activity_events", "company_datas",
  "logs", "talent_documents", "opportunity_discovery_run", "career_model_messages", "career_action_items", "talent_matchings",
  "external_recommendation_runs",
]);

/** Checked in the database: stable, or no write in the body. */
const READ_RPCS = new Set([
  "match_talent_context_memories", "read_career_internal_role_v1", "career_opportunity_list_revision",
  "set_timeout_and_execute_raw_sql", "read_talent_profile_v1", "career_read_public_company_targets_v1",
  "career_company_signals_v1", "read_talent_contact_history_v1", "career_company_facts_v1", "career_company_facts_v2",
  "career_read_company_datas_v2", "career_search_history_v1", "read_open_career_forms",
]);

const MODEL_HOSTS = new Set(["api.openai.com", "api.anthropic.com", "openrouter.ai"]);

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });

/** A trial change to what the model reads, before it is written into the product (scripts/workspaceFit/variants). */
export type Patch = (text: string) => string;

const patched = (value: any, patch: Patch): any => typeof value === "string" ? patch(value)
  : Array.isArray(value) ? value.map(item => patched(item, patch))
  : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "encrypted_content" ? item : patched(item, patch)]))
    : value;

export function installEnvironment(config: Config, options: { cutoff?: string; patch?: Patch } = {}) {
  const realFetch = globalThis.fetch;
  const supabaseOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
  const cutoff = options.cutoff ?? config.cutoff;
  const cacheDir = `${TASK_DIR}/private/webcache`;
  mkdirSync(cacheDir, { recursive: true });

  const asBaseline = (value: any): any => {
    if (Array.isArray(value)) return value.map(asBaseline);
    if (!value || typeof value !== "object") return value;
    if (value.id === config.recommendationId || (value.role_id === config.roleId && value.talent_id === config.userId && "recommended_at" in value)) {
      const next = { ...value };
      for (const [key, original] of Object.entries(config.recommendationBaseline)) if (key in next) next[key] = original;
      return next;
    }
    // The saved runtime state remembers the last reply; the one the question made is not there yet.
    if (value.state?.previous && config.questionTurnReplyIds.includes(value.state.previous.replyId)) {
      return { ...value, state: { ...value.state, previous: config.previousTurnRecord } };
    }
    return value;
  };

  const heldRow = (row: any) => row && typeof row === "object" && !Array.isArray(row)
    ? { id: randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), revision: 1, ...row }
    : row;

  async function database(url: URL, request: Request): Promise<Response> {
    const method = request.method.toUpperCase();
    const record = runScope.getStore();
    const path = url.pathname;
    if (path.startsWith("/rest/v1/rpc/")) {
      const name = path.slice("/rest/v1/rpc/".length);
      const body = method === "POST" ? await request.clone().text() : "";
      const rawSql = name === "set_timeout_and_execute_raw_sql" ? String(JSON.parse(body || "{}").sql_query ?? "") : "";
      const writes = /\b(insert\s+into|update\s+\S+\s+set|delete\s+from|truncate|alter\s+table|drop\s+table)\b/i.test(rawSql);
      // Open forms are read as they stand now: a form made after the cutoff (a later turn's review) is left out.
      if (name === "read_open_career_forms") {
        const response = await realFetch(request);
        if (!response.ok) return response;
        const rows = await response.json();
        return json(Array.isArray(rows) ? rows.filter(row => !row?.created_at || Date.parse(row.created_at) < Date.parse(cutoff)) : rows);
      }
      if (method === "GET" || method === "HEAD" || (READ_RPCS.has(name) && !writes)) {
        const response = await realFetch(request);
        if (process.env.REPLAY_LEAK_TRACE && response.ok) {
          const text = await response.clone().text();
          const late = [...text.matchAll(/"created_at":\s*"([^"]+)"/g)].filter(match => Date.parse(match[1]) >= Date.parse(cutoff)).length;
          if (late) process.stderr.write(`[leak] rpc ${name} ${late} rows after cutoff ${rawSql.slice(0, 200).replace(/\s+/g, " ")}\n`);
        }
        return response;
      }
      record?.heldWrites.push({ method, path, body: body.slice(0, 2000) });
      // A form saved by the run: answer as the database would, with the form's message row.
      if (name === "write_career_form") {
        const args = JSON.parse(body || "{}");
        const id = 900_000 + (record ? ++record.heldForms : 1);
        const formId = Number(args.p_form_id ?? id);
        const revision = args.p_action === "create" ? 1 : Number(args.p_expected_revision ?? 0) + 1;
        return json({ message: { id, role: "assistant", message_type: "career_form", content: args.p_content ?? "", user_id: args.p_user_id,
          conversation_id: args.p_conversation_id, created_at: new Date().toISOString(), payload: { ...(args.p_payload ?? {}), formId, revision, state: "open" } } });
      }
      // Nobody else is fetching here, so a refresh of a saved page proceeds as it would in production.
      if (name === "career_claim_public_fetch_v1") return json(true);
      // Saving a fetched public page: answer with the page already saved for that address, if any.
      if (name === "career_capture_public_source_v1") {
        const key = String(JSON.parse(body || "{}").p_resource_key ?? "");
        const lookup = new URL(`${supabaseOrigin}/rest/v1/documents`);
        lookup.searchParams.set("select", "id,current_observation_id,last_successful_check_at,source_fetched_at");
        lookup.searchParams.set("resource_key", `eq.${key}`);
        const found = (await (await realFetch(new Request(lookup, { headers: request.headers }))).json().catch(() => []))?.[0];
        const at = new Date().toISOString();
        return json({ documentId: found?.id ?? 0, observationId: found?.current_observation_id ?? randomUUID(),
          observedAt: found?.last_successful_check_at ?? at, lastSuccessfulCheckAt: found?.last_successful_check_at ?? at,
          sourceFetchedAt: found?.source_fetched_at ?? null, indexState: "indexed" });
      }
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.slice("/rest/v1/".length);
      if (method === "GET" || method === "HEAD") {
        // The question itself is not saved, so a read of that one message answers with it (the turn's stop check).
        if (table === "talent_messages" && url.searchParams.get("id") === `eq.${config.sourceMessage.id}`) {
          const row = { ...config.sourceMessage, user_id: config.userId, conversation_id: config.conversationId, role: "user", message_type: config.sourceMessage.message_type ?? "chat" };
          return json((request.headers.get("accept") ?? "").includes("vnd.pgrst.object") ? row : [row]);
        }
        // The run's own held rows are newer than the cutoff by nature; they match the read's own filters.
        const ownFilters = new URLSearchParams(url.searchParams);
        if (DATED.has(table)) url.searchParams.append("created_at", `lt.${cutoff}`);
        const response = await realFetch(new Request(url, { method, headers: request.headers, signal: request.signal }));
        if (method === "HEAD" || !response.ok) return response;
        const text = await response.text();
        if (process.env.REPLAY_LEAK_TRACE) {
          const late = [...text.matchAll(/"created_at":\s*"([^"]+)"/g)].filter(match => Date.parse(match[1]) >= Date.parse(cutoff)).length;
          if (late) process.stderr.write(`[leak] ${table} ${late} rows after cutoff ${url.search.slice(0, 200)}\n`);
        }
        const held = (record?.heldRows[table] ?? []).filter(row => matchesFilters(row, ownFilters));
        if (!text && !held.length) return new Response(text, { status: response.status, headers: response.headers });
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        headers.delete("content-encoding");
        let value = text ? JSON.parse(text) : [];
        if (held.length) value = Array.isArray(value) ? [...value, ...held] : value ?? held[0];
        return new Response(JSON.stringify(asBaseline(value)), { status: response.status, headers });
      }
      const body = await request.clone().text();
      record?.heldWrites.push({ method, path: `${path}${url.search}`, body: body.slice(0, 2000) });
      const sent = body ? JSON.parse(body) : {};
      const rows = (Array.isArray(sent) ? sent : [sent]).map(heldRow);
      if (record && method === "POST") (record.heldRows[table] ??= []).push(...rows);
      const wantsRows = (request.headers.get("prefer") ?? "").includes("return=representation");
      if (!wantsRows) return new Response(null, { status: method === "POST" ? 201 : 204 });
      const single = (request.headers.get("accept") ?? "").includes("vnd.pgrst.object");
      return json(single ? rows[0] : rows, method === "POST" ? 201 : 200);
    }
    // Signing a download link reads a file; every other storage or auth write is held.
    if (method === "GET" || method === "HEAD" || path.startsWith("/storage/v1/object/sign")) return realFetch(request);
    record?.heldWrites.push({ method, path, body: "" });
    return json({ Key: "held" });
  }

  async function web(url: URL, request: Request): Promise<Response> {
    const record = runScope.getStore();
    const method = request.method.toUpperCase();
    // Ashby's public job board reads a posting and its application form with a GraphQL POST that changes nothing, and
    // treg's people lookups (read_companies find_contacts) only read, at a few cents each.
    const search = url.hostname === "api.exa.ai" || (url.hostname === "jobs.ashbyhq.com" && url.pathname === "/api/non-user-graphql")
      || (url.hostname === "treg.to" && url.pathname.startsWith("/call/treg.people."));
    if (method !== "GET" && method !== "HEAD" && !search) {
      record?.refused.push(`${method} ${url.host}${url.pathname}`);
      return json({ error: "refused in the frozen experiment environment" }, 403);
    }
    const body = method === "POST" ? await request.clone().text() : "";
    const key = createHash("sha256").update(`${method} ${url.href}\n${body}`).digest("hex");
    const file = `${cacheDir}/${key}.json`;
    if (existsSync(file)) {
      if (record) record.webHits++;
      const saved = JSON.parse(readFileSync(file, "utf8"));
      return new Response(Buffer.from(saved.body, "base64"), { status: saved.status, headers: saved.headers });
    }
    if (record) record.webMisses++;
    const response = await realFetch(request);
    const bytes = Buffer.from(await response.arrayBuffer());
    const headers = { "content-type": response.headers.get("content-type") ?? "application/octet-stream" };
    if (response.ok) writeFileSync(file, JSON.stringify({ url: url.href, request: body, status: response.status, headers, body: bytes.toString("base64") }));
    return new Response(bytes, { status: response.status, headers });
  }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input as any, init);
    const url = new URL(request.url);
    if (url.origin === supabaseOrigin) return database(url, request);
    if (MODEL_HOSTS.has(url.hostname)) {
      const record = runScope.getStore();
      let body = request.method === "POST" ? await request.clone().text() : "";
      let outgoing = request;
      if (options.patch && url.pathname.endsWith("/responses")) {
        const sent = JSON.parse(body);
        sent.input = patched(sent.input, options.patch);
        body = JSON.stringify(sent);
        const headers = new Headers(request.headers);
        headers.delete("content-length");
        outgoing = new Request(url, { method: request.method, headers, body, signal: request.signal });
      }
      const started = Date.now();
      const response = await realFetch(outgoing);
      if (record && !url.pathname.includes("embeddings")) {
        const text = await response.clone().text();
        let parsed: any = text, sent: any = body;
        try { parsed = JSON.parse(text); } catch {}
        try { sent = JSON.parse(body); } catch {}
        record.modelCalls.push({ url: url.origin + url.pathname, request: sent, response: parsed, ms: Date.now() - started });
      }
      return response;
    }
    return web(url, request);
  }) as typeof fetch;
}
