import { isTestOnlyInternalRole } from "@/lib/internalRoleSafety";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

/*
 * The company name a posting carries (official_jobs.company_name) and the real company behind it.
 *
 * Outside Harper (LinkedIn, the public /jobs pages, search, the unfinished-signup mail) a posting may carry an alias
 * instead of its company's real name, for example "Seoul AI agent startup" for Northwind Labs. A candidate who blocks
 * a company in settings may type that alias. Every check that decides whether a profile goes to a company compares
 * blocked names with the company's real name and its published name only (company_workspace.company_name and
 * published_name), so an alias that is neither blocks nothing. Saving settings adds the real names found here.
 * The blocked list belongs to a signed-up candidate, who sees a Role's real company in Harper chat, an anonymous
 * Role's too (is_anonymous hides the company in public promotion only, 11/18).
 */

/**
 * How a typed name and a posting's company name are compared: NFKC, zero-width characters dropped, whitespace
 * collapsed, trimmed, lowercased. Only equal keys match. A name is never matched as a part of a longer one
 * ("Acme" does not match "Acme-backed AI startup"): partial matching blocks companies nobody meant (incident #171).
 */
export function companyNameAliasKey(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The key the sharing checks compare blocked names by (lower(btrim(name))), and that the saved list is deduplicated by. */
function blockedNameKey(value: string) {
  return value.trim().toLowerCase();
}

const POSTING_PAGE_SIZE = 1000;

/** Postings with a Role, published or not, each with its Role's company (the real name). */
const POSTING_COMPANY_SELECT =
  "id,company_name,role:company_roles(name,source_type,source_provider,source_job_id,information,company:company_workspace(company_name))";

type PostingCompanyRow = {
  company_name: string | null;
  role: {
    name: string | null;
    source_type: string | null;
    source_provider: string | null;
    source_job_id: string | null;
    information: unknown;
    company: { company_name: string | null } | null;
  } | null;
};

/**
 * The real company names to block for these typed names. For each name: the companies (company_workspace.company_name)
 * of the postings linked to a Role, published or not, whose company name is exactly that name (companyNameAliasKey).
 * Postings of test-only Roles are ignored.
 *
 * - A name that postings of several companies share returns all of those companies: blocking one company too many is
 *   safer than sharing the profile with the company the candidate meant.
 * - A real name that one of the typed names already blocks (the same trimmed, lowercased text) is left out, so a
 *   posting that carries its company's real name adds nothing.
 * - Names come back in the order of the typed names; one company appears once.
 *
 * Throws when the postings cannot be read; the caller decides whether that may stop a save.
 */
export async function resolvePostingAliasCompanies(
  admin: TalentAdminClient,
  names: readonly string[]
): Promise<string[]> {
  const wanted = new Set(names.map(companyNameAliasKey).filter(Boolean));
  if (wanted.size === 0) return [];

  // Posting name key -> the real names behind it, by blocked-name key.
  const companiesByName = new Map<string, Map<string, string>>();
  for (let from = 0; ; from += POSTING_PAGE_SIZE) {
    const { data, error } = await admin
      .from("official_jobs")
      .select(POSTING_COMPANY_SELECT)
      .not("role_id", "is", null)
      .order("id", { ascending: true })
      .range(from, from + POSTING_PAGE_SIZE - 1);
    if (error) {
      throw new Error(error.message || "Failed to read posting company names");
    }
    const rows = (data ?? []) as unknown as PostingCompanyRow[];
    for (const row of rows) {
      const postingName = companyNameAliasKey(row.company_name);
      const role = row.role;
      const realName = role?.company?.company_name?.trim();
      if (!postingName || !wanted.has(postingName) || !role || !realName) {
        continue;
      }
      if (isTestOnlyInternalRole(role)) continue;
      const companies =
        companiesByName.get(postingName) ?? new Map<string, string>();
      companies.set(blockedNameKey(realName), realName);
      companiesByName.set(postingName, companies);
    }
    if (rows.length < POSTING_PAGE_SIZE) break;
  }

  const typed = new Set(names.map(blockedNameKey));
  const result = new Map<string, string>();
  for (const name of names) {
    const companies = companiesByName.get(companyNameAliasKey(name));
    if (!companies) continue;
    if (companies.size > 1) {
      console.warn(
        "[blocked-companies] postings of several companies carry this name; blocking all of them",
        { name, companies: companies.size }
      );
    }
    const ordered = [...companies].sort(([left], [right]) =>
      left.localeCompare(right)
    );
    for (const [key, realName] of ordered) {
      if (!typed.has(key) && !result.has(key)) result.set(key, realName);
    }
  }
  return [...result.values()];
}
