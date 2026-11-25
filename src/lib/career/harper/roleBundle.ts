/**
 * The facts of roles the runtime already knows a turn is about (an event's role or recommendation targets,
 * a daily source's roles): each role's context with its employer's card, as get_role_context would return
 * them (redesign README 6.1 item 6). A turn about one opportunity starts from it instead of reading it.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

export async function readRoleContextBundle(admin: TalentAdminClient, userId: string, roleIds: readonly string[]) {
  const ids = [...new Set(roleIds.filter(Boolean))];
  if (!ids.length) return "";
  const [{ runGetRoleContext }, { readCompanyProjections, formatCompanyTargets }, { readCompanyCards }] = await Promise.all([
    import("@/lib/talentOnboarding/tools"), import("@/lib/career/resources/companyData"), import("@/lib/career/companies/card"),
  ]);
  const result = await runGetRoleContext({ admin, userId, roleIds: ids, activityOffset: 0 });
  const refs = result.roles.filter(role => role.found).map(role => ({ kind: "role" as const, id: role.roleId }));
  const projections = refs.length ? await readCompanyProjections({ admin, userId }, refs, { mode: "list", refresh: false }) : new Map();
  const cards = projections.size ? await readCompanyCards(admin, [...projections.values()].map(company => company.companyRef.id), { userId }) : undefined;
  return [result.modelOutput, projections.size ? formatCompanyTargets(projections, cards) : ""].filter(Boolean).join("\n\n");
}

/** Role IDs behind a turn's targets: roles as they are, recommendations through the role they recommend. */
export async function targetRoleIds(admin: TalentAdminClient, userId: string, targets: ReadonlyArray<{ kind: string; id: string }>) {
  const roles = targets.filter(target => target.kind === "role").map(target => target.id);
  const recommendations = targets.filter(target => target.kind === "recommendation").map(target => target.id);
  if (!recommendations.length) return roles;
  const { data } = await (admin as any).from("talent_opportunity_recommendation").select("role_id")
    .eq("talent_id", userId).in("id", recommendations);
  return [...roles, ...((data ?? []) as Array<{ role_id: string | null }>).flatMap(row => row.role_id ? [row.role_id] : [])];
}
