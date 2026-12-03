import { readCompanyResumeFiles } from "@/lib/career/roleMaterials/company";
import { resolveRoleSharedMaterials, projectRoleMaterialDocuments } from "@/lib/career/roleMaterials/store";
import { projectCompanyPublicExtras, projectCompanyPublicProfile, projectCompanyPublicProfileFromDetail } from "../publicProfile";
import { readOrgCandidateDetail } from "../candidatePreview.server";
import { isOrgCandidateProfilePreview } from "../candidatePreview";
import { projectOrgCandidateDetailForAgent } from "./candidatePreviewRead";
import { isCompanyVisibleRole } from "@/lib/org/roleVisibility";
import { memoOrgRead, withOrgReadScope } from "../requestScope.server";
import { readOpsCompatibleContacts } from "@/lib/companyTalentRequests/readOpsCompatible";
import { getCompanyInternalRoleRecord } from "@/lib/companyInternalRole";
import type { User } from "@supabase/supabase-js";
import { readOrgRoleAccess, scopeOrgRoleQuery, assertOrgTeamRoleAccess, visibleOrgRoleIds } from "@/lib/org/teamAccess";
import { companyAgentIsCorrespondence, companyAgentReadsCompanyMemory } from "@/lib/agentContacts/companyScope";
import {
  fetchOrgBoard,
  fetchOrgTalentDetail,
  OrgHttpError,
  type OrgBoardItem,
  type OrgRole,
} from "@/lib/org/server";
import { fetchRoleForOrgAgent } from "@/lib/org/agent/store";
import { buildReadTalentResponseGuide } from "@/lib/org/agent/talentResponseGuide";
import {
  getOrgAgentPipelineBucket,
  humanizeOrgCompanyIntroStatus,
  humanizeOrgEmploymentType,
  humanizeOrgMembershipRole,
  humanizeOrgProgressKind,
  humanizeOrgRoleStatus,
  humanizeOrgStage,
  humanizeOrgWorkMode,
  isOrgRoleActivelyHiring,
} from "@/lib/org/pipelineStage";
import type {
  OrgAgentMoreDataKind,
  OrgAgentReadAudience,
} from "@/lib/org/agent/types";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { hasOrgWorkspaceAccessBypass } from "@/lib/org/access";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { summarizeCompanyTalentRequestStatus } from "@/lib/companyTalentRequests/status";
import { normalizeOrgRoleCriteria } from "@/lib/org/roleCriteria";
import { fetchOrgProcessClosureNotifications } from "@/lib/org/processClosureNotification";
import { resolveTalentLocation } from "@/lib/talentLocation";
import { roleStartOwnsRole } from "@/lib/org/roleStart/ownership";
import { DEFAULT_INTRO_SEARCH_DAYS, DEFAULT_INTRO_SEARCH_HOUR, parseIntroSearchDays, parseIntroSearchHour } from "@/lib/org/introSearchSchedule";
import { companyProgressText } from "@/lib/org/progressText";
import { readOrgCandidateSaves } from "@/lib/org/candidateSaved.server";
import { countsTowardDecision } from "@/lib/org/inboxPagination";
import { CANDIDATE_LINK_INTRO_FACT } from "@/lib/org/candidateLinkIntro";

export { serializeOrgAgentMoreData } from "@/lib/org/agent/promptFormat";

export type OrgAgentAdminClient = ReturnType<typeof getSupabaseAdmin>;

export type OrgAgentRole = OrgRole & {
  hasMemory?: boolean;
  /** A role start Role: reference people come only through the web 참고 인물 box. */
  roleStart?: true;
  promotionDemand?: { level: string; reason: string; updatedAt: string; validUntil: string } | null;
};

export type OrgAgentRoleInclude =
  | "criteria"
  | "description"
  | "memory"
  | "pipeline";

export type OrgAgentPipelineRoleCounts = {
  active: number;
  complete: boolean;
  ended: number;
  /** 연결을 요청할 후보, by the inbox rule (saved left out). */
  intro: number;
  requested: number;
  /** 연결을 기다리는 후보, by the inbox rule (saved left out). */
  waiting: number;
  saved: number;
  /** Harper가 확인 중: a number only. */
  reviewing: number;
};

export type OrgAgentMoreDataFieldState = {
  complete: boolean;
  oversized: boolean;
  truncated: boolean;
};

export type OrgAgentMoreDataToolResult = Omit<OrgAgentMoreDataResult, "requestedKinds"> & {
  requestedKinds: Array<OrgAgentMoreDataKind | "matching_runs" | "company_memory" | "hiring_brief_history" | "teams" | "decisions">;
  teams?: Array<{teamId:string;name:string}>;
  roleSearch?: import("@/lib/companyFirstSearch/agenticSearch").RoleSearchRead;
  companyMemory?: import("./companyMemory").CompanyMemoryRead;
  decisions?: import("./companyDecisions").CompanyDecisionRead;
  hiringBriefHistory?: import("../hiringBriefHistory").HiringBriefHistoryRead;
  matchingRuns?: import("@/lib/companyFirstSearch/history").MatchingRunHistory;
};

export type OrgAgentMoreDataResult = {
  companyDetails?: {
    complete: boolean;
    fields: Record<string, OrgAgentMoreDataFieldState>;
    values: Record<string, unknown>;
  };
  members?: {
    complete: boolean;
    items: Array<{
      email: string | null;
      name: string | null;
      role: string;
      userId: string;
    }>;
    returnedCount: number;
    totalCount: number;
  };
  requestedKinds: OrgAgentMoreDataKind[];
  workspaceMemory?: {
    complete: boolean;
    content: string | null;
    exists: boolean;
    truncated: boolean;
  };
};

type RecommendationRow = {
  created_at: string;
  feedback: string | null;
  feedback_at: string | null;
  opportunity_type?: string | null;
  fit_reasons: unknown;
  fit_summary: string | null;
  id: string;
  processed_stage: string | null;
  rank: number | null;
  recommended_at: string;
  role_id: string;
  saved_stage: string | null;
  talent_id: string;
  tradeoffs: unknown;
  updated_at: string;
};

type TalentRow = {
  bio?: string | null;
  current_location?: string | null;
  email: string | null;
  headline: string | null;
  location?: string | null;
  name: string | null;
  user_id: string;
};

type ProgressRow = {
  text: string;
  created_at: string;
  kind: string;
  metadata: unknown;
  recommendation_id: string | null;
  role_id: string;
  talent_id: string;
};

const RECOMMENDATION_FIELDS =
  "id, talent_id, role_id, fit_summary, fit_reasons, feedback, feedback_at, opportunity_type, processed_stage, saved_stage, tradeoffs, rank, recommended_at, created_at, updated_at";

function text(value: unknown) {
  return String(value ?? "").trim();
}

function clip(value: unknown, maxLength: number) {
  const valueText = text(value);
  return valueText.length > maxLength
    ? `${valueText.slice(0, maxLength - 1)}…`
    : valueText;
}

function compactProgressText(row: Pick<ProgressRow, "kind" | "text">) {
  return clip(companyProgressText(row.kind, row.text), row.kind === "org_candidate_activity" ? 2_000 : 700);
}

/**
 * #105: the stage-change projection (talent_progress_audiences) appends the
 * team's stop or accept reason to the stored text as "\n이유: …". A run that can
 * write to the candidate side reads the stage change without it.
 */
export function correspondenceProgressText(row: Pick<ProgressRow, "kind" | "text">, correspondence: boolean) {
  const text = compactProgressText(row);
  if (!correspondence || row.kind !== "org_stage_change") return text;
  const reason = text.search(/\n(수락 )?이유:/);
  return reason < 0 ? text : text.slice(0, reason);
}

function companyProgressDetails(row: Pick<ProgressRow, "kind" | "metadata">) {
  if (row.kind === "company_followup") {
    const meta = objectValue(row.metadata);
    return { event: meta.eventType, scheduledAt: meta.dueAt, previousScheduledAt: meta.previousDueAt,
      sentAt: meta.sentAt ?? null, importedFromLegacy: meta.importedFromLegacy === true,
      contactRef: meta.followupId ? `followup:${meta.followupId}` : null };
  }
  if (row.kind !== "org_candidate_activity") return null;
  const requestContext = clip(objectValue(row.metadata).requestContext, 500);
  return requestContext ? { requestContext } : null;
}

function integer(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(Math.max(Math.trunc(parsed), min), max)
    : fallback;
}

function unique(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map(text).filter(Boolean)));
}

function stringList(value: unknown, maxItems = 6) {
  if (Array.isArray(value)) {
    return value.map(text).filter(Boolean).slice(0, maxItems);
  }
  if (typeof value === "string") {
    try {
      return stringList(JSON.parse(value), maxItems);
    } catch {
      return [clip(value, 300)];
    }
  }
  return [];
}

function compactJson(value: unknown, maxLength: number) {
  if (value === null || value === undefined) return null;
  const serialized =
    typeof value === "string" ? value : JSON.stringify(value, null, 0);
  return clip(serialized, maxLength) || null;
}

async function fetchTalentsById(args: {
  admin: OrgAgentAdminClient;
  includeProfile?: boolean;
  talentIds: string[];
}) {
  const talentIds = unique(args.talentIds);
  if (talentIds.length === 0) return new Map<string, TalentRow>();
  const fields = args.includeProfile
    ? "user_id, name, email, headline, bio, location, current_location"
    : "user_id, name, email, headline, location, current_location";
  const { data, error } = await (args.admin.from("talent_users" as any) as any)
    .select(fields)
    .in("user_id", talentIds)
    .is("deleted_at", null);
  if (error) throw error;
  return new Map(
    ((data ?? []) as TalentRow[]).map((row) => [row.user_id, row])
  );
}

/** The visible internal Role rows, before their criteria, memory and start state are joined. */
function readOrgAgentRoleRows(args: {
  admin: OrgAgentAdminClient;
  user: User;
  workspaceId: string;
}) {
  return memoOrgRead(args.admin, ["agent-role-rows", args.workspaceId, args.user.id, args.user.email], async () => {
  const access = await readOrgRoleAccess(args);
  let query = (args.admin.from("company_roles" as any) as any)
    .select(
      "role_id, company_workspace_id, company_internal_roles(team_id, is_harper_tailored_role), company_role_assignees(company_users(email)), name, external_jd_url, description, salary_range, status, type, location_text, work_mode, created_at, updated_at"
    )
    .eq("company_workspace_id", args.workspaceId)
    .eq("source_type", "internal")
    .not("is_expired", "is", true)
    .order("updated_at", { ascending: false })
    .order("role_id", { ascending: true });
  query = scopeOrgRoleQuery(query, access);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []).filter(isCompanyVisibleRole) as Array<{
    company_internal_roles: { team_id: string | null } | null;
    company_workspace_id: string;
    created_at: string;
    description: string | null;
    external_jd_url: string | null;
    location_text: string | null;
    name: string;
    role_id: string;
    salary_range: string | null;
    status: string | null;
    type: string[] | null;
    updated_at: string;
    work_mode: string | null;
  }>;
  return rows;
  });
}

/** IDs of the Roles this caller can see; readers that need only these need not wait for the details. */
export async function fetchOrgAgentRoleIds(args: {
  admin: OrgAgentAdminClient;
  user: User;
  workspaceId: string;
}) {
  return (await readOrgAgentRoleRows(args)).map((row) => row.role_id);
}

