import { listCoverage } from "@/lib/career/listCoverage";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { fetchAllTalentContexts } from "@/lib/talentOnboarding/talentContexts";
import { readExternalEvaluationResults } from "./externalEvaluationResults";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { expiredExternalRoleSql } from "@/lib/externalRecommendationsV2/roleSql";
import { renderCompanyCards } from "../companies/card";
import { evaluationEmployerId } from "./formatters";
import { runDetached } from "@/lib/server/runDetached";

type Owner = { admin: TalentAdminClient; userId: string };

/**
 * The command a write is kept and compared under. Its operation ID is the request, the tool and a hash of the input
 * (profiles/tools.ts profileToolContext), so the same input sent again in one request replays the first write. The
 * call that sent it (toolCallId, voiceEventId) changes on every call and stays out, or a repeat is refused as an
 * "Operation identity reused with different command" (3 refusals on 2026-12-19).
 */
function operationCommand<T extends Record<string, unknown>>(command: T): T {
  const source = command.source as Record<string, unknown> | undefined;
  if (!source || typeof source !== "object") return command;
  const { toolCallId: _toolCallId, voiceEventId: _voiceEventId, ...request } = source;
  return { ...command, source: request };
}
export const matchingTable = (admin: TalentAdminClient, name: string) =>
  admin.from(name as never) as any;

