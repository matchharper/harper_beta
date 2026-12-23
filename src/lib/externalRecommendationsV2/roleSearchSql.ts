import { ROLE_JOINS } from "./roleSql";
import { salarySatisfactionSql } from "./salary";
import {
  buildPostingRecencySql,
  entryPreferenceRankSql,
  ftsRankSql,
  previouslyRecommendedRoleExclusionSql,
  sqlLiteral,
} from "@/lib/talentOnboarding/jobPostingRecommendations";
import { countriesSchema, countryQuotas, type V2SearchPlan } from "./countries";
import { buildCountrySelectionCtes } from "./countrySelectionSql";
import { companyWorkspaceFilterSql } from "./indexedTitleSearch";
import {
  SEARCH_CANDIDATE_LIMIT,
  SEARCH_COMPANY_ROLE_LIMIT,
  SEARCH_RESULT_LIMIT,
  SEARCH_RESULT_MAX,
  SEARCH_SALARY_WEIGHT,
} from "./searchDefaults";

/**
 * What a search returns about each posting: ROLE_SELECT with its long texts cut to what the evaluation card
 * keeps (roleCard: JD 4,000 characters and company descriptions 900 after whitespace is collapsed). The
 * margin keeps the cards, and so the evaluation fingerprints, identical, while a search moves a fraction
 * of the bytes from the database to the server.
 */
export const ROLE_SEARCH_SELECT = `cr.role_id::text, cr.company_workspace_id::text, cr.name AS role_name,
left(cr.description, 12000) AS description, cr.external_jd_url, cr.country_code, cr.location_text, cr.work_mode, cr.type, cr.posted_at, cr.updated_at,
cr.salary_min, cr.salary_max, cr.salary_currency, cr.salary_period, cr.salary_range, cr.seniority_level,
cr.summary, cr.salary_is_predicted, coalesce(cr.information ? 'hiringPost',false) AS is_hiring_post,
cw.company_name,left(cw.company_description, 3000) AS company_description,cw.test_score AS company_test_score, cd.name AS company_db_name, left(cd.description, 3000) AS company_db_description,
cd.short_description AS company_db_short_description,cd.location AS company_db_location,
cd.founded_year AS company_db_founded_year,cd.employee_count_range AS company_db_employee_count_range`;

const CLEAN_COMPANY = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 100);

/**
 * One search over public.role_search (supabase/migrations/20261130190000_role_search_table.sql).
 * Conditions are applied first and every remaining title vector is compared exactly, so any
 * combination of country, employment type, remote mode, posting age and company needs no index of
 * its own and a narrow condition never runs short of candidates. Ranking after the candidates
 * (keywords, salary, seniority, recency, per-company and per-country selection) is the same as
 * buildFilterFirstRoleSql's.
 */