export async function fetchOrgAgentRoles(args: {
  admin: OrgAgentAdminClient;
  user: User;
  workspaceId: string;
}) {
  return memoOrgRead(args.admin, ["agent-roles", args.workspaceId, args.user.id, args.user.email], async () => {
  const rows = await readOrgAgentRoleRows(args);
  const roleIds = rows.map((row) => row.role_id);
  const [internalResult, memoryResult, sessions] = await Promise.all([
    roleIds.length > 0
      ? (args.admin.from("company_internal_roles" as any) as any)
          .select("role_id, request, criteria, is_company_first_search, is_promote, is_anonymous, promotion_demand, intro_search_date, intro_search_time")
          .in("role_id", roleIds)
      : Promise.resolve({ data: [], error: null }),
    roleIds.length > 0
      ? (args.admin.from("company_memories" as any) as any)
          .select("role_id, content")
          .eq("company_workspace_id", args.workspaceId)
          .in("role_id", roleIds)
      : Promise.resolve({ data: [], error: null }),
    // Best effort: without it the context is simply as before.
    roleIds.length > 0
      ? Promise.resolve()
          .then(() =>
            (args.admin.from("company_role_start_sessions" as any) as any)
              .select("role_id, phase, updated_at, refined_answers, first_candidates, pending_question")
              .in("role_id", roleIds)
          )
          .then((result: { data?: unknown[] | null }) => result.data ?? [])
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  if (internalResult.error) throw internalResult.error;
  if (memoryResult.error) throw memoryResult.error;
  const requestByRoleId = new Map<string, string | null>(
    (
      (internalResult.data ?? []) as Array<{
        request: string | null;
        role_id: string;
      }>
    ).map((row) => [row.role_id, text(row.request) || null])
  );
  const criteriaByRoleId = new Map(
    (
      (internalResult.data ?? []) as Array<{
        criteria: unknown;
        role_id: string;
      }>
    ).map((row) => [row.role_id, normalizeOrgRoleCriteria(row.criteria)])
  );
  const scheduleByRoleId = new Map(
    ((internalResult.data ?? []) as Array<{ role_id: string; is_company_first_search: boolean | null; is_promote: boolean | null; is_anonymous: boolean | null; promotion_demand?: OrgAgentRole["promotionDemand"]; intro_search_date: string[]; intro_search_time: number }>).map(
      (row) => [row.role_id, row]
    )
  );
  // Role start only: these Roles take reference people from the web box, not the chat.
  // Absent for every other Role (its context is unchanged).
  const roleStartIds = new Set<string>();
  {
    for (const row of (sessions ?? []) as Array<{
      role_id: string;
      phase: string | null;
      updated_at: string;
      refined_answers: number | null;
      first_candidates: unknown[] | null;
      pending_question: unknown;
    }>) {
      // Done Roles keep the box; a flow that cannot move forward hands back to the chat.
      const owns = roleStartOwnsRole({
        phase: row.phase ?? "",
        updatedAt: row.updated_at,
        refinedAnswers: row.refined_answers ?? undefined,
        firstCandidates: row.first_candidates ?? undefined,
        pendingQuestion: row.pending_question,
      });
      if (row.phase === "done" || owns) roleStartIds.add(row.role_id);
    }
  }
  const memoryRoleIds = new Set(
    (
      (memoryResult.data ?? []) as Array<{
        content: string;
        role_id: string;
      }>
    ).flatMap((row) => (text(row.content) ? [row.role_id] : []))
  );
  return rows
    .map(
      (row): OrgAgentRole => ({
        teamId: getCompanyInternalRoleRecord(row.company_internal_roles)?.team_id ?? null,
        criteria: criteriaByRoleId.get(row.role_id) ?? [],
        createdAt: row.created_at,
        description: row.description ?? null,
        employmentTypes: Array.isArray(row.type) ? row.type : [],
        externalJdUrl: row.external_jd_url ?? null,
        isCompanyFirstSearch: scheduleByRoleId.get(row.role_id)?.is_company_first_search === true,
        isPromote: scheduleByRoleId.get(row.role_id)?.is_promote === true,
        isAnonymous: scheduleByRoleId.get(row.role_id)?.is_anonymous === true,
        promotionDemand: scheduleByRoleId.get(row.role_id)?.promotion_demand ?? null,
        introSearchDate: parseIntroSearchDays(scheduleByRoleId.get(row.role_id)?.intro_search_date) ?? DEFAULT_INTRO_SEARCH_DAYS,
        introSearchTime: parseIntroSearchHour(scheduleByRoleId.get(row.role_id)?.intro_search_time) ?? DEFAULT_INTRO_SEARCH_HOUR,
        hasMemory: memoryRoleIds.has(row.role_id),
        ...(roleStartIds.has(row.role_id) ? { roleStart: true as const } : {}),
        locationText: row.location_text ?? null,
        name: row.name,
        request: requestByRoleId.get(row.role_id) ?? null,
        roleId: row.role_id,
        salaryRange: row.salary_range ?? null,
        status: row.status ?? null,
        updatedAt: row.updated_at,
        workMode: row.work_mode ?? null,
        workspaceId: row.company_workspace_id,
      })
    )
    .sort((left, right) => {
      const hiring =
        Number(isOrgRoleActivelyHiring(right.status)) -
        Number(isOrgRoleActivelyHiring(left.status));
      if (hiring !== 0) return hiring;
      const updated = right.updatedAt.localeCompare(left.updatedAt);
      if (updated !== 0) return updated;
      const title = left.name.localeCompare(right.name, "ko");
      return title || left.roleId.localeCompare(right.roleId);
    });
  });
}

async function assertRoleInWorkspace(args: {
  admin: OrgAgentAdminClient;
  user: User;
  includeCriteria?: boolean;
  includeMemory?: boolean;
  roleId: string;
  workspaceId: string;
}) {
  const roleId = text(args.roleId);
  if (!roleId) throw new OrgHttpError(400, "roleId is required");
  await assertOrgTeamRoleAccess({ ...args, roleId });
  return fetchRoleForOrgAgent({
    admin: args.admin,
    includeCriteria: args.includeCriteria,
    includeMemory: args.includeMemory,
    roleId,
    workspaceId: args.workspaceId,
  });
}

function compactBoardItem(
  item: OrgBoardItem,
  options?: { includeProfilePicture?: boolean }
) {
  return {
    candidate: {
      email: item.talent.email,
      headline: item.talent.headline,
      name: item.talent.name ?? item.talent.email ?? item.talentId,
      ...(options?.includeProfilePicture
        ? { profilePicture: item.talent.profilePicture }
        : {}),
      talentId: item.talentId,
    },
    criteriaEvaluations: item.criteriaEvaluations,
    fitSummary: clip(item.fitSummary, 400) || null,
    capabilities: item.capabilities,
    companyIntroStatus: item.companyIntro
      ? humanizeOrgCompanyIntroStatus(item.companyIntro)
      : null,
    // 후보자 링크 (#1): free, and connected without asking the candidate.
    ...(item.companyIntro?.candidateLink ? { candidateLink: CANDIDATE_LINK_INTRO_FACT } : {}),
    recommendationId: item.recommendationId,
    recommendedAt: item.recommendedAt,
    role: {
      name: item.roleName,
      roleId: item.roleId,
    },
    stage: item.stage,
    source: item.source,
    updatedAt: item.updatedAt,
  };
}

async function fetchVisibleOrgAgentBoard(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  countReviewing?: boolean;
  /** Stage and identity only; skips fit details, meetings and closure notices. */
  lean?: boolean;
  recommendationIds?: string[] | null;
  roleId?: string | null;
  user: User;
  workspaceId: string;
}) {
  const audience = args.audience ?? "caller";
  // Slack turns can be executed by an installer or an internal fallback user.
  // Removing the bypass-bearing email keeps membership identity but prevents
  // that service actor from enabling accepted/archived internal stages.
  const audienceUser =
    audience === "company_safe"
      ? ({ ...args.user, email: undefined } as User)
      : args.user;
  const board = await fetchOrgBoard({
    admin: args.admin,
    countReviewing: args.countReviewing,
    includeInternalStages: audience === "caller",
    includeProfileLabels: false,
    includeTalentFirstCapacity: false,
    lean: args.lean,
    recommendationIds: args.recommendationIds,
    roleId: args.roleId,
    user: audienceUser,
    workspaceId: args.workspaceId,
  });
  // Keep the caller's narrower shared reader scope on the board projection.
  const allowedRoleIds = await visibleOrgRoleIds(args);
  if (allowedRoleIds === null) return board;
  const allowed = new Set(allowedRoleIds);
  return { ...board, items: board.items.filter(item => allowed.has(item.roleId)),
    stages: board.stages.filter(stage => !stage.roleId || allowed.has(stage.roleId)) };
}

function getBoardStageLabel(
  board: Awaited<ReturnType<typeof fetchVisibleOrgAgentBoard>>,
  item: OrgBoardItem
) {
  const custom = board.stages.find(
    (stage) =>
      stage.id === item.stage && (!stage.roleId || stage.roleId === item.roleId)
  );
  return humanizeOrgStage(item.stage, custom?.label);
}

export async function fetchOrgAgentPipelineSnapshot(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  /**
   * Counts and the recent identity/stage index only. The returned items carry
   * no fit details, criterion grades or meetings; read_talent/read_role read those.
   */
  lean?: boolean;
  recentLimit?: number;
  roleId?: string | null;
  roles?: OrgAgentRole[];
  /** The visible Role IDs, when the caller has them before the Role details. */
  roleIds?: string[];
  user: User;
  workspaceId: string;
}) {
  const roles: Array<Pick<OrgAgentRole, "roleId">> =
    args.roles ?? args.roleIds?.map((roleId) => ({ roleId })) ?? (await fetchOrgAgentRoles(args));
  const selectedRoleId = text(args.roleId);
  const scopedRoles = selectedRoleId
    ? roles.filter((role) => role.roleId === selectedRoleId)
    : roles;
  if (selectedRoleId && scopedRoles.length === 0) {
    throw new OrgHttpError(404, "Role not found");
  }
  const roleIds = scopedRoles.map((role) => role.roleId);
  const emptyCounts = new Map<string, OrgAgentPipelineRoleCounts>(
    roleIds.map((roleId) => [
      roleId,
      {
        active: 0,
        complete: true,
        ended: 0,
        intro: 0,
        requested: 0,
        waiting: 0,
        saved: 0,
        reviewing: 0,
      },
    ])
  );
  if (roleIds.length === 0) {
    return {
      _visibleItems: [] as OrgBoardItem[],
      availableStages: [],
      countsByRoleId: emptyCounts,
      recentComplete: true,
      recentItems: [],
      returnedItems: 0,
      totalRecommendations: 0,
    };
  }

  // The full board and the recent-activity reads do not depend on each other.
  const boardPromise = fetchVisibleOrgAgentBoard({
    admin: args.admin,
    audience: args.audience,
    countReviewing: true,
    lean: args.lean,
    roleId: selectedRoleId || null,
    user: args.user,
    workspaceId: args.workspaceId,
  });
  boardPromise.catch(() => undefined);
  const [
    countResult,
    recommendationActivityResult,
    progressResult,
    tagResult,
  ] = await Promise.all([
    (args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any)
      .select("id", { count: "exact", head: true })
      .in("role_id", roleIds),
    (args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any)
      .select("id, talent_id, role_id, updated_at")
      .in("role_id", roleIds)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1_000),
    (args.admin.from("talent_progress" as any) as any)
      .select("id, recommendation_id, role_id, talent_id, created_at")
      .in("role_id", roleIds)
      .eq("open_to_company", true)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1_000),
    (args.admin.from("talent_opportunity_tag" as any) as any)
      .select("id, opportunity_id, talent_id, updated_at")
      .in("opportunity_id", roleIds)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1_000),
  ]);
  for (const result of [
    countResult,
    recommendationActivityResult,
    progressResult,
    tagResult,
  ]) {
    if (result.error) throw result.error;
  }

  let auxiliaryComplete =
    (progressResult.data ?? []).length < 1_000 &&
    (tagResult.data ?? []).length < 1_000;
  const activityByRecommendationId = new Map<string, string>();
  const activityByTalentRole = new Map<string, string>();
  for (const row of (progressResult.data ?? []) as Array<{
    created_at: string;
    recommendation_id: string | null;
    role_id: string;
    talent_id: string;
  }>) {
    if (row.recommendation_id) {
      const current = activityByRecommendationId.get(row.recommendation_id);
      if (!current || row.created_at > current) {
        activityByRecommendationId.set(row.recommendation_id, row.created_at);
      }
    }
    const key = `${row.talent_id}:${row.role_id}`;
    const current = activityByTalentRole.get(key);
    if (!current || row.created_at > current) {
      activityByTalentRole.set(key, row.created_at);
    }
  }
  for (const row of (tagResult.data ?? []) as Array<{
    opportunity_id: string;
    talent_id: string;
    updated_at: string;
  }>) {
    const key = `${row.talent_id}:${row.opportunity_id}`;
    const current = activityByTalentRole.get(key);
    if (!current || row.updated_at > current) {
      activityByTalentRole.set(key, row.updated_at);
    }
  }

  type ActivityRecommendationRow = {
    id: string;
    role_id: string;
    talent_id: string;
    updated_at: string;
  };
  const activityRecommendationRows = [
    ...((recommendationActivityResult.data ??
      []) as ActivityRecommendationRow[]),
  ];
  const latestRecommendationByTalentRole = new Map<
    string,
    ActivityRecommendationRow
  >();
  for (const row of activityRecommendationRows) {
    const key = `${row.talent_id}:${row.role_id}`;
    const existing = latestRecommendationByTalentRole.get(key);
    if (
      !existing ||
      row.updated_at > existing.updated_at ||
      (row.updated_at === existing.updated_at && row.id > existing.id)
    ) {
      latestRecommendationByTalentRole.set(key, row);
    }
  }

  // A tag or progress event can make an old recommendation relevant even when
  // it is outside the newest recommendation page. Resolve only the first 100
  // active talent-role keys, then visibility-check stable recommendation IDs.
  const activeTalentRoleKeys = [...activityByTalentRole.entries()]
    .sort(
      ([leftKey, leftAt], [rightKey, rightAt]) =>
        rightAt.localeCompare(leftAt) || rightKey.localeCompare(leftKey)
    )
    .slice(0, 100)
    .map(([key]) => key);
  const unresolvedKeys = activeTalentRoleKeys.filter(
    (key) => !latestRecommendationByTalentRole.has(key)
  );
  if (unresolvedKeys.length > 0) {
    const unresolvedTalentIds = unique(
      unresolvedKeys.map((key) => key.slice(0, key.lastIndexOf(":")))
    );
    const { data: supplementalData, error: supplementalError } = await (
      args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any
    )
      .select("id, talent_id, role_id, updated_at")
      .in("role_id", roleIds)
      .in("talent_id", unresolvedTalentIds)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(800);
    if (supplementalError) throw supplementalError;
    if ((supplementalData ?? []).length >= 800) auxiliaryComplete = false;
    const unresolvedSet = new Set(unresolvedKeys);
    for (const row of (supplementalData ?? []) as ActivityRecommendationRow[]) {
      const key = `${row.talent_id}:${row.role_id}`;
      if (!unresolvedSet.has(key)) continue;
      const existing = latestRecommendationByTalentRole.get(key);
      if (
        !existing ||
        row.updated_at > existing.updated_at ||
        (row.updated_at === existing.updated_at && row.id > existing.id)
      ) {
        latestRecommendationByTalentRole.set(key, row);
      }
      activityRecommendationRows.push(row);
    }
  }

  const activityAtByRecommendationId = new Map<string, string>();
  for (const row of activityRecommendationRows) {
    const key = `${row.talent_id}:${row.role_id}`;
    const activityAt = [
      row.updated_at,
      activityByRecommendationId.get(row.id),
      activityByTalentRole.get(key),
    ]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1)!;
    const current = activityAtByRecommendationId.get(row.id);
    if (!current || activityAt > current) {
      activityAtByRecommendationId.set(row.id, activityAt);
    }
  }
  for (const [recommendationId, activityAt] of activityByRecommendationId) {
    const current = activityAtByRecommendationId.get(recommendationId);
    if (!current || activityAt > current) {
      activityAtByRecommendationId.set(recommendationId, activityAt);
    }
  }
  for (const key of activeTalentRoleKeys) {
    const recommendation = latestRecommendationByTalentRole.get(key);
    const activityAt = activityByTalentRole.get(key);
    if (!recommendation || !activityAt) continue;
    const current = activityAtByRecommendationId.get(recommendation.id);
    if (!current || activityAt > current) {
      activityAtByRecommendationId.set(recommendation.id, activityAt);
    }
  }

  const recentLimit = integer(args.recentLimit, 20, 1, 40);
  const activityRecommendationIds = [...activityAtByRecommendationId.entries()]
    .sort(
      ([leftId, leftAt], [rightId, rightAt]) =>
        rightAt.localeCompare(leftAt) || rightId.localeCompare(leftId)
    )
    .slice(0, 1_000)
    .map(([recommendationId]) => recommendationId);
  const activityVisibleItems: OrgBoardItem[] = [];
  let activityRecommendationIdsExhausted =
    activityRecommendationIds.length === 0;
  let activityUniqueVisibleCount = 0;
  // The full board holds every visible recommendation when the Roles have no
  // more than its 800-row read. A larger pipeline checks the first page of
  // recently active IDs while the full board is still being read.
  const boardHasEveryRecommendation =
    countResult.count != null && countResult.count <= 800;
  const firstActivityPagePromise =
    !boardHasEveryRecommendation && activityRecommendationIds.length > 0
      ? fetchVisibleOrgAgentBoard({
          admin: args.admin,
          audience: args.audience,
          lean: args.lean,
          recommendationIds: activityRecommendationIds.slice(0, 100),
          roleId: selectedRoleId || null,
          user: args.user,
          workspaceId: args.workspaceId,
        })
      : null;
  firstActivityPagePromise?.catch(() => undefined);
  const board = await boardPromise;
  const totalRecommendations = countResult.count ?? board.items.length;
  auxiliaryComplete &&=
    board.dependencyCompleteness?.connectedProgress === true &&
    board.dependencyCompleteness?.customStages === true &&
    board.dependencyCompleteness?.tags === true;
  const countsComplete = totalRecommendations <= 800 && auxiliaryComplete;
  const countsByRoleId = new Map<string, OrgAgentPipelineRoleCounts>(
    roleIds.map((roleId) => [
      roleId,
      {
        active: 0,
        complete: countsComplete,
        ended: 0,
        intro: 0,
        requested: 0,
        waiting: 0,
        saved: 0,
        reviewing: board.reviewingCountByRoleId?.[roleId] ?? 0,
      },
    ])
  );
  // Waiting and to request follow the inbox rule, the same numbers the
  // company sees on Home, the inbox, the To-do, Slack and email.
  const savedItems = await readOrgCandidateSaves(
    args.admin as any,
    args.workspaceId,
    board.items
  );
  for (const item of savedItems) {
    const counts = countsByRoleId.get(item.roleId);
    const bucket = getOrgAgentPipelineBucket(item.stage);
    if (!counts) continue;
    if (item.savedAt) counts.saved += 1;
    if (!bucket) continue;
    if (bucket === "waiting" && !countsTowardDecision(item, "pending_connection")) continue;
    if (bucket === "intro" && !countsTowardDecision(item, "company_intro")) continue;
    counts[bucket] += 1;
  }

  const boardItemByRecommendationId = new Map(
    board.items.map((item) => [item.recommendationId, item])
  );
  for (
    let offset = 0;
    offset < activityRecommendationIds.length;
    offset += 100
  ) {
    const pageIds = activityRecommendationIds.slice(offset, offset + 100);
    for (const id of pageIds) {
      const item = boardItemByRecommendationId.get(id);
      if (item) activityVisibleItems.push(item);
    }
    const missingIds = boardHasEveryRecommendation
      ? []
      : pageIds.filter((id) => !boardItemByRecommendationId.has(id));
    if (offset === 0 && firstActivityPagePromise) {
      const page = await firstActivityPagePromise;
      activityVisibleItems.push(
        ...page.items.filter(
          (item) => !boardItemByRecommendationId.has(item.recommendationId)
        )
      );
    } else if (missingIds.length > 0) {
      const page = await fetchVisibleOrgAgentBoard({
        admin: args.admin,
        audience: args.audience,
        lean: args.lean,
        recommendationIds: missingIds,
        roleId: selectedRoleId || null,
        user: args.user,
        workspaceId: args.workspaceId,
      });
      activityVisibleItems.push(...page.items);
    }
    activityRecommendationIdsExhausted =
      offset + 100 >= activityRecommendationIds.length;
    const uniqueVisibleKeys = new Set(
      activityVisibleItems.map((item) => `${item.talentId}:${item.roleId}`)
    );
    activityUniqueVisibleCount = uniqueVisibleKeys.size;
    if (activityUniqueVisibleCount >= recentLimit) break;
  }

  const deduped = new Map<
    string,
    ReturnType<typeof compactBoardItem> & {
      activityAt: string;
      stageLabel: string;
    }
  >();
  const visibleItemByRecommendationId = new Map<string, OrgBoardItem>();
  for (const item of [...board.items, ...activityVisibleItems]) {
    visibleItemByRecommendationId.set(item.recommendationId, item);
  }
  for (const item of visibleItemByRecommendationId.values()) {
    const key = `${item.talentId}:${item.roleId}`;
    const activityAt = [
      item.updatedAt,
      activityByRecommendationId.get(item.recommendationId),
      activityByTalentRole.get(key),
    ]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1)!;
    const candidate = {
      ...compactBoardItem(item),
      activityAt,
      stageLabel: getBoardStageLabel(board, item),
    };
    const existing = deduped.get(key);
    if (
      !existing ||
      candidate.activityAt > existing.activityAt ||
      (candidate.activityAt === existing.activityAt &&
        candidate.recommendationId > existing.recommendationId)
    ) {
      deduped.set(key, candidate);
    }
  }
  const recentItems = [...deduped.values()]
    .sort(
      (left, right) =>
        right.activityAt.localeCompare(left.activityAt) ||
        right.recommendationId.localeCompare(left.recommendationId)
    )
    .slice(0, recentLimit);

  return {
    _visibleItems: board.items,
    availableStages: board.stages.map((stage) => ({
      id: stage.id,
      label: humanizeOrgStage(stage.id, stage.label),
      roleId: stage.roleId ?? null,
      sortOrder: stage.sortOrder,
    })),
    countsByRoleId,
    recentComplete:
      activityUniqueVisibleCount >= recentLimit ||
      (totalRecommendations <= 1_000 &&
        auxiliaryComplete &&
        activityRecommendationIdsExhausted),
    recentItems,
    returnedItems: recentItems.length,
    totalRecommendations,
  };
}

