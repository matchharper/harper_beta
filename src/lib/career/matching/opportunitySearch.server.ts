import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { resolveCompanyLogoUrl } from "@/lib/imageUrl";
import { sqlLiteral } from "@/lib/sqlLiteral";
import { opportunitySearchTokens } from "../opportunitySearchText";

/**
 * The names a company is listed under, as SQL text for a workspace `w` and its directory row `cd`: its own name,
 * LinkedIn's, and each job site's that lists its postings (jobs_companies_sources: 원티드, 직행, VC 포트폴리오).
 */
export const companyNamesSql = (workspace = "w", directory = "cd") => `concat_ws(E'\\n', ${workspace}.company_name,
  ${workspace}.published_name, ${directory}.name, (select string_agg(concat_ws(E'\\n', s.linkedin_name,
    s.wanted_company_name, s.zighang_company_name, s.vc_company_name), E'\\n')
  from public.jobs_companies_sources s where s.company_workspace_id = ${workspace}.company_workspace_id))`;

const ILIKE_ESCAPE = /[\\%_]/g;
// ilike lets the trigram indexes find a word of three or more letters. A shorter word gives them no trigram, and
// an index scan then reads every entry (about 1s on posting titles), so it is matched on lower(column), which no
// index covers, and the rows are read instead.
const trigramWord = (token: string) => [...token].length >= 3;
const containsSql = (column: string, token: string) => {
  const pattern = sqlLiteral(`%${token.replace(ILIKE_ESCAPE, (c) => `\\${c}`)}%`);
  return trigramWord(token) ? `${column} ilike ${pattern}` : `lower(${column}) like ${pattern}`;
};

/** Workspaces with any of the words in one of their names (companyNamesSql's sources). */
const namedSql = (words: readonly string[]) => {
  const any = (column: string) => `(${words.map((word) => containsSql(column, word)).join(" or ")})`;
  return `select company_workspace_id from public.company_workspace where ${any("company_name")}
      union select w.company_workspace_id from public.company_db cd
        join public.company_workspace w on w.company_db_id = cd.id where ${any("cd.name")}
      union select company_workspace_id from public.jobs_companies_sources where company_workspace_id is not null
        and (${["linkedin_name", "wanted_company_name", "zighang_company_name", "vc_company_name"].map(any).join(" or ")})`;
};
/** A company's display fields and its names, lower-cased, for workspaces `w` in `where`. */
const companiesSql = (where: string, user: string) => `
      select w.company_workspace_id, w.company_db_id,
        coalesce(nullif(trim(w.published_name), ''), w.company_name) as company_name, w.logo_url, cd.logo as company_db_logo,
        lower(${companyNamesSql()}) as names
      from public.company_workspace w
      left join public.company_db cd on cd.id = w.company_db_id
      where ${where}
        and not coalesce(w.is_internal, false)
        and (w.private_to_talent_id is null or w.private_to_talent_id = ${user})`;
const everyTokenSql = (text: string, tokens: readonly string[]) =>
  tokens.map((token) => `strpos(${text}, ${sqlLiteral(token)}) > 0`).join(" and ");

// eligibilitySql's conditions on the posting row itself; the company conditions are applied per company below.
const openPostingSql = (live: string) => `cr.source_type = 'external' and ${live}
  and coalesce(cr.source_provider, '') <> 'user_submitted'
  and (cr.expires_at is null or cr.expires_at > now())
  and lower(coalesce(cr.information->>'testOnly', 'false')) <> 'true'`;
// Written as the predicate of the partial trigram index on live posting titles, so a word it can find uses it.
const LIVE_INDEXED = `coalesce(cr.is_expired, false) = false
  and cr.status <> all (array['ended', 'expired', 'closed', 'inactive', 'archived'])`;
// The same rows, written so no partial index matches: for a short word the planner otherwise walks every entry of
// such an index (about 0.9s for 쿠팡) instead of reading the table in parallel (about 0.2s).
const LIVE_UNINDEXED = `cr.is_expired is not true and cr.status not in ('ended', 'expired', 'closed', 'inactive', 'archived')`;
const OPEN_POSTING_SQL = openPostingSql(LIVE_INDEXED);

