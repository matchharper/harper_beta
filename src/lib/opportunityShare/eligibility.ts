import { isTestOnlyInternalRole } from "@/lib/internalRoleSafety";
import type { OpportunityShareRefusal } from "./shared";

/**
 * What may be shared on a public page: a public posting or company, as Career's external opportunities are. Harper
 * 연결 companies (`company_workspace.is_internal`) and their postings, crawled ones included, are introduced by Harper
 * and are never public (docs/career-opportunity-finding-design-ko.md 4.6); test-only Roles never leave their test
 * (docs/test-internal-role-isolation-ko.md).
 */

export type ShareRoleRow = {
  source_type?: unknown;
  source_provider?: unknown;
  source_job_id?: unknown;
  name?: unknown;
  /** The test markers of `company_roles.information`, as read for the decision. */
  information?: unknown;
  company_workspace?: { is_internal?: boolean | null } | null;
};

export type ShareCompanyRow = { is_internal?: boolean | null };

export type ShareDecision = { ok: true } | { ok: false; reason: OpportunityShareRefusal };

export function decideRoleShare(role: ShareRoleRow | null | undefined): ShareDecision {
  if (!role) return { ok: false, reason: "not_found" };
  if (String(role.source_type ?? "").trim().toLowerCase() !== "external") return { ok: false, reason: "internal" };
  if (role.company_workspace?.is_internal === true) return { ok: false, reason: "internal" };
  // The test signals of internal Roles (testOnly and the fixture names) mark a test posting of any source.
  if (isTestOnlyInternalRole({ ...role, source_type: "internal" })) return { ok: false, reason: "test_only" };
  return { ok: true };
}

export function decideCompanyShare(workspace: ShareCompanyRow | null | undefined): ShareDecision {
  if (!workspace) return { ok: false, reason: "not_found" };
  if (workspace.is_internal === true) return { ok: false, reason: "internal" };
  return { ok: true };
}

/** As Career reads an opportunity's posting as ended (talentOpportunity.ts isExpiredOpportunityRole). */
const INACTIVE_ROLE_STATUSES = new Set(["archived", "closed", "deleted", "ended", "expired", "inactive"]);

export function isShareRoleClosed(
  role: { is_expired?: boolean | null; status?: string | null; expires_at?: string | null },
  now = Date.now()
) {
  if (role.is_expired === true) return true;
  if (INACTIVE_ROLE_STATUSES.has(String(role.status ?? "").trim().toLowerCase())) return true;
  const closesAt = role.expires_at ? Date.parse(role.expires_at) : Number.NaN;
  return Number.isFinite(closesAt) && closesAt < now;
}
