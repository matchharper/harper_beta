import { formatCareerLocation } from "@/lib/career/locationDisplay";
import { getLocalizedRoleSummaryContent, getLocalizedRoleSummarySections } from "@/lib/companyRoles/summary";
import { descriptionText } from "@/lib/externalRecommendationsV2/descriptionText";
import { resolveCompanyLogoUrl } from "@/lib/imageUrl";
import type { Json } from "@/types/database.types";
import { decideCompanyShare, decideRoleShare, isShareRoleClosed, type ShareDecision } from "./eligibility";
import type {
  OpportunityShareFacts,
  OpportunityShareKind,
  OpportunitySharePageCompany,
  OpportunitySharePageData,
  OpportunityShareTarget,
} from "./shared";
import { opportunityShareId, readOpportunityShareToken } from "./token.server";

/** The admin client, loosely typed: these reads use aliases and JSON paths the generated types don't follow. */
type Admin = { from: (table: string) => any };

const WORKSPACE_SELECT = `
  company_workspace_id,
  company_name,
  published_name,
  company_description,
  company_db_id,
  homepage_url,
  linkedin_url,
  logo_url,
  is_internal,
  company_db:company_db (id, name, logo, founded_year, location, employee_count_range, short_description)
`;

/** Only what a public page may show of a Role, and the markers that decide whether it may be shown at all. */
const ROLE_SELECT = `
  role_id,
  name,
  description,
  description_summary,
  external_jd_url,
  expires_at,
  location_text,
  is_expired,
  posted_at,
  summary,
  type,
  work_mode,
  status,
  source_type,
  source_provider,
  source_job_id,
  salary_min,
  salary_max,
  salary_currency,
  salary_period,
  salary_is_predicted,
  test_only:information->testOnly,
  test_only_snake:information->test_only,
  is_test:information->isTest,
  company_workspace:company_workspace!inner (${WORKSPACE_SELECT})
`;

type WorkspaceRow = {
  company_workspace_id: string;
  company_name: string | null;
  published_name?: string | null;
  company_description: string | null;
  company_db_id: number | null;
  homepage_url: string | null;
  linkedin_url: string | null;
  logo_url: string | null;
  is_internal: boolean | null;
  company_db: {
    id: number | null;
    name: string | null;
    logo: string | null;
    founded_year: number | null;
    location: string | null;
    employee_count_range: Json | null;
    short_description: string | null;
  } | null;
};

type RoleRow = {
  role_id: string;
  name: string | null;
  description: string | null;
  description_summary: string | null;
  external_jd_url: string | null;
  expires_at: string | null;
  location_text: string | null;
  is_expired: boolean | null;
  posted_at: string | null;
  summary: Json | null;
  type: string[] | null;
  work_mode: string | null;
  status: string | null;
  source_type: string | null;
  source_provider: string | null;
  source_job_id: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
  salary_is_predicted: boolean | null;
  test_only: Json | null;
  test_only_snake: Json | null;
  is_test: Json | null;
  company_workspace: WorkspaceRow | null;
};

const nonBlank = (...values: (string | null | undefined)[]) => values.map((value) => value?.trim()).find(Boolean) ?? null;

const companyDbId = (workspace: WorkspaceRow) =>
  typeof workspace.company_db_id === "number"
    ? workspace.company_db_id
    : typeof workspace.company_db?.id === "number"
      ? workspace.company_db.id
      : null;

async function readRole(admin: Admin, roleId: string): Promise<RoleRow | null> {
  const { data, error } = await admin.from("company_roles").select(ROLE_SELECT).eq("role_id", roleId).maybeSingle();
  if (error) throw new Error(error.message ?? "Failed to read the shared role");
  return (data as RoleRow | null) ?? null;
}

