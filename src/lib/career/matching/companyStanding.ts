/**
 * Where each company stands with one person, for listing opportunities one company at a time
 * (docs/career-good-opportunity-recommendation-ko.md 2.22).
 *
 * - A company recommended to them lately is listed lower: its best open option's score is multiplied by a weight
 *   below 1 that rises with time and is 1 again after RECENT_COMPANY_DAYS. When that option scores higher than
 *   anything recommended at the company before, it is listed at full weight.
 * - Harper can lower a company for this person in a run without them (company_weights.md); that weight multiplies too.
 *
 * Nothing is filtered here: every company stays in the list with its facts, only its place changes.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { assessmentRank, scoreForLlm } from "@/lib/externalRecommendationsV2/contract";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";

type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;

/** The weight of a company recommended today; it rises in a straight line to 1 over RECENT_COMPANY_DAYS. */
export const RECENT_COMPANY_FLOOR = 0.5;
export const RECENT_COMPANY_DAYS = 28;
const DAY_MS = 24 * 60 * 60 * 1000;
/** PostgREST returns at most 1,000 rows a request. */
const PAGE = 1000;
/** IDs per `in` filter, so a request's URL stays well inside server limits. */
const CHUNK = 150;

/** A weight Harper set for a company in a run without the person (company_weights.md). */
export type CompanyWeightSetting = { id: string; companyWorkspaceId: string; companyName: string; weight: number; reason: string; updatedAt: string };

export type CompanyStanding = {
  companyWorkspaceId: string;
  /** Opportunities at this company Harper brought them (their own imported links are not counted). */
  recommended: number;
  lastAt: string | null;
  /** The highest score among what was recommended here, as last evaluated; null when none was scored. */
  priorBest: number | null;
  /** Whether they opened or clicked any of it. */
  opened: boolean;
  set: CompanyWeightSetting | null;
};

export type CompanyWeight = {
  /** The time weight: 1 unless something here was recommended within RECENT_COMPANY_DAYS and nothing scores higher. */
  recent: number;
  /** Harper's weight for the company, 1 when none is set. */
  set: number;
  total: number;
  /** The option being weighed scores higher than anything recommended here before. */
  higher: boolean;
  /** Days since the latest recommendation here. */
  days: number | null;
};

const key = (row: Row) => row.role_id ? `role:${row.role_id}` : `company:${row.company_workspace_id}`;

async function allPages(query: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message?: string } | null }>) {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

async function inChunks(ids: string[], read: (chunk: string[]) => PromiseLike<{ data: Row[] | null; error: { message?: string } | null }>) {
  const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, index) => ids.slice(index * CHUNK, (index + 1) * CHUNK));
  const results = await Promise.all(chunks.map(read));
  const failed = results.find(result => result.error);
  if (failed?.error) throw new Error(failed.error.message);
  return results.flatMap(result => result.data ?? []);
}

/** A missing table reads as no settings: talent_company_weights comes with migration 20261216210000. */
const missingTable = (error: { code?: string; message?: string } | null) =>
  Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || /talent_company_weights/.test(error.message ?? "") && /exist|schema cache/i.test(error.message ?? "")));

/** The companies Harper lowered for this person, newest first. */
export async function readCompanyWeights(admin: TalentAdminClient, userId: string): Promise<CompanyWeightSetting[]> {
  const { data, error } = await db(admin, "talent_company_weights")
    .select("id,company_workspace_id,weight,reason,updated_at,company:company_workspace(company_name)")
    .eq("talent_id", userId).order("updated_at", { ascending: false });
  if (error) {
    if (missingTable(error)) return [];
    throw new Error(error.message);
  }
  return ((data ?? []) as Row[]).map(row => ({
    id: String(row.id), companyWorkspaceId: String(row.company_workspace_id), companyName: String(row.company?.company_name ?? ""),
    weight: Number(row.weight), reason: String(row.reason ?? ""), updatedAt: String(row.updated_at ?? ""),
  }));
}

/**
 * Each company's standing with the person: what was recommended there (counted by company, whichever search found
 * it), the best score among it, whether they opened any of it, and Harper's weight for the company.
 */
