/**
 * The short company card attached to candidates, search results and role results
 * (README 6.2; docs/harper-redesign/implementation-plan-ko.md C-11). P0 stub; package P5 implements it
 * on top of the card `read_companies` already renders (readCompanies.ts).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

export type CompanyCardOptions = {
  userId: string;
  locale?: string | null;
};

/** company_workspace_id → card text. Companies without a card are left out, never researched here. */
export async function renderCompanyCards(
  _admin: TalentAdminClient,
  _companyWorkspaceIds: readonly string[],
  _options: CompanyCardOptions,
): Promise<Map<string, string>> {
  throw new Error("renderCompanyCards is not implemented yet (company card package P5).");
}
