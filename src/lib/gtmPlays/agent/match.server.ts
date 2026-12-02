import "server-only";

import { randomUUID } from "node:crypto";
import { evidenceText } from "@/lib/externalRecommendationsV2/context";
import { fitProvider, planDecisionSchema, rankScore, type Fit } from "@/lib/externalRecommendationsV2/contract";
import type { V2SearchPlan } from "@/lib/externalRecommendationsV2/countries";
import { callDecisions } from "@/lib/externalRecommendationsV2/decisions";
import {
  generateSummaries, parsePlan, rerankCandidates, summary, v2CompletionRequest, type EngineArgs,
} from "@/lib/externalRecommendationsV2/engine";
import { embedSearchTitles, retrieveRoles } from "@/lib/externalRecommendationsV2/retrieval";
import salaryFx from "@/lib/externalRecommendationsV2/salaryFx.json";
import { runScoringBatches } from "@/lib/externalRecommendationsV2/scoringBatches";
import { buildScoringInput, v2PromptCandidate } from "@/lib/externalRecommendationsV2/scoringInput";
import { directUsageCost } from "@/lib/externalRecommendationsV2/usage";
import { createCompanyRunUsage } from "@/lib/llm/runUsage";
import { withLlmUsageContext } from "@/lib/llm/usageContext";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import {
  attachCompanyContextToCards, roleCard, type RawRoleRow, type RoleCard,
} from "@/lib/talentOnboarding/jobPostingRecommendations";
import { runTalentAssistantCompletion } from "@/lib/talentOnboarding/llm";
import { HARPER_WORKSPACE_ID } from "../constants";
import { gtmRead } from "../db.server";
import {
  GRADE_CANDIDATES, MIN_FITS, PUBLIC_READ_MAX, publicBatchWorthReading, byRankScore, companyKey, detectLanguage, fitClears, outreachPlanPrompts,
  fittingCompanyCount, internalCandidate, isExcludedCompany, outreachContext, outreachPlanFields, postingExcluded,
  personFacts, postingsFromSelection, reviseEvidence, withFitScores, withOutreachRecency, type AgentPlanStep,
  type InternalCandidate, type InternalRoleSource, type PostingMeta, type ScoredPosting,
} from "./match";
import { mailPersonName } from "./mailRules";
import { withMailNames } from "./postingFrame";
import { writePostingFrames } from "./postingFrame.server";
import { mailWhy } from "./render";
import { reviewPostingText } from "./review";
import type { AgentPersonInput, AgentPosting } from "./types";

/** Summaries Career's selector reads at most (as its web and daily runs write). */
const SUMMARIES_WRITTEN = 10;
const SUMMARY_CALL_SIZE = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Career's JSON call (same model, effort and limits per step), logged as #5's. */
async function pickJsonCall(system: string, input: string, label: string, signal?: AbortSignal): Promise<unknown> {
  const request = v2CompletionRequest(system, input, label);
  const raw = await runTalentAssistantCompletion({
    ...request,
    abortSignal: signal ? AbortSignal.any([signal, request.abortSignal!]) : request.abortSignal,
    usageLabel: `gtm-agent:pick_${label}`,
  });
  try {
    return JSON.parse(raw);
  } catch {
    // Not JSON: the caller's schema check fails and Career's selector repairs it once, as it does for members.
    return { invalidJson: raw.slice(0, 4_000) };
  }
}

/** The shared posting search (filter-first + one combined title vector), without any talent row. */
async function searchPublicPostings(
  plan: V2SearchPlan,
  args: { targetSalaryKrw: number | null; excluded: string[]; seenRoleIds: string[] },
  addUsd: (usd: number) => void,
): Promise<RawRoleRow[]> {
  const vectors = await embedSearchTitles(plan.roleTitles, undefined, (usage) => addUsd(directUsageCost("embeddings", usage).usd ?? 0));
  const { rows } = await retrieveRoles({
    admin: getTalentSupabaseAdmin(),
    plan,
    vectors,
    targetSalaryKrw: args.targetSalaryKrw,
    // Only used to leave out postings already recommended to a member; nobody has this id.
    userId: randomUUID(),
    blockedCompanies: args.excluded.map((name) => name.trim().slice(0, 100)).filter(Boolean).slice(0, 20),
    excludeRoleIds: args.seenRoleIds.filter((id) => UUID.test(id)),
    limit: PUBLIC_READ_MAX,
  });
  return rows;
}

