import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { runDetached } from "@/lib/server/runDetached";
import { assessmentRank } from "@/lib/externalRecommendationsV2/contract";
import { readCompanyCards, type CompanyCard, type KnownCompanies } from "../companies/card";
import { leaveOutClosed, readExternalEvaluationResults } from "./externalEvaluationResults";
import type { PostingRef } from "./postingLiveness";
import { evaluationEmployerId } from "./formatters";
import { readCompanyStanding } from "./companyStanding";
import {
  formatLedger, formatPoolOptionLines, formatRouteHistory, MATCHING_CANDIDATE_COLUMNS, readPoolOptionFacts, readRouteHistory,
  recordSearchInPool, type Ledger,
} from "./candidatePool";

type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
/**
 * Options one search result shows. Of the options Harper went on to use, 87% were in the first 20 and 13% further
 * down (2026-11-26, 11 recommendation replies); the rest of the list stays in the search's candidates.md.
 */
const SEARCH_PAGE_OPTIONS = 20;
/** What a result reads of its search run. */
const RUN_COLUMNS = "id,status,error,metrics,matching_id,request,created_at";
/** A save this result does not read finishes after it is returned. */
const keepSaving = (saving: Promise<unknown> | undefined) => { if (saving) runDetached("search ledger", () => saving); };
const scoreOf = (assessment: Row | null | undefined) => { try { const s = assessmentRank(assessment); return Number.isFinite(s) ? s : null; } catch { return null; } };

/** Which companies near the top had their public information brought up to date before ranking, and
 * which were still being gathered, by option number when the matching has one. */
export function formatCompanyFill(fill: Row | undefined, numberOf: (companyWorkspaceId: string) => number | undefined) {
  // Since 2026-11-30 companies are prepared after a search and never change its ranking: a later read of the
  // run has nothing to report about this search's judgments.
  if (!fill || fill.afterSearch) return "";
  const list = (ids: unknown) => {
    const all = Array.isArray(ids) ? ids.map(String) : [];
    const numbers = all.map(numberOf).filter((n): n is number => typeof n === "number");
    return !all.length ? "" : numbers.length === all.length ? numbers.map(n => `[${n}]`).join(" ")
      : `${all.length} compan${all.length === 1 ? "y" : "ies"}`;
  };
  const ready = list(fill.ready), pending = list(fill.pending), deferred = list(fill.deferred);
  return [
    ready ? `Company overview and hiring signals brought up to date before ranking: ${ready}.` : "",
    pending ? `Still being gathered, so judged with what was on record (a later search uses what is found): ${pending}.` : "",
    deferred ? `Not gathered within this search's time, so judged with what was on record: ${deferred}.` : "",
    fill.error ? `Company information near the top could not be updated: ${fill.error}` : "",
  ].filter(Boolean).join("\n");
}

/**
 * What a search that scores only its likeliest postings left unscored (externalSearch.ts scoreLimit): the options
 * listed are then not everything it found.
 */
export function formatScoring(scoring: Row | undefined) {
  const unscored = Number(scoring?.unscored), scored = Number(scoring?.scored);
  if (!Number.isFinite(unscored) || !Number.isFinite(scored) || scored >= unscored) return "";
  const chosen = scoring?.inSearchOrder ? `the first ${scored} in the search's own order` : `the ${scored} likeliest to fit, judged from earlier scores`;
  return `This search found ${unscored} postings with no score yet and scored ${chosen}; the other ${unscored - scored} are not scored or listed.`;
}

/**
 * Completes each employer's card on its first option. The option lines already carry the facts on
 * record and this person's history, so the saved overview and the company's standing (National Pension
 * enrollment and pay, funding, LinkedIn size) go under the option's first line. Later options of the same employer stay one compact entry.
 */
export function withEmployerCards(lines: readonly string[], employers: readonly (string | undefined)[],
  cards: ReadonlyMap<string, CompanyCard>) {
  const shown = new Set<string>();
  return lines.map((line, index) => {
    const employer = employers[index];
    const card = employer && !shown.has(employer) ? cards.get(employer) : undefined;
    if (!employer || !card || !(card.overview || card.standing)) return line;
    shown.add(employer);
    const [head, ...rest] = line.split("\n");
    return [head, card.overview && `  ${card.overview}`, card.standing && `  ${card.standing}`, ...rest].filter(Boolean).join("\n");
  });
}

/** The postings on a result page that their job sites say are closed. A page or site that cannot be read leaves all of them in. */
async function closedOnPage(admin: TalentAdminClient, reading: Promise<{ value: Row | undefined }>,
  findClosed: (roles: PostingRef[]) => Promise<Set<string>>) {
  try {
    const roleIds = (((await reading).value?.evaluations ?? []) as Row[]).flatMap(e => e.role_id ? [String(e.role_id)] : []);
    if (!roleIds.length) return new Set<string>();
    const { data } = await db(admin, "company_roles").select("role_id,external_jd_url").in("role_id", roleIds);
    return await findClosed((data ?? []) as PostingRef[]);
  } catch {
    return new Set<string>();
  }
}

