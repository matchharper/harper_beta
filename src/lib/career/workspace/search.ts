/**
 * search: locations, never answers (README "읽기와 맥락 계약" 3). Word matches come from each
 * adapter over the same renderer `read` uses, so a hit's lines can be read as they are. Meaning
 * matches come from the Memory embeddings (`match_talent_context_memories`). Dated records lose
 * rank with age (30-day half-life); facts the person said or confirmed do not.
 */
import { workspaceDeps } from "./deps";
import { WorkspaceError, errorText } from "./errors";
import { formatDay, normalizePath, UUID } from "./paths";
import { SEARCH_DEFAULT, SEARCH_MAX, formatCount, queryTerms } from "./readContract";
import { adaptersUnder, WORKSPACE_ADAPTERS } from "./registry";
import { companiesAdapter, companyFilePath, readCompanyRecords, readContextRows, unconfirmedSource, userModel, companyModel } from "./adapters/userContext";
import { renderRowFile } from "./rows";
import type { WorkspaceHit, WorkspaceQuery, WorkspaceScope } from "./types";

const HALF_LIFE_DAYS = 30;
/** Read only when the search names them: mail is an outside read, shared material spans every company. */
const NAMED_ONLY = new Set(["mail/", "calendar/", "shared/companies/", "skills/", "docs/", "tool-results/"]);

function decay(hit: WorkspaceHit, now: number) {
  if (!hit.dated || !hit.date) return hit.score;
  const age = (now - Date.parse(hit.date)) / 86_400_000;
  return Number.isFinite(age) && age > 0 ? hit.score * Math.pow(0.5, age / HALF_LIFE_DAYS) : hit.score;
}

async function resolveCompanyFilter(scope: WorkspaceScope, company: string) {
  const value = company.trim();
  if (UUID.test(value)) {
    const { data } = await (scope.admin.from("company_workspace" as never) as any).select("company_workspace_id,company_name").eq("company_workspace_id", value).maybeSingle();
    if (!data) throw new WorkspaceError(`Company ${value} is unavailable.`);
    return { id: value, name: String(data.company_name ?? "") };
  }
  const { resolveLinkedCompany } = await import("@/lib/career/companies/linked");
  try {
    const found = await resolveLinkedCompany(scope.admin, value, { register: false, talentId: scope.userId });
    return { id: found.id, name: found.name };
  } catch (error) {
    throw new WorkspaceError(errorText(error));
  }
}

/** Memory rows whose meaning is near the query, placed at their lines in USER.md or their company's file. */
async function semanticHits(scope: WorkspaceScope, query: WorkspaceQuery, limit: number): Promise<WorkspaceHit[]> {
  const deps = workspaceDeps(scope);
  const embedding = await deps.embed(query.query).catch(() => null);
  if (!embedding?.length) return [];
  const { TALENT_CONTEXT_EMBEDDING_MODEL } = await import("@/lib/talentOnboarding/talentContexts").catch(() => ({ TALENT_CONTEXT_EMBEDDING_MODEL: "text-embedding-3-small" }));
  const { data, error } = await (scope.admin.rpc as any)("match_talent_context_memories", {
    p_embedding_model: TALENT_CONTEXT_EMBEDDING_MODEL,
    p_match_count: limit,
    p_query_embedding: JSON.stringify(embedding),
    p_talent_id: scope.userId,
  });
  if (error || !Array.isArray(data) || !data.length) return [];
  const scores = new Map<number, number>(data.map((row: Record<string, unknown>) => [Number(row.ref), Number(row.score)]));
  const rows = await readContextRows(scope);
  const hits: WorkspaceHit[] = [];
  const user = userModel(rows, scope.timeZone);
  const userFile = renderRowFile(user.model);
  for (const item of user.items) {
    const score = scores.get(item.row.ref);
    const lines = userFile.rows.find(row => row.id === item.id);
    if (score === undefined || !lines || query.companyWorkspaceId) continue;
    hits.push({ path: "USER.md", startLine: lines.startLine, endLine: lines.endLine, date: item.row.updatedAt, excerpt: item.text.slice(0, 500), score, dated: Boolean(unconfirmedSource(item.row)) });
  }
  const linked = rows.filter(row => row.companyWorkspaceId && scores.has(row.ref) && (!query.companyWorkspaceId || row.companyWorkspaceId === query.companyWorkspaceId));
  if (linked.length) {
    const records = await readCompanyRecords(scope, [...new Set(linked.map(row => row.companyWorkspaceId!))]);
    for (const record of records.values()) {
      const { model, items } = companyModel(record, scope.timeZone);
      const file = renderRowFile(model);
      for (const item of items) {
        const score = scores.get(item.row.ref);
        const lines = file.rows.find(row => row.id === item.id);
        if (score === undefined || !lines) continue;
        hits.push({ path: companyFilePath(record), startLine: lines.startLine, endLine: lines.endLine, date: item.row.updatedAt, excerpt: item.text.slice(0, 500), score, dated: Boolean(unconfirmedSource(item.row)) });
      }
    }
  }
  return hits;
}

