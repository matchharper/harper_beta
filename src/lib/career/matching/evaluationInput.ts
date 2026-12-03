/**
 * What the external evaluator reads about each option: the role or company card, the employer's saved overview,
 * a company option's facts on record (open roles, founding), its standing (headcount, average
 * pay, funding) and this person's history with it. Dated hiring signals are not part of it (2026-12-02). The search executor and the company-scoring evaluation
 * (docs/evaluation/career-company-scoring) build the same input here, so a measured change is the change that runs.
 * Reads only; nothing is written.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readCompanyFacts, formatCompanyFacts, type CompanyFacts } from "@/lib/career/companies/discovery";
import { formatCompanyPersonalContext, readCompanyPersonalContext, type CompanyPersonalContext } from "@/lib/career/companies/personalContext";
import { formatCompanyStanding, readCompanyStanding, NATIONAL_PENSION_LABEL, type CompanyStanding } from "@/lib/career/companies/standing";
import { roleCard, attachCompanyContextToCards, sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { companyWorkspaceIdsSchema } from "@/lib/externalRecommendationsV2/indexedTitleSearch";
import { buildScoringInput, v2PromptCandidate } from "@/lib/externalRecommendationsV2/scoringInput";
import { evaluatorKey, fingerprint, type FitProvider } from "@/lib/externalRecommendationsV2/contract";
import type { KnownCompanies } from "@/lib/career/companies/card";
import { formatCompanyOverview, readCompanyBundles, readCompanyProjections, readRoleCompanyList } from "../resources/companyData";
import { throwIfToolControlError } from "@/lib/llm/toolError";

export const COMPANY_KEY_PREFIX = "company:";
export const companyKey = (workspaceId: string) => COMPANY_KEY_PREFIX + workspaceId;
/** Open roles a company-itself option lists: the closest to what is searched first, then the most recent. */

type CompanyOpportunityRow = Record<string, any> & {
  company_workspace_id: string;
  open_role_count: number;
};
/** Company opportunities use the same company columns as Role cards. Their open roles are counted in role_search,
 * the search table of open public external Roles (kept by trigger, always in cache); anonymous internal Roles stay private. */
