import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatCompanyPersonalContext, readCompanyPersonalContext, type CompanyPersonalContext } from "../companies/personalContext";
import { assessmentRank, scoreForLlm } from "@/lib/externalRecommendationsV2/contract";
import { readCompanyFacts, formatCompanyFacts, type CompanyFacts } from "@/lib/career/companies/discovery";
import { withKnown, type KnownCompanies } from "@/lib/career/companies/card";
import { z } from "zod";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { mergeRunMetrics } from "./runMetrics";
import { getLocalizedRoleSummaryContent } from "@/lib/companyRoles/summary";
import { seniorityText } from "@/lib/companyRoles/seniority";

/**
 * A matching's pool: every option evaluated for it, numbered once. A search
 * result reports what it found that the pool did not have, how high the best
 * of it ranks against everything already evaluated, and which routes have been
 * tried, so the agent can judge whether looking further is likely to change
 * its recommendation.
 */
type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PoolKey = { roleId?: string | null; companyWorkspaceId?: string | null };
const keyOf = (k: PoolKey) => k.roleId ? `role:${k.roleId}` : `company:${k.companyWorkspaceId}`;

export type PoolEntry = { number: number; roleId: string | null; companyWorkspaceId: string | null; firstRunId: string | null; score: number | null };
/** Where a search's best new option ranks among the matching's available, scored options. */
export type NewRank = { number: number; rank: number; of: number };
export type Ledger = {
  search: number; evaluated: number; postings: number; companies: number; fresh: number;
  freshPostings?: number; freshCompanies?: number;
  bestNew?: NewRank | null; bestNewByAngle?: Record<string, NewRank>;
  angles: string[];
  /** Earlier ledgers recorded the three highest-scoring options instead. */
  topBefore?: number[]; topAfter?: number[];
};

function scoreOf(assessment: Row | null | undefined) {
  try { const s = assessmentRank(assessment); return Number.isFinite(s) ? s : null; } catch { return null; }
}

const poolEntries = (rows: unknown): PoolEntry[] => ((rows ?? []) as Row[]).map(r => ({ number: r.number, roleId: r.role_id,
  companyWorkspaceId: r.company_workspace_id, firstRunId: r.first_run_id, score: r.latest_score }));
async function readPool(admin: TalentAdminClient, matchingId: string): Promise<Array<PoolEntry & { angles: string[] }>> {
  const { data, error } = await db(admin, "talent_matching_candidates")
    .select("number,role_id,company_workspace_id,first_run_id,latest_score,angles").eq("matching_id", matchingId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Row[]).map(r => ({ ...poolEntries([r])[0], angles: Array.isArray(r.angles) ? r.angles.map(String) : [] }));
}

/** Options that cannot be the strongest any more are closed postings and ones the person declined. */
async function closedPostings(admin: TalentAdminClient, pool: PoolEntry[]) {
  // Ranks that matter for the stopping signal are near the top; check those postings.
  const roleIds = [...pool].filter(p => p.roleId && p.score != null).sort((a, b) => b.score! - a.score!).slice(0, 60).map(p => p.roleId!);
  const closed = roleIds.length ? await db(admin, "company_roles").select("role_id").in("role_id", roleIds)
    .or("is_expired.eq.true,status.in.(expired,closed,inactive,archived,ended)") : { data: [] };
  return ((closed.data ?? []) as Row[]).map(r => `role:${r.role_id}`);
}
async function declinedOptions(admin: TalentAdminClient, userId: string) {
  const declined = await db(admin, "talent_opportunity_recommendation").select("role_id,company_workspace_id")
    .eq("talent_id", userId).not("feedback", "is", null).neq("feedback", "like");
  return ((declined.data ?? []) as Row[]).map(r => keyOf({ roleId: r.role_id, companyWorkspaceId: r.company_workspace_id }));
}

const ranked = (pool: PoolEntry[], skip: Set<string>) => pool
  .filter(p => p.score != null && !skip.has(keyOf(p)))
  .sort((a, b) => (b.score! - a.score!) || a.number - b.number);
function bestNewRank(order: PoolEntry[], fresh: Set<string>): NewRank | null {
  const index = order.findIndex(p => fresh.has(keyOf(p)));
  return index < 0 ? null : { number: order[index].number, rank: index + 1, of: order.length };
}

/** What a search result shows of each option in its matching: its number, the search that found it first, its routes. */
export const MATCHING_CANDIDATE_COLUMNS = "number,role_id,company_workspace_id,first_run_id,angles";