export function buildRoleTableSearchSql(args: {
  plan: V2SearchPlan;
  targetSalaryKrw?: number | null;
  asOf?: string | null;
  excludeRoleIds?: string[];
  template?: boolean;
  listOnly?: boolean;
  diagnostics?: boolean;
  vector: number[];
  userId: string;
  blockedCompanies: string[];
  companyWorkspaceIds?: string[];
  candidateLimit?: number;
  includePreviouslyRecommended?: boolean;
  excludeInternalCompanies?: boolean;
  unlimitedPerCompany?: boolean;
  salaryWeight?: number;
  limit?: number;
  /** Only each selected posting's ID and ranking values; its text is read with roleSearchRowsSql. */
  idsOnly?: boolean;
}) {
  const plan = args.plan;
  const recency = buildPostingRecencySql(plan);
  const candidateLimit = args.candidateLimit ?? SEARCH_CANDIDATE_LIMIT;
  const limit = args.limit ?? SEARCH_RESULT_LIMIT;
  const salaryWeight = args.salaryWeight ?? SEARCH_SALARY_WEIGHT;
  const countryRows = countriesSchema.parse(plan.countries);
  if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_RESULT_MAX || limit > candidateLimit)
    throw new Error("Invalid result limit");
  if (!plan.includeRemote && (plan.remoteOnly || countryRows.some((c) => c.remoteOnly)))
    throw new Error("Conflicting remote search conditions");
  if (args.vector.length !== 1536 || !args.vector.every(Number.isFinite)) throw new Error("Invalid vector");
  if (!Number.isInteger(candidateLimit) || candidateLimit < 500 || candidateLimit > SEARCH_CANDIDATE_LIMIT)
    throw new Error("Invalid N");
  if (!Number.isFinite(salaryWeight) || salaryWeight < 0 || salaryWeight > 1) throw new Error("Invalid salary weight");

  const vectorSql = args.template ? ":title_embedding_1" : `'${JSON.stringify(args.vector)}'`;
  const blocked = args.blockedCompanies.map(CLEAN_COMPANY).filter(Boolean).slice(0, 20);
  const excludedCompanySql = [
    args.excludeInternalCompanies ? "w.is_internal" : "",
    ...blocked.map((company) => {
      const pattern = sqlLiteral(`%${company}%`);
      return `w.company_name ILIKE ${pattern} OR cd.name ILIKE ${pattern}`;
    }),
  ].filter(Boolean);
  const previous = args.includePreviouslyRecommended
    ? null
    : previouslyRecommendedRoleExclusionSql(args.userId, args.asOf)?.replaceAll("cr.role_id", "s.role_id");
  const excludeRoleIds = args.excludeRoleIds?.length
    ? `s.role_id NOT IN (${args.excludeRoleIds.map((id) => `${sqlLiteral(id)}::uuid`).join(",")})`
    : "";
  const shared = [
    "(s.expires_at IS NULL OR s.expires_at > now())",
    plan.includeIntern ? "" : "NOT s.is_intern",
    plan.includeParttime ? "" : "NOT s.is_parttime",
    plan.includeContract ? "" : "NOT s.is_contract",
    // Without full-time postings, only the kinds asked for; a posting that names no kind counts as full-time.
    plan.includeFulltime === false
      ? `(${[plan.includeIntern && "s.is_intern", plan.includeParttime && "s.is_parttime", plan.includeContract && "s.is_contract"].filter(Boolean).join(" OR ") || "false"})` : "",
    ...recency.where.map((sql) => sql.replaceAll("cr.posted_at", "s.posted_at")),
    args.companyWorkspaceIds?.length ? companyWorkspaceFilterSql(args.companyWorkspaceIds).replaceAll("cr.", "s.") : "",
    excludedCompanySql.length ? "s.company_workspace_id NOT IN (SELECT company_workspace_id FROM excluded_companies)" : "",
    previous ?? "",
    excludeRoleIds,
  ].filter(Boolean);
  const remoteMode = plan.remoteOnly ? "only" : plan.includeRemote ? "any" : "exclude";
  const streams = countryQuotas(countryRows, candidateLimit).flatMap((country) => {
    if (country.quota === 0) return [];
    const remote = country.remoteOnly ? "only" : remoteMode;
    const where = [
      `s.country_code = ${sqlLiteral(country.countryCode)}`,
      remote === "only" ? "s.is_remote" : remote === "exclude" ? "NOT s.is_remote" : "",
      ...shared,
    ].filter(Boolean).join(" AND ");
    return [`(SELECT s.role_id, s.embedding OPERATOR(public.<=>) (SELECT v FROM query) AS distance
 FROM public.role_search s WHERE ${where}
 ORDER BY distance, s.role_id LIMIT ${country.quota})`];
  });
  if (!streams.length) throw new Error("No country has a candidate budget");

  const lexical = ftsRankSql(plan.ftsKeywords, "cr.opportunity_search_tsv").replaceAll("ts_rank_cd(", "ts_rank(");
  const ctes = `WITH started AS MATERIALIZED (
 SELECT clock_timestamp() AS at
), query AS MATERIALIZED (
 SELECT ${vectorSql}::public.halfvec(1536) AS v
)${excludedCompanySql.length ? `, excluded_companies AS MATERIALIZED (
 SELECT w.company_workspace_id FROM public.company_workspace w LEFT JOIN public.company_db cd ON cd.id=w.company_db_id
 WHERE ${excludedCompanySql.map((sql) => `(${sql})`).join(" OR ")}
)` : ""}, nearest AS MATERIALIZED (
 SELECT * FROM (${streams.join(" UNION ALL ")}) n WHERE (SELECT at FROM started) IS NOT NULL
), vector_finished AS MATERIALIZED (
 SELECT count(*) AS candidates, clock_timestamp() AS at FROM nearest
), filtered AS MATERIALIZED (
 SELECT s.role_id,s.company_workspace_id,s.country_code,n.distance,
 s.name AS role_name,s.seniority_level,s.posted_at,s.keyword_tsv AS opportunity_search_tsv,
 s.salary_min,s.salary_max,s.salary_currency,s.salary_period
 FROM nearest n JOIN public.role_search s ON s.role_id=n.role_id
 WHERE (SELECT at FROM vector_finished) IS NOT NULL
), signals AS MATERIALIZED (
 SELECT cr.role_id, cr.company_workspace_id, cr.country_code, cr.posted_at, cr.distance, ${lexical} AS lexical_score,
 (${salarySatisfactionSql(args.targetSalaryKrw)}) AS salary_utility,
 ${entryPreferenceRankSql(plan.isPreferEntry, "cr.role_name", "cr.seniority_level")} AS entry_preference_score,
 ${recency.rankSql.replaceAll("tc.posted_at", "cr.posted_at")} AS recency_score
 FROM filtered cr
), scored AS (
 SELECT *, (lexical_score / (1 + lexical_score)) + ${salaryWeight} * (2 * salary_utility - 1) + entry_preference_score + recency_score AS search_rank
 FROM signals
), company_ranked AS (
 SELECT *, row_number() OVER (
   PARTITION BY company_workspace_id
   ORDER BY search_rank DESC, distance, posted_at DESC NULLS LAST, role_id
 ) AS company_rank
 FROM scored
), company_capped AS (
 SELECT * FROM company_ranked ${args.unlimitedPerCompany ? "" : `WHERE company_rank <= ${SEARCH_COMPANY_ROLE_LIMIT}`}
), ${buildCountrySelectionCtes(countryRows, limit)}`;
  const projection = args.listOnly
    ? `cr.role_id::text,cr.name AS role_name,cw.company_name,cr.external_jd_url,cr.location_text,
 cr.salary_min,cr.salary_max,cr.salary_currency,cr.salary_period,cr.salary_range,cr.salary_is_predicted`
    : ROLE_SEARCH_SELECT;
  const selectedRows = args.idsOnly
    ? `SELECT s.role_id::text,s.company_workspace_id::text,s.search_rank,1-s.distance AS title_similarity,s.lexical_score AS fts_score,s.salary_utility
 FROM selected s ORDER BY s.search_rank DESC,s.distance,s.posted_at DESC NULLS LAST,s.role_id LIMIT ${limit}`
    : `SELECT ${projection},s.search_rank,1-s.distance AS title_similarity,s.lexical_score AS fts_score,s.salary_utility
 FROM selected s JOIN public.company_roles cr ON cr.role_id=s.role_id
 ${args.listOnly ? "JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id" : ROLE_JOINS}
 ORDER BY s.search_rank DESC,s.distance,cr.posted_at DESC NULLS LAST,cr.role_id LIMIT ${limit}`;
  if (!args.diagnostics) return `${ctes}\n${selectedRows}`;
  return `${ctes}, results AS MATERIALIZED (
 SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) AS rows FROM (${selectedRows}) r
), finished AS MATERIALIZED (
 SELECT rows, clock_timestamp() AS at FROM results WHERE (SELECT at FROM vector_finished) IS NOT NULL
)
SELECT r.rows, jsonb_build_object('candidates',v.candidates,'filtered',(SELECT count(*) FROM filtered)) AS counts,
 jsonb_build_object('candidateSearchMs',extract(epoch FROM(v.at-b.at))*1000,
 'rerankMs',extract(epoch FROM(r.at-v.at))*1000) AS timings
 FROM started b CROSS JOIN vector_finished v CROSS JOIN finished r`;
}

