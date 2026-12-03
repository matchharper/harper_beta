import { runDetached } from "@/lib/server/runDetached";
import { roleTitleNeighborsSql } from "./roleTitleSearchSql";
import { buildFilterFirstRoleSql } from "./filterFirstSql";
import { buildRoleTableSearchSql, roleSearchRowsSql } from "./roleSearchSql";
import { z } from "zod";
import { searchTitleText } from "./searchTitles";
import { type V2SearchPlan } from "./countries";
import { recordDirectUsage } from "./usage";
import {
  sqlLiteral,
  flattenRpcRows,
  type RawRoleRow,
} from "../talentOnboarding/jobPostingRecommendations";
import type { TalentAdminClient } from "../talentOnboarding/admin";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export class TitleEmbeddingHttpError extends Error {
  constructor(readonly status: number) {
    super(`Title embedding HTTP ${status}`);
  }
}
export async function embedTitles(
  titles: string[],
  signal?: AbortSignal,
  onUsage?: (usage: unknown, elapsedMs: number) => void
): Promise<number[][]> {
  if (!titles.length) return [];
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("Missing OpenAI embedding credential");
  const began = Date.now();
  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: EMBEDDING_MODEL,
      input: titles,
      dimensions: 1536,
    }),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(45_000)])
      : AbortSignal.timeout(45_000),
  });
  const body = await response.json();
  if (!response.ok) throw new TitleEmbeddingHttpError(response.status);
  onUsage?.(body.usage, Date.now() - began);
  const embeddedMs = Date.now() - began;
  runDetached("embedding usage", () => recordDirectUsage("embeddings", EMBEDDING_MODEL, body.usage, embeddedMs));
  const rows = (body.data ?? []).sort((a: any, b: any) => a.index - b.index);
  if (rows.length !== titles.length) throw new Error("Missing title embedding");
  return rows.map((r: any) => {
    if (
      !Array.isArray(r.embedding) ||
      r.embedding.length !== 1536 ||
      !r.embedding.every(
        (n: unknown) => typeof n === "number" && Number.isFinite(n)
      )
    )
      throw new Error("Invalid title embedding");
    return r.embedding as number[];
  });
}
export function embedSearchTitles(
  titles: string[],
  signal?: AbortSignal,
  onUsage?: (usage: unknown, elapsedMs: number) => void
) {
  return embedTitles([searchTitleText(titles)], signal, onUsage);
}

export type TitleNeighbor = {
  title_key: string;
  title: string;
  distance: number;
};
export function titleNeighborsSql(rows: TitleNeighbor[]) {
  return `SELECT * FROM jsonb_to_recordset(${sqlLiteral(JSON.stringify(rows))}::jsonb) AS n(title_key text,title text,distance double precision)`;
}
// ANN and role expansion each have their own bounded read. Combining both can
// exceed the RPC timeout even when each stage finishes within its budget.
export async function fetchTitleNeighbors(
  admin: TalentAdminClient,
  vector: number[],
  signal?: AbortSignal,
  onSql?: (sql: string) => void
) {
  if (vector.length !== 1536 || !vector.every(Number.isFinite))
    throw new Error("Invalid vector");
  const sql = `SELECT coalesce(jsonb_agg(n),'[]'::jsonb) AS title_neighbors FROM (
      ${roleTitleNeighborsSql(sqlLiteral(JSON.stringify(vector)))}) n`;
  onSql?.(sql);
  const request = admin.rpc(
    "search_external_roles_v2" as never,
    {
      // One JSON row avoids PostgREST's result-row cap truncating the 5,000 titles.
      p_sql: sql,
    } as never
  );
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw new Error(`External title search: ${error.message}`);
  return z
    .array(
      z.object({
        title_key: z.string(),
        title: z.string(),
        distance: z.number().finite(),
      })
    )
    .parse(flattenRpcRows(data));
}