async function readWorkspace(admin: Admin, workspaceId: string): Promise<WorkspaceRow | null> {
  const { data, error } = await admin
    .from("company_workspace")
    .select(WORKSPACE_SELECT)
    .eq("company_workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message ?? "Failed to read the shared company");
  return (data as WorkspaceRow | null) ?? null;
}

const roleDecision = (role: RoleRow | null): ShareDecision =>
  decideRoleShare(
    role && {
      ...role,
      information: { testOnly: role.test_only, test_only: role.test_only_snake, isTest: role.is_test },
    }
  );

/**
 * Whether a target may be shared, and where Career opens it. Used when a link is made and again whenever it is used,
 * so a posting that has since moved to a Harper 연결 company or turned out to be a test stops working.
 */
export async function readShareTarget(
  admin: Admin,
  kind: OpportunityShareKind,
  id: string
): Promise<{ decision: ShareDecision; target: OpportunityShareTarget | null; closed: boolean }> {
  if (kind === "company") {
    const workspace = await readWorkspace(admin, id);
    const decision = decideCompanyShare(workspace);
    return {
      decision,
      target: workspace && decision.ok ? { kind, id, companyDbId: companyDbId(workspace) } : null,
      closed: false,
    };
  }
  const role = await readRole(admin, id);
  const decision = roleDecision(role);
  return {
    decision,
    target: role?.company_workspace && decision.ok ? { kind, id, companyDbId: companyDbId(role.company_workspace) } : null,
    closed: Boolean(role && isShareRoleClosed(role)),
  };
}

type Locale = "ko" | "en";

const WORK_MODE: Record<Locale, Record<string, string>> = {
  ko: { remote: "원격근무", hybrid: "대면 + 원격", onsite: "대면근무" },
  en: { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" },
};

const EMPLOYMENT: Record<Locale, Record<string, string>> = {
  ko: { full_time: "풀타임", part_time: "파트타임", internship: "인턴", contract: "계약직", fractional: "Fractional" },
  en: { full_time: "Full-time", part_time: "Part-time", internship: "Internship", contract: "Contract", fractional: "Fractional" },
};

function employmentType(value: string, locale: Locale) {
  const key = value.trim().toLowerCase().replaceAll("-", "_");
  return key ? (EMPLOYMENT[locale][key] ?? value.trim().replaceAll("_", " ")) : null;
}

/** A yearly salary the posting itself publishes; Harper's estimates (salary_is_predicted) stay inside Career. */
function publishedSalary(role: RoleRow, locale: Locale) {
  const { salary_min: min, salary_max: max, salary_currency: currency } = role;
  if (role.salary_is_predicted !== false || role.salary_period !== "year" || !currency) return null;
  if (typeof min !== "number" || typeof max !== "number" || !(min > 0) || max < min) return null;
  const number = new Intl.NumberFormat(locale === "ko" ? "ko-KR" : "en-US");
  if (currency === "KRW" && locale === "ko") {
    return `${number.format(Math.round(min / 10_000))} ~ ${number.format(Math.round(max / 10_000))}만원`;
  }
  return `${currency} ${number.format(min)} ~ ${number.format(max)}`;
}

function companySize(value: Json | null | undefined, locale: Locale) {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>) : {};
  const number = (raw: Json | undefined) =>
    typeof raw === "number" && Number.isFinite(raw) ? new Intl.NumberFormat(locale === "ko" ? "ko-KR" : "en-US").format(raw) : null;
  const start = number(record.start);
  const end = number(record.end);
  if (start && end) return locale === "ko" ? `${start}-${end}명` : `${start}-${end} employees`;
  if (start) return locale === "ko" ? `${start}명 이상` : `${start}+ employees`;
  if (end) return locale === "ko" ? `${end}명 이하` : `Up to ${end} employees`;
  return null;
}

function pageCompany(workspace: WorkspaceRow, locale: Locale): OpportunitySharePageCompany {
  return {
    name: nonBlank(workspace.published_name, workspace.company_name, workspace.company_db?.name) ?? "",
    logoUrl: resolveCompanyLogoUrl({ companyDbLogoUrl: workspace.company_db?.logo, workspaceLogoUrl: workspace.logo_url }),
    description: nonBlank(workspace.company_db?.short_description, workspace.company_description),
    homepageUrl: nonBlank(workspace.homepage_url, workspace.linkedin_url),
    location: formatCareerLocation(workspace.company_db?.location, locale),
    size: companySize(workspace.company_db?.employee_count_range, locale),
    foundedYear: workspace.company_db?.founded_year ?? null,
  };
}

const httpUrl = (value: string | null | undefined) => (value && /^https?:\/\//i.test(value.trim()) ? value.trim() : null);

/**
 * What /o/<token> shows, read on the server. Only the target's public facts leave this function: never the sharer,
 * their recommendation, notes or Harper's reasons.
 */
export async function readOpportunitySharePage(admin: Admin, token: string, locale: Locale): Promise<OpportunitySharePageData> {
  const payload = readOpportunityShareToken(token);
  const invalid: OpportunitySharePageData = { state: "invalid", token, shareId: null, target: null, company: null, role: null };
  if (!payload) return invalid;
  const shareId = opportunityShareId(token);

  if (payload.kind === "company") {
    const workspace = await readWorkspace(admin, payload.targetId);
    if (!workspace || !decideCompanyShare(workspace).ok) return { ...invalid, shareId };
    return {
      state: "open",
      token,
      shareId,
      target: { kind: "company", id: payload.targetId, companyDbId: companyDbId(workspace) },
      company: pageCompany(workspace, locale),
      role: null,
    };
  }

  const role = await readRole(admin, payload.targetId);
  const workspace = role?.company_workspace;
  if (!role || !workspace || !roleDecision(role).ok) return { ...invalid, shareId };
  const facts: OpportunityShareFacts = {
    location: formatCareerLocation(role.location_text, locale),
    workMode: role.work_mode ? (WORK_MODE[locale][role.work_mode] ?? role.work_mode) : null,
    employmentTypes: (role.type ?? []).map((value) => employmentType(value, locale)).filter((value): value is string => Boolean(value)),
    salary: publishedSalary(role, locale),
  };
  // The page's language first; a posting summarized only in the other language still shows that summary.
  const other: Locale = locale === "ko" ? "en" : "ko";
  const summarySections =
    getLocalizedRoleSummarySections(role.summary, locale) ?? getLocalizedRoleSummarySections(role.summary, other) ?? [];
  const summaryText = summarySections.length
    ? null
    : (getLocalizedRoleSummaryContent(role.summary, locale) ?? getLocalizedRoleSummaryContent(role.summary, other));
  const postingText = nonBlank(role.description_summary, role.description);
  return {
    state: isShareRoleClosed(role) ? "closed" : "open",
    token,
    shareId,
    target: { kind: "role", id: role.role_id, companyDbId: companyDbId(workspace) },
    company: pageCompany(workspace, locale),
    role: {
      title: String(role.name ?? "").trim(),
      facts,
      summarySections,
      // A posting without a summary shows its own text; crawled postings keep it as HTML.
      description: summarySections.length ? null : (nonBlank(summaryText) ?? (postingText ? descriptionText(postingText) : null)),
      postingUrl: httpUrl(role.external_jd_url),
      postedAt: role.posted_at ?? null,
      expiresAt: role.expires_at ?? null,
    },
  };
}

/** One row in `logs`; never fails the caller. */
export async function recordOpportunityShareLog(
  admin: Admin,
  args: { type: string; userId: string | null; meta: Record<string, string | number | boolean | null> }
) {
  const { error } = await admin.from("logs").insert({ type: args.type, user_id: args.userId, meta_data: args.meta });
  if (error) console.error(`[opportunity-share] ${args.type} log failed`, error.message ?? error);
}