export async function fetchRecentOrgAgentRecommendations(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  limit?: number;
  user: User;
  workspaceId: string;
}) {
  const snapshot = await fetchOrgAgentPipelineSnapshot({
    ...args,
    recentLimit: args.limit,
  });
  return Object.assign(snapshot.recentItems, {
    recentComplete: snapshot.recentComplete,
    returnedItems: snapshot.returnedItems,
  });
}

function addProfileSearchMatch(args: {
  label: string;
  matches: Map<string, string[]>;
  queryLower: string;
  talentId: string;
  values: unknown[];
}) {
  const value = args.values.map(text).filter(Boolean).join(" | ");
  const normalized = value.toLocaleLowerCase();
  const matchIndex = normalized.indexOf(args.queryLower);
  if (matchIndex < 0) return;
  const start = Math.max(0, matchIndex - 80);
  const end = Math.min(value.length, matchIndex + args.queryLower.length + 140);
  const snippet = `${start > 0 ? "…" : ""}${value.slice(start, end)}${
    end < value.length ? "…" : ""
  }`;
  const current = args.matches.get(args.talentId) ?? [];
  if (current.length < 3) {
    current.push(`${args.label}: ${snippet}`);
    args.matches.set(args.talentId, current);
  }
}

async function findOrgAgentProfileMatches(args: {
  admin: OrgAgentAdminClient;
  query: string;
  talentIds: string[];
}) {
  const queryLower = text(args.query).toLocaleLowerCase();
  const matches = new Map<string, string[]>();
  if (!queryLower || args.talentIds.length === 0) return matches;

  const chunks: string[][] = [];
  for (let index = 0; index < args.talentIds.length; index += 100) {
    chunks.push(args.talentIds.slice(index, index + 100));
  }
  const results = await Promise.all(
    chunks.map(async (talentIds) => {
      const [talents, educationResult, experienceResult, extrasResult] =
        await Promise.all([
          fetchTalentsById({
            admin: args.admin,
            includeProfile: true,
            talentIds,
          }),
          (args.admin.from("talent_educations" as any) as any)
            .select("talent_id, school, degree, field, description, memo")
            .in("talent_id", talentIds)
            .limit(1_000),
          (args.admin.from("talent_experiences" as any) as any)
            .select(
              "talent_id, company_name, role, company_location, description, memo"
            )
            .in("talent_id", talentIds)
            .limit(1_000),
          (args.admin.from("talent_extras" as any) as any)
            .select("talent_id, content")
            .in("talent_id", talentIds)
            .limit(1_000),
        ]);
      if (educationResult.error) throw educationResult.error;
      if (experienceResult.error) throw experienceResult.error;
      if (extrasResult.error) throw extrasResult.error;
      return {
        educations: (educationResult.data ?? []) as Array<
          Record<string, unknown>
        >,
        experiences: (experienceResult.data ?? []) as Array<
          Record<string, unknown>
        >,
        extras: (extrasResult.data ?? []) as Array<Record<string, unknown>>,
        talents,
      };
    })
  );

  for (const result of results) {
    for (const [talentId, talent] of result.talents) {
      addProfileSearchMatch({
        label: "profile",
        matches,
        queryLower,
        talentId,
        values: [talent.bio],
      });
    }
    for (const education of result.educations) {
      addProfileSearchMatch({
        label: "education",
        matches,
        queryLower,
        talentId: text(education.talent_id),
        values: [
          education.school,
          education.degree,
          education.field,
          education.description,
          education.memo,
        ],
      });
    }
    for (const experience of result.experiences) {
      addProfileSearchMatch({
        label: "experience",
        matches,
        queryLower,
        talentId: text(experience.talent_id),
        values: [
          experience.company_name,
          experience.role,
          experience.company_location,
          experience.description,
          experience.memo,
        ],
      });
    }
    for (const extraRow of result.extras) {
      for (const extra of projectCompanyPublicExtras(extraRow.content)) {
        addProfileSearchMatch({
          label: "extra",
          matches,
          queryLower,
          talentId: text(extraRow.talent_id),
          values: [extra.title, extra.date, extra.description],
        });
      }
    }
  }
  return matches;
}

