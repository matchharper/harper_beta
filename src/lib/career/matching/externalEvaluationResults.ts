import { z } from "zod";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { FIT_RANKING_WEIGHTS, LEGACY_FIT_RANKING_WEIGHTS, scoreForLlm, type Fit, type LegacyFit } from "@/lib/externalRecommendationsV2/contract";
import {
  eligibilitySql,
  expiredExternalRoleSql,
} from "@/lib/externalRecommendationsV2/roleSql";
import { companyStandingFacts, rankByCompany, type CompanyStanding, type CompanyWeight } from "./companyStanding";

export const EXTERNAL_EVALUATION_PAGE_SIZE = 30;

type EvaluationScope =
  | { runId: string; matchingId?: string }
  | { runId?: string; matchingId: string };

export type ExternalEvaluationResult = {
  id: string;
  /** Exactly one target: a Role (posting or hiring post) or a whole company. */
  role_id: string | null;
  company_workspace_id: string | null;
  /** A company opportunity's evaluated facts: what the company does and its open public Roles then. */
  company: { company_workspace_id: string; company_name: string; homepage_url: string | null;
    description: string | null; open_role_count: number | null } | null;
  publicEmployerName?: string;
  /** When read one company at a time: the company's other options not yet recommended, its weight in the order, and those facts in a line. */
  company_options?: number;
  company_weight?: CompanyWeight;
  company_facts?: string;
  is_recommended: boolean;
  ranking_score?: number | null;
  assessment: { fit: Fit | LegacyFit; [key: string]: unknown };
  evaluated_at: string;
  input_fingerprint: string;
  estimated_base_salary?: string | null;
  role: {
    name: string;
    summary?: unknown;
    company_workspace_id: string;
    company_workspace: { company_name: string } | null;
  } | null;
};

const uuidSql = (id: string) =>
  `${sqlLiteral(z.string().uuid().parse(id))}::uuid`;

// A rank stored by the evaluator (contract.ts levelRank) orders first; older assessments use the weights.
export const rankingScoreSql = `CASE WHEN jsonb_typeof(e.assessment->'rank') = 'number' THEN (e.assessment->>'rank')::numeric
        WHEN e.assessment->'fit' ? 'roleFit' THEN
          ${LEGACY_FIT_RANKING_WEIGHTS.mutualFit} * (e.assessment#>>'{fit,mutualFit}')::numeric
          + ${LEGACY_FIT_RANKING_WEIGHTS.candidateInterest} * (e.assessment#>>'{fit,candidateInterest}')::numeric
          + ${LEGACY_FIT_RANKING_WEIGHTS.companyInterest} * (e.assessment#>>'{fit,companyInterest}')::numeric
          + ${LEGACY_FIT_RANKING_WEIGHTS.roleFit} * (e.assessment#>>'{fit,roleFit}')::numeric
        ELSE ${FIT_RANKING_WEIGHTS.mutualFit} * (e.assessment#>>'{fit,mutualFit}')::numeric
          + ${FIT_RANKING_WEIGHTS.candidateInterest} * (e.assessment#>>'{fit,candidateInterest}')::numeric
          + ${FIT_RANKING_WEIGHTS.companyInterest} * (e.assessment#>>'{fit,companyInterest}')::numeric
        END`;

/** Resolve only the evaluation that was used to publish each recommendation. */
export async function readRecommendationRankingScores(args: {
  admin: TalentAdminClient;
  userId: string;
  /** roleId is the opportunity target: a Role, or a company workspace. */
  recommendations: { id: string; roleId: string | null; evaluationId: unknown }[];
}) {
  const uuid = z.string().uuid();
  const references = args.recommendations.flatMap(({ id, roleId, evaluationId }) => {
    const parsed = uuid.safeParse(evaluationId);
    return parsed.success
      ? [{ id, role_id: roleId, evaluation_id: parsed.data }]
      : [];
  });
  if (!references.length) return new Map<string, number | null>();
  const [result] = await executeSql<{
    scores: { id: string; score: number | null }[];
  }>(
    args.admin,
    `SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', ref.id, 'score', ${rankingScoreSql}
    )), '[]'::jsonb) AS scores
    FROM jsonb_to_recordset(${sqlLiteral(JSON.stringify(references))}::jsonb)
      AS ref(id uuid, role_id uuid, evaluation_id uuid)
    JOIN public.talent_external_evaluations e ON e.id = ref.evaluation_id
      AND (e.role_id = ref.role_id OR e.company_workspace_id = ref.role_id) AND e.talent_id = ${uuidSql(args.userId)}`,
    1
  );
  return new Map(result?.scores.map(({ id, score }) => [id, score]));
}