export { eligibilitySql, ROLE_SELECT, ROLE_JOINS } from "./roleSql";
export function buildHybridSql(args: {
  plan: V2SearchPlan;
  vectors: number[][];
  userId: string;
  blockedCompanies: string[];
  limit: 200 | 500;
  template?: boolean;
  targetSalaryKrw?: number | null;
  salaryWeight?: number;
  listOnly?: boolean;
}) {
  if (args.vectors.length !== 1)
    throw new Error("Expected one combined search-title embedding");
  return buildFilterFirstRoleSql({ ...args, vector: args.vectors[0] });
}
export async function executeSql<T = RawRoleRow>(
  admin: TalentAdminClient,
  sql: string,
  limit = 500
): Promise<T[]> {
  const { data, error } = await admin.rpc(
    "set_timeout_and_execute_raw_sql" as never,
    { sql_query: sql, limit_num: limit, offset_num: 0, page_idx: 0 } as never
  );
  if (error) throw new Error(error.message);
  return flattenRpcRows(data) as T[];
}
export async function retrieveRoles(args: {
  admin: TalentAdminClient;
  plan: V2SearchPlan;
  userId: string;
  blockedCompanies: string[];
  companyWorkspaceIds?: string[];
  limit?: number;
  excludeRoleIds?: string[];
  includePreviouslyRecommended?: boolean;
  excludeInternalCompanies?: boolean;
  unlimitedPerCompany?: boolean;
  asOf?: string | null;
  vectors?: number[][];
  targetSalaryKrw?: number | null;
  listOnly?: boolean;
  /** The evaluation's language: a posting with a summary in it is scored from the summary, so its text is not read. */
  summaryLanguage?: "ko" | "en";
  /** Called with the selected postings and their employers once they are chosen, before their text is read. */
  onRanked?: (refs: Array<{ role_id: string; company_workspace_id: string }>) => void;
  signal?: AbortSignal;
}) {
  // The RPC has a 50s DB budget. Do not race it with the admin client's
  // default 50s fetch abort; allow time for PostgREST to return its result.
  // Include embedding and at most one read-only retry in the 120s route budget.
  const budget = AbortSignal.timeout(110_000);
  const signal = args.signal ? AbortSignal.any([args.signal, budget]) : budget;
  signal.throwIfAborted();
  const vectors =
    args.vectors ?? (await embedSearchTitles(args.plan.roleTitles, signal));
  if (vectors.length !== 1)
    throw new Error("Expected one combined search-title embedding");
  signal.throwIfAborted();
  // The search table (exact comparison after the conditions) is the search; EXTERNAL_ROLE_SEARCH=hnsw
  // goes back to the per-condition HNSW indexes on company_roles until those are dropped.
  const table = process.env.EXTERNAL_ROLE_SEARCH !== "hnsw";
  if (table && !args.listOnly) return readRoleTableSearch(args, vectors[0], signal);
  const sql = table
    ? buildRoleTableSearchSql({ ...args, vector: vectors[0] })
    : buildFilterFirstRoleSql({ ...args, vector: vectors[0] });
  for (let attempt = 0; ; attempt++) {
    const requestDeadline = AbortSignal.timeout(table ? 25_000 : 60_000);
    // The API returns at most 1000 rows per response; a larger retrieval comes back as one JSON array.
    const { data, error } = await (args.admin.rpc as any)(
      table ? "career_search_role_table_v1"
        : (args.limit ?? 0) > 1000 ? "career_search_external_roles_rows_v1" : "search_external_roles_filter_first", { p_sql: sql })
      .abortSignal(AbortSignal.any([signal, requestDeadline]));
    // Caller cancellation and the total budget must never launch another read.
    signal.throwIfAborted();
    if (!error) return { rows: flattenRpcRows(data) as RawRoleRow[], sql };
    const timedOut =
      error.code === "57014" ||
      requestDeadline.aborted ||
      error.message.startsWith("AbortError:");
    if (attempt > 0 || !timedOut)
      throw new Error(`External role retrieval: ${error.message}`);
    console.warn(
      "[external-recommendations] retrying timed-out role retrieval",
      {
        code: error.code,
      }
    );
  }
}

/** Postings whose text one statement reads; a search reads its slices at once. */
const ROLE_TEXT_SLICE = 50;

/**
 * The search table's search in two steps: the selected IDs with their ranking values (memory-only, well
 * under a second), then the posting text for those IDs in slices read together, since a JD is a disk read
 * of company_roles' TOAST and one statement reads them one after another.
 */
async function readRoleTableSearch(args: Parameters<typeof retrieveRoles>[0], vector: number[], signal: AbortSignal) {
  const sql = buildRoleTableSearchSql({ ...args, vector, idsOnly: true });
  const call = async (query: string) => {
    for (let attempt = 0; ; attempt++) {
      const requestDeadline = AbortSignal.timeout(25_000);
      const { data, error } = await (args.admin.rpc as any)("career_search_role_table_v1", { p_sql: query })
        .abortSignal(AbortSignal.any([signal, requestDeadline]));
      signal.throwIfAborted();
      if (!error) return flattenRpcRows(data) as RawRoleRow[];
      const timedOut = error.code === "57014" || requestDeadline.aborted || error.message.startsWith("AbortError:");
      if (attempt > 0 || !timedOut) throw new Error(`External role retrieval: ${error.message}`);
    }
  };
  const ranked = await call(sql);
  // What follows the search can start on the employers while the postings' text is read.
  args.onRanked?.(ranked.flatMap((row: any) => row.role_id && row.company_workspace_id
    ? [{ role_id: String(row.role_id), company_workspace_id: String(row.company_workspace_id) }] : []));
  const ids = ranked.flatMap((row) => (row.role_id ? [String(row.role_id)] : []));
  const slices: string[][] = [];
  for (let i = 0; i < ids.length; i += ROLE_TEXT_SLICE) slices.push(ids.slice(i, i + ROLE_TEXT_SLICE));
  const texts = new Map((await Promise.all(slices.map((slice) => call(roleSearchRowsSql(slice, { summaryLanguage: args.summaryLanguage })))))
    .flat().map((row) => [String(row.role_id), row] as const));
  // Search order and ranking values from the search; a posting deleted in between is left out.
  const rows = ranked.flatMap((rank) => {
    const text = texts.get(String(rank.role_id));
    return text ? [{ ...text, ...rank } as RawRoleRow] : [];
  });
  return { rows, sql };
}
