import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentDocumentRow } from "@/lib/talentOnboarding/models";
import { readCompanyResumeFiles } from "./company";
import type { RoleMaterial } from "./store";

export type TalentSharedRole = {
  roleId: string;
  roleName: string;
  companyName: string;
  materialId: string;
  sharedAt: string;
  /** Whether the shared set carries a frozen profile; otherwise the company sees the current one. */
  profileSnapshot: boolean;
  /** What the company can open now, after deletions and fallbacks. */
  documents: Array<Pick<TalentDocumentRow, "id" | "file_name" | "kind" | "origin_type">>;
  legacyResumeFileName: string | null;
};

/** The owner's own view of the materials each company currently holds for an internal Role. */
export async function readTalentSharedRoles(args: {
  admin: TalentAdminClient;
  userId: string;
  roleId?: string;
}): Promise<TalentSharedRole[]> {
  const { admin, userId } = args;
  let pinQuery = (admin.from("talent_opportunity_recommendation") as any)
    .select("role_id,shared_material_id,recommended_at")
    .eq("talent_id", userId)
    .not("shared_material_id", "is", null)
    .order("recommended_at", { ascending: false });
  if (args.roleId) pinQuery = pinQuery.eq("role_id", args.roleId);
  const { data: pins, error } = await pinQuery;
  if (error) throw error;
  // The company reads the latest accepted material per Role.
  const latest = new Map<string, string>();
  for (const pin of (pins ?? []) as Array<{ role_id: string; shared_material_id: string }>)
    if (!latest.has(pin.role_id)) latest.set(pin.role_id, pin.shared_material_id);
  if (!latest.size) return [];

  const [{ data: materials, error: materialError }, { data: roles, error: roleError }] = await Promise.all([
    (admin.from("talent_role_materials" as any) as any)
      .select("*").eq("talent_id", userId).in("id", [...latest.values()]),
    admin.from("company_roles").select("role_id,name,company_workspace_id").in("role_id", [...latest.keys()]),
  ]);
  if (materialError) throw materialError;
  if (roleError) throw roleError;
  const workspaceIds = [...new Set((roles ?? []).map(role => role.company_workspace_id))];
  const { data: workspaces, error: workspaceError } = workspaceIds.length
    ? await admin.from("company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", workspaceIds)
    : { data: [], error: null };
  if (workspaceError) throw workspaceError;

  return Promise.all([...latest].flatMap(([roleId, materialId]) => {
    const material = ((materials ?? []) as RoleMaterial[]).find(row => row.id === materialId);
    const role = (roles ?? []).find(row => row.role_id === roleId);
    if (!material || !role) return [];
    const companyName = (workspaces ?? []).find(row => row.company_workspace_id === role.company_workspace_id)?.company_name ?? "";
    return [readCompanyResumeFiles({ admin, userId, material }).then(files => ({
      roleId, roleName: role.name, companyName, materialId, sharedAt: material.created_at,
      profileSnapshot: Boolean(material.profile_snapshot),
      documents: files.documents.map(({ id, file_name, kind, origin_type }) => ({ id, file_name, kind, origin_type })),
      legacyResumeFileName: files.legacyResume?.fileName ?? null,
    }))];
  }));
}