/**
 * Records a completed search's evaluations in its matching and returns the ledger for it, with the matching's
 * options as numbered after it. The ledger is saved while the caller goes on; `ledgerSaved` settles once it
 * is stored (a failure is logged, and the ledger still answers this request).
 */
export async function recordSearchInPool(admin: TalentAdminClient, args: { userId: string; matchingId: string; run: Row }) {
  const { userId, matchingId, run } = args;
  const runId = z.string().uuid().parse(run.id), owner = z.string().uuid().parse(userId);
  // Reads that do not depend on what this search adds start together: its evaluations, the pool as it was, the
  // declined options and the searches of the matching so far.
  const [evaluations, before, declined, runs] = await Promise.all([
    // The search's evaluation IDs stay in the database. Of an assessment only what assessmentRank reads is
    // returned; an assessment without a numeric rank or a fit is scored as a whole, so it comes whole.
    executeSql<Row>(admin, `
      SELECT e.id, e.role_id, e.company_workspace_id,
        CASE WHEN jsonb_typeof(e.assessment->'rank')='number' OR jsonb_typeof(e.assessment->'fit') <> 'null'
          THEN jsonb_build_object('rank', e.assessment->'rank', 'fit', e.assessment->'fit') ELSE e.assessment END AS assessment
      FROM public.talent_external_evaluations e
      WHERE e.id = ANY(ARRAY(SELECT unnest(r.evaluation_ids) FROM public.external_recommendation_runs r
        WHERE r.id='${runId}'::uuid AND r.talent_id='${owner}'::uuid))`, 100_000),
    readPool(admin, matchingId),
    declinedOptions(admin, userId),
    db(admin, "external_recommendation_runs").select("id,created_at")
      .eq("matching_id", matchingId).eq("talent_id", userId).lte("created_at", run.created_at)
      .then(({ data }: { data: Row[] | null }) => data ?? []),
  ]);
  const angleMap: Record<string, string[]> = run.request?.angles ?? {};
  const roleAngle = run.request?.roleIds?.length && !run.request?.plan ? "roles" : "postings";
  const items = evaluations.map(e => ({
    roleId: e.role_id, companyWorkspaceId: e.role_id ? null : e.company_workspace_id,
    evaluationId: e.id, score: scoreOf(e.assessment),
    angles: e.role_id ? [roleAngle] : angleMap[e.company_workspace_id] ?? ["companies"],
  })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));

  const known = new Set(before.map(keyOf));
  // The scores after this search are the earlier pool's with this search's on top, so which top postings have
  // closed is checked while the search is recorded instead of after it.
  const itemOf = new Map(items.map(i => [keyOf(i), i]));
  const scored = [...before.map(p => ({ ...p, score: itemOf.get(keyOf(p))?.score ?? p.score })),
    ...items.filter(i => !known.has(keyOf(i))).map(i => ({ roleId: i.roleId, companyWorkspaceId: i.companyWorkspaceId, score: i.score }))];
  const closing = closedPostings(admin, scored as PoolEntry[]);
  closing.catch(() => undefined);
  // The function returns the matching's options as they are after this search.
  const { data: recorded, error } = await (admin.rpc as any)("career_record_matching_candidates_v1", {
    p_matching: matchingId, p_talent: userId, p_run: run.id, p_items: items,
  });
  if (error) throw new Error(error.message);
  const after = poolEntries(recorded);
  const closed = await closing;
  // Each option's routes are its earlier ones and this search's, as the function stores them.
  const anglesBefore = new Map(before.map(p => [keyOf(p), p.angles]));
  const candidates = after.map(p => {
    const key = keyOf(p);
    return { number: p.number, role_id: p.roleId, company_workspace_id: p.companyWorkspaceId, first_run_id: p.firstRunId,
      angles: [...new Set([...(anglesBefore.get(key) ?? []), ...(itemOf.get(key)?.angles ?? [])])] };
  });
  const skip = new Set<string>([...closed, ...declined]);
  const angles = [...new Set(items.flatMap(i => i.angles))];
  const freshItems = items.filter(i => !known.has(keyOf(i)));
  const order = ranked(after, skip);
  const bestNewByAngle: Record<string, NewRank> = {};
  for (const angle of angles) {
    const best = bestNewRank(order, new Set(freshItems.filter(i => i.angles.includes(angle)).map(keyOf)));
    if (best) bestNewByAngle[angle] = best;
  }
  const ledger: Ledger = {
    search: runs.length || 1,
    evaluated: items.length,
    postings: items.filter(i => i.roleId).length,
    companies: items.filter(i => !i.roleId).length,
    fresh: freshItems.length,
    freshPostings: freshItems.filter(i => i.roleId).length,
    freshCompanies: freshItems.filter(i => !i.roleId).length,
    bestNew: bestNewRank(order, new Set(freshItems.map(keyOf))),
    bestNewByAngle,
    angles,
  };
  const ledgerSaved = mergeRunMetrics(admin, run.id, { ledger })
    .catch((error: unknown) => console.warn("[career/matching-pool] ledger not saved", String(error)));
  return { ledger, pool: after, candidates: candidates as Row[], ledgerSaved };
}

