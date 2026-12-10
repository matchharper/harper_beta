import type { Tables } from "@/types/database.types";
import { OFFICIAL_JOBS_LANDING_SOURCE } from "@/lib/officialJobs/landingLogs";
import {
  formatOfficialJobsCopy,
  getOfficialJobsCopy,
  type OfficialJobsLocale,
} from "@/lib/officialJobs/copy";

export const OFFICIAL_JOBS_LOGIN_HREF = buildOfficialJobsLoginHref();

export const OFFICIAL_JOBS_INTERNAL_COPY_ROLE_TITLE = "internal_internal";
export const OFFICIAL_JOBS_INTERNAL_COPY_SLUG = "internal-internal";
export const OFFICIAL_JOBS_ONBOARDING_JOB_PARAM = "job";
export const OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM = "job_company";
export const OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM = "job_slug";
export const OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM = "job_role_id";
export const OFFICIAL_JOBS_COMPANY_NAME_MAX_LENGTH = 160;
export const OFFICIAL_JOBS_ROLE_TITLE_MAX_LENGTH = 140;
export const OFFICIAL_JOBS_ONBOARDING_INTENT_EVENT_TYPE =
  "official_jobs_signup_intent";

export type OfficialJobsCareerJob = {
  companyName?: string | null;
  roleId?: string | null;
  roleTitle?: string | null;
  slug?: string | null;
};

export function normalizeOfficialJobsRoleTitle(value?: string | null) {
  return String(value ?? "")
    .trim()
    .slice(0, OFFICIAL_JOBS_ROLE_TITLE_MAX_LENGTH);
}

export function normalizeOfficialJobsCompanyName(value?: string | null) {
  const companyName = String(value ?? "")
    .trim()
    .slice(0, OFFICIAL_JOBS_COMPANY_NAME_MAX_LENGTH);
  if (
    companyName.toLocaleLowerCase("en-US") === "harper" ||
    companyName.toLocaleLowerCase("en-US") === "[harper]"
  ) {
    return "[Harper]";
  }
  return companyName;
}

export function buildOfficialJobsOnboardingIntentPrompt(
  roleTitle?: string | null
) {
  const normalizedRoleTitle = normalizeOfficialJobsRoleTitle(roleTitle);
  if (!normalizedRoleTitle) return "";
  const roleTitleLiteral = JSON.stringify(normalizedRoleTitle);

  return `가입 계기: 사용자가 ${roleTitleLiteral} 역할의 Talk to Harper에서 들어왔다. 이 유입 기록에는 소개 또는 프로필 공유에 대한 동의가 포함되어 있지 않다.`;
}

export function buildOfficialJobsCareerHref(job?: OfficialJobsCareerJob) {
  const params = new URLSearchParams({
    source: OFFICIAL_JOBS_LANDING_SOURCE,
  });
  const roleTitle = normalizeOfficialJobsRoleTitle(job?.roleTitle);
  const companyName = normalizeOfficialJobsCompanyName(job?.companyName);
  const slug = String(job?.slug ?? "").trim();
  const roleId = String(job?.roleId ?? "").trim();

  if (roleTitle) params.set(OFFICIAL_JOBS_ONBOARDING_JOB_PARAM, roleTitle);
  if (companyName) {
    params.set(OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM, companyName);
  }
  if (slug) params.set(OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM, slug);
  if (roleId) params.set(OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM, roleId);

  return `/career?${params.toString()}`;
}

/**
 * Where a /jobs visitor without the posting card signs up or signs in: /career/join (12/10: the 5-step form and its
 * login page are no longer the way in), with the posting the button names, which signup records and opens in Career.
 * A browser that signed in before gets join's Welcome back. `nextPath`: the Career link whose posting params are kept.
 */
export function buildOfficialJobsLoginHref(
  localId?: string | null,
  nextPath = "/career"
) {
  const params = new URLSearchParams({
    source: OFFICIAL_JOBS_LANDING_SOURCE,
  });
  const normalizedLocalId = String(localId ?? "").trim();
  if (normalizedLocalId) params.set("lid", normalizedLocalId);

  try {
    const nextUrl = new URL(nextPath, "https://matchharper.com");
    const source = nextUrl.searchParams.get("source");
    const roleTitle = normalizeOfficialJobsRoleTitle(
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_PARAM)
    );
    const companyName = String(
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM) ?? ""
    )
      .trim()
      .slice(0, OFFICIAL_JOBS_COMPANY_NAME_MAX_LENGTH);
    const slug = String(
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM) ?? ""
    ).trim();
    const roleId = String(
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM) ?? ""
    ).trim();

    if (source === OFFICIAL_JOBS_LANDING_SOURCE && roleTitle) {
      params.set(OFFICIAL_JOBS_ONBOARDING_JOB_PARAM, roleTitle);
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && companyName) {
      params.set(OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM, companyName);
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && slug) {
      params.set(OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM, slug);
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && roleId) {
      params.set(OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM, roleId);
    }
  } catch {
    // Keep the generic login URL if nextPath is not parseable.
  }

  return `/career/join?${params.toString()}`;
}