/**
 * Open Roles a mail can propose besides public postings, with their full text: customers' own Roles (as #4 ③, the
 * customer's name). A Role's text is its description only: a customer's brief (company_internal_roles.request) is
 * private, so a Role without a description is left out (internalCandidate).
 *   roleIds: only these Roles (고객사 공고 아웃리치, agent/customerRoles.ts), still open as any other.
 *   realNames: the company's own name instead of the published one (Shaun 11/30: the customer Roles' mails name the
 *   company; Harper's pages and 내 기회 show it too).
 */
export async function internalRoles(args: { roleIds?: readonly string[]; realNames?: boolean } = {}): Promise<InternalCandidate[]> {
  const only = args.roleIds ? [...new Set(args.roleIds.map((id) => id.trim().toLowerCase()).filter(Boolean))] : null;
  if (only && !only.length) return [];
  const realNames = Boolean(args.realNames);
  const rows = await gtmRead((sql) => sql<InternalRoleSource[]>`
    select r.role_id::text as role_id,
      r.name, r.company_workspace_id::text as company_workspace_id,
      (case when ${realNames}::boolean then w.company_name
        else coalesce(nullif(btrim(w.published_name), ''), w.company_name) end) as company_name,
      w.company_name as workspace_name,
      nullif(btrim(r.description), '') as description,
      r.location_text, r.work_mode, r.type, r.posted_at::text as posted_at, r.seniority_level, r.summary,
      r.salary_min::float8 as salary_min, r.salary_max::float8 as salary_max, r.salary_currency, r.salary_period, r.salary_range,
      w.company_description, cd.short_description as company_db_short_description,
      cd.employee_count_range as company_db_employee_count_range, cd.founded_year as company_db_founded_year,
      cd.location as company_db_location
    from public.company_roles r
    join public.company_workspace w on w.company_workspace_id = r.company_workspace_id
    left join public.company_db cd on cd.id = w.company_db_id
    where r.source_type = 'internal' and r.status in ('active', 'top_priority')
      -- As the worker's scheduled search: only Roles with a matching slot (internal_fit.py refresh_internal_opportunity_fits).
      and public.role_matching_slot_type_v1(r.role_id, now()) in ('free', 'paid')
      and w.is_internal is true and w.company_workspace_id <> ${HARPER_WORKSPACE_ID}::uuid
      and coalesce(lower(btrim(r.information->>'testOnly')), '') not in ('true', '1', 'yes', 'on')
      ${only ? sql`and r.role_id = any(${only}::uuid[])` : sql``}
    order by r.updated_at desc nulls last
    limit 400
  `);
  return rows.flatMap((row) => internalCandidate(row) ?? []);
}

/** Where candidates come from and what the pick may write (tests and measurements swap them). */
export type PickSources = {
  searchPublic: typeof searchPublicPostings;
  internalRoles: (args?: { roleIds?: readonly string[]; realNames?: boolean }) => Promise<InternalCandidate[]>;
  /** Company funding and leadership on public cards (as Career reads them). */
  companyContext: (cards: RoleCard[]) => Promise<RoleCard[]>;
  /** true: role summaries stay in memory (nothing is written). Otherwise public postings' summaries go to the shared cache. */
  dryRun: boolean;
};

const LIVE_SOURCES: PickSources = {
  searchPublic: searchPublicPostings,
  internalRoles,
  companyContext: (cards) => attachCompanyContextToCards({ admin: getTalentSupabaseAdmin(), cards }),
  dryRun: false,
};

/** The live pools with nothing written (summaries stay in memory): for measurements of who would get postings. */
export const DRY_RUN_SOURCES: PickSources = { ...LIVE_SOURCES, dryRun: true };

export type AgentMatch = {
  postings: AgentPosting[];
  language: "ko" | "en";
  notJobSeeking: boolean;
  reason: string;
  costUsd: number;
  /** The search plans the pick used, in order (the second only when the first found fewer than 2 fits). */
  plans: AgentPlanStep[];
  /**
   * Each picked posting's own text, in the postings' order, for the separate grader (agent/review.server.ts); never
   * stored. null: no text.
   */
  postingTexts: Array<string | null>;
  /**
   * The mail lines (후보자 링크 frame: what the company needs → the person's experience → so they fit) for the postings
   * the grader kept, written from the same posting text. Written after the grading so the postings it leaves out cost nothing (the pick hands it up to GRADE_CANDIDATES). A posting without a
   * frame keeps the pick's why; costUsd is what the writing cost.
   */
  frame: (postings: readonly AgentPosting[]) => Promise<{ postings: AgentPosting[]; costUsd: number }>;
};