/** Resolve a run's actual references inside the DB, including evaluations reused
 * from older runs. Evaluation IDs never become a PostgREST filter URL. */
export async function readExternalEvaluationResults(
  args: EvaluationScope & {
    admin: TalentAdminClient;
    userId: string;
    cursor?: string;
    // null reads the complete set for the existing background follow consumer.
    limit?: number | null;
    excludePreviouslyRecommended?: boolean;
    includeRankingScore?: boolean;
    includeCompanyResearch?: boolean;
    recommendationCandidates?: { blockedCompanies: string[] };
    /**
     * List one option per company, the company's best not yet recommended, ordered by its score times the company's
     * weight (companyStanding.ts). Options already recommended are always left out of this view. The cursor and
     * counts are then counted in companies.
     */
    byCompany?: { standing: ReadonlyMap<string, CompanyStanding> | Promise<ReadonlyMap<string, CompanyStanding>>; now?: Date };
  }
) {
  if (args.byCompany) return readByCompany({ ...args, byCompany: args.byCompany });
  const limit = pageLimit(args.limit);
  const cursor = args.cursor ? uuidSql(args.cursor) : "NULL::uuid";
  const visible = `NOT expired${args.excludePreviouslyRecommended ? " AND NOT previously_recommended" : ""}`;
  const [result] = await executeSql<{
    evaluations: ExternalEvaluationResult[];
    evaluationCount: number;
    remainingEvaluationCount: number;
    expiredRoleCount: number;
    previouslyRecommendedCount: number;
    cursorValid: boolean;
  }>(
    args.admin,
    `
    ${scopedSql(args)}, boundary AS (
      SELECT count(*) FILTER (WHERE ${visible}) AS total,
        coalesce(max(position) FILTER (WHERE id = ${cursor}), 0) AS position,
        (${cursor} IS NULL OR count(*) FILTER (WHERE id = ${cursor}) = 1) AS cursor_valid
      FROM ranked
    ), page AS MATERIALIZED (
      SELECT ranked.id, ranked.position, ranked.previously_recommended, ranked.ranking_score FROM ranked CROSS JOIN boundary
      WHERE ${visible} AND ranked.position > boundary.position
      ORDER BY ranked.position LIMIT ${limit ?? "ALL"}
    )
    SELECT ${detailRowsSql(args)} AS evaluations,
      boundary.total AS "evaluationCount",
      (SELECT count(*) FROM ranked WHERE ${visible} AND position > boundary.position)
        - (SELECT count(*) FROM page) AS "remainingEvaluationCount",
      (SELECT count(DISTINCT role_id) FROM scoped WHERE role_id IS NOT NULL AND expired${args.excludePreviouslyRecommended ? " AND NOT previously_recommended" : ""}) AS "expiredRoleCount",
      ${args.excludePreviouslyRecommended ? "(SELECT count(*) FROM ranked WHERE NOT expired AND previously_recommended)" : "0"} AS "previouslyRecommendedCount",
      boundary.cursor_valid AS "cursorValid"
    FROM boundary
  `,
    1
  );
  if (!result)
    throw new Error("External evaluation results were not returned.");
  if (!result.cursorValid)
    throw new Error(
      "Evaluation cursor is not part of the requested search results."
    );
  return {
    ...(await withPublicEmployers(args, result.evaluations)),
    evaluationCount: result.evaluationCount,
    remainingEvaluationCount: result.remainingEvaluationCount,
    expiredRoleCount: result.expiredRoleCount,
    evaluationCursor:
      result.remainingEvaluationCount > 0
        ? result.evaluations.at(-1)!.id
        : null,
  };
}

type ReadArgs = Parameters<typeof readExternalEvaluationResults>[0];

function pageLimit(value: number | null | undefined) {
  const limit = value === undefined ? EXTERNAL_EVALUATION_PAGE_SIZE : value;
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1))
    throw new Error("Evaluation page size must be a positive integer.");
  return limit;
}

