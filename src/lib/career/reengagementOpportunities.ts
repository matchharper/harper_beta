import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { eligibilitySql } from "@/lib/externalRecommendationsV2/roleSql";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { formatPromptText } from "@/lib/llm/promptText";
import { publishedPayText } from "@/lib/companyRoles/publishedCompensation";
import { leaveOutClosed, readExternalEvaluationResults } from "./matching/externalEvaluationResults";
import type { PostingRef } from "./matching/postingLiveness";
import { evaluationEmployerId, formatCareerMatchingResult, weightedFit } from "./matching/formatters";
import { indentLines, renderCompanyCards } from "./companies/card";
import type { CareerPreloadSelection } from "./capabilities/decisions";

export const REENGAGEMENT_OPPORTUNITY_PRELOAD: CareerPreloadSelection = {
  capabilityIds: ["opportunities"],
  handbookIds: ["opportunity_search"],
  status: "selected",
  elapsedMs: 0,
};

// Initial context page, not a publication quota or search/evaluation limit.
export const INITIAL_CANDIDATES = 10;
/** Candidates read past the page when their job sites are asked, to take the place of ones found closed. */
const CLOSED_POSTING_SPARES = 5;

/** What the candidate list put in front of Harper: kept with a periodic run so /ops can count it later. */
export type ReengagementCandidateFacts = {
  /** "matching": evaluations of the current matching's searches; "legacy": the historical fit cache. */
  source: "matching" | "legacy";
  /** Candidates listed. */
  shown: number;
  /** Candidates not yet recommended, listed or not. */
  remaining: number;
  /** Highest fit among the listed candidates, as Harper saw it; null for the legacy cache or an empty list. */
  topFit: number | null;
};
type SearchRun = {
  id: string;
  status: string;
  created_at: string;
  finished_at: string | null;
};
type RoleFact = {
  role_id: string;
  name: string;
  summary?: unknown;
  location_text?: string;
  work_mode?: string;
  external_jd_url?: string;
  seniority_level?: string | null;
  posted_at?: string | null;
} & Parameters<typeof publishedPayText>[0];
export type ReengagementOpportunitySnapshot = {
  matching: {
    id: string;
    title: string;
    criteria: unknown;
    revision: number;
  } | null;
  latestRun: SearchRun | null;
  lastCompletedRun: SearchRun | null;
  activeRuns: SearchRun[];
  listRevision?: string;
  results?: Awaited<ReturnType<typeof readExternalEvaluationResults>>;
  roleFacts?: RoleFact[];
  /** Each candidate employer's card (companies/card.ts), keyed by its workspace. */
  companyCards?: Record<string, string>;
  legacy?: Array<
    RoleFact & {
      company_name: string;
      company_workspace_id?: string | null;
      fit: Record<string, unknown> | null;
      meta: Record<string, unknown>;
      created_at: string;
      total: number;
    }
  >;
};