/**
 * The model-facing result of a search: the ledger (what was new, whether the
 * strongest options changed, routes tried), then one compact entry per option
 * with its matching number, score, decision facts and its employer's card.
 */
export async function renderSearch(admin: TalentAdminClient, args: {
  userId: string; runId: string; poolMatchingId?: string; cursor?: string; limit?: number; notes?: string[]; fallback?: unknown;
  locale?: string | null;
  /** What the search read of its companies while judging them; only the rest is read here. */
  known?: KnownCompanies;
  /**
   * Asks the job sites of the page's postings which are closed (postingLiveness.ts). A run nobody waits on
   * passes it, and the result leaves those postings out.
   */
  findClosed?: (roles: PostingRef[]) => Promise<Set<string>>;
}) {
  // The page, its counts and cursor come from the stored evaluation reader; this adds option numbers, the
  // ledger and decision facts. The reader needs only the run's ID, so it starts with the run's read; it is
  // used once the run is known to have finished.
  // One option per company, ordered by its score times the company's weight (companyStanding.ts): a company with many
  // similar postings fills one line, and one recommended lately sits lower unless something there scores higher.
  const reading = readExternalEvaluationResults({ admin, userId: args.userId, runId: args.runId, cursor: args.cursor,
    limit: args.limit ?? SEARCH_PAGE_OPTIONS, excludePreviouslyRecommended: true, includeCompanyResearch: false,
    byCompany: { standing: readCompanyStanding(admin, args.userId) } })
    .then(value => ({ value: value as Row, failure: undefined }), (failure: unknown) => ({ value: undefined, failure }));
  // The run's ID lists are read inside the database where they are used, so they are not part of this read.
  const { data: run, error } = await db(admin, "external_recommendation_runs").select(RUN_COLUMNS)
    .eq("id", args.runId).eq("talent_id", args.userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!run) return { runId: args.runId, status: "not_found", modelOutput: `No search ${args.runId} is available to this user.` };
  const notes = [...(args.notes ?? [])];
  const failures = (run.metrics?.errors ?? []).map((e: unknown) => typeof e === "string" ? e : JSON.stringify(e)).slice(0, 3);
  // A partial run's saved evaluations are readable with its failures.
  if (!["completed", "partial"].includes(run.status)) {
    return {
      ...(args.fallback && typeof args.fallback === "object" ? args.fallback : {}),
      runId: run.id, status: run.status,
      modelOutput: [`Search ${run.id} is ${run.status}${run.error ? `: ${run.error}` : ""}. Read it again with action=read when it has finished.`,
        ...notes, ...failures.map((f: string) => `Partial failure: ${f}`)].join("\n"),
    };
  }
  // The job sites answer before the matching is ranked below, so the ledger counts a posting found closed as closed.
  const closed = args.findClosed ? await closedOnPage(admin, reading, args.findClosed) : undefined;
  const matchingId: string | undefined = run.matching_id ?? args.poolMatchingId;
  let ledger: Ledger | undefined = run.metrics?.ledger;
  // The matching's numbering, the result page and what the option lines show don't depend on each other,
  // so they are done together.
  let ledgerSaved: Promise<unknown> | undefined;
  const numbering = (async () => {
    if (!matchingId) return [] as Row[];
    if (!ledger) {
      try {
        const recorded = await recordSearchInPool(admin, { userId: args.userId, matchingId, run });
        ledger = recorded.ledger;
        ledgerSaved = recorded.ledgerSaved;
        return recorded.candidates;
      } catch (poolError) { notes.push(`Options could not be numbered in the matching: ${String(poolError)}`); }
    }
    const { data } = await db(admin, "talent_matching_candidates").select(MATCHING_CANDIDATE_COLUMNS).eq("matching_id", matchingId);
    return (data ?? []) as Row[];
  })();
  // This search is among the routes with the ledger made for it above.
  const routeHistory = matchingId
    ? readRouteHistory(admin, matchingId, args.userId, { runId: run.id, ledger: numbering.then(() => ledger) })
    : Promise.resolve(undefined);
  // A result that cannot be read returns without the routes.
  routeHistory.catch(() => undefined);
  const read = await reading;
  if (!read.value) {
    await numbering;
    keepSaving(ledgerSaved);
    const message = read.failure instanceof Error ? read.failure.message : String(read.failure);
    return { runId: run.id, matchingId, status: run.status, evaluationReadError: message,
      modelOutput: [ledger ? formatLedger(ledger) : "", ...notes,
        `The search finished but its results could not be read: ${message}. Read it again with action=read; nothing is evaluated again.`,
        `Search run ${run.id}.`].filter(Boolean).join("\n") };
  }
  const structured = closed?.size ? leaveOutClosed(read.value as never, closed, read.value.evaluations?.length ?? 0) as Row : read.value;
  const key = (r: Row) => r.role_id ? `role:${r.role_id}` : `company:${r.company_workspace_id}`;
  const page: Row[] = structured.evaluations ?? [];
  const employers = page.map(evaluationEmployerId);
  const [pool, optionFacts, cards, routeHistoryValue] = await Promise.all([
    numbering,
    readPoolOptionFacts(admin, {
      userId: args.userId, employers,
      keys: page.map(e => ({ roleId: e.role_id, companyWorkspaceId: e.role_id ? null : e.company_workspace_id })),
      known: args.known,
    }),
    // The option lines carry the facts on record and this person's history; the cards add the rest.
    readCompanyCards(admin, employers.filter((id): id is string => Boolean(id)), { userId: args.userId, facts: false, personal: false, known: args.known }),
    routeHistory,
  ]);
  // The ledger is in hand; storing it on the run is for later reads of this search, not for this text.
  keepSaving(ledgerSaved);
  const poolOf = new Map(pool.map((r: Row) => [key(r), r]));
  // A company's facts and its history with the person come once, at its first option.
  const options = formatPoolOptionLines(optionFacts, page.map(e => {
    const p = poolOf.get(key(e)) as Row | undefined;
    return { key: { roleId: e.role_id, companyWorkspaceId: e.role_id ? null : e.company_workspace_id },
      number: p?.number, score: scoreOf(e.assessment), fresh: p ? p.first_run_id === run.id : undefined, angles: p?.angles,
      note: typeof e.company_facts === "string" ? e.company_facts : undefined };
  }), { locale: args.locale, companyOnce: true });
  const lines = withEmployerCards(options, employers, cards);
  // Employers whose overview this result showed; publishing them later in the request doesn't show the card again.
  const companiesShown = [...new Set(employers.filter((id): id is string => Boolean(id && (cards.get(id)?.overview || cards.get(id)?.standing))))];
  const listed = Number(structured.evaluationCount ?? page.length);
  // Options already recommended are left out of the list; the count says they were found, not missing.
  const hidden = structured.previouslyRecommendedCount !== undefined ? Number(structured.previouslyRecommendedCount)
    : ledger ? ledger.evaluated - listed - Number(structured.expiredRoleCount ?? 0) : 0;
  const routes = routeHistoryValue ? formatRouteHistory(routeHistoryValue) : "";
  const modelOutput = [
    ledger ? formatLedger(ledger) : `${listed} evaluated.`,
    routes,
    ...notes,
    ...failures.map((f: string) => `Partial failure: ${f}`),
    run.metrics?.companyResearchUnavailable ? "Shared employer research was unavailable when this search was evaluated." : "",
    formatCompanyFill(run.metrics?.companyFill, id => (poolOf.get(`company:${id}`) as Row | undefined)?.number),
    formatScoring(run.metrics?.scoring),
    hidden > 0 ? `Already recommended to this person and not listed: ${hidden}.` : "",
    structured.expiredRoleCount ? `Closed postings not listed: ${structured.expiredRoleCount}.` : "",
    "",
    // Closed postings are left out above, so the listed roles are hiring. Harper checks postings against
    // their sources (the crawler, the daily link check, and again at send time); saying so here is what
    // spares opening each posting to see whether it is still up.
    page.some(e => e.role_id) ? "Options (roles are hiring; Harper checks postings against their sources and drops closed ones):" : "",
    ...lines,
    "",
    page.length ? structured.companyView
      ? `Showing ${page.length} of ${listed} companies, one option each (its best not yet recommended), ordered by score times the company's weight; ${Number(structured.optionCount ?? listed).toLocaleString("en-US")} options not yet recommended across them.${structured.evaluationCursor ? ` Next: cursor ${structured.evaluationCursor}.` : ""}`
      : `Showing ${page.length} of ${listed}, highest score first.${structured.evaluationCursor ? ` Next: cursor ${structured.evaluationCursor}.` : ""}` : "No options to list.",
    `Search run ${run.id}.`,
  ].filter((line, index, all) => line !== "" || (index > 0 && all[index - 1] !== "")).join("\n");
  return { ...structured, runId: run.id, matchingId, status: run.status, failures: run.metrics?.errors ?? [], companiesShown, ...(ledger ? { ledger } : {}),
    ...(run.error ? { error: run.error } : {}), modelOutput };
}