export async function readCompanyOpportunityRows(admin: TalentAdminClient, userId: string, ids: string[]) {
  const valid = [...new Set(companyWorkspaceIdsSchema.parse(ids))];
  return executeSql<CompanyOpportunityRow>(admin, `
    SELECT cw.company_workspace_id::text, cw.company_name, cw.company_description, cw.test_score AS company_test_score,
      cd.name AS company_db_name, cd.description AS company_db_description, cd.short_description AS company_db_short_description,
      cd.location AS company_db_location, cd.founded_year AS company_db_founded_year, cd.employee_count_range AS company_db_employee_count_range,
      (SELECT count(*) FROM public.role_search s WHERE s.company_workspace_id=cw.company_workspace_id
        AND (s.expires_at IS NULL OR s.expires_at > now()))::int AS open_role_count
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

/** How many roles a company has open, for the evaluator. Their titles are not part of the input (2026-11-30):
 * picking the ones closest to the search needed a title embedding and a vector read per company. */
export function companyOpenRoles(row: CompanyOpportunityRow) {
  return { total: Number(row.open_role_count ?? 0) };
}

type Card = ReturnType<typeof roleCard>;

/**
 * Everything the evaluator reads about these postings and companies. `refresh` re-reads the companies whose
 * overview was just prepared, so describing them again gives their new input.
 */
export async function loadEvaluationMaterial(args: {
  admin: TalentAdminClient;
  userId: string;
  context: unknown;
  /** The postings to judge; a search passes them while they are still being read. */
  roleRows: any[] | Promise<any[]>;
  /** The postings and their employers, known before the postings' text is read; the employers are read from then on. */
  roleRefs?: Promise<Array<{ role_id: string; company_workspace_id: string }>>;
  /** The companies to judge themselves; a search passes them while a company route is still finding them. */
  companyIds: string[] | Promise<string[]>;
  signal?: AbortSignal;
}) {
  const { admin, userId, signal } = args;
  // How long each reader took, for the run's metrics: this step reads from many tables at once.
  const timings: Record<string, number> = {};
  const began = Date.now();
  const timed = <T,>(label: string, work: Promise<T>) => work.finally(() => { timings[label] = Date.now() - began; });
  // What was read of each company, kept for the search's result, which shows the same companies (KnownCompanies).
  const known = {
    bundles: new Map<string, NonNullable<Awaited<ReturnType<typeof readSavedResearch>>>[number] | undefined>(),
    standing: new Map<string, CompanyStanding | undefined>(),
    personal: new Map<string, CompanyPersonalContext | undefined>(),
  };
  const noted = <T,>(into: Map<string, T | undefined>, ids: string[], read: Promise<Map<string, T>>) =>
    read.then(values => { for (const id of ids) into.set(id, values.get(id)); return values; }, () => new Map<string, T>());
  const savedFor = (ids: string[]) => {
    const saved = readSavedResearch(admin, ids);
    void saved.then(bundles => {
      if (!bundles) return;
      const of = new Map(bundles.map(bundle => [bundle.requestedId ?? bundle.companyRef.id, bundle]));
      for (const id of ids) known.bundles.set(id, of.get(id));
    });
    return saved;
  };
  const rowsReady = Promise.resolve(args.roleRows);
  const refsReady: Promise<Array<{ role_id?: string; company_workspace_id?: string }>> = args.roleRefs ?? rowsReady;
  // The postings' side and the companies' side don't read each other, so neither waits for the other: the
  // employers are read once they are known, the companies once they are found.
  const roleSide = (async () => {
    const refs = await refsReady;
    const employers = [...new Set(refs.flatMap(ref => ref.role_id && ref.company_workspace_id ? [String(ref.company_workspace_id)] : []))];
    const roleIds = refs.flatMap(ref => ref.role_id ? [String(ref.role_id)] : []);
    const saved = savedFor(employers);
    return Promise.all([
      timed("roleCards", rowsReady.then(rows => attachCompanyContextToCards({ admin, cards: rows.map(roleCard) }))),
      timed("roleCompanies", readRoleCompanyList({ admin, userId }, roleIds, { saved })),
      // Read with what was brought without a reaction: the evaluator's line leaves that out, the search's result shows it.
      timed("personal", noted(known.personal, employers, readCompanyPersonalContext(admin, userId, employers, { recommended: true }))),
      // What a company pays on average, how it is funded and how large it is, for postings and companies alike.
      timed("standing", noted(known.standing, employers, readCompanyStanding(admin, employers, { signal, saved }))),
      saved,
    ]);
  })();
  const companySide = (async () => {
    const ids = await args.companyIds;
    // Where joiners came from, leaders and open roles are part of judging a company itself (its open-role count, not titles).
    const companyRows = ids.length ? await readCompanyOpportunityRows(admin, userId, ids) : [] as CompanyOpportunityRow[];
    timings.companyRows = Date.now() - began;
    const companyIds = companyRows.map(row => row.company_workspace_id);
    const saved = savedFor(companyIds);
    const none = <T,>(value: T) => Promise.resolve(value);
    return [companyRows, ...await Promise.all([
      timed("companyFacts", companyRows.length ? readCompanyFacts(admin, companyIds, { userId, roleTitles: false, signal }) : none(new Map<string, CompanyFacts>())),
      timed("companyCards", attachCompanyContextToCards({ admin, cards: companyRows.map(row => roleCard({ ...row, role_id: companyKey(row.company_workspace_id) })) })),
      timed("companyOverviews", readCompanyWorkspaceList({ admin, userId }, companyIds, saved)),
      companyIds.length ? noted(known.personal, companyIds, readCompanyPersonalContext(admin, userId, companyIds, { recommended: true })) : none(new Map<string, CompanyPersonalContext>()),
      companyIds.length ? noted(known.standing, companyIds, readCompanyStanding(admin, companyIds, { signal, saved })) : none(new Map<string, CompanyStanding>()),
      saved,
    ])] as const;
  })();
  roleSide.catch(() => undefined);
  companySide.catch(() => undefined);
  const [[cards, companyResearch, rolePersonal, roleStanding], [companyRows, companyFacts, companyCards, companyOverviews, companyPersonal, companyStanding], roleRows] =
    await Promise.all([roleSide, companySide, rowsReady]);
  // An employer that is also judged as a company was read on both sides; the values are the same.
  const personal = new Map([...rolePersonal, ...companyPersonal]);
  const standing = new Map([...roleStanding, ...companyStanding]);
  const employerOf = new Map<string, string>(roleRows.flatMap((row: any) =>
    row.role_id && row.company_workspace_id ? [[String(row.role_id), String(row.company_workspace_id)] as [string, string]] : []));
  const rowOf = new Map(companyRows.map(row => [companyKey(row.company_workspace_id), row]));
  return {
    companyRows, cards, companyCards, companyResearch, companyOverviews, companyFacts, personal, standing,
    employerOf, rowOf, timings,
    /** What was read of each company, for the search's result (renderSearch); facts are those of the companies judged themselves. */
    known: { ...known, facts: companyFacts } satisfies KnownCompanies,
    unavailable: Boolean(companyResearch.unavailable || companyOverviews.unavailable),
    /** Re-reads overview, facts and standing of companies whose information was just prepared. */
    async refresh(ids: string[]) {
      if (!ids.length) return;
      const prepared = savedFor(ids);
      const [overviews, facts, fresh] = await Promise.all([
        readCompanyWorkspaceList({ admin, userId }, ids, prepared),
        readCompanyFacts(admin, ids, { userId, roleTitles: false, signal }),
        noted(known.standing, ids, readCompanyStanding(admin, ids, { signal, saved: prepared })),
        prepared,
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
  /** A Decisions model other than the configured one (dev controls); its scores are kept apart. */
  decisionsModel?: string;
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
    companyId ? formatCompanyFacts(material.companyFacts.get(companyId)) : "",
    formatCompanyStanding(material.standing.get(employerId)),
    formatCompanyPersonalContext(material.personal.get(employerId), "evaluator")].filter(Boolean).join("\n");
  const rendered = v2PromptCandidate(card, options.locale, overview || undefined);
  const row = companyId ? material.rowOf.get(card.roleId) : undefined;
  const candidate = companyId && row
    ? { ...rendered, opportunityKind: "company" as const, openRoles: companyOpenRoles(row) }
    : rendered;
  const key = fingerprint({
    evaluator: evaluatorKey(options.provider, { level: true, model: options.decisionsModel }),
    profileId: options.profileId,
    profileRevision: options.profileRevision,
    input: buildScoringInput(options.scoringContext, [candidate]),
  });
  return { card, candidate, key, role_id: companyId ? null : card.roleId, company_workspace_id: companyId, input_fingerprint: key };
}