export function formatCareerReengagementOpportunities(
  snapshot: ReengagementOpportunitySnapshot,
  options: { heading?: string; requestedMatching?: boolean; compact?: boolean } = {}
) {
  const compact = Boolean(options.compact);
  const run = (label: string, value: SearchRun | null) =>
    !value ? `${label}: none recorded.`
      : compact ? `${label}: ${value.status}, started ${formatLlmDateTime(value.created_at)}${value.finished_at ? `, finished ${formatLlmDateTime(value.finished_at)}` : ""}.`
        : `${label}: ${value.id}; ${value.status}; started ${formatLlmDateTime(value.created_at)}; finished ${formatLlmDateTime(value.finished_at)}.`;
  // Compact input names a search once when the latest attempt is the last completed one.
  const sameRun = compact && snapshot.latestRun?.id && snapshot.latestRun.id === snapshot.lastCompletedRun?.id;
  const heading = options.heading ?? "## Available opportunities on this return (times: Asia/Seoul)";
  if (!snapshot.matching && !options.requestedMatching && !snapshot.latestRun && !snapshot.activeRuns.length && !snapshot.legacy?.length)
    return [heading, "No search has been run for them yet, and no earlier candidates are on record."].join("\n");
  const lines = [
    heading,
    ...(sameRun ? [run("Last search", snapshot.latestRun)] : [
      run("Latest search attempt", snapshot.latestRun),
      run("Last completed search", snapshot.lastCompletedRun),
    ]),
    ...snapshot.activeRuns.map((value) =>
      run("Search still in progress", value)
    ),
  ];
  if (snapshot.matching) {
    lines.push(
      compact ? (options.requestedMatching ? "The matching this run continues:" : "The most recently searched matching:")
        : options.requestedMatching
          ? "The matching this run continues. Candidates below have not previously been recommended."
          : "Most recently searched active matching. Candidates below have not previously been recommended.",
      formatCareerMatchingResult({
        matching: snapshot.matching,
        listRevision: snapshot.listRevision,
        ...snapshot.results,
        companyCards: snapshot.companyCards,
        ...(compact ? { roleFacts: snapshot.roleFacts } : {}),
      }, undefined, { compact })
    );
  } else if (options.requestedMatching) {
    lines.push("The matching this run continues has no saved search results yet.");
  } else {
    lines.push(
      "No active matching with search history. Historical fit cache below is prior evidence, not a new search or a current evaluation reference."
    );
    const legacy = snapshot.legacy ?? [];
    lines.push(
      `Historical candidates: showing ${legacy.length} of ${legacy[0]?.total ?? 0} not previously recommended; ordered by stored fit. Legacy scores and mutual-fit scores are different scales.`
    );
    const carded = new Set<string>();
    for (const candidate of legacy) {
      const meta = candidate.meta ?? {};
      const employer = candidate.company_workspace_id ?? "";
      const card = employer && !carded.has(employer) ? snapshot.companyCards?.[employer] ?? "" : "";
      if (card) carded.add(employer);
      lines.push(
        `- role ${candidate.role_id}; ${candidate.company_name} / ${candidate.name}`,
        `  evaluated ${formatLlmDateTime(typeof candidate.fit?.evaluatedAt === "string" ? candidate.fit.evaluatedAt : candidate.created_at)}`,
        ...(card ? [indentLines(card)] : []),
        candidate.fit
          ? `  Private historical assessment: ${formatPromptText(Object.fromEntries(["mutualFit", "candidateInterest", "companyInterest", "roleFit", "constraintPass", "evidence"].filter((key) => key in candidate.fit!).map((key) => [key, candidate.fit![key]])))}`
          : `  Private historical assessment: ${formatPromptText({ score: meta.score ?? meta.score100 ?? meta.fitScore ?? meta.fit_score, reason: meta.reason ?? meta.fitReason ?? meta.fit_reason ?? meta.fitReasons ?? meta.fit_reasons, summary: meta.fitSummary ?? meta.fit_summary, tradeoff: meta.tradeoff ?? meta.tradeoffs ?? meta.concerns })}`
      );
    }
  }
  // Compact items carry their role's public facts; the summary is already on the item.
  for (const role of compact && snapshot.matching ? [] : snapshot.roleFacts ?? snapshot.legacy ?? []) {
    lines.push(
      `Public role facts ${role.role_id}: ${role.name}`,
      ...[role.location_text, role.work_mode, role.external_jd_url]
        .filter(Boolean)
        .map((value) => `  ${value}`)
    );
    if (role.summary)
      lines.push(`  Summary: ${formatPromptText(role.summary)}`);
    const posted = publishedPayText(role);
    if (posted) lines.push(`  Compensation: ${formatPromptText(posted)}`);
  }
  return lines.join("\n");
}