/**
 * Open postings and companies matching every word, for one person. A posting matches when every word is in its
 * title or in its company's names; a company when every word is in its names. Postings are the ones Harper's search
 * may return (eligibilitySql in externalRecommendationsV2/roleSql); Harper-connected companies, companies private to
 * another person and postings already reviewed for this person are left out. Newest postings first, companies with
 * the most open postings first.
 *
 * The longest word finds the candidates on indexes: companies with it in a name (then each company's postings), and
 * postings with it in the title. Every match has it in one of the two, so the other words are checked on those.
 */
export function buildOpportunitySearchSql(args: {
  tokens: readonly string[];
  userId: string;
  roleLimit: number;
  companyLimit: number;
}) {
  const { tokens, roleLimit, companyLimit } = args;
  if (!tokens.length) throw new Error("Nothing to search for.");
  const longest = tokens.reduce((found, token) => (token.length > found.length ? token : found));
  const user = `${sqlLiteral(args.userId)}::uuid`;
  const others = tokens.filter((token) => token !== longest);
  return `
    with companies as materialized (${companiesSql(`w.company_workspace_id in (${namedSql([longest])})`, user)}
    ), hidden as (
      select company_workspace_id from public.company_workspace where is_internal
      union select company_workspace_id from public.company_workspace
        where private_to_talent_id is not null and private_to_talent_id <> ${user}
    ), reviewed as (
      select c.role_id from public.talent_matching_candidates c
      join public.talent_matchings m on m.id = c.matching_id
      where m.talent_id = ${user} and c.role_id is not null and c.latest_score is not null
    ), by_company as (
      select r.role_id, r.posted_at, c.company_workspace_id
      from companies c
      -- Each company's postings through its index; offset 0 keeps it a loop rather than a scan of every posting.
      cross join lateral (
        select cr.role_id, cr.posted_at from public.company_roles cr
        where cr.company_workspace_id = c.company_workspace_id and ${OPEN_POSTING_SQL}
          and ${everyTokenSql("(c.names || E'\\n' || lower(coalesce(cr.name, '')))", tokens)}
          and cr.role_id not in (select role_id from reviewed)
        order by cr.posted_at desc nulls last
        limit ${roleLimit} offset 0
      ) r
    ), title_hits as materialized (
      select cr.role_id, cr.posted_at, cr.company_workspace_id, lower(cr.name) as title from public.company_roles cr
      where ${openPostingSql(trigramWord(longest) ? LIVE_INDEXED : LIVE_UNINDEXED)}
        and ${containsSql("coalesce(cr.name, '')", longest)}
    ), ${others.length
      // A posting with the longest word in its title may have the other words in its company's names.
      ? `others_named as materialized (${companiesSql(`w.company_workspace_id in (${namedSql(others)})
        and w.company_workspace_id in (select company_workspace_id from title_hits)`, user)}),`
      : ""} by_title as (
      select t.role_id, t.posted_at, t.company_workspace_id from title_hits t
      ${others.length ? "left join others_named o on o.company_workspace_id = t.company_workspace_id" : ""}
      where t.company_workspace_id not in (select company_workspace_id from hidden)
        and t.role_id not in (select role_id from reviewed)
        and (${everyTokenSql("t.title", tokens)}${others.length ? ` or ${everyTokenSql("(t.title || E'\\n' || o.names)", tokens)}` : ""})
      order by t.posted_at desc nulls last
      limit ${roleLimit}
    ), roles as (
      select distinct on (role_id) * from (select * from by_company union all select * from by_title) found
      order by role_id
    )
    select 'role' as kind, row_number() over (order by r.posted_at desc nulls last, r.role_id) as rank, r.role_id,
      cr.name as title, cr.location_text, r.posted_at, w.company_workspace_id, w.company_db_id,
      coalesce(nullif(trim(w.published_name), ''), w.company_name) as company_name, w.logo_url,
      cd.logo as company_db_logo, null::bigint as open_roles, cr.country_code
    from (select * from roles order by posted_at desc nulls last, role_id limit ${roleLimit}) r
    join public.company_roles cr on cr.role_id = r.role_id
    join public.company_workspace w on w.company_workspace_id = r.company_workspace_id
    left join public.company_db cd on cd.id = w.company_db_id
    union all
    select * from (
      select 'company', row_number() over (order by open.n desc, c.company_workspace_id), null::uuid, null::text,
        null::text, null::timestamptz, c.company_workspace_id, c.company_db_id, c.company_name, c.logo_url,
        c.company_db_logo, open.n, null::text
      from companies c
      cross join lateral (
        select count(*) as n from public.company_roles cr
        where cr.company_workspace_id = c.company_workspace_id and ${OPEN_POSTING_SQL}
      ) open
      where ${everyTokenSql("c.names", tokens)} and open.n > 0
      order by open.n desc, c.company_workspace_id
      limit ${companyLimit}
    ) found_companies
  `;
}