/** No frames to write (no postings picked). */
const noFrames: AgentMatch["frame"] = async (postings) => ({ postings: [...postings], costUsd: 0 });

/**
 * One outside person → 1-3 fitting postings, the way Career picks postings for members: Career's planner writes a
 * search plan from the person's public facts (and says whether they are looking at all), every open customer Role
 * and the shared search's public postings (in its order, until enough fit) are scored on their full JD with
 * Career's fit rubric, and Career's selector picks among the ones that fit, one ranking for both, writing the why.
 * Fewer than MIN_FITS fitting companies after the first search → the planner revises the plan once from what came
 * back, and only the new candidates are scored. Never a posting at their current company (or `excludeCompanyNames`).
 * Fewer than MIN_FITS → no postings (the caller records no_fit).
 */
export async function matchAgentPostings(person: AgentPersonInput, opts: PickOptions = {}): Promise<AgentMatch> {
  return pickAgentPostings(person, opts, LIVE_SOURCES);
}

export type PickOptions = {
  excludeCompanyNames?: string[];
  /** false: without the where-they-can-work rule (match.ts WORK_LOCATION_RULE); only a before/after replay sets it. */
  workLocationRule?: boolean;
  /**
   * Postings never proposed (a job-page request's seed, the posting they asked from): by Role id, and by company and
   * title for a posting without one.
   */
  excludeRoleIds?: string[];
  excludePostings?: ReadonlyArray<{ companyName: string; title: string }>;
  /**
   * 고객사 공고 아웃리치 (agent/customerRoles.ts): score only these customer Roles, named by the company's real name,
   * with no search plan (so no "not looking" gate: these people never said they were) and no public search; a mail may
   * carry two Roles of one company. An empty list: no posting.
   */
  onlyRoleIds?: readonly string[];
  /** The customer Roles' company names as they are (not the published ones), on a full pick (a customer person's reply). */
  realNames?: boolean;
};

/** A title as one key (lower case, letters and digits only), for leaving out a posting known by company and title. */
const titleKey = (title: string | null | undefined) => String(title ?? "").toLowerCase().replace(/[^0-9a-z가-힣]/g, "");

/** Whether a posting is one the caller left out (PickOptions excludeRoleIds / excludePostings). */
function leftOut(
  posting: { roleId: string | null | undefined; companyName: string | null | undefined; title: string | null | undefined },
  roleIds: ReadonlySet<string>, postings: ReadonlyArray<{ companyName: string; title: string }>,
): boolean {
  if (posting.roleId && roleIds.has(posting.roleId.toLowerCase())) return true;
  const title = titleKey(posting.title);
  return Boolean(title) && postings.some((item) => titleKey(item.title) === title && isExcludedCompany(posting.companyName ?? "", [item.companyName]));
}

export async function pickAgentPostings(person: AgentPersonInput, opts: PickOptions, sources: PickSources): Promise<AgentMatch> {
  const totals = createCompanyRunUsage();
  let directUsd = 0;
  const addUsd = (usd: number) => { directUsd += usd; };
  const excluded = [...new Set([person.currentCompany, ...(opts.excludeCompanyNames ?? [])]
    .map((name) => name?.trim() ?? "").filter(Boolean))];
  const skip = {
    roleIds: new Set((opts.excludeRoleIds ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean)),
    postings: opts.excludePostings ?? [],
  };
  const result = await withLlmUsageContext(
    { requestId: randomUUID(), careerOrigin: "server", careerCapability: { name: "gtm_agent", step: "match" }, companyRunUsage: totals },
    () => pick(person, excluded, sources, addUsd, opts.workLocationRule !== false, skip, { onlyRoleIds: opts.onlyRoleIds, realNames: opts.realNames }),
  );
  return { ...result, costUsd: Number((totals.costUsd + directUsd).toFixed(6)) };
}