/**
 * What each route has contributed in this matching so far. `current` is a search whose ledger was just made:
 * it counts with that ledger, whether or not the saved one has arrived yet.
 */
export async function readRouteHistory(admin: TalentAdminClient, matchingId: string, userId: string,
  current?: { runId: string; ledger: Promise<Ledger | undefined> }) {
  const [{ data }, currentLedger] = await Promise.all([
    db(admin, "external_recommendation_runs").select("id,metrics,created_at")
      .eq("matching_id", matchingId).eq("talent_id", userId).order("created_at"),
    current?.ledger,
  ]);
  const routes = new Map<string, RouteHistory>();
  for (const row of data ?? []) {
    const ledger: Ledger | undefined = current && row.id === current.runId && currentLedger ? currentLedger : row.metrics?.ledger;
    if (!ledger) continue;
    for (const angle of ledger.angles) {
      const r = routes.get(angle) ?? { searches: 0, best: null, latest: null };
      r.searches++;
      const found = ledger.bestNewByAngle?.[angle] ?? null;
      r.latest = { search: ledger.search, rank: found?.rank ?? null };
      if (found && (!r.best || found.rank <= r.best.rank)) r.best = { search: ledger.search, rank: found.rank };
      routes.set(angle, r);
    }
  }
  return routes;
}

const ANGLE_LABEL: Record<string, string> = {
  postings: "postings", roles: "exact roles", about: "companies by description", like: "similar companies", named: "named companies", companies: "companies",
};

type RouteHistory = { searches: number; best: { search: number; rank: number } | null; latest: { search: number; rank: number | null } | null };
const rankText = (rank: number | null | undefined) => rank ? `#${rank}` : "none";

/** Per route: how high its new options ranked at best, and in its latest search. */
export function formatRouteHistory(routes: Map<string, RouteHistory>) {
  if (!routes.size) return "";
  return "Routes so far (best new option's rank when found): " + [...routes].map(([angle, r]) => {
    const latest = r.latest && r.searches > 1 && r.latest.search !== r.best?.search ? `, latest search ${r.latest.search}: ${rankText(r.latest.rank)}` : "";
    return `${ANGLE_LABEL[angle] ?? angle} ${r.searches}× (${r.best ? `${rankText(r.best.rank)} in search ${r.best.search}` : "nothing new ranked"}${latest})`;
  }).join(" · ");
}

/** Resolves pool numbers of a matching to their option ids. */
export async function resolvePoolNumbers(admin: TalentAdminClient, matchingId: string | undefined, numbers: number[]) {
  if (!numbers.length) return new Map<number, PoolKey>();
  if (!matchingId) throw new Error("Option numbers belong to a matching; open or name the matching first.");
  // An ID that is not a UUID names no matching; say that instead of a uuid cast error.
  if (!UUID.test(matchingId)) throw new Error(`Matching ${matchingId} is unavailable.`);
  const { data, error } = await db(admin, "talent_matching_candidates")
    .select("number,role_id,company_workspace_id").eq("matching_id", matchingId).in("number", numbers);
  if (error) throw new Error(error.message);
  const found = new Map<number, PoolKey>((data ?? []).map((r: Row) => [r.number, { roleId: r.role_id, companyWorkspaceId: r.company_workspace_id }]));
  const missing = numbers.filter(n => !found.has(n));
  if (missing.length) throw new Error(`No option ${missing.map(n => `[${n}]`).join(", ")} in this matching.`);
  return found;
}

// Exact to the 만 원, as the posting states it: a rounded figure (1.05억 shown as 1.1억) reads as a
// different salary from the role's own record and sends the reader to the posting to settle it.
const money = (n: number) => {
  const man = Math.round(n / 1e4);
  const eok = Math.floor(man / 1e4), rest = man % 1e4;
  return eok ? `${eok}억${rest ? ` ${rest.toLocaleString("en")}만` : ""}` : `${man.toLocaleString("en")}만`;
};
/**
 * Pay on the posting: the employer's, or a model's estimate marked as one. Whether it clears what the person
 * expects is part of judging the level of the move, so it is shown with the option.
 */
