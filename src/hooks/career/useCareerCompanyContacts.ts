import { useQuery } from "@tanstack/react-query";
import { useCareerApi } from "@/hooks/career/useCareerApi";

export type CareerCompanyContact = {
  name: string;
  title: string | null;
  role: string | null;
  /** The mailbox was checked and takes mail. The address itself is not sent to the page. */
  emailChecked: boolean;
};

/** The people Harper found to contact at a company (its company_workspace). */
export function useCareerCompanyContacts(companyWorkspaceId: string | null | undefined) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: ["career-company-contacts", companyWorkspaceId ?? null],
    enabled: Boolean(companyWorkspaceId),
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/talent/company-contacts?companyWorkspaceId=${encodeURIComponent(companyWorkspaceId!)}`
      );
      if (!response.ok) return [];
      const payload = (await response.json()) as { contacts?: CareerCompanyContact[] };
      return payload.contacts ?? [];
    },
  });
}