/**
 * The evaluations a run or matching references, each with its score, its company, whether its posting closed and
 * whether it was recommended before (CTEs referenced, scoped, ranked).
 */
function scopedSql(args: ReadArgs) {
  const owner = uuidSql(args.userId);
  const scope = [
    args.runId !== undefined ? `r.id = ${uuidSql(args.runId)}` : null,
    args.matchingId !== undefined
      ? `r.matching_id = ${uuidSql(args.matchingId)}`
      : null,
  ]
    .filter(Boolean)
    .join(" AND ");
  return `
    WITH referenced AS MATERIALIZED (
      SELECT DISTINCT linked.id
      FROM public.external_recommendation_runs r
      CROSS JOIN LATERAL unnest(r.evaluation_ids) AS linked(id)
      WHERE r.talent_id = ${owner} AND r.variant = 'career_agent' AND ${scope}
    ), scoped AS MATERIALIZED (
      SELECT e.id, e.role_id, e.company_workspace_id,
        coalesce(role.company_workspace_id, e.company_workspace_id) AS company_id,
        -- Rank the model's candidate list; the Career agent still selects recommendations.
        ${rankingScoreSql} AS ranking_score,
        row_number() OVER (PARTITION BY coalesce(e.role_id, e.company_workspace_id) ORDER BY e.evaluated_at DESC,e.id DESC) AS role_revision,
        coalesce(${expiredExternalRoleSql("role")}, false) AS expired,
        EXISTS (
          SELECT 1 FROM public.talent_opportunity_recommendation prior
          WHERE prior.talent_id = ${owner} AND (prior.role_id = e.role_id OR prior.company_workspace_id = e.company_workspace_id)
        ) AS previously_recommended
      FROM referenced ref
      JOIN public.talent_external_evaluation_index e ON e.id = ref.id
      LEFT JOIN public.company_roles role ON role.role_id = e.role_id
      ${args.recommendationCandidates ? "LEFT JOIN public.company_workspace cw ON cw.company_workspace_id=role.company_workspace_id LEFT JOIN public.company_db cd ON cd.id=cw.company_db_id" : ""}
      WHERE e.talent_id = ${owner} AND (e.role_id IS NULL OR role.role_id IS NOT NULL)
      ${args.recommendationCandidates ? `AND (e.role_id IS NULL OR ${eligibilitySql({ userId: args.userId, blockedCompanies: args.recommendationCandidates.blockedCompanies }).replaceAll("cr.", "role.")})` : ""}
    ), ranked AS MATERIALIZED (
      -- Keep filtered rows as cursor anchors when their availability changes between pages.
      SELECT id, role_id, company_id, expired, previously_recommended, ranking_score, row_number() OVER (
        ORDER BY ranking_score DESC NULLS LAST, id
      ) AS position FROM scoped
      ${args.recommendationCandidates ? "WHERE role_revision=1" : ""}
    )`;
}

/** The page's evaluations with their postings and companies, in page order (a CTE `page` of id, position, previously_recommended, ranking_score). */
function detailRowsSql(args: Pick<ReadArgs, "includeRankingScore">) {
  return `coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'role_id', e.role_id, 'company_workspace_id', e.company_workspace_id, 'assessment', e.assessment,
        'is_recommended', page.previously_recommended,
        ${args.includeRankingScore ? "'ranking_score', page.ranking_score," : ""}
        'evaluated_at', e.evaluated_at, 'input_fingerprint', e.input_fingerprint,
        'estimated_base_salary', e.input_snapshot#>>'{candidate,estimatedBaseSalary}',
        'role', CASE WHEN role.role_id IS NULL THEN NULL ELSE jsonb_build_object(
          'name', role.name, 'summary', role.summary, 'company_workspace_id', role.company_workspace_id,
          'company_workspace', CASE WHEN company.company_workspace_id IS NULL THEN NULL
            ELSE jsonb_build_object('company_name', company.company_name) END
        ) END,
        'company', CASE WHEN e.company_workspace_id IS NULL OR company.company_workspace_id IS NULL THEN NULL ELSE jsonb_build_object(
          'company_workspace_id', company.company_workspace_id,
          'company_name', coalesce(nullif(btrim(company.published_name),''), nullif(btrim(company.company_name),''), company_dir.name),
          'homepage_url', coalesce(nullif(btrim(company.homepage_url),''), company_dir.website_url),
          'description', e.input_snapshot#>>'{candidate,company,description}',
          'open_role_count', (e.input_snapshot#>>'{candidate,openRoles,total}')::int
        ) END
      ) ORDER BY page.position)
      FROM page JOIN public.talent_external_evaluations e ON e.id = page.id
      LEFT JOIN public.company_roles role ON role.role_id = e.role_id
      LEFT JOIN public.company_workspace company ON company.company_workspace_id = coalesce(role.company_workspace_id, e.company_workspace_id)
      LEFT JOIN public.company_db company_dir ON company_dir.id = company.company_db_id
    ), '[]'::jsonb)`;
}