function payText(r: Row) {
  if (r.salary_min == null && r.salary_max == null) return "";
  const krw = r.salary_currency === "KRW" && (r.salary_period ?? "year") === "year";
  const range = krw ? ([r.salary_min, r.salary_max].filter((v: unknown) => v != null) as number[]).map(money).join("–")
    : `${[r.salary_min, r.salary_max].filter((v: unknown) => v != null).join("–")} ${r.salary_currency ?? ""}/${r.salary_period ?? "year"}`;
  return `pay ${range}${r.salary_is_predicted ? " (model estimate)" : ""}`;
}

export type PoolOption = { key: PoolKey; number?: number; score: number | null; fresh?: boolean; angles?: string[];
  /** A line under the option, such as its company's standing with the person (companyStanding.ts). */
  note?: string };

/**
 * What the option lines show about these options: each posting, its employer and each company's facts and this
 * person's history. It needs no option numbers, so a caller reads it while the options are numbered.
 * `employers` (each option's company workspace, when the caller already has it) lets the company reads start
 * with the posting read; a posting whose employer it did not name is read after it. Open-role titles are not
 * shown (2026-11-30), so no title embedding is needed.
 */
export async function readPoolOptionFacts(admin: TalentAdminClient, args: {
  userId: string; keys: PoolKey[];
  employers?: readonly (string | null | undefined)[];
  /** What a search read of these companies while judging them; only the rest is read. */
  known?: Pick<KnownCompanies, "facts" | "personal">;
}) {
  const readCompanies = (ids: string[]) => Promise.all([
    ids.length ? db(admin, "company_workspace").select("company_workspace_id,company_name,company_description").in("company_workspace_id", ids)
      .then(({ data }: { data: Row[] | null }) => data ?? []) : [] as Row[],
    withKnown(ids, args.known?.facts, rest => readCompanyFacts(admin, rest, { userId: args.userId, roleTitles: false })),
    withKnown(ids, args.known?.personal, rest =>
      readCompanyPersonalContext(admin, args.userId, rest, { recommended: true }).catch(() => new Map<string, CompanyPersonalContext>())),
  ]);
  const roleIds = args.keys.flatMap(k => k.roleId ? [k.roleId] : []);
  const named = [...new Set([...args.keys.flatMap(k => k.companyWorkspaceId ? [k.companyWorkspaceId] : []),
    ...(args.employers ?? []).filter((id): id is string => Boolean(id))])];
  const [roles, early] = await Promise.all([
    roleIds.length
      ? db(admin, "company_roles").select("role_id,name,location_text,seniority_level,salary_min,salary_max,salary_currency,salary_period,salary_is_predicted,posted_at,company_workspace_id,summary").in("role_id", roleIds)
        .then(({ data }: { data: Row[] | null }) => data ?? [])
      : [] as Row[],
    args.employers ? readCompanies(named) : undefined,
  ]);
  const companyIds = [...new Set([...args.keys.flatMap(k => k.companyWorkspaceId ? [k.companyWorkspaceId] : []),
    ...roles.map((r: Row) => r.company_workspace_id)])];
  const late = await readCompanies(early ? companyIds.filter(id => !named.includes(id)) : companyIds);
  const parts = early ? [early, late] : [late];
  return {
    roleOf: new Map(roles.map((r: Row) => [r.role_id, r])),
    companyOf: new Map(parts.flatMap(([rows]) => rows).map((c: Row) => [c.company_workspace_id, c])),
    facts: new Map(parts.flatMap(([, facts]) => [...facts])),
    personal: new Map(parts.flatMap(([, , personal]) => [...personal])),
  };
}
export type PoolOptionFacts = Awaited<ReturnType<typeof readPoolOptionFacts>>;

/** Compact lines for options, highest score first. */
export async function formatPoolOptions(admin: TalentAdminClient, args: {
  userId: string; options: PoolOption[]; locale?: string | null; companyOnce?: boolean;
}) {
  return formatPoolOptionLines(await readPoolOptionFacts(admin, { userId: args.userId, keys: args.options.map(o => o.key) }),
    args.options, { locale: args.locale, companyOnce: args.companyOnce });
}

/**
 * The posting's stored summary (`summary[lang].content`: what the company does and what the role owns, written once
 * for every reader), in the conversation's language when there is one. It tells what the role is without opening
 * the posting; a posting without one has none written yet (2026-11-30: 43% of the options searched that week had one).
 */
