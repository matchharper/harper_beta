import { sqlLiteral } from "@/lib/sqlLiteral";
import {
  buildBlockedCompanySql,
  previouslyRecommendedRoleExclusionSql,
} from "../talentOnboarding/jobPostingRecommendations";

const closedRoleStatusesSql = "'expired','closed','inactive','archived','ended'";

/** Expiration is checked again when reading saved results, not just at retrieval. */
export function expiredExternalRoleSql(alias = "cr") {
  return `(COALESCE(${alias}.is_expired, false)
    OR (${alias}.expires_at IS NOT NULL AND ${alias}.expires_at <= now())
    OR COALESCE(${alias}.status IN (${closedRoleStatusesSql}), false))`;
}

/** Postings of a company another talent added without a match (company_workspace.private_to_talent_id) are not this talent's. */
export function privateCompanyExclusionSql(userId: string, alias = "cr") {
  return `NOT EXISTS (SELECT 1 FROM public.company_workspace pw WHERE pw.company_workspace_id=${alias}.company_workspace_id
    AND pw.private_to_talent_id IS NOT NULL AND pw.private_to_talent_id <> ${sqlLiteral(userId)}::uuid)`;
}

export function eligibilitySql(args: {
  userId: string;
  blockedCompanies: string[];
  asOf?: string | null;
  includePreviouslyRecommended?: boolean;
  /** Harper-connected companies are evaluated through their own path, not Career discovery. */
  excludeInternalCompanies?: boolean;
}) {
  return [
    "cr.source_type = 'external'",
    "COALESCE(cr.source_provider,'') <> 'user_submitted'",
    args.excludeInternalCompanies ? "NOT COALESCE(cw.is_internal,false)" : "",
    privateCompanyExclusionSql(args.userId),
    "COALESCE(cr.is_expired,false) = false",
    "(cr.expires_at IS NULL OR cr.expires_at > now())",
    `cr.status NOT IN (${closedRoleStatusesSql})`,
    "lower(coalesce(cr.information->>'testOnly','false')) <> 'true'",
    args.includePreviouslyRecommended ? "" : previouslyRecommendedRoleExclusionSql(args.userId, args.asOf),
    ...buildBlockedCompanySql(args.blockedCompanies),
  ]
    .filter(Boolean)
    .join(" AND ");
}
/** A posting this talent copied from the web (save_job_posting suggest) is
 * private to them: excluded from everyone's search, evaluable only when they
 * name it by exact role ID. */
export function ownSubmittedRoleSql(args: {
  userId: string;
  blockedCompanies: string[];
}) {
  return [
    "cr.source_type = 'external'",
    "cr.source_provider = 'user_submitted'",
    `COALESCE(cr.information->'submittedTalentIds','[]'::jsonb) ? ${sqlLiteral(args.userId)}`,
    `NOT ${expiredExternalRoleSql("cr")}`,
    "lower(coalesce(cr.information->>'testOnly','false')) <> 'true'",
    ...buildBlockedCompanySql(args.blockedCompanies),
  ].join(" AND ");
}

export const ROLE_SELECT = `cr.role_id::text, cr.company_workspace_id::text, cr.name AS role_name,
cr.description, cr.external_jd_url, cr.country_code, cr.location_text, cr.work_mode, cr.type, cr.posted_at, cr.updated_at,
cr.salary_min, cr.salary_max, cr.salary_currency, cr.salary_period, cr.salary_range, cr.seniority_level,
cr.summary, cr.salary_is_predicted, coalesce(cr.information ? 'hiringPost',false) AS is_hiring_post,
cw.company_name,cw.company_description,cw.test_score AS company_test_score, cd.name AS company_db_name, cd.description AS company_db_description,
cd.short_description AS company_db_short_description,cd.location AS company_db_location,
cd.founded_year AS company_db_founded_year,cd.employee_count_range AS company_db_employee_count_range`;
export const ROLE_JOINS = `JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
LEFT JOIN public.company_db cd ON cd.id=cw.company_db_id`;
