import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { embedHint, readDirectionHint } from "./discovery";

/**
 * A company's open postings with their role IDs, closest to what the person is after first, for a turn about joining
 * that company (the company card's 지원하기 / 연락하기 button): which posting could be applied to is Harper's
 * call, and get_role_context or an application starts from the ID. The card only counts them and names the closest
 * three titles (discovery.ts). Open postings are the search table's (role_search: external, not expired).
 */
export type CompanyOpenRole = {
  roleId: string;
  title: string;
  location: string | null;
  workMode: string | null;
  seniority: string | null;
  postedAt: string | null;
  kinds: string[];
};

export type CompanyOpenRoles = { total: number; roles: CompanyOpenRole[] };

type Row = Record<string, any>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OPEN_ROLES_SHOWN = 15;

/** Each company's open postings, up to `limit` of them, closest to the person's direction (their Search Brief, else their current title) first. */
export async function readCompanyOpenRoles(admin: TalentAdminClient, companyWorkspaceIds: readonly string[],
  options: { userId?: string; limit?: number; signal?: AbortSignal } = {}): Promise<Map<string, CompanyOpenRoles>> {
  const ids = [...new Set(companyWorkspaceIds.filter(id => UUID.test(id)))];
  const found = new Map<string, CompanyOpenRoles>();
  if (!ids.length) return found;
  const limit = Math.max(1, Math.min(options.limit ?? OPEN_ROLES_SHOWN, 50));
  const vector = options.userId
    ? await embedHint(await readDirectionHint(admin, options.userId).catch(() => undefined), options.signal)
    : undefined;
  const closeness = vector?.length === 1536 && vector.every(Number.isFinite)
    ? `s.embedding <=> '[${vector.join(",")}]'::halfvec(1536)` : "1";
  const { executeSql } = await import("@/lib/externalRecommendationsV2/retrieval");
  const rows = await executeSql<Row>(admin, `
    SELECT * FROM (
      SELECT s.company_workspace_id::text AS company_workspace_id, s.role_id::text AS role_id, s.name, r.location_text,
        r.work_mode, s.seniority_level, s.posted_at, s.is_intern, s.is_contract, s.is_parttime, s.is_hiring_post,
        count(*) OVER (PARTITION BY s.company_workspace_id) AS total,
        row_number() OVER (PARTITION BY s.company_workspace_id ORDER BY ${closeness}, s.posted_at DESC NULLS LAST) AS place
      FROM public.role_search s JOIN public.company_roles r ON r.role_id = s.role_id
      WHERE s.company_workspace_id = ANY(ARRAY[${ids.map(id => `'${id}'::uuid`).join(",")}])
        AND (s.expires_at IS NULL OR s.expires_at > now())
    ) ranked WHERE place <= ${limit} ORDER BY company_workspace_id, place`, ids.length * limit);
  for (const row of rows) {
    const id = String(row.company_workspace_id);
    const entry = found.get(id) ?? { total: Number(row.total) || 0, roles: [] };
    entry.roles.push({
      roleId: String(row.role_id),
      title: String(row.name ?? "").trim(),
      location: text(row.location_text),
      workMode: text(row.work_mode),
      seniority: text(row.seniority_level),
      postedAt: text(row.posted_at)?.slice(0, 10) ?? null,
      kinds: [row.is_hiring_post && "hiring post", row.is_intern && "internship", row.is_contract && "contract", row.is_parttime && "part-time"]
        .filter((kind): kind is string => Boolean(kind)),
    });
    found.set(id, entry);
  }
  return found;
}

const text = (value: unknown) => {
  const trimmed = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return trimmed || null;
};

/** One line per posting under the company, for Harper's input; "no open posting indexed" when none is. */
export function formatCompanyOpenRoles(open: CompanyOpenRoles | undefined) {
  if (!open?.roles.length) return "Open postings: none indexed.";
  const shown = open.roles.length < open.total ? `, the ${open.roles.length} closest to what they are after` : "";
  return [
    `Open postings (${open.total}${shown}):`,
    ...open.roles.map(role => `- role ${role.roleId} · ${[
      role.title, role.location, role.workMode, role.seniority, ...role.kinds, role.postedAt && `posted ${role.postedAt}`,
    ].filter(Boolean).join(" · ")}`),
  ].join("\n");
}
