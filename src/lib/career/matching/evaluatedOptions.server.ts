import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { sqlLiteral } from "@/lib/sqlLiteral";
import { resolveCompanyLogoUrl } from "@/lib/imageUrl";
import { MIN_KOREA_SHARE } from "@/lib/career/companyLeadership";
import { parseCrunchbaseRounds, parseLastRound, parseNpsHeadcount, usableFunding } from "@/lib/career/companyProfile";
import { getReliableHeadcount, smoothHeadcountMonths } from "@/lib/career/companyProfileTypes";

/**
 * Every option Harper's searches scored for one person, best first: the postings and the companies
 * of all their matchings, each once at its best score. Closed postings and Harper-connected companies
 * are left out, as the searches leave them out. The order is the score; the score itself stays here.
 */
// Matchings hold about 600 options at the median and 1,100 at p90 (2026-11-24); a person has a few.
const MAX_ROWS = 5000;
const NPS_LABEL = "국민연금 가입 현황";

export type EvaluatedRole = {
  roleId: string;
  title: string | null;
  companyName: string | null;
  companyLogoUrl: string | null;
  companyDbId: number | null;
  location: string | null;
  postedAt: string | null;
  recommended: boolean;
  feedback: string | null;
};

/** Headcount the company page would show: 국민연금 months when they cover the company, else LinkedIn. */
export type EvaluatedHeadcount =
  | { kind: "count"; count: number; changeRate: number | null; months: number }
  | { kind: "range"; range: unknown };

export type EvaluatedCompany = {
  companyWorkspaceId: string;
  companyDbId: number | null;
  name: string | null;
  logoUrl: string | null;
  headcount: EvaluatedHeadcount | null;
  /** The latest round as research recorded it, else the total raised. */
  funding: { stage: string | null; amount: string | null; date: string | null; total: string | null } | null;
  hq: string | null;
  recommended: boolean;
  feedback: string | null;
};

export type EvaluatedOptions = { roles: EvaluatedRole[]; companies: EvaluatedCompany[] };

type Row = {
  role_id: string | null;
  company_workspace_id: string;
  title: string | null;
  location_text: string | null;
  posted_at: string | null;
  company_name: string | null;
  logo_url: string | null;
  company_db_logo: string | null;
  company_db_id: number | null;
  recommendation_id: string | null;
  feedback: string | null;
};

type CompanyRow = {
  company_workspace_id: string;
  location: string | null;
  employee_count_range: unknown;
  employee_count: number | null;
  nps: string | null;
  last_funding_round_description: string | null;
  last_funding_stage: string | null;
  total_funding_raised: string | null;
  crunchbase_events: unknown;
};

function headcountOf(row: CompanyRow | undefined): EvaluatedHeadcount | null {
  if (!row) return null;
  const linkedin = Number(row.employee_count) || 0;
  const months = row.nps ? smoothHeadcountMonths(parseNpsHeadcount(row.nps)) : [];
  const nps = getReliableHeadcount(months);
  // 국민연금 covers only the Korean entity; a global company's few Korean staff would understate it.
  if (nps && (!linkedin || nps.current / linkedin >= MIN_KOREA_SHARE))
    return { kind: "count", count: nps.current, changeRate: nps.changeRate, months: nps.monthCount };
  if (linkedin) return { kind: "count", count: linkedin, changeRate: null, months: 0 };
  return row.employee_count_range ? { kind: "range", range: row.employee_count_range } : null;
}

function fundingOf(row: CompanyRow | undefined): EvaluatedCompany["funding"] {
  if (!row) return null;
  const last = parseLastRound(row.last_funding_round_description, row.last_funding_stage);
  const total = usableFunding(row.total_funding_raised, 24);
  // Crunchbase dates the rounds research left undated, as the company page does.
  const round = parseCrunchbaseRounds({ timeline: { recent_events: row.crunchbase_events } }).at(-1);
  const stage = last?.stage ?? round?.stage ?? null;
  const date = last?.date ?? (round && (!last?.stage || round.stage.toLowerCase() === last.stage.toLowerCase()) ? round.date : null);
  if (!stage && !total) return null;
  return { stage, amount: last?.amount ?? null, date, total };
}