export async function getOrgAgentTalents(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  currentCompanyStageId?: string | null;
  includeProfilePicture?: boolean;
  limit?: number;
  limitCap?: number;
  offset?: number;
  query?: string | null;
  roleId?: string | null;
  searchProfile?: boolean;
  user: User;
  workspaceId: string;
}) {
  const queryText = text(args.query);
  const queryLower = queryText.toLocaleLowerCase();
  const currentCompanyStageId = text(args.currentCompanyStageId);
  const limitCap = integer(args.limitCap, 20, 1, 200);
  const limit = integer(args.limit, 10, 1, limitCap);
  const offset = integer(args.offset, 0, 0, 10_000);
  const board = await fetchVisibleOrgAgentBoard({
    admin: args.admin,
    audience: args.audience,
    roleId: text(args.roleId) || null,
    user: args.user,
    workspaceId: args.workspaceId,
  });
  const profileMatches =
    args.searchProfile && queryText
      ? await findOrgAgentProfileMatches({
          admin: args.admin,
          query: queryText,
          talentIds: unique(board.items.map((item) => item.talentId)),
        })
      : new Map<string, string[]>();
  const rows = board.items
    .filter((item) => {
      if (currentCompanyStageId && item.stage !== currentCompanyStageId) {
        return false;
      }
      if (!queryLower) return true;
      return (
        profileMatches.has(item.talentId) ||
        [
          item.talent.name,
          item.talent.email,
          item.talent.headline,
          item.talentId,
          item.roleName,
          item.roleId,
        ]
          .map((value) => text(value).toLocaleLowerCase())
          .some((value) => value.includes(queryLower))
      );
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const page = rows.slice(offset, offset + limit);
  return {
    hasMore: rows.length > offset + limit,
    items: page.map((item) => ({
      ...compactBoardItem(item, {
        includeProfilePicture: args.includeProfilePicture,
      }),
      currentCompanyStage: {
        id: item.stage,
        label: getBoardStageLabel(board, item),
      },
      ...(profileMatches.has(item.talentId) && {
        profileMatches: profileMatches.get(item.talentId),
      }),
      stageLabel: getBoardStageLabel(board, item),
    })),
    limit,
    offset,
    selectedStage: currentCompanyStageId || null,
    total: rows.length,
  };
}

const HARPER_SHARED_INFORMATION_FIELDS = [
  { key: "next_scope", label: "원하는 다음 역할" },
  { key: "location", label: "선호 근무 지역·방식" },
  { key: "team_style_fit", label: "선호하는 회사·팀 조건" },
  { key: "must_haves", label: "꼭 있어야 하는 조건" },
  { key: "deal_breakers", label: "피하고 싶은 조건" },
] as const;

function hasSensitiveCompensationText(value: string) {
  return /연봉|급여|보상|희망\s*금액|salary|compensation|base\s*pay|total\s*comp|₩|\$|만원|억원|원\s*(이상|이하|정도)/i.test(
    value
  );
}

function hasSensitivePersonalText(value: string) {
  return /성별|남성|여성|인종|민족|결혼|임신|출산|가족|자녀|종교|정치|장애|질병|건강|병력|성적\s*지향|gender|sex\b|race|ethnicity|marital|pregnan|child|family|religion|politic|disabilit|medical|health|sexual\s+orientation/i.test(
    value
  );
}

function safePreferenceValue(value: unknown) {
  const sentences = text(value)
    .split(/(?<=[.!?。！？])\s+|\n+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter(
      (item) =>
        !hasSensitiveCompensationText(item) && !hasSensitivePersonalText(item)
    );
  return clip(sentences.join(" "), 600) || null;
}

function formatRequestTimestamp(value: unknown) {
  const formatted = formatLlmDateTime(value);
  return formatted === "-" ? null : formatted;
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readCompanyTalentRequestProjection(args: {
  admin: OrgAgentAdminClient;
  includeResumeAvailability?: boolean;
  roleById: Map<string, OrgAgentRole>;
  talentId: string;
  workspaceId: string;
}) {
  const [historyResult, documentsResult] = await Promise.all([
    readOpsCompatibleContacts((hasOpsColumn) => {
      let query = (args.admin.from("company_talent_requests" as any) as any)
        .select(
          "id, role_id, expects_document, request_context, workflow_status, intent, resume_stage, response_disposition, expires_at, created_at, updated_at, approved_at, delivery_subject, delivery_body, draft_revision, talent_source_message_id, document_id, deliveries:contact_queue(scheduled_at, sent_at, cancelled_at, status, last_error, payload, type)"
        );
      if (hasOpsColumn) query = query.eq("ops_only", false);
      return query
        .eq("company_workspace_id", args.workspaceId)
        .eq("talent_id", args.talentId)
        .in("role_id", [...args.roleById.keys()])
        .order("created_at", { ascending: false })
        .limit(5);
    }),
    args.includeResumeAvailability === false ? Promise.resolve({ data: [], error: null }) : (args.admin.from("talent_documents" as any) as any)
      .select("id, is_public, is_primary")
      .or("origin_type.is.null,origin_type.neq.harper_generated_resume")
      .eq("talent_id", args.talentId)
      .eq("kind", "resume")
      .eq("is_primary", true)
      .limit(1),
  ]);
  if (historyResult.error) throw historyResult.error;
  if (documentsResult.error) throw documentsResult.error;
  const historyRows = (historyResult.data ?? []) as Array<
    Record<string, unknown>
  >;
  const responseMessageIds = unique(
    historyRows.map((row) => text(row.talent_source_message_id))
  );
  const responseDocumentIds = unique(
    historyRows.map((row) => text(row.document_id))
  );
  const [responseMessagesResult, responseDocumentsResult] = await Promise.all([
    responseMessageIds.length > 0
      ? (args.admin.from("talent_messages" as any) as any)
          .select("id, created_at")
          .in("id", responseMessageIds)
      : Promise.resolve({ data: [], error: null }),
    responseDocumentIds.length > 0
      ? (args.admin.from("talent_documents" as any) as any)
          .select("id, created_at")
          .or("origin_type.is.null,origin_type.neq.harper_generated_resume")
          .in("id", responseDocumentIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (responseMessagesResult.error) throw responseMessagesResult.error;
  if (responseDocumentsResult.error) throw responseDocumentsResult.error;
  const responseReceivedAtById = new Map<string, unknown>(
    [
      ...((responseMessagesResult.data ?? []) as Array<
        Record<string, unknown>
      >),
      ...((responseDocumentsResult.data ?? []) as Array<
        Record<string, unknown>
      >),
    ].map((row) => [text(row.id), row.created_at])
  );
  const primary = (documentsResult.data ?? [])[0] as
    | { id: string; is_public: boolean }
    | undefined;
  return {
    requestHistory: historyRows.map((row) => {
      const candidateDelivery = Array.isArray(row.deliveries)
        ? row.deliveries.find(
            (item) => text(item?.type) === "company_request_candidate_delivery"
          )
        : null;
      const companyDelivery = Array.isArray(row.deliveries)
        ? row.deliveries.find(
            (item) => text(item?.type) === "company_request_company_delivery"
          )
        : null;
      const workflowStatus = text(row.workflow_status);
      const role = args.roleById.get(text(row.role_id));
      const roleIsOpen = role
        ? !["ended", "deleted"].includes(text(role.status))
        : null;
      const cancellation = objectValue(
        objectValue(candidateDelivery?.payload).cancellation
      );
      const responseMessageId = text(row.talent_source_message_id);
      const responseDocumentId = text(row.document_id);
      const statusSummary = summarizeCompanyTalentRequestStatus({
        candidate_delivery_status: text(candidateDelivery?.status),
        candidate_delivery_error: text(candidateDelivery?.last_error),
        candidate_cancellation_source: text(cancellation.source),
        candidate_sent_at: text(candidateDelivery?.sent_at),
        company_delivery_status: text(companyDelivery?.status),
        company_sent_at: text(companyDelivery?.sent_at),
        expires_at: text(row.expires_at),
        expects_document: Boolean(row.expects_document),
        has_candidate_response: Boolean(
          responseMessageId || responseDocumentId
        ),
        role_is_open: roleIsOpen,
        workflow_status: workflowStatus,
      });
      return {
        approvedAt: formatRequestTimestamp(row.approved_at),
        at: formatRequestTimestamp(
          candidateDelivery?.sent_at ?? row.created_at
        ),
        cancelable:
          workflowStatus === "draft" ||
          (["queued", "failed"].includes(text(candidateDelivery?.status)) &&
            ["queued", "failed"].includes(workflowStatus)),
        candidateEmailBody: text(row.delivery_body) || null,
        candidateEmailScheduledAt: formatRequestTimestamp(
          candidateDelivery?.scheduled_at
        ),
        candidateEmailSentAt: formatRequestTimestamp(
          candidateDelivery?.sent_at
        ),
        candidateEmailState: statusSummary.candidateEmail,
        candidateEmailSubject: text(row.delivery_subject) || null,
        candidateResponseReceivedAt: formatRequestTimestamp(
          responseReceivedAtById.get(responseMessageId || responseDocumentId)
        ),
        candidateResponseState: statusSummary.candidateResponse,
        companyRelayScheduledAt: formatRequestTimestamp(
          companyDelivery?.scheduled_at
        ),
        companyRelayedAt: formatRequestTimestamp(companyDelivery?.sent_at),
        companyRelayState: statusSummary.companyRelay,
        createdAt: formatRequestTimestamp(row.created_at),
        deliveryStatus: text(candidateDelivery?.status),
        draftBody: workflowStatus === "draft" ? text(row.delivery_body) : null,
        draftRevision:
          workflowStatus === "draft" ? Number(row.draft_revision ?? 0) : null,
        draftSubject:
          workflowStatus === "draft" ? text(row.delivery_subject) : null,
        label: "회사 연락",
        requestId: text(row.id),
        roleId: text(row.role_id),
        roleName: role?.name ?? null,
        scheduledAt: formatRequestTimestamp(candidateDelivery?.scheduled_at),
        status: statusSummary.status,
        topic: text(row.request_context),
        updatedAt: formatRequestTimestamp(row.updated_at),
      };
    }),
    resumeAvailability: primary
      ? primary.is_public
        ? {
            available: true,
            guidance: "후보자 상세에서 확인 가능한 이력서 파일이 있습니다.",
          }
        : {
            available: false,
            guidance:
              "이력서 파일은 있으나 현재 회사 프로필 공개 대상은 아닙니다.",
          }
      : {
          available: false,
          guidance:
            "현재 후보자 프로필에서 확인 가능한 이력서 파일이 없습니다.",
        },
  };
}

async function readMeetingScheduleProjection(args: {
  admin: OrgAgentAdminClient;
  roleById: Map<string, OrgAgentRole>;
  roleIds: string[];
  talentId: string;
  workspaceId: string;
}) {
  if (args.roleIds.length === 0) return [];
  // The active round, its delivery and the Calendar status come with the schedule in one read.
  const scheduleResult = await (
    args.admin.from("meeting_schedules" as any) as any
  )
    .select(
      "id,role_id,active_round_id,status,title,duration_minutes,confirmed_start_at,confirmed_end_at,updated_at,source_refs," +
        "active_round:meeting_schedule_rounds!meeting_schedules_active_round_id_fkey(id,status,delivery_queue_id,submitted_at,meeting_config_snapshot,updated_at," +
        "delivery:contact_queue!meeting_schedule_rounds_delivery_queue_id_fkey(id,scheduled_at,sent_at,cancelled_at,status))," +
        "calendar_events:meeting_schedule_calendar_events(schedule_id,status)"
    )
    .eq("company_workspace_id", args.workspaceId)
    .eq("talent_id", args.talentId)
    .in("role_id", args.roleIds)
    .order("updated_at", { ascending: false })
    .limit(5);
  if (scheduleResult.error) throw scheduleResult.error;
  const one = (value: unknown) =>
    (Array.isArray(value) ? value[0] : value) as Record<string, unknown> | null | undefined;
  const schedules = (scheduleResult.data ?? []) as Array<
    Record<string, unknown>
  >;
  const roundById = new Map<string, Record<string, unknown>>();
  const deliveryById = new Map<string, Record<string, unknown>>();
  const calendarById = new Map<string, string>();
  for (const schedule of schedules) {
    const round = one(schedule.active_round);
    if (round) roundById.set(text(round.id), round);
    const delivery = one(round?.delivery);
    if (delivery) deliveryById.set(text(delivery.id), delivery);
    // One Calendar event per schedule (a one-to-one relation comes back as an object).
    const event = one(schedule.calendar_events);
    if (event) calendarById.set(text(event.schedule_id), event.status as string);
  }

  return schedules.map((schedule) => {
    const round = roundById.get(text(schedule.active_round_id));
    const delivery = deliveryById.get(text(round?.delivery_queue_id));
    const config =
      round?.meeting_config_snapshot &&
      typeof round.meeting_config_snapshot === "object" &&
      !Array.isArray(round.meeting_config_snapshot)
        ? (round.meeting_config_snapshot as Record<string, unknown>)
        : {};
    const sentAt = formatRequestTimestamp(delivery?.sent_at);
    const scheduledAt = formatRequestTimestamp(delivery?.scheduled_at);
    const cancelled = Boolean(delivery?.cancelled_at);
    const deliveryStatus = text(delivery?.status);
    const conversational = Boolean((schedule.source_refs as any)?.coordination);
    const calendarStatus=calendarById.get(text(schedule.id));
    const invitationState = conversational
      ? calendarStatus === "cancelled" ? "Calendar 일정 취소 완료"
        : ["created","created_without_meet"].includes(calendarStatus??"") ? "Calendar 초대 제출 완료"
        : calendarStatus === "failed" ? "Calendar 처리 실패"
        : calendarStatus === "creating" ? "Calendar 처리 중"
        : "Calendar 초대 미제출"
      : sentAt
      ? "후보자에게 일정 선택 안내를 보냄"
      : cancelled || deliveryStatus === "cancelled"
        ? "일정 선택 안내를 보내기 전에 취소함"
        : deliveryStatus === "failed"
          ? "일정 선택 안내를 보내지 못함"
          : deliveryStatus === "processing"
            ? "후보자에게 일정 선택 안내를 보내는 중"
            : scheduledAt
              ? "후보자에게 일정 선택 안내를 보낼 예정"
              : "후보자에게 보낼 일정 선택 안내를 준비 중";
    const confirmedStartAt = formatRequestTimestamp(
      schedule.confirmed_start_at
    );
    const coordinationState = schedule.status === "cancelled" ? "미팅 취소됨" : confirmedStartAt
      ? "미팅 시간이 확정됨"
      : round?.submitted_at
        ? "후보자가 가능한 시간을 선택함"
        : conversational ? "에이전트 간 일정 조율 중" : sentAt
          ? "후보자의 시간 선택을 기다리는 중"
          : scheduledAt
            ? "일정 선택 안내 발송을 기다리는 중"
            : "일정 조율을 준비 중";
    return {
      canReviseCandidateContext:
        !sentAt && !cancelled && ["queued", "failed"].includes(deliveryStatus),
      confirmedEndAt: formatRequestTimestamp(schedule.confirmed_end_at),
      confirmedStartAt,
      coordinationState,
      durationMinutes: Number(schedule.duration_minutes ?? 0) || null,
      invitationScheduledAt: scheduledAt,
      invitationSentAt: sentAt,
      invitationState,
      scheduleId: text(schedule.id),
      meetingPurpose: text(config.meetingPurpose) || null,
      processStageName: text(config.processStageName) || null,
      roleName: args.roleById.get(text(schedule.role_id))?.name ?? null,
      title: text(schedule.title) || null,
    };
  });
}

async function readHarperSharedInformation(args: {
  admin: OrgAgentAdminClient;
  talentId: string;
}) {
  const keys = HARPER_SHARED_INFORMATION_FIELDS.map((field) => field.key);
  const { data: rows, error } = await (
    args.admin.from("talent_contexts" as any) as any
  )
    .select("key, content")
    .eq("talent_id", args.talentId)
    .eq("collection", "brief")
    .is("deleted_at", null)
    .in("key", keys);
  if (error) throw error;
  const content = Object.fromEntries(
    (Array.isArray(rows) ? rows : []).map((row) => [row.key, row.content])
  ) as Record<string, unknown>;
  return HARPER_SHARED_INFORMATION_FIELDS.map(({ key, label }) => ({
    key,
    label,
    value: safePreferenceValue(content[key]),
  }));
}

export function buildCompanyIntroTalentRead(items: OrgBoardItem[], progress: ProgressRow[]) {
  if (!items.length || items.some((item) => !item.companyIntro)) throw new Error("Expected visible company-intro items");
  const first = items[0];
  const roleById = new Map(items.map((item) => [item.roleId, item]));
  return {
    candidate: { email: null, headline: first.talent.headline, name: first.talent.name, talentId: first.talentId },
    positions: items.map((item) => ({
      fitReasons: item.fitReasons,
      fitSummary: item.fitSummary, recommendationId: item.recommendationId,
      recommendedAt: item.recommendedAt, roleId: item.roleId, roleName: item.roleName,
      candidateAccepted: false, closed: ["closed", "passed"].includes(item.companyIntro!.status), processClosureNotification: null,
      stage: item.stage, stageLabel: humanizeOrgStage(item.stage),
      talentMemo: null, tradeoffs: null, updatedAt: item.updatedAt,
      capabilities: item.capabilities,
      criteriaEvaluations: item.criteriaEvaluations,
      ...(item.companyIntro?.recommendationReason !== undefined
        ? { recommendationReason: item.companyIntro.recommendationReason } : {}),
      ...(item.companyIntro?.candidateLink ? { candidateLink: CANDIDATE_LINK_INTRO_FACT } : {}),
      companyIntroStatus: item.companyIntro!.status,
      introCloseReason: item.companyIntro!.closeReason ?? null,
      talentDecisionAt: item.companyIntro!.talentDecisionAt ?? null,
      introRequestedAt: item.companyIntro!.requestedAt,
      candidateSentAt: item.companyIntro!.candidateSentAt,
      harperRecommendation: item.companyIntro!.harperRecommendation ?? null,
    })),
    profile: null, profileIncluded: false,
    responseGuide: "이 조회는 회사에 공개된 추천·제안 기록만 제공한다. 후보자의 열람 여부와 관심 표현 여부는 제공되지 않아 알 수 없다. 이는 열람하지 않았다거나 관심을 보이지 않았다는 뜻이 아니다. 이력서·연락처·비공개 Career 정보도 포함하지 않는다. Harper 선추천의 앱 카드 생성과 추천 이메일 발송은 회사가 요청한 연결 발송과 별개다. 확인되는 시각만 근거로 설명하며, 기록이 없다는 이유로 미발송을 확정하지 않는다.",
    // These sources were not read by this restricted projection. Null is not
    // an observed empty history, and must not imply no response or contact.
    harperSharedInformation: null, meetingHistory: null, requestHistory: null,
    resumeAvailability: { available: false, guidance: "제안 수락 전에는 비공개 이력서를 조회할 수 없어요. 후보자가 직접 공유하도록 요청하는 연락과는 별개예요." },
    recentProgress: progress.filter((row) => row.talent_id === first.talentId && roleById.has(row.role_id) && ["internal_followup_sent", "company_followup", "candidate_contact_preferences_changed", "company_intro_decision"].includes(row.kind)).map((row) => ({
      at: row.created_at, kind: humanizeOrgProgressKind(row.kind),
      metadata: row.kind === "candidate_contact_preferences_changed" ? {
        futureInternalRecommendationsEnabled: objectValue(row.metadata).internalRecommendationEnabled,
        newCompanyMatchingProfilesAllowed: objectValue(row.metadata).profileVisibility === "open_to_matches",
        existingIntroDecisionChanged: false,
      } : companyProgressDetails(row), recommendationId: row.recommendation_id,
      roleId: row.role_id, roleName: roleById.get(row.role_id)!.roleName,
      text: compactProgressText(row) || null,
    })),
  };
}

async function storedFollowupsForTalent(args: { admin: OrgAgentAdminClient; user: User; workspaceId: string; talentId: string; roleId?: string | null }) {
  const { listCompanyFollowups } = await import("@/lib/companyTalentRequests/followups");
  try { return await listCompanyFollowups({ ...args, status: "pending", limit: 10 }); }
  catch { return { available: false }; }
}

async function readOrgAgentTalentFromPairs(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  includeProfile?: boolean;
  progressLimit?: number;
  progressOffset?: number;
  roleId?: string | null;
  talentId: string;
  user: User;
  workspaceId: string;
}) {
  const talentId = text(args.talentId);
  if (!talentId) throw new OrgHttpError(400, "talentId is required");
  const exactRoleId = text(args.roleId);
  const readPairIds = (roleIds: string[]) =>
    Promise.all([
      (args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any)
        .select("id")
        .eq("talent_id", talentId)
        .in("role_id", roleIds)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(100),
      (args.admin.from("talent_progress" as any) as any)
        .select("recommendation_id")
        .eq("talent_id", talentId)
        .in("role_id", roleIds)
        .eq("open_to_company", true)
        .not("recommendation_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(50),
      (args.admin.from("company_intro_candidates" as any) as any)
        .select("id, recommendation_id, role_id, status, talent_decision_at")
        .eq("talent_id", talentId)
        .in("role_id", roleIds)
        .in("status", ["ready", "awaiting_talent", "connecting", "closed", "passed"])
        .or("close_reason.is.null,close_reason.neq.route_replaced")
        .limit(100),
    ]);
  // After the pair IDs, the visibility read and the pair details need nothing else,
  // so with an exact Role they start before the Role list is back. The board checks
  // access and the Role itself; nothing is returned until the Role list confirms it.
  const startPairReads = ([recommendationIdResult, progressRecommendationIdResult, introResult]: Awaited<ReturnType<typeof readPairIds>>) => {
    if (introResult.error) throw introResult.error;
    const introRows = (introResult.data ?? []) as Array<{ id: string; recommendation_id: string | null; role_id: string; status?: string | null; talent_decision_at?: string | null }>;
    if (recommendationIdResult.error) throw recommendationIdResult.error;
    if (progressRecommendationIdResult.error) {
      throw progressRecommendationIdResult.error;
    }
    const candidateRecommendationIds = unique([
      ...(progressRecommendationIdResult.data ?? []).map(
        (row: { recommendation_id: string | null }) => row.recommendation_id
      ),
      ...(recommendationIdResult.data ?? []).map((row: { id: string }) => row.id),
    ]).slice(0, 100);
    // These read by the candidate and the candidate's recommendation IDs, not by the
    // board's answer, so they run while visibility is checked. Only the visible
    // recommendations among them are used below.
    const pairDetailsPromise = Promise.all([
      candidateRecommendationIds.length
        ? (args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any)
            .select(RECOMMENDATION_FIELDS)
            .in("id", candidateRecommendationIds)
            .order("updated_at", { ascending: false })
            .limit(100)
        : Promise.resolve({ data: [], error: null }),
      fetchTalentsById({
        admin: args.admin,
        includeProfile: Boolean(args.includeProfile),
        talentIds: [talentId],
      }),
      candidateRecommendationIds.length
        ? (args.admin.from("talent_opportunity_recommendation" as any) as any)
            .select("id, agent_introduction_root_id")
            .eq("talent_id", talentId)
            .in("id", candidateRecommendationIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    pairDetailsPromise.catch(() => undefined);
    // Use an ID-scoped visibility read instead of the newest-800 board page.
    // This keeps a recommendation discoverable after a recent progress/tag
    // event even when the recommendation itself is old.
    const boardPromise = fetchVisibleOrgAgentBoard({
      admin: args.admin,
      audience: args.audience,
      recommendationIds: [...candidateRecommendationIds, ...introRows.map((row) => `company-intro:${row.id}`)],
      roleId: exactRoleId || null,
      user: args.user,
      workspaceId: args.workspaceId,
    });
    boardPromise.catch(() => undefined);
    return { introRows, pairDetailsPromise, boardPromise };
  };
  const followupsPromise = storedFollowupsForTalent(args);
  const exactPairReads = exactRoleId ? readPairIds([exactRoleId]).then(startPairReads) : null;
  exactPairReads?.catch(() => undefined);
  const roles = await fetchOrgAgentRoles(args);
  const roleById = new Map(roles.map((role) => [role.roleId, role]));
  if (exactRoleId && !roleById.has(exactRoleId)) {
    throw new OrgHttpError(404, "Role not found");
  }
  const relevantRoleIds = exactRoleId ? [exactRoleId] : [...roleById.keys()];
  if (relevantRoleIds.length === 0) {
    throw new OrgHttpError(404, "Talent not found in this workspace");
  }
  const { introRows, pairDetailsPromise, boardPromise } =
    await (exactPairReads ?? readPairIds(relevantRoleIds).then(startPairReads));
  const board = await boardPromise;
  const visibleItems = board.items.filter((item) => item.talentId === talentId);
  if (visibleItems.length === 0) {
    throw new OrgHttpError(404, "Talent not found in this workspace");
  }
  const visibleIntroItems = visibleItems.filter((item) => item.source === "company_intro");
  // Before acceptance, reuse the company's safe board and authorized public
  // profile projections; do not read private contact, resume or Career memory.
  if (visibleItems.every((item) => item.source === "company_intro")) {
    const visibleIntroIds = new Set(visibleIntroItems.map((item) => item.companyIntro!.id));
    const scopedRows = introRows.filter((row) => visibleIntroIds.has(row.id));
    const progress = scopedRows.length > 0
      ? await (args.admin.from("talent_progress" as any) as any)
          .select("created_at, kind, recommendation_id, role_id, talent_id, text, metadata")
          .eq("talent_id", talentId)
          .in("role_id", scopedRows.map((row) => row.role_id))
          .in("kind", ["internal_followup_sent", "company_followup", "candidate_contact_preferences_changed", "company_intro_decision"])
          .eq("open_to_company", true)
          .order("created_at", { ascending: false })
          .limit(integer(args.progressLimit, 10, 1, 30))
      : { data: [], error: null };
    if (progress.error) throw progress.error;
    const projection = buildCompanyIntroTalentRead(visibleIntroItems, (progress.data ?? []) as ProgressRow[]);
    const contacts = await readCompanyTalentRequestProjection({
      admin: args.admin, talentId, workspaceId: args.workspaceId,
      roleById: new Map([...roleById].filter(([id]) => visibleIntroItems.some((item) => item.roleId === id))),
      includeResumeAvailability: false,
    });
    const detail = args.includeProfile && visibleIntroItems.length > 0
      ? await fetchOrgTalentDetail({ admin: args.admin, user: args.user, workspaceId: args.workspaceId,
          roleId: visibleIntroItems[0].roleId, talentId }) : null;
    return { ...projection, requestHistory: contacts.requestHistory, scheduledFollowups: await followupsPromise,
      ...(detail ? { profileIncluded: true, profile: projectCompanyPublicProfileFromDetail(detail.profile) } : {}) };
  }
  const visibleItemByRecommendationId = new Map(
    visibleItems.filter((item) => item.source !== "company_intro").map((item) => [item.recommendationId, item])
  );
  const recommendationIds = [...visibleItemByRecommendationId.keys()];
  const visibleRoleIds = unique(visibleItems.map((item) => item.roleId));

  const visibleRecommendationIds = new Set(recommendationIds);
  const [pairRecommendations, talentById, pairIntroductions] = await pairDetailsPromise;
  if (pairRecommendations.error) throw pairRecommendations.error;
  if (pairIntroductions.error) throw pairIntroductions.error;
  const recommendationData = ((pairRecommendations.data ?? []) as Array<{ id: string }>)
    .filter((row) => visibleRecommendationIds.has(row.id));
  const introductionResult = {
    data: ((pairIntroductions.data ?? []) as Array<{ id: string }>)
      .filter((row) => visibleRecommendationIds.has(row.id)),
  };
  const introductionByRecommendationId = new Map<string, string | null>(
    (introductionResult.data ?? []).map((row: any) => [row.id, row.agent_introduction_root_id])
  );
  // The company sees the candidate's introduction request and its withdrawal as
  // the agent introduction itself (read_agent_messages), not the candidate's list.
  const introductionRootIds = unique([...introductionByRecommendationId.values()]);
  // Read alongside the history below; it is needed only when the positions are built.
  // A query builder runs only when awaited; Promise.resolve starts it now.
  const introductionRootPromise: Promise<{ data: any[] | null; error: unknown }> = introductionRootIds.length
    ? Promise.resolve((args.admin.from("agent_contact_messages" as any) as any)
        .select("id, created_at, cancelled_at")
        .in("id", introductionRootIds))
    : Promise.resolve({ data: [], error: null });
  introductionRootPromise.catch(() => undefined);
  const recommendations = (recommendationData ?? []) as RecommendationRow[];
  const talent = talentById.get(talentId);
  if (!talent || recommendations.length === 0) {
    throw new OrgHttpError(404, "Talent not found in this workspace");
  }

  const progressLimit = integer(args.progressLimit, 10, 1, 30);
  const progressOffset = integer(args.progressOffset, 0, 0, 100000);
  const visibleIntroIds = new Set(visibleIntroItems.map((item) => item.companyIntro!.id));
  const progressRecommendationIds = unique([
    ...recommendationIds,
    ...introRows
      .filter((row) => visibleIntroIds.has(row.id))
      .map((row) => row.recommendation_id),
  ]);
  let progressQuery = (args.admin.from("talent_progress" as any) as any)
    .select("created_at, kind, recommendation_id, role_id, talent_id, text, metadata")
    .eq("talent_id", talentId)
    .in("role_id", visibleRoleIds)
    .eq("open_to_company", true);
  // A company note can carry a pass reason; not for a run that can contact a candidate.
  if (companyAgentIsCorrespondence(args.admin)) progressQuery = progressQuery.neq("kind", "org_note");
  progressQuery = progressRecommendationIds.length
    ? progressQuery.or(`recommendation_id.is.null,recommendation_id.in.(${progressRecommendationIds.join(",")})`)
    : progressQuery.is("recommendation_id", null);
  const [
    progressResult,
    requestProjection,
    meetingHistory,
    harperSharedInformation,
    processClosureNotifications,
  ] = await Promise.all([
    progressQuery
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(progressOffset, progressOffset + progressLimit),
    readCompanyTalentRequestProjection({
      admin: args.admin,
      roleById: new Map([...roleById].filter(([id]) => visibleRoleIds.includes(id))),
      talentId,
      workspaceId: args.workspaceId,
    }),
    readMeetingScheduleProjection({
      admin: args.admin,
      roleById,
      roleIds: visibleRoleIds,
      talentId,
      workspaceId: args.workspaceId,
    }),
    readHarperSharedInformation({
      admin: args.admin,
      talentId,
    }),
    fetchOrgProcessClosureNotifications({
      admin: args.admin,
      roleIds: visibleRoleIds,
      talentId,
    }),
  ]);
  const introductionRootResult = await introductionRootPromise;
  if (introductionRootResult.error) throw introductionRootResult.error;
  const introductionRootById = new Map<string, { created_at: string; cancelled_at: string | null }>(
    (introductionRootResult.data ?? []).map((row: any) => [row.id, row])
  );
  const { data: progressData, error: progressError } = progressResult;
  if (progressError) throw progressError;
  const visibleProgress = ((progressData ?? []) as ProgressRow[])
    .slice(0, progressLimit)
    .filter(
      (row) =>
        !row.recommendation_id ||
        visibleItemByRecommendationId.has(row.recommendation_id) ||
        (row.kind === "internal_followup_sent" && introRows.some((intro) => intro.recommendation_id === row.recommendation_id && visibleIntroItems.some((item) => item.companyIntro?.id === intro.id)))
    );

  let profile: Record<string, unknown> | null = null;
  if (args.includeProfile) {
    const [experienceResult, educationResult, extrasResult] = await Promise.all(
      [
        (args.admin.from("talent_experiences" as any) as any)
          .select(
            "company_name, role, employment_type, company_location, start_date, end_date, description"
          )
          .eq("talent_id", talentId)
          .order("start_date", { ascending: false, nullsFirst: false }),
        (args.admin.from("talent_educations" as any) as any)
          .select("school, degree, field, start_date, end_date, description")
          .eq("talent_id", talentId)
          .order("start_date", { ascending: false, nullsFirst: false }),
        (args.admin.from("talent_extras" as any) as any)
          .select("content")
          .eq("talent_id", talentId)
          .maybeSingle(),
      ]
    );
    for (const result of [experienceResult, educationResult, extrasResult]) {
      if (result.error) throw result.error;
    }
    profile = projectCompanyPublicProfile({
      bio: talent.bio,
      education: educationResult.data ?? [],
      experiences: experienceResult.data ?? [],
      extras: extrasResult.data?.content,
      location: resolveTalentLocation(talent),
    });
  }

  const roleProfiles = args.includeProfile ? await Promise.all(visibleRoleIds.map(async roleId => {
    const material = await resolveRoleSharedMaterials({ admin: args.admin, userId: talentId, roleId, workspaceId: args.workspaceId });
    if (!material?.profile_snapshot) return { roleId, materialId: null, profile };
    const snapshot = material.profile_snapshot;
    const files = await readCompanyResumeFiles({ admin: args.admin, userId: talentId, material });
    return { roleId, materialId: material.id, profileId: material.profile_id, revision: material.profile_revision,
      profile: { ...projectCompanyPublicProfile({ bio: snapshot.talentUser?.bio, location: snapshot.talentUser?.location ?? snapshot.talentUser?.current_location,
        experiences: snapshot.talentExperiences, education: snapshot.talentEducations, extras: snapshot.talentExtras }), documents: projectRoleMaterialDocuments({ ...material, documents: files.documents }) } };
  })) : [];
  if (roleProfiles.length === 1) profile = roleProfiles[0].profile;
  else if (roleProfiles.some(item => item.materialId)) profile = null;
  const candidateName = talent.name ?? talent.email ?? talentId;
  return {
    candidate: {
      email: talent.email,
      headline: talent.headline,
      name: candidateName,
      talentId,
    },
    positions: [...(visibleIntroItems.length ? buildCompanyIntroTalentRead(visibleIntroItems, []).positions : []), ...recommendations.flatMap((row) => {
      const visibleItem = visibleItemByRecommendationId.get(row.id);
      if (!visibleItem) return [];
      return [
        {
          // What the company screen shows; the candidate's own feedback and saved
          // stage (their private list) stay out of the model input.
          candidateAcceptedAt: row.feedback === "like" ? row.feedback_at : null,
          recommendationOrigin: row.opportunity_type === "intro_request" ? "company_intro_request" : "harper_recommendation",
          agentIntroductionRootId: introductionByRecommendationId.get(row.id) ?? null,
          introductionRequestedAt: introductionRootById.get(introductionByRecommendationId.get(row.id) ?? "")?.created_at ?? null,
          introductionWithdrawnAt: introductionRootById.get(introductionByRecommendationId.get(row.id) ?? "")?.cancelled_at ?? null,
          // The candidate's answer to the company's own Intro request, as the company's Intro list shows it.
          ...(row.opportunity_type === "intro_request"
            ? (() => {
                const intro = introRows.find((candidate) => candidate.recommendation_id === row.id);
                return intro ? { companyIntroStatus: intro.status ?? null, talentDecisionAt: intro.talent_decision_at ?? null } : {};
              })()
            : {}),
          fitReasons: stringList(row.fit_reasons),
          fitSummary: clip(row.fit_summary, 700) || null,
          recommendationId: row.id,
          recommendedAt: row.recommended_at,
          roleId: row.role_id,
          roleName: roleById.get(row.role_id)?.name ?? null,
          candidateAccepted:
            ["like", "positive"].includes(text(row.feedback).toLowerCase()) ||
            ["accepted", "closed"].includes(
              text(row.saved_stage).toLowerCase()
            ),
          closed: text(row.saved_stage).toLowerCase() === "closed",
          // A closure the company kept from the candidate never reaches saved "closed".
          processClosureNotification:
            text(row.saved_stage).toLowerCase() === "closed" || visibleItem.stage === "process_stopped"
              ? (processClosureNotifications.get(row.role_id) ?? {
                  deliveredAt: null,
                  sentChannel: null,
                  status: "not_sent" as const,
                  stoppedAt: null,
                })
              : null,
          stage: visibleItem.stage,
          stageLabel: getBoardStageLabel(board, visibleItem),
          capabilities: visibleItem.capabilities,
          criteriaEvaluations: visibleItem.criteriaEvaluations,
          talentMemo: null,
          tradeoffs: compactJson(row.tradeoffs, 1_000),
          updatedAt: row.updated_at,
        },
      ];
    })],
    profile,
    roleProfiles: roleProfiles.some(item => item.materialId) ? roleProfiles : [],
    profileIncluded: Boolean(args.includeProfile),
    responseGuide: buildReadTalentResponseGuide({
      name: candidateName,
      talentId,
    }),
    harperSharedInformation,
    meetingHistory,
    scheduledFollowups: await followupsPromise,
    recentProgress: visibleProgress.map((row) => ({
      at: row.created_at,
      kind: humanizeOrgProgressKind(row.kind),
      metadata: companyProgressDetails(row),
      recommendationId: row.recommendation_id,
      roleId: row.role_id,
      roleName: roleById.get(row.role_id)?.name ?? null,
      text: correspondenceProgressText(row, companyAgentIsCorrespondence(args.admin)) || null,
    })),
    recentProgressPage: {
      hasMore: ((progressData ?? []) as ProgressRow[]).length > progressLimit,
      limit: progressLimit,
      offset: progressOffset,
    },
    requestHistory: requestProjection.requestHistory,
    resumeAvailability: requestProjection.resumeAvailability,
  };
}

// One read tool shares its permission, workspace and Role reads; the next tool checks again.
export function readOrgAgentTalent(args: Parameters<typeof readOrgAgentTalentFromPairs>[0]) {
  return withOrgReadScope(() => readOrgAgentTalentInScope(args));
}

async function readOrgAgentTalentInScope(args: Parameters<typeof readOrgAgentTalentFromPairs>[0]) {
  try {
    return await readOrgAgentTalentFromPairs(args);
  } catch (error) {
    if (!(error instanceof OrgHttpError) || error.status !== 404) throw error;
    const detail = await readOrgCandidateDetail({ admin: args.admin, user: args.user,
      workspaceId: args.workspaceId, roleId: text(args.roleId) || null, talentId: text(args.talentId) });
    if (isOrgCandidateProfilePreview(detail)) return projectOrgCandidateDetailForAgent(detail, Boolean(args.includeProfile));
    // A badge without a pair can resolve an existing visible pair in another
    // accessible Role. Reuse its normal company-safe history projection.
    return readOrgAgentTalentFromPairs({ ...args, roleId: detail.role.roleId });
  }
}

/** Of these people, the ones who withdrew from Harper (talent_users.deleted_at). */
export async function readWithdrawnTalentIds(admin: OrgAgentAdminClient, talentIds: string[]) {
  if (talentIds.length === 0) return new Set<string>();
  const { data, error } = await (admin.from("talent_users" as any) as any)
    .select("user_id")
    .in("user_id", talentIds)
    .not("deleted_at", "is", null);
  if (error) throw error;
  return new Set<string>(((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id));
}

export function readOrgAgentTalents(args: Parameters<typeof readOrgAgentTalentBatch>[0]) {
  return withOrgReadScope(() => readOrgAgentTalentBatch(args));
}

async function readOrgAgentTalentBatch(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  includeProfile?: boolean;
  progressLimit?: number;
  progressOffset?: number;
  roleId?: string | null;
  talentIds: string[];
  user: User;
  workspaceId: string;
}) {
  const talentIds = unique(args.talentIds);
  if (talentIds.length === 0) {
    throw new OrgHttpError(400, "talentIds is required");
  }

  const byTalentId = new Map<
    string,
    Awaited<ReturnType<typeof readOrgAgentTalent>>
  >();
  const notFoundTalentIds = new Set<string>();
  // Bound concurrency because each candidate read intentionally performs
  // several visibility-scoped reads.
  for (let index = 0; index < talentIds.length; index += 3) {
    const chunk = talentIds.slice(index, index + 3);
    const chunkResults = await Promise.all(
      chunk.map(async (talentId) => {
        try {
          return {
            result: await readOrgAgentTalent({ ...args, talentId }),
            talentId,
          };
        } catch (error) {
          if (
            error instanceof OrgHttpError &&
            error.status === 404 &&
            /Talent not found/.test(error.message)
          ) {
            return { result: null, talentId };
          }
          throw error;
        }
      })
    );
    for (const item of chunkResults) {
      if (item.result) byTalentId.set(item.talentId, item.result);
      else notFoundTalentIds.add(item.talentId);
    }
  }

  const items = talentIds.flatMap((talentId) => {
    const result = byTalentId.get(talentId);
    return result ? [result] : [];
  });
  const missing = talentIds.filter((talentId) => notFoundTalentIds.has(talentId));
  const withdrawn = await readWithdrawnTalentIds(args.admin, missing);
  return {
    items,
    notFoundTalentIds: missing.filter((talentId) => !withdrawn.has(talentId)),
    withdrawnTalentIds: missing.filter((talentId) => withdrawn.has(talentId)),
    requestedCount: talentIds.length,
    returnedCount: items.length,
  };
}

function validateStage(value: string) {
  if (!value) return null;
  if (!/^[a-zA-Z0-9:_-]{1,100}$/.test(value)) {
    throw new OrgHttpError(400, "stage is invalid");
  }
  return value;
}

function fitRoleLongTextResult(result: Record<string, any>) {
  // Leave room for field markers and the compact base role frame inside the
  // 24k serialized read_role ceiling.
  let remaining = 20_000;
  const fields = result.fieldCompleteness as Record<
    string,
    { complete: boolean; included: boolean; truncated: boolean }
  >;
  const roleCriteria = Array.isArray(result.role?.criteria)
    ? result.role.criteria
    : [];
  if (fields.role_criteria?.included) {
    result.role.criteria = roleCriteria.map((item: unknown) => {
      const source =
        item && typeof item === "object" && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : {};
      const name = String(source.name ?? "");
      const criteria = String(source.criteria ?? "");
      const reservedForName = Math.min(name.length, remaining);
      remaining -= reservedForName;
      const available = Math.max(0, remaining);
      const clippedCriteria =
        criteria.length <= available
          ? criteria
          : available > 0
            ? `${criteria.slice(0, Math.max(0, available - 1))}…`
            : null;
      remaining = Math.max(0, remaining - criteria.length);
      if (clippedCriteria !== criteria) {
        fields.role_criteria.complete = false;
        fields.role_criteria.truncated = true;
      }
      return { criteria: clippedCriteria, name };
    });
  }
  const targets = [
    {
      field: fields.role_request,
      get: () => result.role.request,
      set: (value: string | null) => {
        result.role.request = value;
      },
    },
    {
      field: fields.role_memory,
      get: () => result.memory?.content,
      set: (value: string | null) => {
        if (result.memory) result.memory.content = value;
      },
    },
    {
      field: fields.role_description,
      get: () => result.role.description,
      set: (value: string | null) => {
        result.role.description = value;
      },
    },
  ];
  for (const target of targets) {
    if (!target.field?.included) continue;
    const content = String(target.get() ?? "");
    if (content.length <= remaining) {
      remaining -= content.length;
      continue;
    }
    target.set(
      remaining > 0 ? `${content.slice(0, Math.max(0, remaining - 1))}…` : null
    );
    target.field.complete = false;
    target.field.truncated = true;
    remaining = 0;
  }
}

function fitRolePipelineRows(result: Record<string, any>) {
  const longTextLength = [
    result.role?.request,
    result.memory?.content,
    result.role?.description,
  ].reduce((sum, value) => sum + String(value ?? "").length, 0);
  let remaining = Math.max(0, 20_000 - longTextLength);
  const people = Array.isArray(result.people?.items) ? result.people.items : [];
  const selectedPeople: unknown[] = [];
  for (const item of people) {
    const length = serializedValueLength(item);
    if (length > remaining) break;
    remaining -= length;
    selectedPeople.push(item);
  }
  if (selectedPeople.length < people.length) {
    result.people.items = selectedPeople;
    result.people.hasMore = true;
  }
  const updates = Array.isArray(result.recentUpdates)
    ? result.recentUpdates
    : [];
  const selectedUpdates: unknown[] = [];
  for (const item of updates) {
    const length = serializedValueLength(item);
    if (length > remaining) break;
    remaining -= length;
    selectedUpdates.push(item);
  }
  result.recentUpdates = selectedUpdates;
}

export async function readOrgAgentRole(args: {
  admin: OrgAgentAdminClient;
  audience?: OrgAgentReadAudience;
  exactTitle?: string | null;
  include?: OrgAgentRoleInclude[];
  peopleLimit?: number;
  peopleOffset?: number;
  recentUpdateLimit?: number;
  roleId?: string | null;
  stage?: string | null;
  user: User;
  workspaceId: string;
}): Promise<any> {
  const include = new Set<OrgAgentRoleInclude>(args.include ?? []);
  let roleId = text(args.roleId);
  if (!roleId) {
    const exactTitle = text(args.exactTitle).toLocaleLowerCase();
    if (!exactTitle) {
      throw new OrgHttpError(400, "roleId or exactTitle is required");
    }
    const roles = await fetchOrgAgentRoles(args);
    const matches = roles.filter(
      (role) => text(role.name).toLocaleLowerCase() === exactTitle
    );
    if (matches.length !== 1) {
      return {
        candidates: matches.slice(0, 10).map((role) => ({
          name: role.name,
          roleId: role.roleId,
        })),
        matchStatus: matches.length === 0 ? "not_found" : "ambiguous",
      };
    }
    roleId = matches[0]!.roleId;
  }
  const role = await assertRoleInWorkspace({
    admin: args.admin,
    user: args.user,
    includeCriteria: include.has("criteria"),
    includeMemory: include.has("memory"),
    roleId,
    workspaceId: args.workspaceId,
  });
  const peopleLimit = integer(args.peopleLimit, 10, 1, 20);
  const peopleOffset = integer(args.peopleOffset, 0, 0, 200);
  const recentUpdateLimit = integer(args.recentUpdateLimit, 10, 0, 20);
  const stage = validateStage(text(args.stage));
  const baseRole = {
    isCompanyFirstSearch: role.isCompanyFirstSearch,
    introSearchDate: role.introSearchDate,
    introSearchTime: role.introSearchTime,
    employmentTypes: role.employmentTypes.map(humanizeOrgEmploymentType),
    externalJdUrl: role.externalJdUrl,
    locationText: role.locationText,
    name: role.name,
    roleId: role.roleId,
    salaryRange: role.salaryRange,
    status: humanizeOrgRoleStatus(role.status),
    updatedAt: role.updatedAt,
    workMode: humanizeOrgWorkMode(role.workMode),
  };
  const result: Record<string, unknown> = {
    fieldCompleteness: {
      role_criteria: {
        complete: include.has("criteria"),
        included: include.has("criteria"),
        truncated: false,
      },
      role_description: {
        complete: include.has("description"),
        included: include.has("description"),
        truncated: false,
      },
      role_memory: {
        complete: include.has("memory"),
        included: include.has("memory"),
        truncated: false,
      },
      role_request: {
        complete: include.has("criteria"),
        included: include.has("criteria"),
        truncated: false,
      },
    },
    included: [...include],
    role: {
      ...baseRole,
      ...(include.has("criteria") ? { criteria: role.criteria } : {}),
      ...(include.has("criteria") ? { request: role.request } : {}),
      ...(include.has("description") ? { description: role.description } : {}),
    },
    ...(include.has("memory")
      ? { memory: { content: role.memory, exists: role.hasMemory } }
      : {}),
  };

  fitRoleLongTextResult(result as Record<string, any>);

  if (!include.has("pipeline")) return result;

  const snapshot = await fetchOrgAgentPipelineSnapshot({
    admin: args.admin,
    audience: args.audience,
    recentLimit: 20,
    roleId: role.roleId,
    roles: [
      {
        ...role,
        hasMemory: role.hasMemory,
      },
    ],
    user: args.user,
    workspaceId: args.workspaceId,
  });
  const allItems = [...snapshot._visibleItems].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt)
  );
  const filteredItems = stage
    ? allItems.filter((item) => item.stage === stage)
    : allItems;
  const peopleItems = filteredItems.slice(
    peopleOffset,
    peopleOffset + peopleLimit
  );
  const visibleRecommendationIds = new Set(
    allItems.map((item) => item.recommendationId)
  );
  const visibleTalentIds = new Set(allItems.map((item) => item.talentId));
  let recentProgressQuery = (args.admin.from("talent_progress" as any) as any)
    .select("created_at, kind, recommendation_id, role_id, talent_id, text, metadata")
    .eq("role_id", role.roleId)
    .eq("open_to_company", true)
    .in("talent_id", [...visibleTalentIds]);
  if (companyAgentIsCorrespondence(args.admin)) recentProgressQuery = recentProgressQuery.neq("kind", "org_note");
  const [progressResult, stageMeetingDefaultsResult] = await Promise.all([
    recentUpdateLimit > 0 && visibleTalentIds.size > 0
      ? recentProgressQuery
          .order("created_at", { ascending: false })
          .limit(Math.max(recentUpdateLimit * 5, 50))
      : Promise.resolve({ data: [], error: null }),
    (args.admin.from("ops_matching_role_stages" as any) as any)
      .select(
        "id, meeting_purpose, meeting_duration_minutes, meeting_candidate_message"
      )
      .eq("role_id", role.roleId),
  ]);
  if (progressResult.error) throw progressResult.error;
  if (stageMeetingDefaultsResult.error) {
    throw stageMeetingDefaultsResult.error;
  }
  const stageMeetingDefaultsById = new Map<string, Record<string, any>>(
    (stageMeetingDefaultsResult.data ?? []).map((row: any) => [
      `custom:${text(row.id)}`,
      row,
    ])
  );
  const visibleProgress = ((progressResult.data ?? []) as ProgressRow[])
    .filter((row) =>
      row.recommendation_id
        ? visibleRecommendationIds.has(row.recommendation_id)
        : visibleTalentIds.has(row.talent_id)
    )
    .slice(0, recentUpdateLimit);
  const updateTalentById = await fetchTalentsById({
    admin: args.admin,
    talentIds: visibleProgress.map((row) => row.talent_id),
  });
  const bucketCounts = snapshot.countsByRoleId.get(role.roleId) ?? {
    active: 0,
    complete: false,
    ended: 0,
    intro: 0,
    requested: 0,
    waiting: 0,
    saved: 0,
    reviewing: 0,
  };
  const pipelineResult = {
    ...result,
    availableStages: snapshot.availableStages.map((item) => {
      const meetingDefaults = stageMeetingDefaultsById.get(item.id);
      return {
        kind: item.id.startsWith("custom:") ? "custom" : "built_in",
        label: item.label,
        meetingCandidateMessage:
          text(meetingDefaults?.meeting_candidate_message) || null,
        meetingDurationMinutes:
          Number(meetingDefaults?.meeting_duration_minutes) || null,
        meetingPurpose: text(meetingDefaults?.meeting_purpose) || null,
        roleId: item.roleId,
        sortOrder: item.sortOrder,
        stageId: item.id,
      };
    }),
    countsComplete: bucketCounts.complete,
    people: {
      hasMore: peopleOffset + peopleItems.length < filteredItems.length,
      items: peopleItems.map((item) => ({
        capabilities: item.capabilities,
        companyIntroStatus: item.companyIntro
          ? humanizeOrgCompanyIntroStatus(item.companyIntro)
          : null,
        ...(item.companyIntro?.candidateLink ? { candidateLink: CANDIDATE_LINK_INTRO_FACT } : {}),
        currentStageId: item.stage,
        currentStageLabel: humanizeOrgStage(
          item.stage,
          snapshot.availableStages.find(
            (stage) =>
              stage.id === item.stage &&
              (!stage.roleId || stage.roleId === item.roleId)
          )?.label
        ),
        email: item.talent.email,
        fitSummary: clip(item.fitSummary, 500) || null,
        headline: item.talent.headline,
        name: item.talent.name ?? item.talent.email ?? item.talentId,
            criteriaEvaluations: item.criteriaEvaluations,
        recommendedAt: item.recommendedAt,
        source: item.source,
        stage: humanizeOrgStage(
          item.stage,
          snapshot.availableStages.find(
            (stage) =>
              stage.id === item.stage &&
              (!stage.roleId || stage.roleId === item.roleId)
          )?.label
        ),
        talentId: item.talentId,
        updatedAt: item.updatedAt,
      })),
      limit: peopleLimit,
      offset: peopleOffset,
      selectedStage: stage
        ? humanizeOrgStage(
            stage,
            snapshot.availableStages.find((item) => item.id === stage)?.label
          )
        : null,
      total: filteredItems.length,
    },
    recentUpdates: visibleProgress.map((row) => ({
      at: row.created_at,
      candidateName:
        updateTalentById.get(row.talent_id)?.name ??
        updateTalentById.get(row.talent_id)?.email ??
        row.talent_id,
      kind: humanizeOrgProgressKind(row.kind),
      metadata: companyProgressDetails(row),
      talentId: row.talent_id,
      text: correspondenceProgressText(row, companyAgentIsCorrespondence(args.admin)) || null,
    })),
    stageCounts: [
      { count: bucketCounts.intro, stage: "연결을 요청할 후보" },
      { count: bucketCounts.requested, stage: "연결 요청함" },
      { count: bucketCounts.waiting, stage: "연결을 기다리는 후보" },
      { count: bucketCounts.active, stage: "진행 중" },
      { count: bucketCounts.ended, stage: "진행 종료" },
    ],
  };
  fitRolePipelineRows(pipelineResult);
  return pipelineResult;
}

const COMPANY_DETAIL_LONG_KEYS = new Set(["workspace_request"]);

function normalizeMoreDataKinds(values: OrgAgentMoreDataKind[]) {
  const requested = new Set(values);
  return (["members", "company_details", "workspace_memory"] as const).filter(
    (kind) => requested.has(kind)
  );
}

function excerptCompanyDetail(args: {
  full: boolean;
  key: string;
  value: unknown;
}) {
  const value = text(args.value);
  const maxLength = args.full ? 12_000 : 800;
  const truncated = value.length > maxLength;
  return {
    state: {
      complete: !truncated,
      oversized: args.full && truncated,
      truncated,
    } satisfies OrgAgentMoreDataFieldState,
    value: truncated ? `${value.slice(0, maxLength - 1)}…` : value || null,
  };
}

async function fetchOrgAgentMembers(args: {
  admin: OrgAgentAdminClient;
  workspaceId: string;
}) {
  const { data: membershipData, error: membershipError } = await (
    args.admin.from("company_user_workspace" as any) as any
  )
    .select("company_user_id, authority")
    .eq("company_workspace_id", args.workspaceId);
  if (membershipError) throw membershipError;
  const memberships = (membershipData ?? []) as Array<{
    authority: string;
    company_user_id: string;
  }>;
  const userIds = unique(memberships.map((row) => row.company_user_id));
  const userById = new Map<
    string,
    { email: string | null; name: string | null }
  >();
  if (userIds.length > 0) {
    const { data, error } = await (
      args.admin.from("company_users" as any) as any
    )
      .select("user_id, name, email")
      .in("user_id", userIds);
    if (error) throw error;
    for (const row of (data ?? []) as Array<{
      email: string | null;
      name: string | null;
      user_id: string;
    }>) {
      if (!hasOrgWorkspaceAccessBypass(row.email)) {
        userById.set(row.user_id, { email: row.email, name: row.name });
      }
    }
  }
  const order: Record<string, number> = { admin: 1, owner: 0, viewer: 2 };
  const allItems = memberships
    .flatMap((membership) => {
      const user = userById.get(membership.company_user_id);
      return user
        ? [
            {
              email: user.email,
              name: user.name,
              rawRole: membership.authority,
              role: humanizeOrgMembershipRole(membership.authority),
              userId: membership.company_user_id,
            },
          ]
        : [];
    })
    .sort(
      (left, right) =>
        (order[text(left.rawRole).toLowerCase()] ?? 3) -
          (order[text(right.rawRole).toLowerCase()] ?? 3) ||
        text(left.name).localeCompare(text(right.name), "ko") ||
        text(left.email).localeCompare(text(right.email))
    );
  const items = allItems.slice(0, 100).map(({ rawRole: _, ...item }) => item);
  return {
    complete: items.length === allItems.length,
    items,
    returnedCount: items.length,
    totalCount: allItems.length,
  };
}

async function fetchOrgAgentCompanyDetails(args: {
  admin: OrgAgentAdminClient;
  fullTextKeys: string[];
  workspaceId: string;
}) {
  const { data: workspace, error: workspaceError } = await (
    args.admin.from("company_workspace" as any) as any
  )
    .select(
      "company_workspace_id, company_db_id, company_name, request, homepage_url, career_url, linkedin_url"
    )
    .eq("company_workspace_id", args.workspaceId)
    .maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace) throw new OrgHttpError(404, "Workspace not found");
  const [companyDataResult, companyDbResult] = await Promise.all([
    (args.admin.from("company_data" as any) as any)
      .select("total_funding_raised, last_funding_stage")
      .eq("company_workspace_id", args.workspaceId)
      .maybeSingle(),
    workspace.company_db_id
      ? (args.admin.from("company_db" as any) as any)
          .select(
            "funding_url, location, founded_year, employee_count_range, related_links"
          )
          .eq("id", workspace.company_db_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (companyDataResult.error) throw companyDataResult.error;
  if (companyDbResult.error) throw companyDbResult.error;
  const companyData = companyDataResult.data ?? {};
  const companyDb = companyDbResult.data ?? {};
  const employeeRange =
    companyDb.employee_count_range &&
    typeof companyDb.employee_count_range === "object" &&
    !Array.isArray(companyDb.employee_count_range)
      ? (companyDb.employee_count_range as Record<string, unknown>)
      : {};
  const rawValues: Record<string, unknown> = {
    company_name: workspace.company_name,
    employee_count_end: employeeRange.end,
    employee_count_start: employeeRange.start,
    founded_year: companyDb.founded_year,
    homepage_url: workspace.homepage_url,
    last_funding_stage: companyData.last_funding_stage,
    linkedin_url: workspace.linkedin_url,
    location: companyDb.location,
    related_links: unique([
      workspace.career_url,
      companyDb.funding_url,
      ...stringList(companyDb.related_links, 30),
    ]).slice(0, 12),
    total_funding_raised: companyData.total_funding_raised,
    workspace_request: workspace.request,
  };
  const fullTextKeys = new Set(args.fullTextKeys);
  const values: Record<string, unknown> = {};
  const fields: Record<string, OrgAgentMoreDataFieldState> = {};
  for (const [key, value] of Object.entries(rawValues)) {
    if (COMPANY_DETAIL_LONG_KEYS.has(key)) {
      const bounded = excerptCompanyDetail({
        full: fullTextKeys.has(key),
        key,
        value,
      });
      values[key] = bounded.value;
      fields[key] = bounded.state;
    } else {
      values[key] = value ?? null;
      fields[key] = { complete: true, oversized: false, truncated: false };
    }
  }
  return {
    complete: Object.values(fields).every((field) => field.complete),
    fields,
    values,
  };
}

export async function fetchOrgAgentWorkspaceMemory(args: {
  admin: OrgAgentAdminClient;
  workspaceId: string;
}) {
  const { data, error } = await (
    args.admin.from("company_memories" as any) as any
  )
    .select("content")
    .eq("company_workspace_id", args.workspaceId)
    .is("role_id", null)
    .maybeSingle();
  if (error) throw error;
  const content = text(data?.content) || null;
  const truncated = Boolean(content && content.length > 12_000);
  return {
    complete: !truncated,
    content: truncated ? `${content!.slice(0, 11_999)}…` : content,
    exists: Boolean(content),
    truncated,
  };
}

export async function fetchOrgAgentWorkspaceAvailability(args: {
  admin: OrgAgentAdminClient;
  workspace: {
    careerUrl?: string | null;
    companyDbId?: number | null;
    homepageUrl?: string | null;
    linkedinUrl?: string | null;
    request: string | null;
    workspaceId: string;
  };
}) {
  const [memory, companyDataResult] = await Promise.all([
    fetchOrgAgentWorkspaceMemory({
      admin: args.admin,
      workspaceId: args.workspace.workspaceId,
    }),
    (args.admin.from("company_data" as any) as any)
      .select("company_workspace_id")
      .eq("company_workspace_id", args.workspace.workspaceId)
      .maybeSingle(),
  ]);
  if (companyDataResult.error) throw companyDataResult.error;
  return {
    companyDetailsAvailable: Boolean(
      text(args.workspace.request) ||
      text(args.workspace.homepageUrl) ||
      text(args.workspace.linkedinUrl) ||
      text(args.workspace.careerUrl) ||
      args.workspace.companyDbId ||
      companyDataResult.data
    ),
    workspaceMemoryAvailable: memory.exists,
  };
}

function serializedValueLength(value: unknown) {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value).length;
  } catch {
    return String(value).length;
  }
}

export function fitOrgAgentMoreDataContent(args: {
  fullTextKeys: string[];
  result: OrgAgentMoreDataResult;
  contentBudget?: number;
}) {
  const actual: Record<OrgAgentMoreDataKind, number> = {
    company_details: args.result.companyDetails
      ? Object.values(args.result.companyDetails.values).reduce<number>(
          (sum, value) => sum + serializedValueLength(value),
          0
        )
      : 0,
    members: args.result.members
      ? args.result.members.items.reduce(
          (sum, item) =>
            sum +
            serializedValueLength(item.name) +
            serializedValueLength(item.email) +
            serializedValueLength(item.role) +
            serializedValueLength(item.userId),
          0
        )
      : 0,
    workspace_memory: serializedValueLength(
      args.result.workspaceMemory?.content
    ),
  };
  const minimum: Record<OrgAgentMoreDataKind, number> = {
    company_details: 4_000,
    members: 2_000,
    workspace_memory: 4_000,
  };
  const targets: Record<OrgAgentMoreDataKind, number> = {
    company_details: 0,
    members: 0,
    workspace_memory: 0,
  };
  const budget = Math.max(0, args.contentBudget ?? 12_000);
  for (const kind of args.result.requestedKinds) {
    targets[kind] = Math.min(actual[kind], minimum[kind]);
  }
  const minimumTotal = Object.values(targets).reduce((sum, value) => sum + value, 0);
  if (minimumTotal > budget) {
    for (const kind of args.result.requestedKinds) {
      targets[kind] = Math.floor(targets[kind] * budget / minimumTotal);
    }
  }
  // The fixed schema adds less than 2k of field names, completeness flags,
  // and TSV framing. Keeping actual values at 12k therefore preserves a full
  // 12k memory read while staying under the 14k transport ceiling.
  let remaining =
    budget - Object.values(targets).reduce((sum, value) => sum + value, 0);
  for (const kind of [
    "company_details",
    "workspace_memory",
    "members",
  ] as const) {
    if (!args.result.requestedKinds.includes(kind) || remaining <= 0) continue;
    const extra = Math.min(actual[kind] - targets[kind], remaining);
    targets[kind] += extra;
    remaining -= extra;
  }

  if (args.result.members) {
    let used = 0;
    const items = args.result.members.items.filter((item) => {
      const length =
        serializedValueLength(item.userId) +
        serializedValueLength(item.name) +
        serializedValueLength(item.email) +
        serializedValueLength(item.role);
      if (used + length > targets.members) return false;
      used += length;
      return true;
    });
    args.result.members.items = items;
    args.result.members.returnedCount = items.length;
    args.result.members.complete =
      items.length === args.result.members.totalCount;
  }

  if (args.result.companyDetails) {
    const fullTextKeys = new Set(args.fullTextKeys);
    const keys = Object.keys(args.result.companyDetails.values).sort((a, b) => {
      const aLong = COMPANY_DETAIL_LONG_KEYS.has(a);
      const bLong = COMPANY_DETAIL_LONG_KEYS.has(b);
      if (aLong !== bLong) return aLong ? 1 : -1;
      const aFull = fullTextKeys.has(a);
      const bFull = fullTextKeys.has(b);
      if (aFull !== bFull) return aFull ? -1 : 1;
      return a.localeCompare(b);
    });
    let used = 0;
    for (const key of keys) {
      const value = args.result.companyDetails.values[key];
      const length = serializedValueLength(value);
      const available = Math.max(0, targets.company_details - used);
      if (length <= available) {
        used += length;
        continue;
      }
      if (typeof value === "string" && available > 0) {
        args.result.companyDetails.values[key] = `${value.slice(
          0,
          Math.max(0, available - 1)
        )}…`;
        used += available;
      } else {
        args.result.companyDetails.values[key] = null;
      }
      const state = args.result.companyDetails.fields[key];
      if (state) {
        state.complete = false;
        state.truncated = true;
      }
    }
    args.result.companyDetails.complete = Object.values(
      args.result.companyDetails.fields
    ).every((field) => field.complete);
  }

  if (args.result.workspaceMemory?.content) {
    const value = args.result.workspaceMemory.content;
    if (value.length > targets.workspace_memory) {
      args.result.workspaceMemory.content =
        targets.workspace_memory > 0
          ? `${value.slice(0, Math.max(0, targets.workspace_memory - 1))}…`
          : null;
      args.result.workspaceMemory.complete = false;
      args.result.workspaceMemory.truncated = true;
    }
  }
}

export async function getOrgAgentMoreData(args: {
  admin: OrgAgentAdminClient;
  user?: User;
  fullTextKeys?: string[];
  kinds: OrgAgentMoreDataKind[];
  workspaceId: string;
}): Promise<OrgAgentMoreDataResult> {
  const requestedKinds = normalizeMoreDataKinds(args.kinds);
  if (args.user && requestedKinds.includes("workspace_memory")) {
    const access = await readOrgRoleAccess({ admin: args.admin, user: args.user, workspaceId: args.workspaceId });
    // Harper's Role-bound runs read it for judgment, as they read company memory.
    if (access.scope === "team" && !companyAgentReadsCompanyMemory(args.admin)) throw new OrgHttpError(403, "Organization 공용 메모는 전체 접근 권한이 필요합니다. 배정된 역할의 메모를 확인해 주세요.");
  }
  if (requestedKinds.length === 0) {
    throw new OrgHttpError(400, "At least one data kind is required");
  }
  const invalidFullTextKey = (args.fullTextKeys ?? []).find(
    (key) => !COMPANY_DETAIL_LONG_KEYS.has(text(key))
  );
  if (invalidFullTextKey) {
    throw new OrgHttpError(
      400,
      `Unsupported full text key: ${invalidFullTextKey}`
    );
  }
  if (
    (args.fullTextKeys?.length ?? 0) > 0 &&
    !requestedKinds.includes("company_details")
  ) {
    throw new OrgHttpError(
      400,
      "fullTextKeys requires the company_details kind"
    );
  }
  const [members, companyDetails, workspaceMemory] = await Promise.all([
    requestedKinds.includes("members")
      ? fetchOrgAgentMembers(args)
      : Promise.resolve(undefined),
    requestedKinds.includes("company_details")
      ? fetchOrgAgentCompanyDetails({
          ...args,
          fullTextKeys: unique(args.fullTextKeys ?? []),
        })
      : Promise.resolve(undefined),
    requestedKinds.includes("workspace_memory")
      ? fetchOrgAgentWorkspaceMemory(args)
      : Promise.resolve(undefined),
  ]);
  const result: OrgAgentMoreDataResult = {
    ...(companyDetails ? { companyDetails } : {}),
    ...(members ? { members } : {}),
    requestedKinds,
    ...(workspaceMemory ? { workspaceMemory } : {}),
  };
  fitOrgAgentMoreDataContent({
    fullTextKeys: args.fullTextKeys ?? [],
    result,
  });
  return result;
}