async function withPublicEmployers(args: ReadArgs, evaluations: ExternalEvaluationResult[]) {
  const { readRoleCompanyList, formatCompanyTargets } = await import("../resources/companyData");
  const research = args.includeCompanyResearch
    ? await readRoleCompanyList(args, evaluations.flatMap(item => item.role_id ? [item.role_id] : []))
    : undefined;
  const companies = research?.projections;
  return {
    evaluations: companies?.size ? evaluations.map(item => {
      const company = item.role_id ? companies.get("role:" + item.role_id) : undefined;
      return company ? { ...item, publicEmployerName: company.name } : item;
    }) : evaluations,
    ...(companies?.size ? { publicCompanyResearch: formatCompanyTargets(companies) } : {}),
    ...(research?.unavailable ? { publicCompanyResearch: "Shared public employer research is currently unavailable." } : {}),
  };
}

/**
 * One option per company (readExternalEvaluationResults' byCompany). The database gives each company's best option
 * not yet recommended; the order by weight is companyStanding's, so the list and the facts shown come from one rule.
 */
async function readByCompany(args: ReadArgs & { byCompany: NonNullable<ReadArgs["byCompany"]> }) {
  const limit = pageLimit(args.limit);
  const now = args.byCompany.now ?? new Date();
  // Where each company stands is read alongside; without it the list keeps each company's best option in score order.
  const standingRead = Promise.resolve(args.byCompany.standing).catch((error: unknown) => {
    console.warn("[career] company standing not read; companies listed by score alone", { userId: args.userId, error: error instanceof Error ? error.message : String(error) });
    return new Map<string, CompanyStanding>() as ReadonlyMap<string, CompanyStanding>;
  });
  const [[leadsRead], standing] = await Promise.all([executeSql<{
    leads: { id: string; company: string | null; score: number | null; others: { id: string; role_id: string | null; score: number | null }[] }[];
    optionCount: number;
    expiredRoleCount: number;
    previouslyRecommendedCount: number;
  }>(
    args.admin,
    `
    ${scopedSql(args)}, visible AS MATERIALIZED (
      SELECT id, role_id, company_id, ranking_score,
        row_number() OVER (PARTITION BY coalesce(company_id::text, id::text) ORDER BY ranking_score DESC NULLS LAST, id) AS rn
      FROM ranked WHERE NOT expired AND NOT previously_recommended
    ), others AS (
      SELECT company_id, jsonb_agg(jsonb_build_object('id', id, 'role_id', role_id, 'score', ranking_score) ORDER BY rn) AS list
      FROM visible WHERE rn > 1 AND company_id IS NOT NULL GROUP BY company_id
    )
    SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('id', lead.id, 'company', lead.company_id, 'score', lead.ranking_score,
          'others', coalesce(others.list, '[]'::jsonb)))
        FROM visible lead LEFT JOIN others ON others.company_id = lead.company_id WHERE lead.rn = 1), '[]'::jsonb) AS leads,
      (SELECT count(*) FROM visible) AS "optionCount",
      (SELECT count(DISTINCT role_id) FROM scoped WHERE role_id IS NOT NULL AND expired AND NOT previously_recommended) AS "expiredRoleCount",
      (SELECT count(*) FROM ranked WHERE NOT expired AND previously_recommended) AS "previouslyRecommendedCount"
  `,
    1
  ), standingRead]);
  if (!leadsRead) throw new Error("External evaluation results were not returned.");
  const ranked = rankByCompany(leadsRead.leads, {
    company: lead => lead.company,
    score: lead => lead.score === null ? null : Number(lead.score),
  }, standing, now);
  const start = args.cursor ? ranked.findIndex(group => group.lead.id === args.cursor) + 1 : 0;
  if (args.cursor && start === 0)
    throw new Error("Evaluation cursor is not part of the requested search results.");
  const chosen = ranked.slice(start, limit === null ? undefined : start + limit);
  const page = chosen.map((group, index) => ({ id: group.lead.id, position: start + index + 1, previously_recommended: false, ranking_score: group.lead.score }));
  // The page's companies' other options are named by their postings' titles.
  const otherRoles = [...new Set(chosen.flatMap(group => group.lead.others.flatMap(other => other.role_id ? [other.role_id] : [])))];
  const [detail] = page.length ? await executeSql<{ evaluations: ExternalEvaluationResult[]; names: Record<string, string> | null }>(
    args.admin,
    `WITH page AS (
      SELECT * FROM jsonb_to_recordset(${sqlLiteral(JSON.stringify(page))}::jsonb)
        AS p(id uuid, position int, previously_recommended boolean, ranking_score numeric)
    )
    SELECT ${detailRowsSql(args)} AS evaluations,
      (SELECT jsonb_object_agg(r.role_id, coalesce(r.name, 'role')) FROM public.company_roles r
        WHERE r.role_id = ANY(${sqlLiteral(`{${otherRoles.join(",")}}`)}::uuid[])) AS names`,
    1
  ) : [{ evaluations: [] as ExternalEvaluationResult[], names: null }];
  const names = detail?.names ?? {};
  const groupOf = new Map(chosen.map(group => [group.lead.id, group]));
  const evaluations = (detail?.evaluations ?? []).map(item => {
    const group = groupOf.get(item.id)!;
    const others = group.lead.others;
    const facts = companyStandingFacts(group.lead.company ? standing.get(group.lead.company) : undefined, group.weight);
    const listed = others.map(other => `${other.role_id ? `${names[other.role_id] ?? "role"} (role:${other.role_id})` : "the company itself"} ${other.score === null ? "not scored" : Math.round(scoreForLlm(Number(other.score)))}`);
    const line = [facts, listed.length ? `Other options here: ${listed.join("; ")}.` : ""].filter(Boolean).join(" ");
    return { ...item, company_options: others.length, company_weight: group.weight, ...(line ? { company_facts: line } : {}) };
  });
  const remaining = ranked.length - start - chosen.length;
  return {
    ...(await withPublicEmployers(args, evaluations)),
    evaluationCount: ranked.length,
    remainingEvaluationCount: remaining,
    expiredRoleCount: leadsRead.expiredRoleCount,
    previouslyRecommendedCount: leadsRead.previouslyRecommendedCount,
    /** Options not yet recommended across those companies, the companies' other options included. */
    optionCount: Number(leadsRead.optionCount),
    companyView: true as const,
    evaluationCursor: remaining > 0 ? chosen.at(-1)?.lead.id ?? null : null,
  };
}