/** hasHarperRole: whether the posting is linked to a Harper internal Role that Harper can introduce candidates to. */
export function buildOfficialJobsInitialChatDraft(
  roleTitle?: string | null,
  companyName?: string | null,
  locale: OfficialJobsLocale = "ko",
  hasHarperRole = true
) {
  const normalizedRoleTitle = normalizeOfficialJobsRoleTitle(roleTitle);
  if (!normalizedRoleTitle) return "";
  const normalizedCompanyName = normalizeOfficialJobsCompanyName(companyName);
  const copy = getOfficialJobsCopy(locale);
  const template = hasHarperRole
    ? normalizedCompanyName
      ? copy.initialChatDraftWithCompany
      : copy.initialChatDraft
    : normalizedCompanyName
      ? copy.similarChatDraftWithCompany
      : copy.similarChatDraft;
  return formatOfficialJobsCopy(
    template,
    {
      company: normalizedCompanyName,
      role: normalizedRoleTitle,
    }
  );
}

export function buildOfficialJobsInitialChatMentionLabel(
  roleTitle?: string | null,
  _companyName?: string | null,
  _locale: OfficialJobsLocale = "ko"
) {
  const normalizedRoleTitle = normalizeOfficialJobsRoleTitle(roleTitle);
  if (!normalizedRoleTitle) return "";
  return normalizedRoleTitle;
}

export type OfficialJobRow = Tables<"official_jobs">;

export type OfficialJob = {
  ashbyJobPostingId: string | null;
  id: string;
  slug: string;
  companyName: string;
  roleTitle: string;
  location: string;
  roleId: string | null;
  vertical: string;
  shortDescription: string;
  roleDescriptionMarkdown: string;
  compensation: string | null;
  employmentType: string | null;
  seniority: string | null;
  companyLogoUrl: string | null;
  companyWebsiteUrl: string | null;
  displayOrder: number;
  publishedAt: string | null;
  updatedAt: string;
};

export type OfficialJobListItem = Pick<
  OfficialJob,
  | "ashbyJobPostingId"
  | "id"
  | "slug"
  | "companyName"
  | "roleTitle"
  | "location"
  | "roleId"
  | "vertical"
>;

export type OfficialJobListRow = Pick<
  OfficialJobRow,
  | "ashby_job_posting_id"
  | "id"
  | "slug"
  | "company_name"
  | "role_title"
  | "location"
  | "role_id"
  | "vertical"
>;

export function isOfficialJobsInternalCopyIdentity(input: {
  roleTitle?: string | null;
  role_title?: string | null;
  slug?: string | null;
}) {
  const roleTitle = String(input.roleTitle ?? input.role_title ?? "").trim();
  const slug = String(input.slug ?? "")
    .trim()
    .toLowerCase();

  return (
    roleTitle === OFFICIAL_JOBS_INTERNAL_COPY_ROLE_TITLE ||
    slug === OFFICIAL_JOBS_INTERNAL_COPY_SLUG
  );
}

export function mapOfficialJobRow(row: OfficialJobRow): OfficialJob {
  return {
    ashbyJobPostingId: row.ashby_job_posting_id ?? null,
    id: row.id,
    slug: row.slug,
    companyName: row.company_name,
    roleTitle: row.role_title,
    location: row.location,
    roleId: row.role_id ?? null,
    vertical: row.vertical,
    shortDescription: row.short_description,
    roleDescriptionMarkdown: row.role_description_markdown,
    compensation: row.compensation,
    employmentType: row.employment_type,
    seniority: row.seniority,
    companyLogoUrl: row.company_logo_url,
    companyWebsiteUrl: row.company_website_url,
    displayOrder: row.display_order,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
  };
}

export function mapOfficialJobListRow(
  row: OfficialJobListRow
): OfficialJobListItem {
  return {
    ashbyJobPostingId: row.ashby_job_posting_id ?? null,
    id: row.id,
    slug: row.slug,
    companyName: row.company_name,
    roleTitle: row.role_title,
    location: row.location,
    roleId: row.role_id ?? null,
    vertical: row.vertical,
  };
}
