/**
 * What the external evaluator reads about each option: the role or company card, the employer's saved overview,
 * its facts on record (team, leaders, hiring signals), its standing (National Pension pay, funding, LinkedIn size)
 * and this person's history with it. The search executor and the company-scoring evaluation
 * (docs/evaluation/career-company-scoring) build the same input here, so a measured change is the change that runs.
 * Reads only; nothing is written.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readCompanyFacts, formatCompanyFacts, embedHint, directionHint, type CompanyFacts } from "@/lib/career/companies/discovery";
import { formatCompanyPersonalContext, readCompanyPersonalContext, type CompanyPersonalContext } from "@/lib/career/companies/personalContext";
import { formatCompanySignals, readCompanySignals, type CompanySignals } from "@/lib/career/companies/signals";
import { formatCompanyStanding, readCompanyStanding, NATIONAL_PENSION_LABEL, type CompanyStanding } from "@/lib/career/companies/standing";
import { roleCard, attachCompanyContextToCards, sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { companyWorkspaceIdsSchema } from "@/lib/externalRecommendationsV2/indexedTitleSearch";
import { expiredExternalRoleSql } from "@/lib/externalRecommendationsV2/roleSql";
import { buildScoringInput, v2PromptCandidate } from "@/lib/externalRecommendationsV2/scoringInput";
import { evaluatorKey, fingerprint, type FitProvider } from "@/lib/externalRecommendationsV2/contract";
import { formatCompanyOverview, readCompanyBundles, readCompanyProjections, readRoleCompanyList } from "../resources/companyData";
import { throwIfToolControlError } from "@/lib/llm/toolError";

export const COMPANY_KEY_PREFIX = "company:";
export const companyKey = (workspaceId: string) => COMPANY_KEY_PREFIX + workspaceId;
/** Open roles a company-itself option lists: the closest to what is searched first, then the most recent. */
const COMPANY_OPEN_ROLE_TITLES = 12;

type CompanyOpportunityRow = Record<string, any> & {
  company_workspace_id: string;
  open_role_count: number;
  open_role_titles: string[] | null;
};
/** Company opportunities use the same company columns as Role cards. Only public
 * external Roles describe current openings; anonymous internal Roles stay private. */
export async function readCompanyOpportunityRows(admin: TalentAdminClient, userId: string, ids: string[]) {
  const valid = [...new Set(companyWorkspaceIdsSchema.parse(ids))];
  const open = `r.company_workspace_id=cw.company_workspace_id AND r.source_type='external'
    AND NOT ${expiredExternalRoleSql("r")} AND lower(coalesce(r.information->>'testOnly','false'))<>'true'`;
  return executeSql<CompanyOpportunityRow>(admin, `
    SELECT cw.company_workspace_id::text, cw.company_name, cw.company_description, cw.test_score AS company_test_score,
      cd.name AS company_db_name, cd.description AS company_db_description, cd.short_description AS company_db_short_description,
      cd.location AS company_db_location, cd.founded_year AS company_db_founded_year, cd.employee_count_range AS company_db_employee_count_range,
      (SELECT count(*) FROM public.company_roles r WHERE ${open})::int AS open_role_count,
      (SELECT array_agg(name) FROM (SELECT r.name FROM public.company_roles r WHERE ${open}
        ORDER BY r.posted_at DESC NULLS LAST, r.role_id LIMIT 20) recent) AS open_role_titles
    FROM public.company_workspace cw LEFT JOIN public.company_db cd ON cd.id=cw.company_db_id
    WHERE cw.company_workspace_id = ANY(ARRAY[${valid.map(id => `${sqlLiteral(id)}::uuid`).join(",")}])
      AND NOT COALESCE(cw.is_internal, false)
      AND NOT public.career_company_blocked_v1(${sqlLiteral(userId)}::uuid, cw.company_workspace_id)
    ORDER BY array_position(ARRAY[${valid.map(id => `${sqlLiteral(id)}::uuid`).join(",")}], cw.company_workspace_id)`, valid.length);
}

export async function readCompanyWorkspaceList(context: { admin: TalentAdminClient; userId: string }, ids: string[],
  saved?: ReturnType<typeof readSavedResearch>) {
  try {
    return { projections: await readCompanyProjections(context, ids.map(id => ({ kind: "company_workspace", id })), { mode: "list", saved }), unavailable: false };
  } catch (error) {
    throwIfToolControlError(error);
    return { projections: new Map(), unavailable: true };
  }
}

/** One read of the saved research serves both a company's overview and the enrollment table in its standing.
 * If it fails, each of them reads on its own. */
function readSavedResearch(admin: TalentAdminClient, ids: string[]) {
  return ids.length ? readCompanyBundles(admin, ids, [NATIONAL_PENSION_LABEL]).catch(() => undefined) : Promise.resolve(undefined);
}

/** A company's open roles for the evaluator: those closest to what is searched, then the most recent. */
export function companyOpenRoles(row: CompanyOpportunityRow, facts: CompanyFacts | undefined) {
  const titles = [...new Set([...(facts?.hiring?.relatedTitles ?? []), ...(row.open_role_titles ?? [])])].slice(0, COMPANY_OPEN_ROLE_TITLES);
  return { total: Number(row.open_role_count ?? 0), titles };
}

type Card = ReturnType<typeof roleCard>;

/**
 * Everything the evaluator reads about these postings and companies. `refresh` re-reads the companies whose
 * overview and hiring signals were just prepared, so describing them again gives their new input.
 */
