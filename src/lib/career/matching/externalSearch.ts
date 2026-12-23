import { companyKey, describeForEvaluation, loadEvaluationMaterial } from "./evaluationInput";
import type { KnownCompanies } from "@/lib/career/companies/card";
import {
  chooseCompaniesToFill,
  prepareCompanies,
  retrievalRanks,
  scoreRanks,
  COMPANY_PREPARATION_TIMEOUT_MS,
} from "@/lib/career/companies/fill";
import { parseExternalSearchPlan } from "./searchPlan";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { send } from "@vercel/queue";
import { z } from "zod";
import {
  getTalentSupabaseAdmin,
  type TalentAdminClient,
} from "@/lib/talentOnboarding/admin";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import {
  loadExternalContext,
  loadExternalSearchAccess,
} from "@/lib/externalRecommendationsV2/context";
import { readProfileSnapshot } from "@/lib/career/profiles/store";
import { buildScoringInputParts } from "@/lib/externalRecommendationsV2/scoringInput";
import { callDecisions } from "@/lib/externalRecommendationsV2/decisions";
import { fillExternalRoleSalaries } from "@/lib/externalRecommendationsV2/salaryEstimation.server";
import {
  cachedFitEligible,
  chunks,
  evaluatorKey,
  careerFitProvider,
  fitProvider,
  assessmentRank,
  levelRank,
  mapConcurrent,
} from "@/lib/externalRecommendationsV2/contract";
import {
  embedSearchTitles,
  retrieveRoles,
  executeSql,
  eligibilitySql,
  ROLE_SELECT,
  ROLE_JOINS,
} from "@/lib/externalRecommendationsV2/retrieval";
import type { V2SearchPlan } from "@/lib/externalRecommendationsV2/countries";
import { ownSubmittedRoleSql } from "@/lib/externalRecommendationsV2/roleSql";
import { companyWorkspaceFilterSql, companyWorkspaceIdsSchema } from "@/lib/externalRecommendationsV2/indexedTitleSearch";
import { matchingTable, readExternalEvaluation } from "./store";
import { mergeRunMetrics } from "./runMetrics";
import { EXTERNAL_EVALUATION_PAGE_SIZE, readExternalEvaluationResults } from "./externalEvaluationResults";
import { scheduleCareerDevelopmentJob } from "../developmentQueue.server";
import { runDetached } from "@/lib/server/runDetached";
import { CAREER_DECISIONS_MODELS } from "@/lib/career/evaluatorChoice";
import { PPLX_DECIDER_FLASH_MODEL } from "@/lib/llm/decisions";
import { chooseToScore, predictFit } from "./predictedFit";
import { wantedLevelFor } from "./wantedLevel";
import { besideJob, scoringScope } from "./workBesideJob";
import { readPeriodicContact } from "../schedules/server";

type EvaluationKey = { role_id?: string | null; company_workspace_id?: string | null; input_fingerprint: string };
type EvaluationRef = EvaluationKey & { id: string };
/** The option an evaluation judges: a Role, or a company itself. */
/** The top postings of a search (twice what its result shows) get a summary after it when they have none. */
const POSTING_SUMMARY_OPTIONS = 40;
const optionOf = (row: { role_id?: string | null; company_workspace_id?: string | null }) =>
  row.role_id ? `role:${row.role_id}` : `company:${row.company_workspace_id}`;
const evaluationKey = (row: EvaluationKey) => `${optionOf(row)}:${row.input_fingerprint}`;

/** Weighted score of each option's evaluation in this run. */
async function readEvaluationScores(admin: TalentAdminClient, userId: string, idOf: ReadonlyMap<string, string>) {
  const optionOfId = new Map([...idOf].map(([option, id]) => [id, option]));
  const scores = new Map<string, number>();
  for (const part of chunks([...optionOfId.keys()], 100)) {
    const { data, error } = await matchingTable(admin, "talent_external_evaluations")
      .select("id,assessment").eq("talent_id", userId).in("id", part);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as { id: string; assessment?: { fit?: unknown } }[]) {
      try {
        const score = assessmentRank(row.assessment);
        if (Number.isFinite(score)) scores.set(optionOfId.get(row.id)!, score);
      } catch { /* An evaluation without a score has no rank. */ }
    }
  }
  return scores;
}
/** Opportunity kinds share one Decisions rubric and evaluation store. */
export const opportunityKinds = ["postings", "hiring_posts", "companies"] as const;
export type OpportunityKind = (typeof opportunityKinds)[number];
const DEFAULT_KINDS: OpportunityKind[] = ["postings", "hiring_posts"];
/** Decisions calls (ten options each) in flight for one search; a 1,200-option search is two rounds. */
export const DECISIONS_CONCURRENCY = Number(process.env.DECISIONS_CONCURRENCY) || 64;
/** Options judged in one Decisions call. */
export const DECISIONS_BATCH_SIZE = Number(process.env.DECISIONS_BATCH_SIZE) || 10;

async function readCachedEvaluations(
  admin: TalentAdminClient,
  userId: string,
  keys: EvaluationKey[],
  signal?: AbortSignal
) {
  const found = new Map<string, EvaluationRef>();
  // Use the existing SQL RPC's 500-row page size. A POST body avoids large
  // PostgREST filter URLs and matches exact indexed owner/role/fingerprint keys.
  for (const part of chunks(keys, 500)) {
    signal?.throwIfAborted();
    const rows = await executeSql<EvaluationRef>(
      admin,
      `
      SELECT e.id::text, e.role_id::text, e.company_workspace_id::text, e.input_fingerprint
      FROM jsonb_to_recordset(${sqlLiteral(JSON.stringify(part))}::jsonb)
        AS requested(role_id uuid, company_workspace_id uuid, input_fingerprint text)
      JOIN public.talent_external_evaluations e
        ON (e.role_id = requested.role_id OR e.company_workspace_id = requested.company_workspace_id)
        AND e.input_fingerprint = requested.input_fingerprint
      WHERE e.talent_id = ${sqlLiteral(userId)}::uuid
    `,
      part.length
    );
    for (const row of rows) found.set(evaluationKey(row), row);
  }
  return found;
}