function postingSummary(summary: unknown, locale?: string | null) {
  const first = String(locale ?? "").toLowerCase().startsWith("ko") ? "ko" : "en";
  const text = getLocalizedRoleSummaryContent(summary, first) ?? getLocalizedRoleSummaryContent(summary, first === "ko" ? "en" : "ko");
  return text ? text.replace(/\s*\n\s*/g, " ") : "";
}

/**
 * The option lines from what readPoolOptionFacts read. `companyOnce` gives a company's facts and its history with
 * the person only at its first option in the list; a later option of the same company points back to it.
 */
export function formatPoolOptionLines({ roleOf, companyOf, facts, personal }: PoolOptionFacts, options: PoolOption[],
  view: { locale?: string | null; companyOnce?: boolean } = {}) {
  const personalLine = (companyId: string | undefined) => {
    const text = companyId ? formatCompanyPersonalContext(personal.get(companyId)) : "";
    return text ? `\n  ${text}` : "";
  };
  const firstOption = new Map<string, string>();
  // The option that already showed this company, when the view shows each company once.
  const shownAt = (companyId: string | undefined, head: string) => {
    if (!view.companyOnce || !companyId) return undefined;
    const first = firstOption.get(companyId);
    if (!first) firstOption.set(companyId, head);
    return first;
  };
  const now = new Date();
  const withNote = (line: string, note: string | undefined) => note ? `${line}\n  ${note}` : line;
  return options.map(o => withNote(optionLine(o), o.note));
  function optionLine(o: PoolOption) {
    const head = o.number != null ? `[${o.number}]` : `[${o.key.roleId ?? o.key.companyWorkspaceId}]`;
    const tail = [o.score != null ? String(Math.round(scoreForLlm(o.score))) : "not scored", o.fresh ? "new" : "",
      o.angles?.length ? o.angles.map(a => ANGLE_LABEL[a] ?? a).join("/") : ""].filter(Boolean).join(" · ");
    if (o.key.roleId) {
      const r = roleOf.get(o.key.roleId) as Row | undefined;
      const c = r ? companyOf.get(r.company_workspace_id) as Row | undefined : undefined;
      const earlier = shownAt(r?.company_workspace_id, head);
      // For a posting, the employer's other openings are a count, not a list.
      const employer = facts.get(r?.company_workspace_id) as CompanyFacts | undefined;
      const employerFacts = employer ? { ...employer, hiring: employer.hiring ? { openRoles: employer.hiring.openRoles } : undefined } : undefined;
      const detail = [r?.location_text, r ? seniorityText(r) : "", r?.posted_at ? `posted ${String(r.posted_at).slice(0, 10)}` : "", r ? payText(r) : "",
        earlier ? `company as at ${earlier}` : formatCompanyFacts(employerFacts, { now })].filter(Boolean).join(" · ");
      const about = postingSummary(r?.summary, view.locale);
      // The role ID is what a posting card in the reply needs, so the reply can be written with the publish that cites it.
      const roleRef = o.number != null ? ` (role:${o.key.roleId})` : "";
      return `${head} ${c?.company_name ?? "?"} · ${r?.name ?? "role"}${roleRef} · ${tail}${detail ? `\n  ${detail}` : ""}${about ? `\n  Posting: ${about}` : ""}${earlier ? "" : personalLine(r?.company_workspace_id)}`;
    }
    const c = companyOf.get(o.key.companyWorkspaceId!) as Row | undefined;
    const earlier = shownAt(o.key.companyWorkspaceId!, head);
    const what = String(c?.company_description ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    const detail = [what, earlier ? `company as at ${earlier}` : formatCompanyFacts(facts.get(o.key.companyWorkspaceId!) as CompanyFacts | undefined, { now })].filter(Boolean).join(" · ");
    return `${head} ${c?.company_name ?? "?"} · company · ${tail}${detail ? `\n  ${detail}` : ""}${earlier ? "" : personalLine(o.key.companyWorkspaceId!)}`;
  }
}

export function formatLedger(ledger: Ledger) {
  const best = ledger.bestNew;
  return [
    `Search ${ledger.search} · ${ledger.evaluated} evaluated (postings ${ledger.postings} · companies ${ledger.companies}), ${ledger.fresh} new to this matching`,
    !ledger.fresh || best === undefined ? "" : best
      ? `Best new option: [${best.number}], ranked #${best.rank} of ${best.of} available options in this matching by score`
      : "No new option has a score yet.",
  ].filter(Boolean).join("\n");
}
