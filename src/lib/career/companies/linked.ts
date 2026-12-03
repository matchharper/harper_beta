import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const looksLikeCompanyUrl = (value: string) => /^https?:\/\//i.test(value) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value);
const comparable = (value: string) => value.toLowerCase().replace(/[\s.,()·&_-]+/g, "");
const titled = (label: string) => label.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
// Second-level labels under a country domain (scatterlab.co.kr, example.com.au) are not the company's name.
const SECOND_LEVEL = new Set(["co", "com", "or", "ne", "ac", "go", "re", "pe", "net", "org", "gov", "edu"]);
// On a site many companies share (cartanova.notion.site), the company is the subdomain, not the host.
const SHARED_HOSTS = new Set(["notion.site", "oopy.io", "github.io", "vercel.app", "netlify.app", "pages.dev", "web.app", "webflow.io",
  "framer.website", "wixsite.com", "carrd.co", "super.site", "imweb.me", "tistory.com", "blogspot.com", "myshopify.com", "herokuapp.com"]);
const siteLabel = (host: string) => {
  const parts = host.split(".");
  if (parts.length >= 3 && SHARED_HOSTS.has(parts.slice(-2).join("."))) return parts.at(-3)!;
  return parts.length >= 3 && parts.at(-1)!.length === 2 && SECOND_LEVEL.has(parts.at(-2)!) ? parts.at(-3)! : parts.at(-2) ?? host;
};

/**
 * The company an address names. A LinkedIn company page names one. Any other
 * address names the company whose site it is on, and only the site's own
 * address can add a company Harper does not know yet: a page such as an
 * article or a post can sit on someone else's site.
 */
export function companyIdentityOf(value: string) {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); }
  catch { throw new Error("not a usable address"); }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const slug = url.pathname.match(/^\/company\/([^/?#]+)/i)?.[1];
    if (!slug) throw new Error("a LinkedIn page that is not a company page does not identify a company");
    return { name: titled(slug), linkedinUrl: `https://www.linkedin.com/company/${slug}`, match: `%linkedin.com/company/${slug}%`, column: "linkedin_url", canAdd: true };
  }
  const siteRoot = (url.pathname === "" || url.pathname === "/") && !url.search;
  return { name: titled(siteLabel(host)), homepageUrl: `https://${host}`, match: `%${host}%`, column: "homepage_url", canAdd: siteRoot };
}

/** An address as the company resolver reads it. The name made from the address only names a new record; it is not matched. */
export function identityTarget(identity: ReturnType<typeof companyIdentityOf>) {
  return identity.column === "linkedin_url"
    ? { linkedinUrl: identity.linkedinUrl, addAs: identity.name }
    : { officialWebsite: identity.homepageUrl, addAs: identity.name };
}

/** The company record an address names for this talent: the shared record it matches, or the talent's own unmatched one. */
export async function companyForTalent(admin: TalentAdminClient, target: Record<string, unknown>, talentId: string, register = true) {
  const { data, error } = await (admin.rpc as any)("career_company_for_talent_v1", {
    p_target: target, p_talent_id: talentId, p_register: register,
  });
  if (error) throw new Error(error.message);
  const result = (data ?? {}) as Row;
  const id = result.companyRef?.kind === "company_workspace" ? String(result.companyRef.id) : null;
  return id ? { id, name: String(result.name ?? target.addAs ?? target.name ?? id), isInternal: result.isInternal === true, isPrivate: result.status === "private" } : null;
}

/**
 * The one company a Memory row or note is about, from whatever Harper knows:
 * a workspace ID, an official site or LinkedIn company page, or a name. Any
 * company qualifies, Harper-connected ones included. An address no shared
 * company matches is added for this talent alone; other talents do not see it.
 */
export async function resolveLinkedCompany(admin: TalentAdminClient, reference: string, options: { register?: boolean; talentId: string }) {
  const value = reference.trim();
  if (!value) throw new Error("Name the company by name, official site, LinkedIn page or workspace ID.");
  if (UUID.test(value)) {
    const { data, error } = await db(admin, "company_workspace").select("company_workspace_id,company_name,private_to_talent_id")
      .eq("company_workspace_id", value).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || (data.private_to_talent_id && data.private_to_talent_id !== options.talentId)) throw new Error(`Company ${value} is unavailable.`);
    return { id: data.company_workspace_id as string, name: (data.company_name ?? value) as string };
  }
  if (looksLikeCompanyUrl(value)) {
    let identity;
    try { identity = companyIdentityOf(value); } catch (error) { throw new Error(`${value}: ${(error as Error).message}.`); }
    const register = options.register !== false && identity.canAdd;
    const found = await companyForTalent(admin, identityTarget(identity), options.talentId, register);
    if (found) return { id: found.id, name: found.name, ...(found.isPrivate ? { added: true } : {}) };
    if (options.register === false) throw new Error(`${value} is not in Harper's company directory.`);
    throw new Error(`No company in Harper's directory has the site of ${value}, and a page address does not add one. Name the company's own site or LinkedIn company page.`);
  }
  const { searchCareerCompanies } = await import("../companies/server");
  const companies: Row[] = (await searchCareerCompanies({ admin, queries: [value], talentId: options.talentId })).companies
    .filter((company: Row) => typeof company.companyWorkspaceId === "string");
  const exact = companies.filter(company => company.name && comparable(company.name) === comparable(value));
  if (exact.length === 1) return { id: exact[0].companyWorkspaceId as string, name: exact[0].name as string };
  const candidates = (exact.length ? exact : companies).slice(0, 3)
    .map(company => `${company.name ?? "?"} (${company.companyWorkspaceId})`).join(", ");
  throw new Error(candidates
    ? `"${value}" matches more than one company or none exactly: ${candidates}. Pass the workspace ID, official site or LinkedIn page.`
    : `"${value}" is not in Harper's company directory. Pass its official site or LinkedIn page to add it.`);
}