async function candidateCards(args: { admin: TalentAdminClient; userId: string }, employers: Array<string | null | undefined>) {
  const ids = employers.filter((id): id is string => Boolean(id));
  return ids.length ? Object.fromEntries(await renderCompanyCards(args.admin, ids, { userId: args.userId })) : undefined;
}

export async function readCareerReengagementOpportunities(args: {
  admin: TalentAdminClient;
  userId: string;
  blockedCompanies: string[];
  /** Read this matching's search instead of the most recently searched one. */
  matchingId?: string;
  heading?: string;
  /** Harper's own input: see formatCareerMatchingResult's compact option. */
  compact?: boolean;
  /** Called with what the list holds once it is read. */
  onFacts?: (facts: ReengagementCandidateFacts) => void;
  /**
   * Asks the job sites of the matching's top candidates which postings are closed (matching/postingLiveness.ts).
   * A run nobody waits on passes it: a few more candidates are read, and those found closed are left out.
   */
  findClosed?: (roles: PostingRef[]) => Promise<Set<string>>;
}) {
  const owner = `${sqlLiteral(args.userId)}::uuid`;
  const [snapshot] = await executeSql<ReengagementOpportunitySnapshot>(
    args.admin,
    `
    WITH owned AS (
      SELECT r.id,r.status,r.created_at,r.finished_at,r.matching_id,
        CASE WHEN m.id IS NOT NULL THEN jsonb_build_object('id',m.id,'title',m.title,'criteria',m.criteria,'revision',m.revision) END AS matching
      FROM public.external_recommendation_runs r
      LEFT JOIN public.talent_matchings m ON m.id=r.matching_id AND m.talent_id=${owner} AND m.archived_at IS NULL
      WHERE r.talent_id=${owner} AND (r.variant <> 'career_agent' OR m.id IS NOT NULL)
        ${args.matchingId ? `AND r.matching_id=${sqlLiteral(args.matchingId)}::uuid` : ""}
    )
    SELECT
      (SELECT matching FROM owned WHERE matching IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1) AS matching,
      (SELECT to_jsonb(r)-'matching' FROM owned r ORDER BY created_at DESC,id DESC LIMIT 1) AS "latestRun",
      (SELECT to_jsonb(r)-'matching' FROM owned r WHERE status='completed' ORDER BY finished_at DESC NULLS LAST,created_at DESC,id DESC LIMIT 1) AS "lastCompletedRun",
      coalesce((SELECT jsonb_agg(to_jsonb(r)-'matching' ORDER BY created_at DESC,id DESC) FROM owned r WHERE status IN ('queued','running','partial')), '[]'::jsonb) AS "activeRuns"
  `,
    1
  );
  if (!snapshot) throw new Error("Search history was not returned");
  if (snapshot.matching) {
    const [read, revision] = await Promise.all([
      readExternalEvaluationResults({
        ...args,
        matchingId: snapshot.matching.id,
        limit: INITIAL_CANDIDATES + (args.findClosed ? CLOSED_POSTING_SPARES : 0),
        excludePreviouslyRecommended: true,
        recommendationCandidates: { blockedCompanies: args.blockedCompanies },
      }),
      args.admin.rpc(
        "career_opportunity_list_revision" as never,
        { p_talent: args.userId, p_matching: snapshot.matching.id } as never
      ),
    ]);
    if (revision.error) throw new Error(revision.error.message);
    let results = read;
    snapshot.listRevision = revision.data as string;
    if (results.evaluations.length) {
      const { data, error } = await args.admin
        .from("company_roles")
        .select(
          "role_id,name,summary,location_text,work_mode,external_jd_url,seniority_level,posted_at,salary_range,salary_min,salary_max,salary_currency,salary_period,salary_is_predicted"
        )
        .in(
          "role_id",
          results.evaluations.flatMap((value) => value.role_id ? [value.role_id] : [])
        );
      if (error) throw new Error(error.message);
      snapshot.roleFacts = data as RoleFact[];
    }
    if (args.findClosed) {
      // The employers' cards are read while the job sites answer; a candidate left out leaves its card unused.
      [results, snapshot.companyCards] = await Promise.all([
        args.findClosed(snapshot.roleFacts ?? []).catch(() => new Set<string>())
          .then(closed => leaveOutClosed(read, closed, INITIAL_CANDIDATES)),
        candidateCards(args, read.evaluations.map(evaluationEmployerId)),
      ]);
      const listed = new Set(results.evaluations.map((value) => value.role_id));
      snapshot.roleFacts = snapshot.roleFacts?.filter((role) => listed.has(role.role_id));
    }
    snapshot.results = results;
    const fits = results.evaluations.map((evaluation) => weightedFit(evaluation.assessment?.fit ?? evaluation.assessment))
      .filter((fit): fit is number => fit !== null);
    args.onFacts?.({
      remaining: Number(results.evaluationCount ?? results.evaluations.length),
      shown: results.evaluations.length,
      source: "matching",
      topFit: fits.length ? Math.max(...fits) : null,
    });
    if (args.compact && snapshot.roleFacts?.length) {
      // Compact input links each posting without its tracking parameters.
      const { parseCareerJobUrl } = await import("./jobLinkImport");
      for (const role of snapshot.roleFacts) {
        if (!role.external_jd_url) continue;
        try { role.external_jd_url = parseCareerJobUrl(role.external_jd_url).canonicalUrl; } catch { /* kept as stored */ }
      }
    }
  } else if (!args.matchingId) {
    snapshot.legacy = await executeSql<
      NonNullable<ReengagementOpportunitySnapshot["legacy"]>[number]
    >(
      args.admin,
      `
      SELECT cr.role_id,cr.name,cr.summary,cr.location_text,cr.work_mode,cr.external_jd_url,
        cr.salary_range,cr.salary_min,cr.salary_max,cr.salary_currency,cr.salary_period,cr.salary_is_predicted,
        cw.company_name,cr.company_workspace_id,cached.value AS fit,f.meta,f.created_at,count(*) OVER () AS total
      FROM public.talent_external_fit f
      JOIN public.company_roles cr ON cr.role_id=f.role_id
      JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
      LEFT JOIN public.company_db cd ON cd.id=cw.company_db_id
      LEFT JOIN LATERAL (
        SELECT e.value FROM jsonb_each(coalesce(f.evaluations,'{}'::jsonb)) e
        ORDER BY e.value->>'evaluatedAt' DESC,e.key LIMIT 1
      ) cached ON true
      WHERE f.talent_id=${owner} AND ${eligibilitySql(args)}
        AND (cached.value IS NOT NULL OR coalesce(f.meta,'{}'::jsonb)<>'{}'::jsonb)
      ORDER BY (cached.value IS NOT NULL) DESC,
        (cached.value->>'mutualFit')::float DESC NULLS LAST,
        (coalesce(f.meta->>'score',f.meta->>'score100',f.meta->>'fitScore',f.meta->>'fit_score'))::float DESC NULLS LAST,
        cr.role_id
    `,
      // execute_raw_sql appends this LIMIT itself; a LIMIT in the query above would be a syntax error.
      INITIAL_CANDIDATES
    );
    args.onFacts?.({
      remaining: Number(snapshot.legacy[0]?.total ?? 0),
      shown: snapshot.legacy.length,
      source: "legacy",
      topFit: null,
    });
  }
  // Each candidate arrives with its employer's card, so the run can weigh and explain it without researching.
  snapshot.companyCards ??= await candidateCards(args, [
    ...(snapshot.results?.evaluations ?? []).map(evaluationEmployerId),
    ...(snapshot.legacy ?? []).map(candidate => candidate.company_workspace_id ?? undefined),
  ]);
  return formatCareerReengagementOpportunities(snapshot, {
    heading: args.heading,
    requestedMatching: Boolean(args.matchingId),
    compact: args.compact,
  });
}