// The page shows these under the reviewed matches; a person narrows the words rather than paging through more.
const ROLE_LIMIT = 50;
const COMPANY_LIMIT = 10;

export type OpportunitySearchRole = {
  roleId: string;
  title: string | null;
  location: string | null;
  postedAt: string | null;
  countryCode: string | null;
  companyWorkspaceId: string;
  companyDbId: number | null;
  companyName: string | null;
  companyLogoUrl: string | null;
};

export type OpportunitySearchCompany = {
  companyWorkspaceId: string;
  companyDbId: number | null;
  name: string | null;
  logoUrl: string | null;
  openRoles: number;
};

export type OpportunitySearchResult = { roles: OpportunitySearchRole[]; companies: OpportunitySearchCompany[] };

type Row = {
  kind: "role" | "company";
  rank: number | string;
  role_id: string | null;
  title: string | null;
  location_text: string | null;
  posted_at: string | null;
  company_workspace_id: string;
  company_db_id: number | string | null;
  company_name: string | null;
  logo_url: string | null;
  company_db_logo: string | null;
  open_roles: number | string | null;
  country_code: string | null;
};

/** Open postings and companies Harper has not reviewed for this person yet, matching what they typed. */
export async function searchOpenOpportunities(
  admin: TalentAdminClient,
  userId: string,
  query: string
): Promise<OpportunitySearchResult> {
  const tokens = opportunitySearchTokens(query);
  if (!tokens.length) return { roles: [], companies: [] };
  const rows = await executeSql<Row>(
    admin,
    buildOpportunitySearchSql({ tokens, userId, roleLimit: ROLE_LIMIT, companyLimit: COMPANY_LIMIT }),
    ROLE_LIMIT + COMPANY_LIMIT
  );
  const sorted = [...rows].sort((a, b) => Number(a.rank) - Number(b.rank));
  const logoOf = (row: Row) =>
    resolveCompanyLogoUrl({ companyDbLogoUrl: row.company_db_logo, workspaceLogoUrl: row.logo_url });
  const dbId = (value: Row["company_db_id"]) => (value === null ? null : Number(value));
  return {
    roles: sorted.flatMap((row) =>
      row.kind === "role" && row.role_id
        ? [{
            roleId: row.role_id,
            title: row.title,
            location: row.location_text,
            postedAt: row.posted_at,
            countryCode: row.country_code,
            companyWorkspaceId: row.company_workspace_id,
            companyDbId: dbId(row.company_db_id),
            companyName: row.company_name,
            companyLogoUrl: logoOf(row),
          }]
        : []
    ),
    companies: sorted.flatMap((row) =>
      row.kind === "company"
        ? [{
            companyWorkspaceId: row.company_workspace_id,
            companyDbId: dbId(row.company_db_id),
            name: row.company_name,
            logoUrl: logoOf(row),
            openRoles: Number(row.open_roles) || 0,
          }]
        : []
    ),
  };
}