export async function searchWorkspace(scope: WorkspaceScope, input: { query: string; path?: string; since?: string; company?: string; limit?: number }) {
  const query = typeof input.query === "string" ? input.query.trim() : "";
  if (!query) throw new WorkspaceError("query is the words or meaning to look for.");
  const requested = Number(input.limit);
  const limit = Number.isFinite(requested) && requested >= 1 ? Math.min(Math.floor(requested), SEARCH_MAX) : SEARCH_DEFAULT;
  const path = input.path ? normalizePath(input.path).path : "";
  const since = input.since?.trim() ? Date.parse(input.since.trim()) : NaN;
  if (input.since?.trim() && !Number.isFinite(since)) throw new WorkspaceError(`since "${input.since}" is not a date.`);
  const company = input.company?.trim() ? await resolveCompanyFilter(scope, input.company) : null;
  const q: WorkspaceQuery = {
    query, path: path || undefined, since: input.since, company: input.company, limit,
    ...(company ? { companyWorkspaceId: company.id, companyName: company.name } : {}),
  };
  const named = path ? adaptersUnder(path) : WORKSPACE_ADAPTERS.filter(adapter => !NAMED_ONLY.has(adapter.prefix));
  const adapters = named
    .concat(company && !path ? WORKSPACE_ADAPTERS.filter(adapter => adapter.prefix === "shared/companies/") : [])
    .filter(adapter => adapter.search);
  // A place that was named and holds nothing to search (skills/, docs/) is said to be unsearched. Answered with
  // "no matches", a search for a tool's name in skills/ read as "no guidance exists": one email reply searched it
  // fifty times and never read the skill that was listed (a world run, 2026-12-23).
  const unsearched = path ? named.filter(adapter => !adapter.search).map(adapter => `${adapter.prefix} (its files are read, not searched: read ${adapter.prefix} lists them)`) : [];
  // With a company named, only files about that company match.
  const companyScoped = company ? adapters.filter(adapter => ["companies/", "records/recommendations/", "records/applications/", "records/messages/", "shared/companies/", "goals/", "notes/"].includes(adapter.prefix)) : adapters;
  const failed: string[] = [...unsearched];
  const memoryInScope = !path || ["USER.md", "companies", "companies/"].some(prefix => path === prefix || path.startsWith("companies/"));
  // Meaning is looked up while the files are searched for words; neither reads the other's result.
  const [lexical, semantic] = await Promise.all([
    Promise.all(companyScoped.map(async adapter => {
      try {
        return await adapter.search!(scope, q);
      } catch (error) {
        failed.push(`${adapter.prefix} (${error instanceof WorkspaceError ? error.message : "unavailable"})`);
        return [] as WorkspaceHit[];
      }
    })).then(found => found.flat()),
    memoryInScope && (!company || companyScoped.includes(companiesAdapter))
      ? semanticHits(scope, q, limit * 2).catch(() => [] as WorkspaceHit[]) : [] as WorkspaceHit[],
  ]);
  const merged = new Map<string, WorkspaceHit>();
  for (const hit of [...lexical, ...semantic]) {
    if (path && !(hit.path === path || hit.path.startsWith(path.endsWith("/") ? path : `${path}/`) || hit.path === path.replace(/\/$/, ""))) continue;
    if (Number.isFinite(since) && !(hit.date && Date.parse(hit.date) >= since)) continue;
    const key = `${hit.path}:${hit.startLine}`;
    const seen = merged.get(key);
    // A row found by both words and meaning counts both.
    merged.set(key, seen ? { ...seen, score: seen.score + hit.score, endLine: Math.max(seen.endLine, hit.endLine) } : hit);
  }
  const now = workspaceDeps(scope).now().getTime();
  const ranked = [...merged.values()].map(hit => ({ hit, rank: decay(hit, now) })).sort((a, b) => b.rank - a.rank).map(entry => entry.hit);
  const shown = ranked.slice(0, limit);
  const { words } = queryTerms(query);
  const head = !ranked.length && unsearched.length && !companyScoped.length
    ? `search "${query}" in ${path}: nothing was searched.`
    : !ranked.length
    ? `search "${query}"${path ? ` in ${path}` : ""}: no matches${words.length > 1 ? " for these words or their meaning" : ""}.`
    : ranked.length > shown.length
      ? `search "${query}"${path ? ` in ${path}` : ""} · ${formatCount(ranked.length)} hits · best ${shown.length} shown`
      : `search "${query}"${path ? ` in ${path}` : ""} · ${formatCount(ranked.length)} ${ranked.length === 1 ? "hit" : "hits"}`;
  const lines = shown.map(hit => [
    hit.startLine > 0 ? `${hit.path} lines ${hit.startLine}–${hit.endLine}` : hit.path,
    hit.date ? formatDay(hit.date, scope.timeZone) : "",
    hit.excerpt,
  ].filter(Boolean).join(" · "));
  return [head, ...lines, failed.length ? `Not searched: ${failed.join(", ")}.` : ""].filter(Boolean).join("\n");
}
