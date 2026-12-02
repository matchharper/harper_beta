import { useQuery } from "@tanstack/react-query";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import type { CompanyProfile } from "@/lib/career/companyProfileTypes";

/** An opportunity whose company is read when it has no directory entry: its Role, or its company workspace. */
export type CareerCompanyProfileTarget = {
  kind: "role" | "company_workspace";
  id: string;
};

/** Headcount, hiring, funding and people of one company; shared by the opportunity and the company page. */
export function useCareerCompanyProfile(
  companyDbId: number | null | undefined,
  opportunity?: CareerCompanyProfileTarget | null
) {
  const { fetchWithAuth } = useCareerApi();
  const target = companyDbId ? null : opportunity?.id ? opportunity : null;
  return useQuery({
    queryKey: [
      "career-company-profile",
      companyDbId ?? null,
      target?.kind ?? null,
      target?.id ?? null,
    ],
    enabled: Boolean(companyDbId || target),
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const params = new URLSearchParams(
        companyDbId
          ? { companyDbId: String(companyDbId) }
          : { kind: target!.kind, id: target!.id }
      );
      const response = await fetchWithAuth(
        `/api/talent/company-profile?${params.toString()}`
      );
      if (!response.ok) return null;
      const payload = (await response.json()) as { profile?: CompanyProfile | null };
      return payload.profile ?? null;
    },
  });
}