/** A page of evaluations with each employer's card (companies/card.ts), shown under its first evaluation. */
async function withCompanyCards<T extends { evaluations: unknown[] }>(owner: Owner, page: T, signal?: AbortSignal) {
  const employers = page.evaluations.map(evaluationEmployerId).filter((id): id is string => Boolean(id));
  if (!employers.length) return page;
  const cards = await renderCompanyCards(owner.admin, employers, { userId: owner.userId, signal });
  return cards.size ? { ...page, companyCards: Object.fromEntries(cards) } : page;
}
export async function readMatching(
  args: Owner & {
    matchingId: string;
    cursor?: string;
    evaluationCursor?: string;
    runCursor?: string;
    limit?: number;
    runId?: string;
  }
) {
  const { data: matching, error } = await matchingTable(
    args.admin,
    "talent_matchings"
  )
    .select("*")
    .eq("id", args.matchingId)
    .eq("talent_id", args.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!matching) throw new Error(`Matching ${args.matchingId} is unavailable.`);
  const limit = args.limit ?? 30;
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("Matching page size must be a positive integer.");
  let runsQuery = matchingTable(args.admin, "external_recommendation_runs")
    .select(
      "id,status,created_at,finished_at,candidate_role_ids,evaluation_ids,metrics,error,request,cancelled_at,input_snapshot"
    )
    .eq("talent_id", args.userId)
    .eq("matching_id", args.matchingId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (args.runId) runsQuery = runsQuery.eq("id", args.runId);
  if (args.runCursor) {
    const cursor = await matchingTable(
      args.admin,
      "external_recommendation_runs"
    )
      .select("id,created_at")
      .eq("talent_id", args.userId)
      .eq("matching_id", args.matchingId)
      .eq("id", args.runCursor)
      .maybeSingle();
    if (cursor.error) throw new Error(cursor.error.message);
    if (!cursor.data) throw new Error(`Run history cursor is unavailable for matching ${args.matchingId}.`);
    runsQuery = runsQuery.or(
      `created_at.lt.${cursor.data.created_at},and(created_at.eq.${cursor.data.created_at},id.lt.${cursor.data.id})`
    );
  }
  const [members, runs, revision] = await Promise.all([
    executeSql<any>(
      args.admin,
      `
      SELECT m.* FROM public.talent_opportunity_membership_index m
      LEFT JOIN public.company_roles role ON role.role_id = m.role_id
      WHERE m.talent_id = ${sqlLiteral(args.userId)}::uuid
        AND m.matching_id = ${sqlLiteral(args.matchingId)}::uuid
        -- A company opportunity has no Role to expire.
        AND (m.role_id IS NULL OR role.source_type IS DISTINCT FROM 'external' OR NOT ${expiredExternalRoleSql("role")})
        ${args.cursor ? `AND m.id > ${sqlLiteral(args.cursor)}::uuid` : ""}
      ORDER BY m.id
    `,
      limit + 1
    ),
    runsQuery,
    args.admin.rpc(
      "career_opportunity_list_revision" as never,
      { p_talent: args.userId, p_matching: args.matchingId } as never
    ),
  ]);
  for (const r of [runs, revision])
    if (r.error) throw new Error(r.error.message);
  const rows = members;
  const page = await readExternalEvaluationResults({
    admin: args.admin,
    userId: args.userId,
    matchingId: args.matchingId,
    runId: args.runId,
    cursor: args.evaluationCursor,
    limit,
  });
  // read_matching's overview leaves evaluations out (its pool is listed on request);
  // a page or run read shows them, each employer with its card.
  const evaluations = args.cursor || args.evaluationCursor || args.runCursor || args.runId
    ? await withCompanyCards(args, page) : page;
  const currentBrief = await fetchAllTalentContexts({
    admin: args.admin,
    userId: args.userId,
    collection: "brief",
  });
  return {
    matching,
    currentBrief: currentBrief.map(({ ref, label, content }) => ({
      ref,
      label,
      content,
    })),
    listRevision: revision.data,
    memberships: rows.slice(0, limit),
    nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    runs: runs.data.slice(0, limit),
    nextRunCursor: runs.data.length > limit ? runs.data[limit - 1].id : null,
    ...evaluations,
  };
}
export async function listMatchings(
  args: Owner & {
    archived?: boolean;
    cursor?: string;
    limit?: number;
    newestFirst?: boolean;
    recentlyUpdatedFirst?: boolean;
    includeOpportunityRevisions?: boolean;
  }
) {
  const limit = args.limit ?? 30;
  const newestFirst = args.newestFirst || args.recentlyUpdatedFirst;
  const orderColumn = args.recentlyUpdatedFirst ? "updated_at" : "created_at";
  let q = matchingTable(args.admin, "talent_matchings")
    .select(
      "id,title,description,revision,archived_at,created_at,updated_at,previous_matching_id"
    )
    .eq("talent_id", args.userId)
    .limit(limit + 1);
  q = newestFirst
    ? q
        .order(orderColumn, { ascending: false })
        .order("id", { ascending: false })
    : q.order("id");
  if (args.archived !== undefined)
    q = args.archived
      ? q.not("archived_at", "is", null)
      : q.is("archived_at", null);
  if (args.cursor) {
    if (newestFirst) {
      const cursor = await matchingTable(args.admin, "talent_matchings")
        .select(`id,${orderColumn}`)
        .eq("talent_id", args.userId)
        .eq("id", args.cursor)
        .single();
      if (cursor.error) throw new Error(cursor.error.message);
      q = q.or(
        `${orderColumn}.lt.${cursor.data[orderColumn]},and(${orderColumn}.eq.${cursor.data[orderColumn]},id.lt.${cursor.data.id})`
      );
    } else {
      q = q.gt("id", args.cursor);
    }
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const matchings = (data ?? []).slice(0, limit);
  if (args.includeOpportunityRevisions) {
    const targets = [
      "(null::uuid, false)",
      "(null::uuid, true)",
      ...matchings.map((matching: { id: string }) => `(${sqlLiteral(matching.id)}::uuid, false)`),
    ];
    const versions = await executeSql<{ matching_id: string | null; all_lists: boolean; revision: string }>(
      args.admin,
      `SELECT matching_id, all_lists,
        public.career_opportunity_list_revision(${sqlLiteral(args.userId)}::uuid, matching_id, all_lists) AS revision
      FROM (VALUES ${targets.join(", ")}) AS target(matching_id, all_lists)`,
      targets.length
    );
    const byMatching = new Map(versions.map(row => [row.matching_id, row.revision]));
    return {
      defaultListRevision: versions.find(row => !row.matching_id && !row.all_lists)?.revision,
      allListsRevision: versions.find(row => row.all_lists)?.revision,
      matchings: matchings.map((matching: { id: string }) => ({
        ...matching,
        listRevision: byMatching.get(matching.id),
      })),
      nextCursor: data.length > limit ? data[limit - 1].id : null,
    };
  }
  const { data: revision, error: revError } = await args.admin.rpc(
    "career_opportunity_list_revision" as never,
    { p_talent: args.userId, p_all: true } as never
  );
  if (revError) throw new Error(revError.message);
  const baseline = await args.admin.rpc(
    "career_opportunity_list_revision" as never,
    { p_talent: args.userId } as never
  );
  if (baseline.error) throw new Error(baseline.error.message);
  return {
    defaultListRevision: baseline.data,
    matchings,
    nextCursor: data.length > limit ? data[limit - 1].id : null,
    allListsRevision: revision,
  };
}
export async function upsertMatching(
  args: Owner & {
    operationId: string;
    action: string;
    matchingId?: string;
    expectedRevision?: number;
    title?: string;
    description?: string;
    criteria?: unknown;
    previousMatchingId?: string;
  }
) {
  const { admin, userId, operationId, ...command } = args;
  const { data, error } = await admin.rpc(
    "write_career_matching" as never,
    { p_talent: userId, p_operation: operationId, p_command: operationCommand(command) } as never
  );
  if (error) throw new Error(error.message);
  const revision = await admin.rpc(
    "career_opportunity_list_revision" as never,
    { p_talent: userId, p_matching: (data as any).id } as never
  );
  if (revision.error) throw new Error(revision.error.message);
  return { matching: data, listRevision: revision.data };
}
export async function upsertOpportunities(
  args: Owner & {
    backgroundRunId?: string;
    returnRoleIds?: boolean;
    operationId: string;
    action: string;
    matchingId?: string;
    allLists?: boolean;
    expectedRevision?: string;
    items?: Array<Record<string, unknown>>;
    signal?: AbortSignal;
    /** Employers whose overview this request already showed; not sent to the database. */
    alreadyRead?: Set<string>;
    /** False for a caller that discards the receipt or describes the publication itself. */
    describePublished?: boolean;
  }
) {
  const { admin, userId, operationId, returnRoleIds, signal, alreadyRead, describePublished = true, ...command } = args;
  if (command.action === "set_stage") {
    const { setOpportunityStages } = await import("./opportunityStages");
    return setOpportunityStages({ admin, userId, items: command.items });
  }
  const { data, error } = await admin.rpc(
    "write_career_opportunities" as never,
    { p_talent: userId, p_operation: operationId, p_command: operationCommand(command) } as never
  );
  if (error) throw new Error(error.message);
  // The write is already committed; a failed overview read never changes its outcome.
  const companyOverviews = describePublished && ["add", "replace"].includes(command.action)
    ? await (await import("./publishedFacts")).describePublishedOpportunities({ admin, userId }, (data as Record<string, any>)?.recommendationIds, signal, alreadyRead)
      .catch((overviewError: unknown) => {
        signal?.throwIfAborted();
        return `Employer overviews could not be read for this write: ${overviewError instanceof Error ? overviewError.message : String(overviewError)}`;
      })
    : undefined;
  if (companyOverviews) Object.assign(data as Record<string, any>, { companyOverviews });
  if (returnRoleIds) {
    const receipt = data as Record<string, any>;
    const ids = Array.isArray(receipt.recommendationIds) ? receipt.recommendationIds : [];
    if (!ids.length) return { ...receipt, roleIds: [], companyWorkspaceIds: [] };
    // Resolve the actual written records, not the requested IDs. Raw recommendation
    // IDs remain in the executor receipt; the model projection uses target IDs.
    const {legacyOpportunityReferences}=await import("../opportunities/store");
    const roles = await matchingTable(admin, "talent_opportunity_recommendation").select("id,role_id,company_workspace_id").eq("talent_id", userId).in("id", ids);
    const targets = (roles.data ?? []) as { id: string; role_id: string | null; company_workspace_id: string | null }[];
    // A general reference stands for a posting (career_wrap_legacy_opportunity_v1 reads the role), so a company
    // recommendation has none to make; asking for one only raised "Opportunity unavailable" in the database.
    const opportunityReferences = await legacyOpportunityReferences({admin,userId}, targets.flatMap(row => row.role_id ? [row.id] : []));
    return { ...receipt, opportunityReferences,
      // Each recommendation's target, so a receipt for several items can name each item's own role or company.
      recommendationTargets: targets.map(row => ({ recommendationId: row.id, roleId: row.role_id, companyWorkspaceId: row.company_workspace_id })),
      roleIds: [...new Set(targets.flatMap(row => row.role_id ? [row.role_id] : []))],
      companyWorkspaceIds: [...new Set(targets.flatMap(row => row.company_workspace_id ? [row.company_workspace_id] : []))],
      ...(roles.error ? { roleReadError: "The write completed, but its role IDs could not be read. Read the saved opportunities for their role IDs." } : {}) };
  }
  return data;
}

/** A recommendation is published when Harper commits to it. Each employer's card goes with it as it is on
 * record, so the reply can rest on what makes the company worth moving for. Publishing never waits on research:
 * a missing or stale overview and old hiring signals are prepared after the response and reach the person's card
 * and the next read (docs/career-recommendation-speed-design-ko.md 3.3). */
export async function readPublishedCompanyOverviews(owner: Owner, recommendationIds: unknown, signal?: AbortSignal, alreadyRead?: Set<string>,
  /** The caller's read of these recommendations' role_id and company_workspace_id, when it has one. */
  recommendations?: PromiseLike<{ data: unknown; error: unknown }>) {
  const ids = Array.isArray(recommendationIds) ? recommendationIds.filter((id): id is string => typeof id === "string") : [];
  if (!ids.length) return undefined;
  const rows = await (recommendations ?? matchingTable(owner.admin, "talent_opportunity_recommendation")
    .select("role_id,company_workspace_id").eq("talent_id", owner.userId).in("id", ids));
  if (rows.error) return "Employer cards could not be read for this write.";
  const targets = ((rows.data ?? []) as { role_id: string | null; company_workspace_id: string | null }[])
    .map(row => row.role_id ? { kind: "role", id: row.role_id } : { kind: "company_workspace", id: row.company_workspace_id! });
  const { readCompanyProjections } = await import("../resources/companyData");
  const overviews = await Promise.all(targets.map(async target => {
    try {
      const projections = await readCompanyProjections(owner, [target as any], { mode: "detail", signal });
      return [...projections.values()];
    } catch (error) {
      signal?.throwIfAborted();
      return [];
    }
  }));
  const employers = new Map(overviews.flat().map(company => [company.companyRef.id, company.name] as const));
  // Every employer is still brought up to date, after the response; only the cards this request already showed are left out.
  if (employers.size) runDetached("published employers", async () => {
    const { prepareCompanies, COMPANY_PREPARATION_TIMEOUT_MS } = await import("../companies/fill");
    await prepareCompanies(owner, [...employers.keys()], { budgetMs: COMPANY_PREPARATION_TIMEOUT_MS });
  });
  const unseen = [...employers.keys()].filter(id => !alreadyRead?.has(id));
  const cards = unseen.length ? await renderCompanyCards(owner.admin, unseen, { userId: owner.userId, signal }) : new Map<string, string>();
  const text = unseen.flatMap(id => {
    const card = cards.get(id);
    if (!card) return [];
    alreadyRead?.add(id);
    return [`${employers.get(id) || "Employer"} — company_workspace:${id}\n${card}`];
  }).join("\n\n");
  return text || undefined;
}

export async function readCareerMatchingIndexSnapshot(args: Owner) {
  const [matches, runs] = await Promise.all([
    matchingTable(args.admin, "talent_matchings")
      .select("id,title,revision")
      .eq("talent_id", args.userId)
      .is("archived_at", null)
      .order("updated_at", { ascending: false })
      .limit(7),
    matchingTable(args.admin, "external_recommendation_runs")
      .select("id,matching_id,status")
      .eq("talent_id", args.userId)
      .eq("variant", "career_agent")
      .in("status", ["queued", "running", "partial"])
      .order("created_at", { ascending: false })
      .limit(7),
  ]);
  for (const r of [matches, runs])
    if (r.error) throw new Error(r.error.message);
  const text = [
    `Active matchings (${listCoverage(Math.min(matches.data?.length ?? 0, 6), (matches.data?.length ?? 0) > 6)}):`,
    ...(matches.data ?? []).slice(0, 6).map(
      (m: any) => `- ${m.title}; matchingId: ${m.id}; matching metadata revision: ${m.revision}`
    ),
    `Active searches (${listCoverage(Math.min(runs.data?.length ?? 0, 6), (runs.data?.length ?? 0) > 6)}):`,
    ...(runs.data ?? []).slice(0, 6).map(
      (r: any) =>
        `- Search ${r.id}; ${r.status}; matching ${r.matching_id ?? "company follow"}`
    ),
  ].join("\n");
  return { text, soleMatchingId: matches.data?.length === 1 ? String(matches.data[0].id) : undefined };
}

export async function readCareerMatchingIndex(args: Owner) {
  return (await readCareerMatchingIndexSnapshot(args)).text;
}

export async function readExternalEvaluation(
  args: Owner & { runId: string; cursor?: string; limit?: number }
) {
  const { data: run, error } = await matchingTable(
    args.admin,
    "external_recommendation_runs"
  )
    .select("*")
    .eq("talent_id", args.userId)
    .eq("id", args.runId)
    .eq("variant", "career_agent")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!run) return { runId: args.runId, source: "external", status: "not_found", error: "No search with this runId is available to this user. Read list_matchings for available searches; matchingId identifies a list, not a search run." };
  const receipt = {
    runId: run.id,
    matchingId: run.matching_id ?? undefined,
    status: run.status,
    source: "external",
    roleIds: run.candidate_role_ids,
    runs: [run],
    failures: run.metrics?.errors ?? [],
    error: run.error,
  };
  try {
    // A search shows options not yet recommended; existing recommendations are read with their own tool.
    // The search's own result (searchOutput.ts) shows the options with their employers.
    return { ...receipt, previouslyRecommendedOmitted: true,
      ...(await readExternalEvaluationResults({ ...args, excludePreviouslyRecommended: true })) };
  } catch (error) {
    // The stored evaluation outcome survives a failure to read this page.
    return {
      ...receipt,
      evaluationReadError:
        error instanceof Error ? error.message : String(error),
    };
  }
}
