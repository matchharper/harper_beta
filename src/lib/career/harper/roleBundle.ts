/**
 * The facts of roles the runtime already knows a turn is about (an event's role or recommendation targets,
 * a daily source's roles): each role's context with its employer's card, as get_role_context would return
 * them (redesign README 6.1 item 6). A turn about one opportunity starts from it instead of reading it.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

export async function readRoleContextBundle(
  admin: TalentAdminClient, userId: string, roleIds: readonly string[], options: { applicationForm?: boolean; contacts?: boolean } = {},
) {
  const ids = [...new Set(roleIds.filter(Boolean))];
  if (!ids.length) return "";
  const { runGetRoleContext } = await import("@/lib/talentOnboarding/tools");
  const result = await runGetRoleContext({ admin, userId, roleIds: ids, activityOffset: 0, applicationForm: options.applicationForm });
  const found = result.roles.filter(role => role.found).map(role => role.roleId);
  const [cards, { readReactedStanding }] = await Promise.all([
    readEmployerCards(admin, userId, found, { contacts: options.contacts }), import("@/lib/career/companies/reactedStanding"),
  ]);
  const beside = await readReactedStanding(admin, userId, found).catch(error => {
    console.warn("[career] reacted companies unavailable", error instanceof Error ? error.message : String(error));
    return "";
  });
  return [result.modelOutput, cards, beside].filter(Boolean).join("\n\n");
}

/**
 * The employers' cards for these roles (size and its change, funding, pay records, hiring signals), as get_role_context
 * shows them. contacts adds the people found to contact there, for a turn the person started about the role; scheduled
 * runs and the memory review leave them out.
 */
export async function readEmployerCards(admin: TalentAdminClient, userId: string, roleIds: readonly string[], options: { contacts?: boolean } = {}) {
  const refs = [...new Set(roleIds.filter(Boolean))].map(id => ({ kind: "role" as const, id }));
  if (!refs.length) return "";
  const [{ readCompanyProjections, formatCompanyTargets }, { readCompanyCards }] = await Promise.all([
    import("@/lib/career/resources/companyData"), import("@/lib/career/companies/card"),
  ]);
  const projections = await readCompanyProjections({ admin, userId }, refs, { mode: "list", refresh: false });
  if (!projections.size) return "";
  const cards = await readCompanyCards(admin, [...projections.values()].map(company => company.companyRef.id), { userId, contacts: options.contacts });
  return formatCompanyTargets(projections, cards);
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