async function readCompanyFacts(admin: TalentAdminClient, workspaceIds: string[]) {
  if (!workspaceIds.length) return new Map<string, CompanyRow>();
  const ids = workspaceIds.map((id) => `${sqlLiteral(id)}::uuid`).join(",");
  const rows = await executeSql<CompanyRow>(
    admin,
    `
    select w.company_workspace_id, cd.location, cd.employee_count_range,
      case when jsonb_typeof(cd.harvestapi_information->'employeeCount') = 'number'
        then (cd.harvestapi_information->>'employeeCount')::float end as employee_count,
      (select d.content from public.company_datas d
        where d.company_workspace_id = w.company_workspace_id and d.label = ${sqlLiteral(NPS_LABEL)}
        order by d.checked_at desc nulls last, d.updated_at desc limit 1) as nps,
      fund.last_funding_round_description, fund.last_funding_stage, fund.total_funding_raised,
      cd.crunchbase_information->'timeline'->'recent_events' as crunchbase_events
    from public.company_workspace w
    left join public.company_db cd on cd.id = w.company_db_id
    left join lateral (
      select c.last_funding_round_description, c.last_funding_stage, c.total_funding_raised
      from public.company_data c
      where c.company_workspace_id = w.company_workspace_id and coalesce(c.confidence, 0) >= 70
      order by c.updated_at desc nulls last limit 1
    ) fund on true
    where w.company_workspace_id in (${ids})
  `,
    MAX_ROWS
  );
  return new Map(rows.map((row) => [row.company_workspace_id, row]));
}

export async function readEvaluatedOptions(admin: TalentAdminClient, userId: string): Promise<EvaluatedOptions> {
  const user = `${sqlLiteral(userId)}::uuid`;
  const rows = await executeSql<Row>(
    admin,
    `
    with pool as (
      select distinct on (coalesce(c.role_id::text, 'company:' || c.company_workspace_id::text))
        c.role_id, c.company_workspace_id, c.latest_score
      from public.talent_matching_candidates c
      where c.talent_id = ${user} and c.latest_score is not null
      order by coalesce(c.role_id::text, 'company:' || c.company_workspace_id::text), c.latest_score desc
    )
    select p.role_id, w.company_workspace_id,
      r.name as title, r.location_text, r.posted_at,
      coalesce(nullif(trim(w.published_name), ''), w.company_name) as company_name, w.logo_url, cd.logo as company_db_logo, w.company_db_id,
      t.id as recommendation_id, t.feedback
    from pool p
    left join public.company_roles r on r.role_id = p.role_id
    join public.company_workspace w on w.company_workspace_id = coalesce(r.company_workspace_id, p.company_workspace_id)
    left join public.company_db cd on cd.id = w.company_db_id
    left join lateral (
      select o.id, o.feedback from public.talent_opportunity_recommendation o
      where o.talent_id = ${user}
        and (case when p.role_id is not null then o.role_id = p.role_id
             else o.role_id is null and o.company_workspace_id = p.company_workspace_id end)
      order by o.created_at desc limit 1
    ) t on true
    where not coalesce(w.is_internal, false)
      and (p.role_id is null or (
        r.role_id is not null
        and coalesce(r.is_expired, false) = false
        and lower(trim(coalesce(r.status, 'active'))) not in ('archived', 'closed', 'deleted', 'ended', 'expired', 'inactive')
        and (r.expires_at is null or r.expires_at >= now())
      ))
    order by p.latest_score desc
  `,
    MAX_ROWS
  );
  const logoOf = (row: Row) =>
    resolveCompanyLogoUrl({ companyDbLogoUrl: row.company_db_logo, workspaceLogoUrl: row.logo_url });
  const roles: EvaluatedRole[] = [];
  const companyRows: Row[] = [];
  for (const row of rows) {
    if (!row.role_id) {
      companyRows.push(row);
      continue;
    }
    roles.push({
      roleId: row.role_id,
      title: row.title,
      companyName: row.company_name,
      companyLogoUrl: logoOf(row),
      companyDbId: row.company_db_id,
      location: row.location_text,
      postedAt: row.posted_at,
      recommended: Boolean(row.recommendation_id),
      feedback: row.feedback ?? null,
    });
  }
  const facts = await readCompanyFacts(admin, companyRows.map((row) => row.company_workspace_id));
  const companies = companyRows.map((row): EvaluatedCompany => {
    const fact = facts.get(row.company_workspace_id);
    return {
      companyWorkspaceId: row.company_workspace_id,
      companyDbId: row.company_db_id,
      name: row.company_name,
      logoUrl: logoOf(row),
      headcount: headcountOf(fact),
      funding: fundingOf(fact),
      hq: fact?.location ?? null,
      recommended: Boolean(row.recommendation_id),
      feedback: row.feedback ?? null,
    };
  });
  return { roles, companies };
}