async function pick(
  person: AgentPersonInput, excluded: string[], sources: PickSources, addUsd: (usd: number) => void, workLocationRule: boolean,
  skip: { roleIds: ReadonlySet<string>; postings: ReadonlyArray<{ companyName: string; title: string }> },
  customer: { onlyRoleIds?: readonly string[]; realNames?: boolean } = {},
): Promise<Omit<AgentMatch, "costUsd">> {
  const context = outreachContext(person, excluded, { workLocationRule });
  // A job-page request (method 'request'): they asked, so the planner plans from the posting they asked from and their
  // own facts, and its "not looking" never stops them (match.ts REQUEST_PLAN).
  const request = person.method === "request";
  // 고객사 공고 아웃리치: only the picked customer Roles, no plan and no public search (PickOptions onlyRoleIds).
  const only = customer.onlyRoleIds;
  const prompts = outreachPlanPrompts(workLocationRule, request);
  const planInput = (extra: Record<string, unknown>) => evidenceText({ user_context: context, salary_fx: salaryFx, ...extra });
  const internalLoad = sources.internalRoles(only ? { roleIds: only, realNames: true } : customer.realNames ? { realNames: true } : undefined)
    .catch((error) => {
      console.warn("[gtm-agent:match] internal roles", error instanceof Error ? error.message : String(error));
      return [] as InternalCandidate[];
    });

  const hasText = Boolean(person.signalText || person.profileText || person.headline);
  const textLanguage = () => detectLanguage([person.signalText, person.profileText, person.headline], "ko");
  let language: "ko" | "en";
  let firstPlan: ReturnType<typeof planFrom> | null = null;
  if (only) {
    language = person.language ?? (hasText ? textLanguage() : "ko");
  } else {
    const firstRaw = await pickJsonCall(prompts.plan, planInput({}), "plan");
    const first = outreachPlanFields(firstRaw);
    // A language the source knew (the DB's Korean people) first; else what they wrote.
    language = person.language ?? (hasText ? textLanguage() : first.language ?? "ko");
    if (!first.jobSeeking && !request) {
      return { postings: [], language, notJobSeeking: true, reason: first.jobSeekingReason, plans: [], postingTexts: [], frame: noFrames };
    }
    firstPlan = planFrom(firstRaw);
  }
  const internal = await internalLoad;

  // Every candidate seen, its card and how it becomes a posting; every fit scored.
  const cards = new Map<string, RoleCard>();
  const metaByRoleId = new Map<string, PostingMeta>();
  const fits = new Map<string, Fit>();
  const plans: AgentPlanStep[] = [];
  const scored = (): ScoredPosting[] => [...fits.entries()].flatMap(([roleId, fit]) => {
    const meta = metaByRoleId.get(roleId);
    return meta ? [{
      roleId, companyName: meta.companyName, title: meta.title, location: meta.location, fit, kind: meta.kind, companyNames: meta.companyNames,
    }] : [];
  });

  let read = 0;
  // plan null (the customer Roles only): no public search, the customer Roles alone are scored and no plan is kept.
  const searchAndScore = async (plan: V2SearchPlan | null, targetSalaryKrw: number | null, reason: string, revised: boolean) => {
    const rows = !plan ? [] as RawRoleRow[] : await sources.searchPublic(plan, { targetSalaryKrw, excluded, seenRoleIds: [...skip.roleIds, ...cards.keys()] }, addUsd).catch((error) => {
      console.warn("[gtm-agent:match] public search", error instanceof Error ? error.message : String(error));
      return [] as RawRoleRow[];
    });
    const publicCards = rows.map(roleCard)
      .filter((card) => card.roleId && card.roleName && !cards.has(card.roleId) && !isExcludedCompany(card.companyName ?? "", excluded)
        && !leftOut({ roleId: card.roleId, companyName: card.companyName, title: card.roleName }, skip.roleIds, skip.postings))
      .slice(0, PUBLIC_READ_MAX);
    // Every customer Role not scored yet (the revised search scores only new public postings).
    const internalLeft = internal.filter((item) => !cards.has(item.meta.roleId!) && !postingExcluded(item.meta, excluded)
      && !leftOut(item.meta, skip.roleIds, skip.postings));
    const fresh = [...internalLeft.map((item) => roleCard(item.row)), ...await sources.companyContext(publicCards)];
    for (const card of publicCards) {
      metaByRoleId.set(card.roleId, {
        kind: "external", roleId: card.roleId, url: card.row.external_jd_url ?? null,
        companyName: card.companyName?.trim() || "—", title: card.roleName, location: card.location,
      });
    }
    for (const item of internalLeft) metaByRoleId.set(item.meta.roleId!, item.meta);
    for (const card of fresh) cards.set(card.roleId, card);
    const isPublic = (card: RoleCard) => metaByRoleId.get(card.roleId)?.kind === "external";
    // What the scores back so far say (batches still running are not counted yet).
    const now = () => {
      const fitting = scored().filter((item) => !postingExcluded(item, excluded));
      const publicScored = fitting.filter((item) => item.kind === "external");
      return {
        clearing: fitting.filter((item) => fitClears(item.fit)).length,
        publicClearing: publicScored.filter((item) => fitClears(item.fit)).length,
        publicScored: publicScored.length,
      };
    };
    // Customer Roles always; public postings while they are still worth reading.
    const scoredNow = await scoreCards(fresh, context, language, fits, addUsd, (batch) => !batch.every(isPublic) || publicBatchWorthReading(now()));
    read += scoredNow;
    if (plan) plans.push({
      plan, reason, revised, found: rows.length, scored: scoredNow, fittingCompanies: fittingCompanyCount(scored(), excluded),
    });
  };

  if (!firstPlan) await searchAndScore(null, null, "", false);
  else await searchAndScore(firstPlan.plan, firstPlan.targetSalaryKrw, firstPlan.plan.searchIntentSummary, false);
  if (firstPlan && plans[0].fittingCompanies < MIN_FITS) {
    // One revise round: the planner sees what was searched and why the scored postings fell short.
    try {
      const revisedRaw = await pickJsonCall(prompts.revise, planInput({ previous_searches: reviseEvidence(plans, scored()) }), "plan_revise");
      const revised = planFrom(revisedRaw);
      const why = outreachPlanFields(revisedRaw).reviseReason || "검색 범위를 넓혀 다시 찾아요";
      await searchAndScore(revised.plan, revised.targetSalaryKrw, why, true);
    } catch (error) {
      console.warn("[gtm-agent:match] revise", error instanceof Error ? error.message : String(error));
    }
  }

  const candidateCount = read;
  const revisedNote = plans.length > 1 ? ", 검색 계획을 한 번 바꿔 다시 찾음" : "";
  const fitting = byRankScore(scored().filter((item) => fitClears(item.fit) && !postingExcluded(item, excluded)));
  const fittingCompanies = fittingCompanyCount(fitting, excluded);
  if (fittingCompanies < MIN_FITS) {
    return {
      postings: [], language, notJobSeeking: false, plans, postingTexts: [], frame: noFrames,
      reason: `맞는 공고가 ${fittingCompanies}곳뿐이에요 (공고 ${candidateCount}개 점수 매김${revisedNote})`,
    };
  }

  // Career's selector reads each candidate's neutral summary: write the missing ones (public postings' go to the
  // shared cache, customer Roles' stay in memory), then let it pick.
  const ranked = fitting.map((item) => ({ card: cards.get(item.roleId)!, fit: item.fit, score: rankScore(item.fit) }));
  const engine = (dryRun: boolean): EngineArgs => ({
    admin: getTalentSupabaseAdmin(), userId: randomUUID(), surface: "daily", language, targetCount: GRADE_CANDIDATES, dryRun,
  });
  // At most 10, as Career's web and daily runs write; in parallel calls of 5 (one call of 10 takes ~18s).
  const missing = ranked.map((item) => item.card).filter((card) => !summary(card, language)).slice(0, SUMMARIES_WRITTEN);
  const isPublic = (card: RoleCard) => metaByRoleId.get(card.roleId)?.kind === "external";
  const writeSummaries = (cardsInCall: RoleCard[], dryRun: boolean) => generateSummaries(engine(dryRun), cardsInCall, pickJsonCall)
    .catch((error) => {
      // A role left without a summary only drops out of the selector's list (as for members).
      console.warn("[gtm-agent:match] summaries", error instanceof Error ? error.message : String(error));
      return 0;
    });
  await Promise.all([
    ...chunk(missing.filter(isPublic), SUMMARY_CALL_SIZE).map((cardsInCall) => writeSummaries(cardsInCall, sources.dryRun)),
    ...chunk(missing.filter((card) => !isPublic(card)), SUMMARY_CALL_SIZE).map((cardsInCall) => writeSummaries(cardsInCall, true)),
  ]);
  const scope = plans.at(-1)?.plan;
  const selectorContext = scope ? { ...context, current_search_scope: scope } : context;
  const selected = await rerankCandidates(engine(true), selectorContext, ranked, pickJsonCall);
  // The customer Roles' mail may carry two Roles of one company (Shaun 11/30), but Career's selector takes one per
  // company: once more over the other fitting Roles of the companies it took, so a second one gets its own note.
  if (only && selected.length) {
    const took = new Set(selected.map((item) => item.card.roleId));
    const companies = new Set(selected.map((item) => companyKey(metaByRoleId.get(item.card.roleId)?.companyName ?? "")));
    const more = ranked.filter((item) => !took.has(item.card.roleId) && companies.has(companyKey(metaByRoleId.get(item.card.roleId)?.companyName ?? "")));
    // A second call that fails keeps the first one's picks.
    if (more.length) {
      selected.push(...await rerankCandidates(engine(true), selectorContext, more, pickJsonCall).catch((error) => {
        console.warn("[gtm-agent:match] second pick", error instanceof Error ? error.message : String(error));
        return [] as typeof selected;
      }));
    }
  }
  // The why keeps only the fit (Shaun 11/17: the picker's "다만 …" caveats are not needed for GTM, on the mail or the log).
  const picked = postingsFromSelection(selected.map((item) => ({ roleId: item.card.roleId, note: mailWhy(item.recommendationNote ?? "") })), metaByRoleId, excluded,
    { perCompany: !only });
  // The posting text the frame writer and the grader both read: the whole posting as plain text (review.ts
  // reviewPostingText; 11/18: the first 3,000 raw characters were mostly page markup and left out where and at what
  // level the role is worked).
  const postingText = (posting: AgentPosting) => {
    const row = posting.roleId ? cards.get(posting.roleId)?.row : undefined;
    return row ? reviewPostingText(row) : null;
  };
  const frame: AgentMatch["frame"] = async (kept) => {
    if (!kept.length) return { postings: [], costUsd: 0 };
    const framed = await writePostingFrames({
      language, personFacts: personFacts(person), personName: mailPersonName(person.name),
      postings: kept.map((posting) => ({
        companyName: posting.companyName, title: posting.title, location: posting.location, why: posting.why, description: postingText(posting),
      })),
    });
    const withLines = kept.map((posting, index) => {
      const lines = framed.frames[index];
      return lines ? { ...posting, summary: lines.summary, fit: lines.fit } : posting;
    });
    // An English mail's names (the follow-up shows them as they are; the first mail's writer may give its own).
    return { costUsd: framed.costUsd, postings: withMailNames(withLines, framed.frames.map((lines) => lines?.names), language) };
  };
  // The matcher's fit stays on each posting (/ops 추천 품질), and the grader reads the same posting text.
  return {
    postings: withFitScores(picked, fits), language, notJobSeeking: false, plans, postingTexts: picked.map(postingText), frame,
    reason: picked.length
      ? `맞는 ${fittingCompanies}곳 중 ${picked.length}곳을 골랐어요 (공고 ${candidateCount}개 점수 매김${revisedNote})`
      : `맞는 ${fittingCompanies}곳이 있었지만 고르는 단계에서 남은 공고가 없어요 (공고 ${candidateCount}개 점수 매김${revisedNote})`,
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

/** The planner's envelope as a search plan (Career's parser, plus #5's 180-day posting limit). */
function planFrom(raw: unknown): { plan: V2SearchPlan; targetSalaryKrw: number | null } {
  const decision = planDecisionSchema.parse(raw);
  if (!decision.plan) throw new Error("planner gave no plan");
  return { plan: withOutreachRecency(parsePlan(decision.plan)), targetSalaryKrw: decision.targetSalaryKrw };
}

/**
 * Career's fit scoring (four metrics from the shared rubric over the full JD, 10 roles per call, as for members), in
 * the cards' order, a few calls at a time; `read` says, as each batch is about to start, whether it is still worth
 * reading (a batch it turns down is not scored). A failed batch leaves its roles unscored and never stops the others;
 * nothing is saved (the person is not a member). Returns how many roles were sent to scoring.
 */
async function scoreCards(
  cards: RoleCard[], context: object, language: "ko" | "en", fits: Map<string, Fit>, addUsd: (usd: number) => void,
  read: (batch: RoleCard[]) => boolean = () => true,
): Promise<number> {
  if (!cards.length) return 0;
  const provider = fitProvider();
  let sent = 0;
  await runScoringBatches(cards, fits, async (batch) => {
    if (!read(batch)) return;
    sent += batch.length;
    const input = buildScoringInput(context, batch.map((card) => v2PromptCandidate(card, language)));
    try {
      const result = await callDecisions(provider, input, batch.map((card) => card.roleId));
      addUsd(directUsageCost(provider === "openai" ? "openai_decisions" : "jev_decisions", result.usage).usd ?? 0);
      for (const evaluation of result.evaluations) fits.set(evaluation.roleId, evaluation.fit);
    } catch (error) {
      console.warn("[gtm-agent:match] fit batch", error instanceof Error ? error.message : String(error));
    }
  });
  return sent;
}