/**
 * The posting rows (ROLE_SEARCH_SELECT) for IDs a search selected. A JD and summary live in company_roles'
 * TOAST, mostly outside memory, so reading 600 of them is disk-bound; the caller reads them in a few
 * slices at once instead of in one statement.
 */
export function roleSearchRowsSql(roleIds: string[], options: { summaryLanguage?: "ko" | "en" } = {}) {
  if (!roleIds.length) throw new Error("No role IDs");
  // An evaluation in a language a posting has a summary in scores from the summary, not the posting text
  // (scoringInput v2PromptCandidate; the input and so its reuse key are the same without it). Its text is not read,
  // which spares the TOAST read of the longest column (2026-12-01).
  const lang = options.summaryLanguage;
  const select = lang
    ? ROLE_SEARCH_SELECT.replace("left(cr.description, 12000) AS description",
      `CASE WHEN cr.summary->'${lang}'->>'content' ~ '\\S' THEN NULL ELSE left(cr.description, 12000) END AS description`)
    : ROLE_SEARCH_SELECT;
  if (lang && select === ROLE_SEARCH_SELECT) throw new Error("ROLE_SEARCH_SELECT no longer reads the posting text as expected");
  return `SELECT ${select}
 FROM public.company_roles cr ${ROLE_JOINS}
 WHERE cr.role_id = ANY(ARRAY[${roleIds.map((id) => `${sqlLiteral(id)}::uuid`).join(",")}])`;
}