export async function readCompanyStanding(admin: TalentAdminClient, userId: string): Promise<Map<string, CompanyStanding>> {
  const [recommendations, settings] = await Promise.all([
    allPages((from, to) => db(admin, "talent_opportunity_recommendation")
      .select("role_id,company_workspace_id,kind,viewed_at,clicked_at,recommended_at,created_at,role:company_roles(company_workspace_id)")
      .eq("talent_id", userId).range(from, to)),
    readCompanyWeights(admin, userId),
  ]);
  // A link they brought themselves is not Harper recommending the company.
  const brought = recommendations.filter(row => row.kind !== "user_link_import");
  const roleIds = [...new Set(brought.flatMap(row => row.role_id ? [String(row.role_id)] : []))];
  const companyOptionIds = [...new Set(brought.flatMap(row => !row.role_id && row.company_workspace_id ? [String(row.company_workspace_id)] : []))];
  const [roleScores, companyScores] = await Promise.all([
    inChunks(roleIds, chunk => db(admin, "talent_external_evaluation_index").select("role_id,assessment,evaluated_at")
      .eq("talent_id", userId).in("role_id", chunk)),
    inChunks(companyOptionIds, chunk => db(admin, "talent_external_evaluation_index").select("company_workspace_id,assessment,evaluated_at")
      .eq("talent_id", userId).is("role_id", null).in("company_workspace_id", chunk)),
  ]);
  // The score of an option is its latest evaluation's.
  const latest = new Map<string, Row>();
  for (const row of [...roleScores, ...companyScores]) {
    const id = key(row);
    if (!latest.has(id) || String(row.evaluated_at) > String(latest.get(id)!.evaluated_at)) latest.set(id, row);
  }
  const scoreOf = (row: Row) => {
    const evaluation = latest.get(key(row));
    if (!evaluation) return null;
    try { const score = assessmentRank(evaluation.assessment); return Number.isFinite(score) ? score : null; } catch { return null; }
  };
  const result = new Map<string, CompanyStanding>();
  const entry = (companyWorkspaceId: string) => {
    let value = result.get(companyWorkspaceId);
    if (!value) result.set(companyWorkspaceId, value = {
      companyWorkspaceId, recommended: 0, lastAt: null, priorBest: null, opened: false, set: null,
    });
    return value;
  };
  for (const row of brought) {
    const companyId = String(row.role?.company_workspace_id ?? row.company_workspace_id ?? "");
    if (!companyId) continue;
    const value = entry(companyId);
    value.recommended += 1;
    const at = String(row.recommended_at ?? row.created_at ?? "");
    if (at && (!value.lastAt || at > value.lastAt)) value.lastAt = at;
    const score = scoreOf(row);
    if (score !== null && (value.priorBest === null || score > value.priorBest)) value.priorBest = score;
    if (row.viewed_at || row.clicked_at) value.opened = true;
  }
  for (const setting of settings) entry(setting.companyWorkspaceId).set = setting;
  return result;
}

/** How much a company's best open option, scoring `best`, counts in the list now. */
export function companyWeight(standing: CompanyStanding | undefined, best: number | null, now: Date): CompanyWeight {
  const set = standing?.set ? standing.set.weight : 1;
  if (!standing?.lastAt) return { recent: 1, set, total: set, higher: false, days: null };
  const days = Math.max(0, (now.getTime() - new Date(standing.lastAt).getTime()) / DAY_MS);
  const higher = best !== null && standing.priorBest !== null && best > standing.priorBest;
  const recent = higher ? 1 : Math.min(1, RECENT_COMPANY_FLOOR + (1 - RECENT_COMPANY_FLOOR) * days / RECENT_COMPANY_DAYS);
  return { recent, set, total: recent * set, higher, days };
}

/**
 * Options grouped by company: each company once, at its best option, ordered by that option's score times the
 * company's weight. An option with no company stands alone. The company's other options keep score order.
 */
export function rankByCompany<T>(items: readonly T[], read: { company(item: T): string | null; score(item: T): number | null },
  standing: ReadonlyMap<string, CompanyStanding>, now: Date) {
  const groups = new Map<string, T[]>();
  items.forEach((item, index) => {
    const company = read.company(item);
    const id = company ? `company:${company}` : `item:${index}`;
    const list = groups.get(id);
    if (list) list.push(item); else groups.set(id, [item]);
  });
  const ranked = [...groups.values()].map(list => {
    const sorted = [...list].sort((a, b) => (read.score(b) ?? -Infinity) - (read.score(a) ?? -Infinity));
    const lead = sorted[0];
    const company = read.company(lead);
    const best = read.score(lead);
    const weight = companyWeight(company ? standing.get(company) : undefined, best, now);
    return { lead, more: sorted.slice(1), weight, adjusted: best === null ? null : best * weight.total };
  });
  // Stable: equal weighted scores keep the order the items came in.
  return ranked.map((group, index) => ({ group, index }))
    .sort((a, b) => ((b.group.adjusted ?? -Infinity) - (a.group.adjusted ?? -Infinity)) || a.index - b.index)
    .map(({ group }) => group);
}

const shortScore = (value: number) => String(Math.round(scoreForLlm(value)));
const day = (value: string | null | undefined) => value ? formatLlmDateTime(value).slice(0, 10) : "";
const factor = (value: number) => `×${(Math.round(value * 100) / 100).toFixed(2).replace(/0$/, "")}`;

/**
 * What the list's order rests on for one company, as facts for Harper: how what was recommended
 * here before scored and whether they opened it, and why the company sits lower or at full weight. What was
 * recommended and their reactions are in the company's history line beside it. Empty when there is nothing to say.
 */
export function companyStandingFacts(standing: CompanyStanding | undefined, weight: CompanyWeight) {
  const parts: string[] = [];
  if (standing?.recommended && standing.lastAt) {
    const earlier = `${standing.priorBest !== null ? `the best of what you recommended here scored ${shortScore(standing.priorBest)}` : "what you recommended here was not scored"}, ${standing.opened ? "opened" : "not opened"}`;
    if (weight.higher) parts.push(`${earlier}; this option scores higher, so it is listed at full weight`);
    else if (weight.recent < 1) {
      const full = new Date(new Date(standing.lastAt).getTime() + RECENT_COMPANY_DAYS * DAY_MS);
      parts.push(`${earlier}; listed lower (${factor(weight.recent)}) since your recommendation ${day(standing.lastAt)}, full weight again ${day(full.toISOString())}`);
    }
  }
  if (standing?.set) parts.push(`you lowered this company to ${factor(standing.set.weight)} on ${day(standing.set.updatedAt)}${standing.set.reason ? ` (${standing.set.reason})` : ""}, company_weights.md`);
  return parts.length ? `In this list: ${parts.join("; ")}.` : "";
}