export const CAREER_MATCHING_TOPIC = "career-matching-search-v1";
/** Companies a company route found, with the routes that found each. */
export type LateCompanies = { ids: string[]; angles: Record<string, string[]> };
export type ExternalSearchRequest = {
  admin: TalentAdminClient;
  userId: string;
  conversationId?: string;
  replyId?: string;
  operationId: string;
  matchingId?: string;
  roleIds?: string[];
  companyWorkspaceIds?: string[];
  /** Companies to evaluate as opportunities themselves, found by description, similarity or name. */
  companyCandidateIds?: string[];
  /** The routes that produced each company candidate, kept for the matching's pool. */
  angles?: Record<string, string[]>;
  /** What a company search was after, used to pick each company's closest open roles. */
  titleHint?: string;
  kinds?: OpportunityKind[];
  plan?: V2SearchPlan;
  evaluationLimit?: number;
  profileId?: string;
  profileRevision?: number;
  sourceEvents?: unknown[];
  preparationRunId?: string;
  locale?: string;
  targetSalaryKrw?: number;
  /** The Decisions model chosen in dev controls (career/evaluatorChoice.ts); kept with the run so a resume scores alike. */
  decisionsModel?: string;
  signal?: AbortSignal;
  deadlineAt?: number;
  /**
   * A search nobody waits on (Harper's periodic run): of the postings it finds that have no score yet, only this
   * many are scored, the likeliest to score high (predictedFit.ts). Kept with the run so a resume scores alike.
   */
  scoreLimit?: number;
  /** The limit holds even when the likeliest cannot be predicted: the search's own order chooses (a search nobody asked for). */
  scoreLimitAlways?: boolean;
  /** The caller renders the run itself (search_opportunities): return its receipt, not a second read of every evaluation. */
  receiptOnly?: boolean;
  /**
   * Companies a company route is still finding (search_opportunities' about, like, named). The run starts with the
   * postings and judges these with them once they are found, so retrieving postings doesn't wait for them.
   */
  lateCompanies?: Promise<LateCompanies>;
  /** Filled with what this call's execution read of its companies, for a caller that shows them next (renderSearch). */
  keep?: KeptSearchReads;
};
/** What a search's execution read of its companies; empty when another execution ran the search. */
export type KeptSearchReads = { companies?: KnownCompanies };
export async function publishCareerMatchingSearch(runId: string, kind?: "internal_evaluation") {
  const job = { runId, ...(kind ? { kind } : {}) };
  if (
    scheduleCareerDevelopmentJob(`career-matching:${runId}`, () =>
      processCareerMatchingSearch(job)
    )
  )
    return;
  await send(CAREER_MATCHING_TOPIC, job, {
    idempotencyKey: `matching:${runId}:${randomUUID()}`,
    retentionSeconds: 86400,
  });
}
/** Dispatch only; the import transaction has already committed the scoring runs. */
export async function publishImportedPostingEvaluations(
  admin: TalentAdminClient, userId: string, recommendationIds: string[],
) {
  const { data, error } = await matchingTable(admin, "external_recommendation_runs")
    .select("id").eq("talent_id", userId).eq("surface", "import").eq("status", "queued")
    .in("operation_id", recommendationIds.map(id => `job-posting:${id}`));
  if (error) throw new Error(error.message);
  await Promise.all((data ?? []).map((run: { id: string }) => publishCareerMatchingSearch(run.id)));
}

export async function requestExternalMatchingSearch(
  args: ExternalSearchRequest
) {
  args.signal?.throwIfAborted();
  const companyWorkspaceIds = args.companyWorkspaceIds === undefined || (Array.isArray(args.companyWorkspaceIds) && args.companyWorkspaceIds.length === 0)
    ? undefined
    : [...new Set(companyWorkspaceIdsSchema.parse(args.companyWorkspaceIds))];
  const db = matchingTable(args.admin, "external_recommendation_runs");
  // A repeated call finds its run; a new one needs the person's context. Both are read at once.
  const existingRead = db
    .select("*")
    .eq("talent_id", args.userId)
    .eq("operation_id", args.operationId)
    .maybeSingle();
  const contextRead = Promise.all([
    loadExternalContext(args.admin, args.userId),
    readProfileSnapshot({
      admin: args.admin,
      userId: args.userId,
      profileId: args.profileId,
      revision: args.profileRevision,
    }),
    args.matchingId
      ? matchingTable(args.admin, "talent_matchings")
          .select("*")
          .eq("id", args.matchingId)
          .eq("talent_id", args.userId)
          .single()
      : Promise.resolve({ data: null, error: null }),
  ]);
  contextRead.catch(() => undefined);
  // The person's blocked companies are what the search needs first once it runs; read them meanwhile.
  const access = loadExternalSearchAccess(args.admin, args.userId);
  access.catch(() => undefined);
  const existing = await existingRead;
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) {
    return executeRequestedSearch({ ...args, access }, existing.data);
  }
  const companyCandidateIds = args.companyCandidateIds?.length
    ? [...new Set(companyWorkspaceIdsSchema.parse(args.companyCandidateIds))].slice(0, 300) : undefined;
  const kinds = args.kinds?.length || companyCandidateIds
    ? [...new Set(z.array(z.enum(opportunityKinds)).parse([...(args.kinds ?? []), ...(companyCandidateIds ? ["companies"] : [])]))]
    : undefined;
  const exactCompanies = Boolean(kinds?.includes("companies") && (companyWorkspaceIds?.length || companyCandidateIds));
  if (!args.roleIds?.length && !args.plan && !exactCompanies)
    throw new Error("Provide a retrieval plan, exact role IDs, or companies to evaluate.");
  const plan = args.plan === undefined ? undefined : parseExternalSearchPlan(args.plan);
  // Harper's evaluator judges each option with a reasoning model, so a posting search reads its 300 closest.
  const limit = args.evaluationLimit ?? (args.roleIds?.length || (!plan && exactCompanies
    ? (companyCandidateIds ?? companyWorkspaceIds!).length : 300));
  // One retrieval returns at most 1200 rows.
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    (!args.roleIds?.length && limit > 1200)
  )
    throw new Error(
      "Evaluation limit must be 1–1200; continue with another search for more."
    );
  const [loaded, profile, m] = await contextRead;
  if (m.error) throw new Error(m.error.message);
  if (args.sourceEvents?.length && !(await readPeriodicContact(args.admin, args.userId)).on)
    throw new Error("Harper's default periodic run is paused: no automatic search.");
  const snapshot = profile.snapshot;
  // The person's conditions are their Search Brief as it stands now; a search keeps only the scope it began with
  // (docs/career-recommendation-speed-design-ko.md 3.2). Each run's input_snapshot records the brief it scored against.
  const criteria = m.data?.criteria && typeof m.data.criteria === "object" ? m.data.criteria : {};
  const input = {
    ...loaded.context,
    profile: {
      ...snapshot.talentUser,
      experiences: snapshot.talentExperiences,
      educations: snapshot.talentEducations,
      extras: snapshot.talentExtras,
    },
    search_brief: loaded.context.search_brief,
    matching_scope: scoringScope(plan, typeof criteria.scope === "string" ? criteria.scope : null),
  };
  // Exact roles are explicit choices and are all scored; the limit is for postings a plan retrieves.
  const scoreLimit = plan && !args.roleIds?.length && Number.isInteger(args.scoreLimit) && args.scoreLimit! > 0
    ? args.scoreLimit : undefined;
  // The level they should target orders the postings before any is scored (wantedLevel.ts): estimated once, then reused.
  // It is the level of their next job, so it says nothing about work taken on beside one.
  const wanted = scoreLimit && !besideJob(plan) ? await wantedLevelFor({
    admin: args.admin, userId: args.userId, profileRevision: profile.revision, signal: args.signal,
    personText: buildScoringInputParts(scoringContextOf(input), []).shared,
  }) : null;
  const request = {
    roleIds: args.roleIds,
    companyWorkspaceIds,
    ...(companyCandidateIds ? { companyCandidateIds, angles: args.angles } : {}),
    ...(args.titleHint ? { titleHint: args.titleHint.slice(0, 500) } : {}),
    kinds,
    plan,
    evaluationLimit: limit,
    replyId: args.replyId,
    profileId: profile.profileId,
    profileRevision: profile.revision,
    sourceEvents: args.sourceEvents,
    preparationRunId: args.preparationRunId,
    // Harper's benchmark when it gave one; else the estimated level's pay, so pay below it ranks lower in retrieval.
    targetSalaryKrw: args.targetSalaryKrw ?? wanted?.salaryKrw ?? undefined,
    ...(args.decisionsModel ? { decisionsModel: args.decisionsModel } : {}),
    ...(scoreLimit ? { scoreLimit, ...(args.scoreLimitAlways ? { scoreLimitAlways: true } : {}) } : {}),
    ...(wanted ? { wantedLevel: wanted } : {}),
  };
  // A search this call runs now is created already running under its lease, as claim_career_external_search would
  // leave it, so it is not written twice. Follow and preparation searches are queued for the worker.
  const runsHere = !args.sourceEvents?.length && !args.preparationRunId;
  const token = randomUUID();
  const { data, error } = await db
    .insert({
      talent_id: args.userId,
      experiment: "career-agent-search",
      variant: "career_agent",
      surface: args.sourceEvents?.length ? "follow" : "search",
      ...(runsHere
        ? { status: "running", lease_token: token, lease_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(), attempts: 1 }
        : { status: "queued" }),
      // Use the stored Behavior snapshot; a direct search never refreshes it.
      context_ready_at: new Date().toISOString(),
      matching_id: args.matchingId ?? null,
      operation_id: args.operationId,
      conversation_id: args.conversationId ?? null,
      locale: args.locale ?? "ko",
      provider: careerFitProvider(),
      request,
      input_snapshot: input,
    })
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") {
      const retry = await db
        .select("*")
        .eq("talent_id", args.userId)
        .eq("operation_id", args.operationId)
        .single();
      if (retry.error) throw new Error(retry.error.message);
      return executeRequestedSearch({ ...args, access }, retry.data);
    }
    throw new Error(error.message);
  }
  return executeRequestedSearch({ ...args, access, claimed: runsHere ? { run: data, token } : undefined }, data);
}

