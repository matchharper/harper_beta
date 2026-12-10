import "server-only";

import { randomUUID } from "node:crypto";
import { v2CompletionRequest } from "@/lib/externalRecommendationsV2/engine";
import { embedSearchTitles, retrieveRoles } from "@/lib/externalRecommendationsV2/retrieval";
import { internalRoles } from "@/lib/gtmPlays/agent/match.server";
import { getTalentSupabaseAdmin, type TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { runTalentAssistantCompletion } from "@/lib/talentOnboarding/llm";
import {
  OFFICIAL_JOB_PREPARED_ROLES_TABLE,
  PREPARED_PUBLIC_POSTINGS,
  type PreparedRolesHarperCandidate,
  type PreparedRolesPosting,
} from "./preparedRoles";
import {
  PREPARED_ROLES_PROMPT,
  buildPreparedRolesInput,
  parsePreparedRolesPick,
  preparedRoleRows,
  type PreparedRoleRow,
  type PreparedRolesPick,
} from "./preparedRolesBuild";
import { classifyOfficialJobLinkedRole } from "./visibility";

/** Postings built at the same time: each is one planner call, one embedding and one posting search. */
const CONCURRENCY = 3;
/**
 * No new posting is started after this long into a build: the cron route stops at 300 s, and a cut-off build would
 * leave the rest unbuilt and skip the prune. A posting not started keeps its list for the next day's build.
 */
const START_BUDGET_MS = 200_000;

/**
 * Published /jobs postings whose card saves similar roles (Shaun 12/10): no Role behind them (1:N), or a Role whose
 * page shows it paused or closed. The Role state is read the way the posting page reads it (classifyOfficialJobLinkedRole
 * and an active status), so the build and the card agree on which postings need the list.
 */
export async function noRolePostings(admin: TalentAdminClient, slugs?: readonly string[]): Promise<PreparedRolesPosting[]> {
  let query = admin
    .from("official_jobs")
    .select("id, slug, company_name, role_id, role_title, location, vertical, employment_type, seniority, short_description, role_description_markdown")
    .eq("is_published", true);
  if (slugs?.length) query = query.in("slug", [...slugs]);
  const { data, error } = await query;
  if (error) throw new Error(`official_jobs: ${error.message}`);
  const rows = (data ?? []) as any[];
  const roleIds = [...new Set(rows.map((row) => row.role_id).filter(Boolean))] as string[];
  const similarRoleIds = await rolesWithoutApplication(admin, roleIds);
  return rows
    .filter((row) => !row.role_id || similarRoleIds.has(row.role_id))
    .map((row) => ({
      id: row.id,
      slug: row.slug,
      companyName: row.company_name,
      roleTitle: row.role_title,
      location: row.location,
      vertical: row.vertical,
      employmentType: row.employment_type,
      seniority: row.seniority,
      shortDescription: row.short_description,
      roleDescription: row.role_description_markdown,
    }));
}

/** The given Roles whose /jobs page shows them paused or closed (not hidden, not open and active). */
async function rolesWithoutApplication(admin: TalentAdminClient, roleIds: readonly string[]): Promise<Set<string>> {
  if (!roleIds.length) return new Set();
  const [roles, settings] = await Promise.all([
    admin
      .from("company_roles")
      .select("role_id, source_type, status, is_expired, expires_at, information")
      .in("role_id", [...roleIds]),
    admin.from("company_internal_roles").select("role_id, is_promote").in("role_id", [...roleIds]),
  ]);
  if (roles.error || settings.error) {
    throw new Error(`linked roles: ${roles.error?.message ?? settings.error?.message}`);
  }
  const settingById = new Map((settings.data ?? []).map((setting: any) => [setting.role_id, setting]));
  const nowMs = Date.now();
  return new Set(
    ((roles.data ?? []) as any[])
      .filter((role) => {
        const state = classifyOfficialJobLinkedRole(role, settingById.get(role.role_id), nowMs);
        return state === "closed" || (state === "public" && role.status !== "active");
      })
      .map((role) => role.role_id as string)
  );
}

/** The Harper-connected Roles Harper's own outreach may propose to people who are not members yet. */
async function harperCandidates(): Promise<PreparedRolesHarperCandidate[]> {
  return (await internalRoles()).flatMap((item) =>
    item.meta.roleId
      ? [{
          roleId: item.meta.roleId,
          companyName: item.meta.companyName,
          title: item.title,
          location: item.meta.location ?? null,
          description: item.snippet,
        }]
      : []
  );
}

/** Career's planner (same model and limits as a member's search plan) for the posting, once more if it gives no plan. */
async function pick(posting: PreparedRolesPosting, candidates: readonly PreparedRolesHarperCandidate[]): Promise<PreparedRolesPick> {
  const ids = new Set(candidates.map((role) => role.roleId));
  const input = buildPreparedRolesInput(posting, candidates);
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await runTalentAssistantCompletion({
        ...v2CompletionRequest(PREPARED_ROLES_PROMPT, input, "plan"),
        openAIResponsesReasoningEffort: "medium",
        usageLabel: "official_jobs:prepared_roles",
      });
      return parsePreparedRolesPick(JSON.parse(raw), ids);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("planner failed");
}

/** Career's posting search without a person: open public postings only, Harper-connected companies left to the pick. */
async function searchPublic(admin: TalentAdminClient, chosen: PreparedRolesPick): Promise<string[]> {
  const vectors = await embedSearchTitles(chosen.plan.roleTitles);
  const { rows } = await retrieveRoles({
    admin,
    plan: chosen.plan,
    vectors,
    targetSalaryKrw: chosen.targetSalaryKrw,
    // Only used to leave out postings already recommended to a member; nobody has this id.
    userId: randomUUID(),
    blockedCompanies: [],
    excludeInternalCompanies: true,
    limit: PREPARED_PUBLIC_POSTINGS,
    listOnly: true,
  });
  return rows.map((row) => String(row.role_id ?? "")).filter(Boolean);
}

export type PreparedRolesSources = {
  postings: (admin: TalentAdminClient, slugs?: readonly string[]) => Promise<PreparedRolesPosting[]>;
  harperCandidates: () => Promise<PreparedRolesHarperCandidate[]>;
  pick: typeof pick;
  searchPublic: typeof searchPublic;
  /** Replaces a posting's rows: the new ones first, then the older ones (no moment without a list). */
  write: (admin: TalentAdminClient, postingId: string, rows: PreparedRoleRow[], preparedAt: string) => Promise<void>;
  /** Removes the rows of postings that are no longer published or got an open Harper Role. */
  prune: (admin: TalentAdminClient, keepPostingIds: readonly string[]) => Promise<void>;
};

const table = (admin: TalentAdminClient) => admin.from(OFFICIAL_JOB_PREPARED_ROLES_TABLE as never) as any;

const LIVE_SOURCES: PreparedRolesSources = {
  postings: noRolePostings,
  harperCandidates,
  pick,
  searchPublic,
  async write(admin, postingId, rows, preparedAt) {
    if (rows.length) {
      const { error } = await table(admin).upsert(rows, { onConflict: "official_job_id,role_id" });
      if (error) throw new Error(`write: ${error.message}`);
    }
    const { error } = await table(admin).delete().eq("official_job_id", postingId).lt("prepared_at", preparedAt);
    if (error) throw new Error(`replace: ${error.message}`);
  },
  async prune(admin, keepPostingIds) {
    const query = table(admin).delete();
    const { error } = await (keepPostingIds.length
      ? query.not("official_job_id", "in", `(${keepPostingIds.join(",")})`)
      : query.gte("rank", 0));
    if (error) throw new Error(`prune: ${error.message}`);
  },
};

export type PreparedRolesPostingResult = {
  slug: string;
  ok: boolean;
  harperRoles: Array<{ roleId: string; reason: string }>;
  publicPostings: number;
  /** The public postings kept, best first (for a dry run's review). */
  publicRoleIds: string[];
  roleTitles: string[];
  error?: string;
};

/**
 * Prepares every published posting with no open Harper Role (none, or one paused or closed; or only the given slugs).
 * A posting whose build fails keeps its previous list; dryRun returns the picks without writing.
 */
export async function buildOfficialJobPreparedRoles(args: {
  admin?: TalentAdminClient;
  dryRun?: boolean;
  slugs?: readonly string[];
  sources?: PreparedRolesSources;
  now?: Date;
  /** Tests: how long into the build new postings may still start. */
  startBudgetMs?: number;
} = {}) {
  const admin = args.admin ?? getTalentSupabaseAdmin();
  const sources = args.sources ?? LIVE_SOURCES;
  const preparedAt = (args.now ?? new Date()).toISOString();
  const [postings, candidates] = await Promise.all([sources.postings(admin, args.slugs), sources.harperCandidates()]);
  const results: PreparedRolesPostingResult[] = new Array(postings.length);
  const startedAt = Date.now();
  let next = 0;
  let stoppedEarly = false;
  const worker = async () => {
    while (next < postings.length) {
      if (Date.now() - startedAt > (args.startBudgetMs ?? START_BUDGET_MS)) {
        stoppedEarly = true;
        return;
      }
      const index = next++;
      const posting = postings[index];
      try {
        const chosen = await sources.pick(posting, candidates);
        const publicRoleIds = await sources.searchPublic(admin, chosen);
        const rows = preparedRoleRows({ postingId: posting.id, harperRoles: chosen.harperRoles, publicRoleIds, preparedAt });
        if (!args.dryRun) await sources.write(admin, posting.id, rows, preparedAt);
        results[index] = {
          slug: posting.slug, ok: true, harperRoles: chosen.harperRoles,
          publicPostings: rows.filter((row) => row.kind === "public").length,
          publicRoleIds: rows.filter((row) => row.kind === "public").map((row) => row.role_id),
          roleTitles: chosen.plan.roleTitles,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[official-jobs:prepared-roles] posting failed", { slug: posting.slug, error: message });
        results[index] = { slug: posting.slug, ok: false, harperRoles: [], publicPostings: 0, publicRoleIds: [], roleTitles: [], error: message.slice(0, 300) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, postings.length) }, worker));
  // Only a full build knows which postings still need a list (one stopped early still lists them all as needing one).
  if (!args.dryRun && !args.slugs?.length) await sources.prune(admin, postings.map((posting) => posting.id));
  const built = results.filter(Boolean);
  if (stoppedEarly) {
    console.warn("[official-jobs:prepared-roles] stopped before every posting", { built: built.length, postings: postings.length });
  }
  return {
    preparedAt,
    harperCandidates: candidates.length,
    prepared: built.filter((result) => result.ok).length,
    failed: built.filter((result) => !result.ok).length,
    notStarted: postings.length - built.length,
    postings: built,
  };
}