/**
 * A page read with a few spare options, without the roles whose job site says the posting is closed
 * (postingLiveness.ts) and cut to `limit`. The counts and the cursor are what the reader returns once those
 * roles are marked closed.
 */
export function leaveOutClosed<Page extends Pick<Awaited<ReturnType<typeof readExternalEvaluationResults>>,
  "evaluations" | "evaluationCount" | "remainingEvaluationCount" | "expiredRoleCount" | "evaluationCursor">>(
  page: Page, closedRoleIds: ReadonlySet<string>, limit: number): Page {
  const open = page.evaluations.filter(item => !(item.role_id && closedRoleIds.has(item.role_id)));
  const closed = page.evaluations.length - open.length;
  const evaluations = open.slice(0, limit);
  const remainingEvaluationCount = Number(page.remainingEvaluationCount) + open.length - evaluations.length;
  return {
    ...page, evaluations, remainingEvaluationCount,
    evaluationCount: Number(page.evaluationCount) - closed,
    expiredRoleCount: Number(page.expiredRoleCount) + closed,
    // With every option of the page closed, the next page still starts after the last one read.
    evaluationCursor: remainingEvaluationCount > 0 ? (evaluations.at(-1) ?? page.evaluations.at(-1))?.id ?? null : null,
  };
}