/** The person's context as the scorer reads it: stored provenance is not scoring evidence. */
function scoringContextOf(context: Record<string, unknown>) {
  const scoringContext = { ...context };
  delete scoringContext.behavior_source_watermark;
  return scoringContext;
}

async function executeRequestedSearch(
  args: {
    admin: TalentAdminClient;
    userId: string;
    signal?: AbortSignal;
    deadlineAt?: number;
    receiptOnly?: boolean;
    access?: ReturnType<typeof loadExternalSearchAccess>;
    lateCompanies?: Promise<LateCompanies>;
    /** The run was just created running under this token (requestExternalMatchingSearch). */
    claimed?: { run: any; token: string };
    keep?: KeptSearchReads;
  },
  run: any
) {
  let claimed = args.claimed;
  // Follow discovery and imported recommendations are evaluated in the queue.
  // Direct search calls return evaluation evidence in the same tool result.
  if (run.request?.sourceEvents?.length || run.request?.preparationRunId || run.surface === "import") {
    if (run.status === "queued") await publishCareerMatchingSearch(run.id);
    return searchReceipt(run);
  }
  while (["queued", "running"].includes(run.status)) {
    args.signal?.throwIfAborted();
    if (args.deadlineAt !== undefined && Date.now() >= args.deadlineAt) break;
    if (
      claimed ||
      run.status === "queued" ||
      !run.lease_expires_at ||
      new Date(run.lease_expires_at).getTime() <= Date.now()
    ) {
      // The title vector does not depend on anything the run is claimed for: it is fetched meanwhile.
      const plan = run.request?.plan;
      const vectors = plan?.roleTitles?.length && !run.request?.roleIds?.length && !run.candidate_role_ids?.length
        ? embedSearchTitles(plan.roleTitles, args.signal) : undefined;
      vectors?.catch(() => undefined);
      const finished = await executeCareerMatchingSearch(
        { runId: run.id },
        {
          admin: args.admin,
          signal: args.signal,
          deadlineAt: args.deadlineAt,
          notifyCompletion: false,
          readyKnown: Boolean(run.context_ready_at),
          vectors,
          access: args.access,
          lateCompanies: args.lateCompanies,
          claimed,
          keep: args.keep,
        }
      );
      claimed = undefined;
      // This execution's own final state needs no second read.
      if (finished) {
        run = { ...run, status: finished };
        continue;
      }
    } else {
      // A concurrent retry joins the existing execution instead of evaluating twice.
      await delay(250, undefined, { signal: args.signal });
    }
    const current = await matchingTable(
      args.admin,
      "external_recommendation_runs"
    )
      .select("*")
      .eq("id", run.id)
      .eq("talent_id", args.userId)
      .single();
    if (current.error) throw new Error(current.error.message);
    run = current.data;
  }
  args.signal?.throwIfAborted();
  if (args.receiptOnly) return searchReceipt(run);
  return readExternalEvaluation({
    ...args,
    runId: run.id,
  });
}
function searchReceipt(run: any) {
  return {
    runId: run.id,
    matchingId: run.matching_id ?? undefined,
    status: run.status,
    source: "external",
    roleIds: run.request?.roleIds ?? run.candidate_role_ids,
    companyWorkspaceIds: run.candidate_company_workspace_ids?.length ? run.candidate_company_workspace_ids : undefined,
    careerContinuation: ["queued", "running"].includes(run.status)
      ? { kind: "external_evaluation", id: run.id }
      : undefined,
  };
}
export async function controlExternalMatchingSearch(args: {
  admin: TalentAdminClient;
  userId: string;
  runId: string;
  action: "resume" | "cancel";
  signal?: AbortSignal;
  deadlineAt?: number;
}) {
  const db = matchingTable(args.admin, "external_recommendation_runs");
  const { data: r, error } = await db
    .select("*")
    .eq("id", args.runId)
    .eq("talent_id", args.userId)
    .eq("variant", "career_agent")
    .single();
  if (error) throw new Error(error.message);
  if (args.action === "cancel") {
    const { error: e } = await db
      .update({ cancelled_at: new Date().toISOString(), status: "cancelled" })
      .eq("id", r.id);
    if (e) throw new Error(e.message);
    return searchReceipt({ ...r, status: "cancelled" });
  }
  if (
    r.status === "running" &&
    new Date(r.lease_expires_at).getTime() > Date.now()
  )
    return executeRequestedSearch(args, r);
  const { error: e } = await db
    .update({
      status: "queued",
      cancelled_at: null,
      lease_token: null,
      lease_expires_at: null,
      error: null,
      finished_at: null,
      completion_notified_at: null,
    })
    .eq("id", r.id);
  if (e) throw new Error(e.message);
  return executeRequestedSearch(args, {
    ...r,
    status: "queued",
    lease_expires_at: null,
  });
}
export async function processCareerMatchingSearch(message: unknown) {
  if ((message as { kind?: string })?.kind === "internal_evaluation") {
    const { runId } = z.object({ runId: z.string().uuid() }).parse(message);
    const { executeInternalEvaluation } = await import("./internalScoring/runtime");
    return executeInternalEvaluation(runId);
  }
  // The queue only needs the run executed; its final status is on the run row.
  await executeCareerMatchingSearch(message);
}