export async function loadEvaluationMaterial(args: {
  admin: TalentAdminClient;
  userId: string;
  context: unknown;
  roleRows: any[];
  companyIds: string[];
  /** Searched titles or company description, for picking each company's closest open roles. */
  titleHint?: string;
  signal?: AbortSignal;
}) {
  const { admin, userId, signal } = args;
  // Team, leader, hiring and access facts are part of judging a company itself. Its open roles closest
  // to the searched titles are named; without a title, the ones closest to what this person wants.
  const titleHint = args.titleHint || directionHint(args.context as Parameters<typeof directionHint>[0]);
  const [companyRows, titleVector] = await Promise.all([
    args.companyIds.length ? readCompanyOpportunityRows(admin, userId, args.companyIds) : Promise.resolve([] as CompanyOpportunityRow[]),
    args.companyIds.length ? embedHint(titleHint ? String(titleHint) : undefined, signal) : Promise.resolve(undefined),
  ]);
  const companyIds = companyRows.map(row => row.company_workspace_id);
  // What this person said about a company and how they reacted to it judges every option there;
  // a change to it changes the input fingerprint, so the option is evaluated again.
  const employerOf = new Map<string, string>(args.roleRows.flatMap((row: any) =>
    row.role_id && row.company_workspace_id ? [[String(row.role_id), String(row.company_workspace_id)] as [string, string]] : []));
  const employers = [...new Set(employerOf.values())];
  const saved = readSavedResearch(admin, [...companyIds, ...employers]);
  const [companyFacts, cards, companyResearch, companyCards, companyOverviews, personal, employerSignals, standing] = await Promise.all([
    companyRows.length ? readCompanyFacts(admin, companyIds, { userId, titleVector, signal }) : Promise.resolve(new Map<string, CompanyFacts>()),
    attachCompanyContextToCards({ admin, cards: args.roleRows.map(roleCard) }),
    readRoleCompanyList({ admin, userId }, args.roleRows.flatMap(row => row.role_id ? [row.role_id] : [])),
    attachCompanyContextToCards({ admin, cards: companyRows.map(row => roleCard({ ...row, role_id: companyKey(row.company_workspace_id) })) }),
    readCompanyWorkspaceList({ admin, userId }, companyIds, saved),
    readCompanyPersonalContext(admin, userId, [...companyIds, ...employers]).catch(() => new Map<string, CompanyPersonalContext>()),
    // A posting is judged with its employer's dated hiring signals; a company's own are among its facts.
    readCompanySignals(admin, employers, undefined, signal).catch(() => new Map<string, CompanySignals>()),
    // What a company pays on average, how it is funded and how large it is, for postings and companies alike.
    readCompanyStanding(admin, [...companyIds, ...employers], { signal, saved }).catch(() => new Map<string, CompanyStanding>()),
  ]);
  const rowOf = new Map(companyRows.map(row => [companyKey(row.company_workspace_id), row]));
  return {
    companyRows, cards, companyCards, companyResearch, companyOverviews, companyFacts, personal, employerSignals, standing,
    employerOf, titleVector, rowOf,
    unavailable: Boolean(companyResearch.unavailable || companyOverviews.unavailable),
    /** Re-reads overview, facts and standing of companies whose information was just prepared. */
    async refresh(ids: string[]) {
      if (!ids.length) return;
      const prepared = readSavedResearch(admin, ids);
      const [overviews, facts, fresh] = await Promise.all([
        readCompanyWorkspaceList({ admin, userId }, ids, prepared),
        readCompanyFacts(admin, ids, { userId, titleVector, signal }),
        readCompanyStanding(admin, ids, { signal, saved: prepared }).catch(() => new Map<string, CompanyStanding>()),
      ]);
      for (const [key, value] of overviews.projections) companyOverviews.projections.set(key, value);
      for (const [key, value] of facts) companyFacts.set(key, value);
      for (const [key, value] of fresh) standing.set(key, value);
    },
  };
}
export type EvaluationMaterial = Awaited<ReturnType<typeof loadEvaluationMaterial>>;

/** The evaluator's input for one option and the fingerprint its saved evaluation is keyed by. */
export function describeForEvaluation(material: EvaluationMaterial, card: Card, options: {
  locale: "ko" | "en";
  provider: FitProvider;
  scoringContext: unknown;
  profileId?: string;
  profileRevision?: number;
}) {
  const companyId = card.roleId.startsWith(COMPANY_KEY_PREFIX) ? card.roleId.slice(COMPANY_KEY_PREFIX.length) : null;
  const employerId = companyId ?? material.employerOf.get(card.roleId) ?? "";
  const company = companyId
    ? material.companyOverviews.projections.get("company_workspace:" + companyId)
    : material.companyResearch.projections.get("role:" + card.roleId);
  const overview = [company ? formatCompanyOverview(company) : "",
    companyId ? formatCompanyFacts(material.companyFacts.get(companyId), { pensionOnRecord: Boolean(material.standing.get(employerId)?.pension) })
      : formatCompanySignals(material.employerSignals.get(employerId)),
    formatCompanyStanding(material.standing.get(employerId)),
    formatCompanyPersonalContext(material.personal.get(employerId), "evaluator")].filter(Boolean).join("\n");
  const rendered = v2PromptCandidate(card, options.locale, overview || undefined);
  const row = companyId ? material.rowOf.get(card.roleId) : undefined;
  const candidate = companyId && row
    ? { ...rendered, opportunityKind: "company" as const, openRoles: companyOpenRoles(row, material.companyFacts.get(companyId)) }
    : rendered;
  const key = fingerprint({
    evaluator: evaluatorKey(options.provider, { level: true }),
    profileId: options.profileId,
    profileRevision: options.profileRevision,
    input: buildScoringInput(options.scoringContext, [candidate]),
  });
  return { card, candidate, key, role_id: companyId ? null : card.roleId, company_workspace_id: companyId, input_fingerprint: key };
}
