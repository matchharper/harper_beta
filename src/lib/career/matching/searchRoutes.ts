import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { HARPER_CONNECTED_NOTE, resolveCompanyNames } from "./companyNames";
import { resolvePoolNumbers } from "./candidatePool";
import { companyForTalent, companyIdentityOf, identityTarget, looksLikeCompanyUrl } from "@/lib/career/companies/linked";
import { writtenTargetRef } from "@/lib/career/companies/publicTarget";

/** Turns the company references an agent writes (option numbers, workspace IDs,
 * names, official sites, LinkedIn pages) into public company workspaces. */
type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function publicIds(admin: TalentAdminClient, ids: string[], talentId?: string) {
  if (!ids.length) return [];
  // A company added for another talent without a match is not this talent's to use.
  const { data, error } = await db(admin, "company_workspace").select("company_workspace_id")
    .in("company_workspace_id", ids).eq("is_internal", false)
    .or(talentId ? `private_to_talent_id.is.null,private_to_talent_id.eq.${talentId}` : "private_to_talent_id.is.null");
  if (error) throw new Error(error.message);
  const ok = new Set((data ?? []).map((r: Row) => r.company_workspace_id));
  return ids.filter(id => ok.has(id));
}

/** Option numbers, workspace IDs or names → company workspace IDs. */
export async function resolveCompanyRefs(admin: TalentAdminClient, matchingId: string | undefined, refs: unknown[] | undefined, talentId: string) {
  const notes: string[] = [];
  // "company_workspace:<id>" is how receipts print a company; read it as that ID, not as a name.
  const list = (refs ?? []).filter(r => r !== null && r !== undefined && String(r).trim() !== "").map(r => {
    const ref = typeof r === "string" ? writtenTargetRef(r) : null;
    return ref && (ref.kind === "company_workspace" || ref.kind === "company") ? ref.id : r;
  });
  const numbers = list.filter(r => typeof r === "number" || /^\d+$/.test(String(r))).map(Number);
  const uuids = list.map(String).filter(r => UUID.test(r));
  const names = list.map(String).filter(r => !UUID.test(r) && !/^\d+$/.test(r));
  const ids: string[] = [];
  if (numbers.length) {
    const pool = await resolvePoolNumbers(admin, matchingId, numbers);
    const roleIds = [...pool.values()].flatMap(k => k.roleId ? [k.roleId] : []);
    const { data } = roleIds.length ? await db(admin, "company_roles").select("company_workspace_id").in("role_id", roleIds) : { data: [] };
    ids.push(...[...pool.values()].flatMap(k => k.companyWorkspaceId ? [k.companyWorkspaceId] : []),
      ...(data ?? []).map((r: Row) => r.company_workspace_id));
  }
  ids.push(...await publicIds(admin, uuids, talentId));
  if (names.length) {
    const named = await resolveNamed(admin, names, talentId);
    ids.push(...named.ids);
    notes.push(...named.notes);
  }
  return { ids: [...new Set(ids)], notes };
}

/**
 * Names resolve against Harper's company directory. A site's own address or a
 * LinkedIn company page resolves to the shared company it matches; one that
 * matches none is added for this talent alone, so a team found on the web is
 * compared with everything else without being shown to other talents.
 * Harper-connected companies are left out (recommendation doc 2.11), and the note says so, so the search is not retried for them.
 */
export async function resolveNamed(admin: TalentAdminClient, entries: string[], talentId: string) {
  const ids: string[] = [], notes: string[] = [], registered: string[] = [];
  const urls = entries.filter(looksLikeCompanyUrl), names = entries.filter(e => !looksLikeCompanyUrl(e));
  for (const value of urls) {
    let identity;
    try { identity = companyIdentityOf(value); } catch (error) { notes.push(`${value}: ${(error as Error).message}`); continue; }
    const found = await companyForTalent(admin, identityTarget(identity), talentId, identity.canAdd);
    if (found?.isInternal) { notes.push(`${value}: ${HARPER_CONNECTED_NOTE}`); continue; }
    if (found) {
      ids.push(found.id);
      if (found.isPrivate) {
        registered.push(found.id);
        notes.push(`${value}: matched no company Harper shares; added for this person only as "${found.name}"`);
      }
      continue;
    }
    notes.push(identity.canAdd ? `${value}: not in Harper's company directory`
      : `${value}: no company in Harper's directory has this site, and a page address does not add one; name the company's own site or LinkedIn company page`);
  }
  if (names.length) {
    for (const item of await resolveCompanyNames(admin, names, talentId)) {
      if (item.excluded) notes.push(`${item.query}: ${HARPER_CONNECTED_NOTE}`);
      else if (!item.matches.length) notes.push(`${item.query}: not in Harper's company directory; name its official website or LinkedIn page to add it`);
      else {
        ids.push(...item.matches.map(m => m.companyWorkspaceId));
        if (item.partial) notes.push(`${item.query}: no exact name; compared ${item.matches.map(m => m.name).join(", ")}`);
      }
    }
  }
  return { ids: [...new Set(ids)], notes, registered };
}