async function executeCareerMatchingSearch(
  message: unknown,
  options: {
    admin?: TalentAdminClient;
    signal?: AbortSignal;
    deadlineAt?: number;
    notifyCompletion?: boolean;
    /** The run was created with its context ready (a direct search), so there is nothing to unblock. */
    readyKnown?: boolean;
    /** The search title vector, already being fetched by the caller. */
    vectors?: Promise<number[][]>;
    /** The person's search access (blocked companies), already being read by the caller. */
    access?: ReturnType<typeof loadExternalSearchAccess>;
    /** Companies a company route is still finding; the postings are retrieved meanwhile. */
    lateCompanies?: Promise<LateCompanies>;
    /** The run as the caller created it, already running under this lease token: nothing is left to claim. */
    claimed?: { run: any; token: string };
    /** Filled with what this execution read of its companies (KeptSearchReads). */
    keep?: KeptSearchReads;
  } = {}
): Promise<string | undefined> {
  const { runId } = z.object({ runId: z.string().uuid() }).parse(message);
  const admin = options.admin ?? getTalentSupabaseAdmin(),
    token = options.claimed?.token ?? randomUUID(),
    db = matchingTable(admin, "external_recommendation_runs");
  const deadlineSignal =
    options.deadlineAt === undefined
      ? undefined
      : AbortSignal.timeout(Math.max(1, options.deadlineAt - Date.now()));
  const signals = [options.signal, deadlineSignal].filter(
    (s): s is AbortSignal => Boolean(s)
  );
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  // Queue workers prepare import context after claiming the run. Also unblock
  // old context-preparation requests, reusing their existing snapshot.
  if (!options.readyKnown && !options.claimed) {
    const ready = await db
      .update({ context_ready_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("status", "queued")
      .is("context_ready_at", null);
    if (ready.error) throw new Error(ready.error.message);
  }
  const claimed = options.claimed ? { data: options.claimed.run, error: null } : await admin.rpc(
    "claim_career_external_search" as never,
    { p_id: runId, p_token: token } as never
  );
  if (claimed.error) throw new Error(claimed.error.message);
  const run: any = claimed.data;
  if (!run) {
    const existing = await db.select("*").eq("id", runId).single();
    if (existing.error) throw new Error(existing.error.message);
    if (options.notifyCompletion === false) return;
    if (["queued", "running"].includes(existing.data.status))
      throw new Error(
        "Search is already running; retry after its lease or completion."
      );
    if (!existing.data.completion_notified_at)
      await completeExternalSearch(admin, existing.data);
    return;
  }
  const start = Date.now(),
    request = run.request ?? {},
    provider = run.provider ?? fitProvider(),
    // Only the models dev controls offer; anything else in a stored request scores with the configured one.
    decisionsModel = (CAREER_DECISIONS_MODELS as readonly string[]).includes(request.decisionsModel) ? request.decisionsModel as string : undefined,
    scoreLimit: number | undefined = Number.isInteger(request.scoreLimit) && request.scoreLimit > 0 ? request.scoreLimit : undefined;
  let context = run.input_snapshot;
  const metrics: any = {
    ...(run.metrics ?? {}),
    batches: [],
    errors: [],
    reused: 0,
    retryable: false,
    // Milliseconds from the executor's start to the end of each phase; the batches carry their own times.
    phaseMs: {},
  };
  const mark = (phase: string) => { metrics.phaseMs[phase] = Date.now() - start; };
  let finalStatus: string | undefined;
  let endSearch!: () => void;
  const searchEnded = new Promise<void>((resolve) => { endSearch = resolve; });
  const ids = new Set<string>(run.evaluation_ids ?? []);
  const update = async (patch: Record<string, unknown>) => {
    const r = await db
      .update(patch)
      .eq("id", runId)
      .eq("lease_token", token)
      .select("id")
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    if (!r.data)
      throw new Error("Search lease changed; this executor cannot write.");
  };
  // Whether this run was cancelled or taken over. Every batch asks, but one answer stands for a second:
  // dozens of batches start at once, and each check is a database round trip (~0.2 s from the server).
  let aliveCheck: { at: number; value: Promise<boolean> } | undefined;
  const alive = async () => {
    if (signal?.aborted) return false;
    if (!aliveCheck || Date.now() - aliveCheck.at > 1000) {
      const value = (async () => {
        const r = await db
          .select("cancelled_at,lease_token")
          .eq("id", runId)
          .single();
        if (r.error) throw new Error(r.error.message);
        return !r.data.cancelled_at && r.data.lease_token === token;
      })();
      aliveCheck = { at: Date.now(), value };
      value.catch(() => { aliveCheck = undefined; });
    }
    return aliveCheck.value;
  };
  try {
    signal?.throwIfAborted();
    if (run.surface === "import" && !context) {
      const [loaded, profile] = await Promise.all([
        loadExternalContext(admin, run.talent_id),
        readProfileSnapshot({ admin, userId: run.talent_id }),
      ]);
      const snapshot = profile.snapshot;
      context = {
        ...loaded.context,
        profile: {
          ...snapshot.talentUser,
          experiences: snapshot.talentExperiences,
          educations: snapshot.talentEducations,
          extras: snapshot.talentExtras,
        },
      };
      request.profileId = profile.profileId;
      request.profileRevision = profile.revision;
      await update({ input_snapshot: context, request, provider });
    }
    mark("claimed");
    const loaded = await (options.access ?? loadExternalSearchAccess(admin, run.talent_id));
    mark("access");
    let requested = run.candidate_role_ids?.length
      ? run.candidate_role_ids
      : request.roleIds;
    if (request.sourceEvents?.length) {
      const sourceIds = request.sourceEvents.map((e: any) => e.sourceId);
      const follows = await matchingTable(admin, "talent_company_follow")
        .select("id,revision,unfollowed_at,scan_state")
        .eq("talent_id", run.talent_id)
        .in("id", sourceIds);
      if (follows.error) throw new Error(follows.error.message);
      const active = new Set(
        request.sourceEvents
          .filter((e: any) =>
            (follows.data ?? []).some(
              (f: any) =>
                f.id === e.sourceId &&
                f.revision === e.revision &&
                !f.unfollowed_at &&
                (!f.scan_state?.latestSourceKey ||
                  f.scan_state.latestSourceKey === e.sourceKey)
            )
          )
          .flatMap((e: any) => e.roleIds ?? [])
      );
      requested = (requested ?? []).filter((id: string) => active.has(id));
      if (!requested.length) {
        await update({
          status: "cancelled",
          finished_at: new Date().toISOString(),
          lease_expires_at: null,
        });
        return;
      }
    }
    if (request.preparationRunId) {
      const { assertCareerSourceEventsCurrent } = await import("../companies/server");
      const parentResult = await matchingTable(admin,"opportunity_discovery_run").select("*").eq("id",request.preparationRunId).eq("talent_id",run.talent_id).single();
      if (parentResult.error) throw new Error(parentResult.error.message);
      const parent = parentResult.data;
      if (parent.trigger_payload?.runContract !== "career_agent_v1" || parent.status !== "handed_off")
        throw new Error("Follow preparation owner is no longer active.");
      await assertCareerSourceEventsCurrent({ admin, run: parent });
      const { readFollowInventory } = await import("../companies/inventory");
      const inventory = await readFollowInventory(admin, run.talent_id);
      const eligible = new Set(inventory.roles.filter(role => role.source === "external" && !role.evaluation && !role.recommendationId).map(role => role.id));
      requested = (requested ?? []).filter((id: string) => eligible.has(id));
    }
    // The postings are retrieved, the companies a company route is still finding are awaited (lateCompanies),
    // and the evaluation material is read as each part arrives: none of them waits for another it doesn't read.
    let ranked: (refs: Array<{ role_id: string; company_workspace_id: string }>) => void = () => undefined;
    const refsReady = new Promise<Array<{ role_id: string; company_workspace_id: string }>>((resolve) => { ranked = resolve; });
    const retrieval = (async () => {
      let rows: Awaited<ReturnType<typeof retrieveRoles>>["rows"];
      if (requested?.length || request.preparationRunId) {
        rows = [];
        for (const part of chunks<string>(requested ?? [], 500))
          rows.push(
            ...(await executeSql(
              admin,
              `SELECT ${ROLE_SELECT} FROM public.company_roles cr ${ROLE_JOINS} WHERE ((${eligibilitySql({ userId: run.talent_id, blockedCompanies: loaded.blockedCompanies, includePreviouslyRecommended: true })}) OR (${ownSubmittedRoleSql({ userId: run.talent_id, blockedCompanies: loaded.blockedCompanies })})) AND (${companyWorkspaceFilterSql(request.companyWorkspaceIds)}) AND cr.role_id=ANY(ARRAY[${part.map((id) => `${sqlLiteral(z.string().uuid().parse(id))}::uuid`).join(",")}])`,
              part.length
            ))
          );
      } else if (!request.plan) rows = [];
      else
        rows = (
          await retrieveRoles({
            admin,
            userId: run.talent_id,
            plan: parseExternalSearchPlan(request.plan),
            companyWorkspaceIds: request.companyWorkspaceIds,
            blockedCompanies: loaded.blockedCompanies,
            limit: request.evaluationLimit,
            includePreviouslyRecommended: true,
            excludeInternalCompanies: true,
            unlimitedPerCompany: true,
            targetSalaryKrw: request.targetSalaryKrw,
            // Postings with a summary in the run's language are scored from it, so their text is not read.
            summaryLanguage: run.locale === "en" ? "en" : "ko",
            vectors: options.vectors ? await options.vectors.finally(() => mark("embedded")) : undefined,
            onRanked: ranked,
            signal,
          })
        ).rows;
      mark("retrieved");
      return rows;
    })();
    // A retrieval that names no employers early (exact roles, other paths) names them with its rows.
    retrieval.then((rows) => ranked(rows.flatMap((row: any) => row.role_id && row.company_workspace_id
      ? [{ role_id: String(row.role_id), company_workspace_id: String(row.company_workspace_id) }] : [])), () => ranked([]));
    const kinds = new Set<OpportunityKind>(request.kinds?.length ? request.kinds : DEFAULT_KINDS);
    // Exact roleIds are explicit choices; kinds select among retrieved roles.
    const selectedReady = retrieval.then((rows) => (requested?.length ? rows : rows.filter((row: any) =>
      kinds.has(row.is_hiring_post ? "hiring_posts" : "postings"))).slice(0, request.evaluationLimit));
    const companiesReady = (async (): Promise<string[]> => {
      const late = options.lateCompanies ? await options.lateCompanies : undefined;
      if (late?.ids.length) {
        // Kept with the run, so a resumed execution and the matching's pool see the companies this search judged.
        request.companyCandidateIds = [...new Set(companyWorkspaceIdsSchema.parse(late.ids))].slice(0, 300);
        request.angles = late.angles;
        request.kinds = [...new Set<OpportunityKind>([...(request.kinds ?? DEFAULT_KINDS), "companies"])];
      }
      if (request.companyCandidateIds?.length) return [...new Set<string>(request.companyCandidateIds)];
      if (!kinds.has("companies")) return [];
      if (request.companyWorkspaceIds?.length) return [...new Set<string>(request.companyWorkspaceIds)].slice(0, request.evaluationLimit);
      return [...new Set<string>((await retrieval).map((row: any) => String(row.company_workspace_id)))].slice(0, request.evaluationLimit);
    })();
    for (const pending of [retrieval, selectedReady, companiesReady, refsReady]) pending.catch(() => undefined);
    // Salary estimates are stored for later retrievals; this search never reads them
    // (fit evaluation and public cards keep published compensation), so it does not wait.
    selectedReady.then((selectedRows) => {
      const unpaidRoleIds: string[] = selectedRows.filter((row) => !row.salary_is_predicted &&
        row.salary_min == null && row.salary_max == null &&
        !String(row.salary_range ?? "").trim()).flatMap((row) => row.role_id ? [row.role_id] : []);
      runDetached("external salary fill", async () => {
        const began = Date.now();
        metrics.salaryFill = await fillExternalRoleSalaries(admin, unpaidRoleIds);
        metrics.salaryFillMs = Date.now() - began;
        // The search has saved its metrics by then, and its result may have added to them: add only the
        // receipt, while this execution still owns the run (a later execution holds another token).
        await searchEnded;
        await mergeRunMetrics(admin, runId, { salaryFill: metrics.salaryFill, salaryFillMs: metrics.salaryFillMs }, { leaseToken: token });
      });
    }, () => undefined);
    const material = await loadEvaluationMaterial({ admin, userId: run.talent_id, context, roleRows: selectedReady,
      roleRefs: refsReady, companyIds: companiesReady, signal });
    const { companyRows, cards, companyCards, companyOverviews } = material;
    // Its maps stay current while companies are refreshed below.
    if (options.keep) options.keep.companies = material.known;
    signal?.throwIfAborted();
    mark("cardsReady");
    // Recorded while the options are judged; the final write waits for it.
    const candidatesSaved = update({ candidate_role_ids: cards.map((c) => c.roleId),
      ...(companyRows.length ? { candidate_company_workspace_ids: companyRows.map(row => row.company_workspace_id) } : {}),
      ...(options.lateCompanies ? { request } : {}) });
    candidatesSaved.catch(() => undefined);
    if (material.unavailable) metrics.companyResearchUnavailable = true;
    metrics.materialMs = material.timings;
    const scoringContext = scoringContextOf(context);
    const describe = (card: (typeof cards)[number]) => {
      signal?.throwIfAborted();
      return describeForEvaluation(material, card, {
        locale: run.locale === "en" ? "en" : "ko",
        provider,
        decisionsModel,
        scoringContext,
        profileId: request.profileId,
        profileRevision: request.profileRevision,
      });
    };
    const candidates = [...cards, ...companyCards].map(describe);
    // This execution's evaluation of each option. Judging a company again after its information was
    // filled replaces the evaluation this execution made of it first, so the run lists the company once.
    const idOf = new Map<string, string>();
    const remember = (option: string, id: string) => {
      const previous = idOf.get(option);
      if (previous && previous !== id) ids.delete(previous);
      idOf.set(option, id);
      ids.add(id);
    };
    const evaluate = async (list: typeof candidates) => {
      const cached = await readCachedEvaluations(
        admin,
        run.talent_id,
        list.map(({ role_id, company_workspace_id, input_fingerprint }) => ({
          role_id,
          company_workspace_id,
          input_fingerprint,
        })),
        signal
      );
      let pending = [];
      for (const candidate of list) {
        const saved = cached.get(evaluationKey(candidate));
        if (saved) {
          remember(optionOf(candidate), saved.id);
          metrics.reused++;
        } else pending.push(candidate);
      }
      // A search nobody waits on scores only its likeliest unscored postings; companies are few and all scored.
      // The postings chosen are kept with the run, so an execution that resumes it scores those and no others.
      const unscored = pending.flatMap(candidate => candidate.role_id ? [candidate.role_id] : []);
      if (scoreLimit && Array.isArray(request.scoreChosen)) {
        const chosen = new Set<string>(request.scoreChosen);
        pending = pending.filter(candidate => !candidate.role_id || chosen.has(candidate.role_id));
      } else if (scoreLimit && unscored.length > scoreLimit) {
        const titleSimilarity = new Map(cards.flatMap(card => {
          const similarity = Number((card.row as { title_similarity?: unknown } | undefined)?.title_similarity);
          return Number.isFinite(similarity) ? [[card.roleId, similarity] as [string, number]] : [];
        }));
        const { chosen, facts } = await chooseToScore({ unscored, limit: scoreLimit, signal, always: request.scoreLimitAlways === true,
          predict: () => predictFit({ admin, userId: run.talent_id, roleIds: unscored, titleSimilarity, wanted: request.wantedLevel ?? null }) });
        if (chosen) {
          pending = pending.filter(candidate => !candidate.role_id || chosen.has(candidate.role_id));
          request.scoreChosen = [...chosen];
          await candidatesSaved.catch(() => undefined);
          await update({ request });
        }
        metrics.scoring = facts;
      }
      type Batch = typeof pending;
      const failBatch = (batch: Batch, error: unknown) => {
        metrics.retryable = true;
        metrics.errors.push(
          ...batch.map((b) => ({
            roleId: b.card.roleId,
            error: error instanceof Error ? error.message : String(error),
          }))
        );
      };
      const save = async (batch: Batch, result: Awaited<ReturnType<typeof callDecisions>>, batchStarted: number) => {
        try {
          // Successful evaluation receipts survive partial failures and cancellation.
          const evaluations = result.evaluations.map((evaluation) => {
            const b = batch.find((b) => b.card.roleId === evaluation.roleId)!;
            return {
              talent_id: run.talent_id,
              role_id: b.role_id,
              ...(b.company_workspace_id ? { company_workspace_id: b.company_workspace_id } : {}),
              run_id: runId,
              input_fingerprint: b.key,
              assessment: { fit: evaluation.fit, raw: evaluation.raw, rank: levelRank(evaluation.fit) },
              // The person's context judged here is the run's input_snapshot (run_id); repeating it in each
              // row made a batch's save ~300 KB, which the search waited for at its end.
              input_snapshot: {
                candidate: b.candidate,
                profileId: request.profileId,
                profileRevision: request.profileRevision,
                // The model that answered: the fallback's scores are on another scale than the primary's.
                evaluator: evaluatorKey(provider, { level: true, model: result.answeredBy ?? decisionsModel }),
              },
            };
          });
          if (evaluations.length) {
            const inserted = new Set<string>();
            // Each target has its own unique key; a batch may contain both.
            for (const [target, group] of [
              ["role_id", evaluations.filter(e => e.role_id)],
              ["company_workspace_id", evaluations.filter(e => !e.role_id)],
            ] as const) {
              if (!group.length) continue;
              const saved = await matchingTable(admin, "talent_external_evaluations")
                .upsert(group, { onConflict: `talent_id,${target},input_fingerprint`, ignoreDuplicates: true })
                .select("id,role_id,company_workspace_id,input_fingerprint");
              if (saved.error) throw new Error(saved.error.message);
              for (const row of (saved.data ?? []) as EvaluationRef[]) {
                remember(optionOf(row), row.id);
                inserted.add(evaluationKey(row));
              }
            }
            // A concurrent run may have inserted some exact keys first. Preserve
            // its immutable evidence and recover all conflict IDs in one read.
            const conflicts = evaluations
              .filter((e) => !inserted.has(evaluationKey(e)))
              .map(({ role_id, input_fingerprint, ...rest }) => ({
                role_id,
                company_workspace_id: "company_workspace_id" in rest ? rest.company_workspace_id : null,
                input_fingerprint,
              }));
            const existing = await readCachedEvaluations(
              admin,
              run.talent_id,
              conflicts
            );
            for (const key of conflicts) {
              const row = existing.get(evaluationKey(key));
              if (!row)
                throw new Error(
                  `Saved evaluation unavailable for ${key.role_id ? `role ${key.role_id}` : `company ${key.company_workspace_id}`}`
                );
              remember(optionOf(key), row.id);
            }
          }
          metrics.batches.push({
            roleIds: batch.map((b) => b.card.roleId),
            usage: result.usage,
            attempts: result.attempts,
            elapsedMs: result.elapsedMs,
            // With the lease check and saving the evaluations; the model call alone is elapsedMs.
            totalMs: Date.now() - batchStarted,
            unknownCostAttempts: result.unknownCostAttempts,
          });
          metrics.errors.push(
            ...result.invalid.map((v) => ({ roleId: v.roleId, error: v.error }))
          );
        } catch (error) {
          failBatch(batch, error);
        }
        // The run row is written once at the end: saved evaluations are found again by fingerprint if this
        // execution stops, so a per-batch rewrite of the growing id list only lengthened the search.
      };
      // A batch's results are saved while the next batch is already being scored. At most as many
      // saves as scoring calls are in flight, so a slow database holds scoring back instead of piling up.
      const saving = new Set<Promise<void>>();
      const saveErrors: unknown[] = [];
      try {
        // Batches of ten are scored at once, up to DECISIONS_CONCURRENCY: a search answers within seconds
        // only when its evaluation is one or two rounds of calls, not one round per eight batches.
        await mapConcurrent(chunks(pending, DECISIONS_BATCH_SIZE), DECISIONS_CONCURRENCY, async (batch) => {
          const batchStarted = Date.now();
          // Asked alongside the call, not before it: a stopped run discards the answer instead of delaying every batch.
          const stillAlive = alive();
          stillAlive.catch(() => undefined);
          let result: Awaited<ReturnType<typeof callDecisions>>;
          try {
            result = await callDecisions(
              provider,
              buildScoringInputParts(
                scoringContext,
                batch.map((b) => b.candidate)
              ),
              batch.map((b) => b.card.roleId),
              signal,
              // A limited search falls back to the cheaper flash decider instead of the default fallback (2026-12-11).
              { level: true, model: decisionsModel, ...(scoreLimit ? { fallbackModel: PPLX_DECIDER_FLASH_MODEL } : {}) }
            );
          } catch (error) {
            // Recorded in metrics; the run row is written once at the end.
            failBatch(batch, error);
            return;
          }
          if (!(await stillAlive)) return;
          while (saving.size >= DECISIONS_CONCURRENCY) await Promise.race(saving);
          const saved: Promise<void> = save(batch, result, batchStarted)
            .catch((error: unknown) => { saveErrors.push(error); })
            .finally(() => saving.delete(saved));
          saving.add(saved);
        });
      } finally {
        // Nothing scored is abandoned, whatever else failed.
        await Promise.all(saving);
      }
      if (saveErrors.length) throw new AggregateError(saveErrors, `${saveErrors.length} batch(es) could not be recorded`);
    };
    mark("contextReady");
    await evaluate(candidates);
    mark("evaluated");
    // The postings near the top of this search get the shared summary the original recommendation path writes
    // (externalRecommendationsV2 generateSummaries: its prompt, model and save, unchanged). Later reads show it on the
    // option line, and later evaluations score from it instead of the posting text (up to 12,000 characters)
    // (v2PromptCandidate). This search does not wait for it (2026-12-01).
    const summaryOwner = run.talent_id;
    const summaryLanguage: "ko" | "en" = run.locale === "en" ? "en" : "ko";
    runDetached("posting summaries after a search", async () => {
      const scores = await readEvaluationScores(admin, summaryOwner, idOf);
      const scoreOf = (card: (typeof cards)[number]) => scores.get(`role:${card.roleId}`);
      const top = cards.filter(card => scoreOf(card) !== undefined)
        .sort((a, b) => scoreOf(b)! - scoreOf(a)!)
        .slice(0, POSTING_SUMMARY_OPTIONS);
      if (!top.length) return;
      // A search reads each posting's text cut to 12,000 characters (ROLE_SEARCH_SELECT), while the save writes only
      // where the stored text is the same as the one summarized. The chosen postings carry their whole text, as the
      // original path's cards did (ROLE_SELECT), so a long posting's summary is saved instead of made again each search.
      const { data: texts, error } = await matchingTable(admin, "company_roles").select("role_id,description")
        .in("role_id", top.map(card => card.roleId));
      if (error) throw new Error(error.message);
      const textOf = new Map(((texts ?? []) as { role_id: string; description: string | null }[]).map(row => [row.role_id, row.description]));
      const whole = top.map(card => textOf.has(card.roleId) ? { ...card, row: { ...card.row, description: textOf.get(card.roleId) } } : card);
      const { generateSummaries } = await import("@/lib/externalRecommendationsV2/engine");
      // "worker" writes every missing summary among the postings given, as the worker run did for its top 100.
      await generateSummaries({ admin: admin as never, userId: summaryOwner, surface: "worker", language: summaryLanguage }, whole);
    });
    if (companyRows.length) {
      // Companies near the top whose overview is missing or stale get it after the search, for the next one.
      // This search neither waits for them nor judges them again (2026-11-30: a search answers within seconds;
      // docs/career-good-opportunity-recommendation-ko.md 2.7). A search reads no hiring signals, so it does not
      // check them (2026-12-02).
      const runOwner = run.talent_id;
      runDetached("company information after a search", async () => {
        const scores = await readEvaluationScores(admin, runOwner, idOf);
        const byScore = scoreRanks([...idOf.keys()].map(key => ({ key, score: scores.get(key) })));
        const near = retrievalRanks(request.companyCandidateIds?.length ? request.companyCandidateIds
          : companyRows.map(row => row.company_workspace_id), request.angles);
        const chosen = chooseCompaniesToFill(companyRows.map(row => ({
          companyId: row.company_workspace_id,
          scoreRank: byScore.get(companyKey(row.company_workspace_id)),
          retrievalRank: near.get(row.company_workspace_id),
          needsInformation: companyOverviews.projections.get("company_workspace:" + row.company_workspace_id)?.state !== "current",
        })), EXTERNAL_EVALUATION_PAGE_SIZE);
        if (!chosen.length) return;
        const prepared = await prepareCompanies({ admin, userId: runOwner }, chosen, { budgetMs: COMPANY_PREPARATION_TIMEOUT_MS, signals: false });
        await searchEnded;
        await mergeRunMetrics(admin, runId, { companyFill: { ready: prepared.ready, pending: prepared.pending,
          failed: prepared.failed, deferred: prepared.deferred, afterSearch: true } }, { leaseToken: token });
      });
    }
    mark("companiesFilled");
    const timedOut = deadlineSignal?.aborted && !options.signal?.aborted;
    await candidatesSaved;
    const finish = (cancelled: boolean) => {
      finalStatus = cancelled
        ? "cancelled"
        : timedOut || metrics.errors.length
          ? ids.size
            ? "partial"
            : "failed"
          : "completed";
      return {
        evaluation_ids: [...ids],
        // Kept on the same object so a late salary receipt does not drop it.
        metrics: Object.assign(metrics, { elapsedMs: Date.now() - start }),
        status: finalStatus,
        // A caller that renders the result itself has nothing more to announce.
        ...(options.notifyCompletion === false ? { completion_notified_at: new Date().toISOString() } : {}),
        ...(cancelled ? { cancelled_at: new Date().toISOString() } : {}),
        ...(timedOut
          ? {
              error:
                "Request deadline reached; completed evaluations are saved. Resume this run to evaluate the remaining roles.",
            }
          : {}),
        finished_at: new Date().toISOString(),
        lease_expires_at: null,
      };
    };
    if (signal?.aborted && !timedOut) await update(finish(true));
    else {
      // Whether the run was cancelled meanwhile is part of the final write instead of a read before it:
      // a run cancelled or taken over is not written as finished, and is then recorded as cancelled.
      const written = await db.update(finish(false)).eq("id", runId).eq("lease_token", token).is("cancelled_at", null)
        .select("id").maybeSingle();
      if (written.error) throw new Error(written.error.message);
      if (!written.data) await update(finish(true));
    }
  } catch (error) {
    metrics.retryable = true;
    finalStatus = options.signal?.aborted
      ? "cancelled"
      : ids.size
        ? "partial"
        : "failed";
    await update({
      status: finalStatus,
      ...(options.notifyCompletion === false ? { completion_notified_at: new Date().toISOString() } : {}),
      ...(options.signal?.aborted
        ? { cancelled_at: new Date().toISOString() }
        : {}),
      error: error instanceof Error ? error.message : String(error),
      evaluation_ids: [...ids],
      metrics,
      finished_at: new Date().toISOString(),
      lease_expires_at: null,
    });
  } finally {
    endSearch();
  }
  if (options.notifyCompletion === false) return finalStatus;
  const finished = await db.select("*").eq("id", runId).single();
  if (finished.error) throw new Error(finished.error.message);
  await completeExternalSearch(admin, finished.data);
  return finalStatus;
}
async function completeExternalSearch(admin: TalentAdminClient, run: any) {
  const table = matchingTable(admin, "external_recommendation_runs");
  const current = await table
    .select("status,lease_token")
    .eq("id", run.id)
    .single();
  if (current.error) throw new Error(current.error.message);
  if (
    current.data.status !== run.status ||
    current.data.lease_token !== run.lease_token
  )
    return;
  const request = run.request ?? {},
    runId = run.id,
    ids = new Set<string>(run.evaluation_ids ?? []),
    metrics = run.metrics ?? {};
  if (
    request.sourceEvents?.length &&
    run.status !== "cancelled" &&
    !(["failed", "partial"].includes(run.status) && metrics.retryable)
  ) {
    const { evaluations } = await readExternalEvaluationResults({
      admin,
      userId: run.talent_id,
      runId,
      limit: null,
      excludePreviouslyRecommended: true,
    });
    const good = evaluations
      .filter((e) => e.role_id && cachedFitEligible(e.assessment.fit))
      .map((e) => e.role_id as string);
    const { completeCareerFollowEvaluation } =
      await import("../companies/server");
    await completeCareerFollowEvaluation({
      admin,
      evaluationId: runId,
      userId: run.talent_id,
      conversationId: run.conversation_id ?? undefined,
      sourceEvents: request.sourceEvents,
      roleIds: good,
      evidence: {
        source: "external",
        evaluationIds: [...ids],
        errors: metrics.errors,
      },
    });
  }
  if (run.surface === "import" && ids.size) {
    const { error } = await admin.rpc("attach_career_import_evaluation" as never,
      { p_run: runId, p_token: run.lease_token } as never);
    if (error) throw new Error(error.message);
  }
  if (request.replyId && run.conversation_id) {
    const { resumeCareerAgentAfterWork } = await import("../agentContinuation");
    await resumeCareerAgentAfterWork({
      admin,
      userId: run.talent_id,
      conversationId: run.conversation_id,
      replyId: request.replyId,
    });
  }
  let notification = table
    .update({ completion_notified_at: new Date().toISOString() })
    .eq("id", runId)
    .eq("status", run.status);
  notification = run.lease_token
    ? notification.eq("lease_token", run.lease_token)
    : notification.is("lease_token", null);
  const { error } = await notification;
  if (error) throw new Error(error.message);
}

/** Queue transport/lease recovery, without launching another selection model. */
export async function recoverCareerMatchingSearches(admin: TalentAdminClient) {
  const stale = new Date(Date.now() - 15 * 60_000).toISOString();
  const result = await matchingTable(admin, "external_recommendation_runs")
    .select("*")
    .eq("variant", "career_agent")
    .or(
      `status.eq.queued,and(status.eq.running,lease_expires_at.lt.${new Date().toISOString()}),completion_notified_at.is.null,and(surface.in.(follow,import),status.in.(failed,partial),finished_at.lt.${stale})`
    )
    .order("created_at")
    .limit(50);
  if (result.error) throw new Error(result.error.message);
  const failures: unknown[] = [];
  for (const run of result.data ?? []) {
    try {
      if (["queued", "running"].includes(run.status)) {
        await publishCareerMatchingSearch(run.id);
        continue;
      }
      if (
        ["follow", "import"].includes(run.surface) &&
        ["failed", "partial"].includes(run.status) &&
        run.metrics?.retryable &&
        new Date(run.finished_at).getTime() < Date.now() - 15 * 60_000
      ) {
        await controlExternalMatchingSearch({
          admin,
          userId: run.talent_id,
          runId: run.id,
          action: "resume",
        });
        continue;
      }
      if (!run.completion_notified_at) await completeExternalSearch(admin, run);
    } catch (error) {
      console.error("[career-matching] Recovery failed", { runId: run.id, error: String(error) });
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, `Failed to recover ${failures.length} Career searches`);
}
