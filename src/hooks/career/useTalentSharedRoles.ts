import { useQuery } from "@tanstack/react-query";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import type { TalentSharedRole } from "@/lib/career/roleMaterials/talentSharing";

export const talentSharedRolesKey = (scope: { roleId?: string; documentId?: string }) =>
  ["talent-shared-roles", scope.roleId ?? null, scope.documentId ?? null] as const;

/** Companies holding the owner's materials, for one Role or for one document. */
export function useTalentSharedRoles(scope: { roleId?: string; documentId?: string }, enabled = true) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: talentSharedRolesKey(scope),
    enabled: enabled && Boolean(scope.roleId || scope.documentId),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (scope.roleId) params.set("roleId", scope.roleId);
      if (scope.documentId) params.set("documentId", scope.documentId);
      const response = await fetchWithAuth(`/api/talent/role-materials?${params}`);
      const payload = (await response.json().catch(() => ({}))) as { roles?: TalentSharedRole[]; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Failed to read shared materials");
      return payload.roles ?? [];
    },
  });
}
