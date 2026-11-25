/**
 * A matching's options for `candidates.md`: the pool `talent_matching_candidates` keeps, highest
 * weighted score first, with each role's basic facts and whether it was recommended. Company facts
 * come from the company cards the adapter attaches, so they are not repeated here.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { db } from "./deps";

type Row = Record<string, any>;

function payText(role: Row) {
  const low = Number(role.salary_min), high = Number(role.salary_max);
  if (!Number.isFinite(low) && !Number.isFinite(high)) return "";
  const amount = (value: number) => value.toLocaleString("en-US");
  const range = Number.isFinite(low) && Number.isFinite(high) && low !== high ? `${amount(low)}–${amount(high)}`
    : amount(Number.isFinite(low) ? low : high);
  return [`pay ${range}`, role.salary_currency, role.salary_period ? `per ${role.salary_period}` : "",
    role.salary_is_predicted ? "(estimated)" : ""].filter(Boolean).join(" ");
}

export async function readCandidatePool(admin: TalentAdminClient, args: { userId: string; matchingId: string; limit: number }) {
  const { data, error, count } = await db(admin, "talent_matching_candidates")
    .select("number,role_id,company_workspace_id,latest_score,angles", { count: "exact" })
    .eq("matching_id", args.matchingId).eq("talent_id", args.userId)
    .order("latest_score", { ascending: false, nullsFirst: false }).order("number")
    .range(0, Math.max(0, args.limit - 1));
  if (error) throw new Error(error.message);
  const pool: Row[] = data ?? [];
  const roleIds = [...new Set(pool.flatMap(row => row.role_id ? [String(row.role_id)] : []))];
  const [roles, recommendations, scoring] = await Promise.all([
    roleIds.length
      ? db(admin, "company_roles")
        .select("role_id,name,location_text,salary_min,salary_max,salary_currency,salary_period,salary_is_predicted,posted_at,company_workspace_id")
        .in("role_id", roleIds)
      : { data: [] },
    db(admin, "talent_opportunity_recommendation").select("role_id,company_workspace_id,feedback").eq("talent_id", args.userId),
    import("@/lib/externalRecommendationsV2/contract").catch(() => null),
  ]);
  const roleOf = new Map<string, Row>(((roles.data ?? []) as Row[]).map(role => [String(role.role_id), role]));
  const companyIds = [...new Set([
    ...pool.flatMap(row => row.company_workspace_id ? [String(row.company_workspace_id)] : []),
    ...[...roleOf.values()].flatMap(role => role.company_workspace_id ? [String(role.company_workspace_id)] : []),
  ])];
  const companies = companyIds.length
    ? await db(admin, "company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", companyIds)
    : { data: [] };
  const nameOf = new Map<string, string>(((companies.data ?? []) as Row[]).map(row => [String(row.company_workspace_id), String(row.company_name ?? "")]));
  const key = (row: Row) => row.role_id ? `role:${row.role_id}` : `company:${row.company_workspace_id}`;
  const recommendationOf = new Map<string, Row>(((recommendations.data ?? []) as Row[]).map(row => [key(row), row]));
  const score = (value: unknown) => {
    const number = Number(value);
    if (value === null || value === undefined || !Number.isFinite(number)) return "not scored";
    const shown = scoring?.scoreForLlm ? scoring.scoreForLlm(number) : number;
    return `score ${Math.round(shown)}`;
  };
  return {
    total: count ?? pool.length,
    options: pool.map(row => {
      const role = row.role_id ? roleOf.get(String(row.role_id)) : undefined;
      const companyId = String(role?.company_workspace_id ?? row.company_workspace_id ?? "") || null;
      const recommendation = recommendationOf.get(key(row));
      const recommended = recommendation ? `recommended${recommendation.feedback ? ` (${recommendation.feedback})` : ""}` : null;
      const head = [
        `[${row.number}] ${(companyId && nameOf.get(companyId)) || "?"}`,
        row.role_id ? `${role?.name ?? "role"} (role ${row.role_id})` : `the company itself (company ${row.company_workspace_id})`,
        score(row.latest_score),
        Array.isArray(row.angles) && row.angles.length ? row.angles.join("/") : "",
        recommended ?? "",
      ].filter(Boolean).join(" · ");
      const detail = role ? [role.location_text, role.posted_at ? `posted ${String(role.posted_at).slice(0, 10)}` : "", payText(role)]
        .filter(Boolean).join(" · ") : "";
      return { text: detail ? `${head}\n${detail}` : head, companyWorkspaceId: companyId, recommended };
    }),
  };
}
