import { createHash } from "node:crypto";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

/**
 * Finds the people to contact at a company (CEO and CTO) and their work addresses, as the company CTA plan's
 * '이메일 수집 전략' asks (https://app.notion.com/p/42f7277d26df806e9005f6bd483bc7a3): the people holding the role now in
 * candid (our LinkedIn profiles) first, then Crunchbase executives in company_db, otherwise treg's people search by the
 * company's domain and title; then treg's email find with the mailbox check in the same call and the company's domain
 * kept strict (an address at another domain is a former employer's).
 *
 * Used ahead of time over many companies (scripts/companyContacts/findContacts.ts) and, through read_companies
 * find_contacts, by Harper for one company a person wants to join. What it finds is kept per company in
 * company_contacts (saveFoundContacts), so the next reader, in any conversation, starts from it.
 *
 * The treg key is the web app's (TREG_API_KEY), the same team the GTM agent bills. Each ask carries an
 * Idempotency-Key made from the ask itself, so the same ask within 24 hours hands back the stored answer at no cost,
 * and a different ask (the same person now with a LinkedIn profile) is never refused as a reused key.
 */
const TREG = "https://treg.to/call/";

export function tregKey() {
  return process.env.TREG_API_KEY?.trim() || process.env.TREG_TOKEN?.trim() || null;
}
const ROLES = {
  ceo: { title: "CEO", pattern: /\bCEO\b|chief executive|대표/i, fallback: /founder/i },
  cto: { title: "CTO", pattern: /\bCTO\b|chief technology|기술이사/i, fallback: null },
} as const;
export type ContactRole = keyof typeof ROLES;
type Role = ContactRole;

/** Hosts that list many companies: a domain there is not the company's own. */
export const SHARED_HOSTS = /(^|\.)(wanted\.co\.kr|ninehire\.site|linkedin\.com|squarespace\.com|notion\.site|github\.io|greetinghr\.com|jumpit\.co\.kr|rocketpunch\.com|jobkorea\.co\.kr|saramin\.co\.kr|bit\.ly|linktr\.ee|instagram\.com)$/i;

/** The domain mail goes to: the site's host without its subdomain ("team.alwayz.co" → "alwayz.co", "m.x.co.kr" → "x.co.kr"). */
export function companyDomain(...sites: Array<string | null | undefined>): string | null {
  for (const site of sites) {
    if (!site) continue;
    try {
      const host = new URL(site.startsWith("http") ? site : `https://${site}`).hostname.toLowerCase();
      if (SHARED_HOSTS.test(host)) continue;
      const labels = host.split(".");
      const keep = labels.length > 2 && labels.at(-1)!.length === 2 && /^(co|or|ac|go|ne|re|com|net|org)$/.test(labels.at(-2)!) ? 3 : 2;
      return labels.slice(-keep).join(".");
    } catch {
      continue;
    }
  }
  return null;
}

type Answer = { status: number; body: any; costUsd: number; servedBy: string | null };

async function treg(tool: string, body: Record<string, unknown>, headers: Record<string, string>, key: string, signal?: AbortSignal): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(`${TREG}${tool}`, {
      method: "POST",
      headers: {
        "content-type": "application/json", "X-Treg-Token": key, ...headers,
        "Idempotency-Key": `harper-company-contact-${createHash("sha256").update(`${tool}\n${JSON.stringify(body)}`).digest("hex").slice(0, 40)}`,
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
    });
  } catch (error) {
    // No answer in time: the provider may still have been paid, so a rerun asks again with the same Idempotency-Key.
    return { status: 0, body: { error: error instanceof Error ? error.message : String(error) }, costUsd: 0, servedBy: null };
  }
  const text = await response.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { text: text.slice(0, 300) };
  }
  const replayed = response.headers.get("x-treg-idempotent-replay") === "true";
  const micro = Number(response.headers.get(replayed ? "x-treg-original-cost-micro" : "x-treg-cost-micro") ?? 0);
  return { status: response.status, body: parsed, costUsd: Number.isFinite(micro) ? micro / 1e6 : 0, servedBy: response.headers.get("x-treg-served-by") };
}

export type FoundPerson = {
  role: Role; name: string; firstName?: string; lastName?: string; title: string | null; linkedinUrl: string | null;
  source: "candid" | "crunchbase" | "treg_search"; evidence: string | null; candidId?: string;
};

/**
 * candid keeps names family name first ("Srinivas Aravind", "곽 수용"); mail finders read "first last". Parentheses and
 * symbols around the name ("(오태완) TEO", "Lee ⚡ Mark I.") are dropped.
 */
export function candidName(raw: string) {
  const tokens = raw.replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}.\-' ]/gu, " ").split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return { name: tokens.join(" ") || raw.trim() };
  const [lastName, ...rest] = tokens;
  const firstName = rest.join(" ");
  const hangul = tokens.every((token) => /^[가-힣]+$/.test(token));
  return { name: hangul ? `${lastName}${firstName}` : `${firstName} ${lastName}`, firstName, lastName };
}

/** People whose current position at this company, in candid, is the role. Up to two, most recently updated first. */
export function fromCandid(rows: any[], role: Role): FoundPerson[] {
  const seen = new Set<string>();
  return rows
    .filter((row) => ROLES[role].pattern.test(String(row.role ?? "")) && !NOT_THE_ROLE.test(String(row.role ?? "")) && row.candid?.name)
    .sort((a, b) => String(b.candid.last_updated_at ?? "").localeCompare(String(a.candid.last_updated_at ?? "")))
    .filter((row) => {
      const mark = row.candid.linkedin_url || row.candid.id;
      if (seen.has(mark)) return false;
      seen.add(mark);
      return true;
    })
    .slice(0, 2)
    .map((row) => ({
      role, ...candidName(String(row.candid.name)), title: row.role, linkedinUrl: row.candid.linkedin_url ?? null,
      source: "candid" as const, evidence: `candid: ${row.role} (since ${row.start_date ?? "?"}, profile ${String(row.candid.last_updated_at ?? "").slice(0, 10)})`,
      candidId: row.candid.id,
    }));
}

export function fromCrunchbase(people: any, role: Role): FoundPerson | null {
  const rows = Array.isArray(people) ? people : [];
  const { pattern, fallback } = ROLES[role];
  const pick = rows.find((row) => pattern.test(String(row?.title ?? "")) && /founder/i.test(String(row?.title ?? "")))
    ?? rows.find((row) => pattern.test(String(row?.title ?? "")))
    ?? (fallback ? rows.find((row) => fallback.test(String(row?.title ?? ""))) : undefined);
  if (!pick?.name) return null;
  return { role, name: String(pick.name), title: pick.title ?? null, linkedinUrl: null, source: "crunchbase", evidence: `Crunchbase: ${pick.title}` };
}

/** The profile's own headline: the summary's first line up to its counts, sections or activity. */
const headline = (row: any) =>
  String(row?.summary ?? "").split("\n")[0].replace(/^#\s*/, "").split(/ \d[\d,]* connections| ## | \.\.\. | - \[/)[0].slice(0, 160);

/**
 * A title that names the role without holding it: someone working for the CEO or CTO ("EA to CTO",
 * "Manager | CEO Office"), a customer-facing "Field CTO", or a past or advisory one. "Office" whole, so that
 * "Chief Executive Officer" stays.
 */
export const NOT_THE_ROLE = /\bto (the )?(CEO|CTO)\b|\boffice\b|staff|assistant|\bEA\b|field cto|advisor|former|\bex[- ]|부대표|부문|\bCIC\b|비서|실장/i;

const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");

/** A search row that names this role at this company in its own title or headline. */
export function fromSearch(rows: any[], role: Role, company: { name: string; domain: string; linkedin: string | null }): FoundPerson | null {
  const slug = company.linkedin?.match(/linkedin\.com\/company\/([^/?#]+)/i)?.[1]?.toLowerCase() ?? null;
  // The company's own names, whole: a stem inside a longer name ("deepauto" in "Deep Automotive") is another company,
  // while the whole domain ("DeepAuto.ai") is this one.
  const names = [company.name, company.domain.split(".")[0], company.domain, slug ?? ""].map(squash).filter((name) => name.length >= 2);
  for (const row of rows) {
    // Their own title when the row has one; the headline only when it does not (activity mentions other people).
    const said = row?.title ? String(row.title) : headline(row);
    if (!ROLES[role].pattern.test(said) && !(ROLES[role].fallback?.test(said) ?? false)) continue;
    if (NOT_THE_ROLE.test(said)) continue;
    // The role over one part of the company ("CTO of Federal") rather than the company itself.
    const scope = said.match(/\b(?:CEO|CTO)\s+(?:of|for)\s+([^|·;()]+)/i)?.[1];
    if (scope && !names.some((name) => squash(scope).startsWith(name))) continue;
    // Their current company when the row names one; otherwise the company's site or LinkedIn page in their profile.
    const atCompany = row?.company
      ? names.includes(squash(String(row.company))) || squash(String(row.company)).startsWith(names[0])
      : [company.domain, slug && `linkedin.com/company/${slug}`].some((mark) => mark && String(row?.summary ?? "").toLowerCase().includes(mark));
    if (!atCompany) continue;
    return {
      role, name: String(row.name ?? row.full_name ?? ""), title: row.title ?? null,
      linkedinUrl: row.profile_url ?? row.linkedin_url ?? null, source: "treg_search", evidence: headline(row),
    };
  }
  return null;
}

export type ContactSource = "candid" | "crunchbase" | "search";

/** One person looked for at a company: found with what the mail finder answered, or not found. */
export type FoundContact = (FoundPerson & {
  found: true; email: string | null; offDomainEmail: string | null; verdict: string | null; domainMatch: boolean | null;
  emailServedBy: string | null; emailStatus: number; advice: string | null;
}) | { role: ContactRole; found: false; searchStatus: number | string; searchServedBy: string | null; searchRows: number };

export type CompanyContactSearch = {
  companyWorkspaceId: string; name: string; domain: string | null; people: FoundContact[]; costUsd: number; skipped?: string;
};

const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;

/**
 * The CEO and CTO of these companies and their work addresses. `budget` (USD) stops asking treg once spent; `log`
 * hears one line per address asked. Nothing is written here (saveFoundContacts keeps what was found).
 */
export async function findCompanyContacts(admin: TalentAdminClient, companyWorkspaceIds: readonly string[], options: {
  key: string; sources?: readonly ContactSource[]; budget?: number; concurrency?: number; signal?: AbortSignal;
  log?: (line: string) => void;
}): Promise<{ spentUsd: number; results: CompanyContactSearch[] }> {
  const { key, signal } = options;
  const sources = options.sources ?? ["candid", "crunchbase", "search"];
  const budget = options.budget ?? 5;
  const ids = [...new Set(companyWorkspaceIds.filter(Boolean))];
  if (!ids.length) return { spentUsd: 0, results: [] };
  const { data: workspaces, error } = await db(admin, "company_workspace")
    .select("company_workspace_id,company_name,homepage_url,linkedin_url,company_db_id").in("company_workspace_id", ids);
  if (error) throw new Error(error.message);
  const dbIds = (workspaces ?? []).map((row: any) => row.company_db_id).filter(Boolean);
  const { data: dbRows } = dbIds.length
    ? await db(admin, "company_db").select("id,website_url,linkedin_url,crunchbase_information").in("id", dbIds)
    : { data: [] };
  const dbById = new Map((dbRows ?? []).map((row: any) => [row.id, row]));
  // Where to look for the people, in order: candid (current positions in our LinkedIn profiles), Crunchbase's
  // executives in company_db, treg's people search (the only one that costs).
  const candidByDb = new Map<number, any[]>();
  if (sources.includes("candid") && dbIds.length) {
    const { data: positions, error: positionError } = await db(admin, "experience_user")
      .select("company_id,role,start_date,candid(id,name,linkedin_url,last_updated_at)")
      .in("company_id", dbIds).is("end_date", null)
      .or("role.ilike.%CEO%,role.ilike.%CTO%,role.ilike.%chief executive%,role.ilike.%chief technology%,role.ilike.%대표%,role.ilike.%기술이사%")
      .limit(5000);
    if (positionError) throw new Error(positionError.message);
    for (const row of positions ?? []) candidByDb.set(row.company_id, [...(candidByDb.get(row.company_id) ?? []), row]);
  }

  let spent = 0;
  const results: CompanyContactSearch[] = [];
  const queue = [...(workspaces ?? [])];
  const worker = async () => {
    for (let workspace = queue.shift(); workspace; workspace = queue.shift()) await findFor(workspace);
  };
  // One company's people in turn; several companies at once (treg sets no per-token concurrency limit).
  async function findFor(workspace: any) {
    signal?.throwIfAborted();
    const row: any = dbById.get(workspace.company_db_id) ?? {};
    const domain = companyDomain(workspace.homepage_url, row.website_url);
    const linkedin = workspace.linkedin_url || row.linkedin_url || null;
    const result: CompanyContactSearch = { companyWorkspaceId: workspace.company_workspace_id, name: workspace.company_name, domain, people: [], costUsd: 0 };
    results.push(result);
    if (!domain) {
      result.skipped = "no_company_domain";
      return;
    }
    const company = { name: workspace.company_name, domain, linkedin };
    // The company's own names a mail domain can carry: its site, its name, its LinkedIn page, and its page on a shared
    // careers host ("merakiplace" in merakiplace.ninehire.site while the site on file is the product's my-doctor.io).
    const careersPage = (() => {
      try {
        const host = new URL(String(workspace.homepage_url ?? "").replace(/^(?!https?:)/, "https://")).hostname.toLowerCase();
        return SHARED_HOSTS.test(host) && host.split(".").length > 2 ? host.split(".")[0] : "";
      } catch {
        return "";
      }
    })();
    const ownNames = [domain.split(".")[0], workspace.company_name, linkedin?.match(/linkedin\.com\/company\/([^/?#]+)/i)?.[1] ?? "", careersPage]
      .map(squash).filter((name) => name.length >= 3);
    // Rows from every search for this company: the CTO search often lists the CEO too, and the other way round.
    const rows: any[] = [];
    const chosen: FoundPerson[] = [];
    const misses = new Map<Role, FoundContact>();
    for (const role of Object.keys(ROLES) as Role[]) {
      if (spent >= budget) {
        result.skipped = "budget";
        break;
      }
      const inCandid = sources.includes("candid") ? fromCandid(candidByDb.get(workspace.company_db_id) ?? [], role) : [];
      if (inCandid.length) {
        chosen.push(...inCandid);
        continue;
      }
      let person = (sources.includes("crunchbase") ? fromCrunchbase(row.crunchbase_information?.people?.featured_employees, role) : null)
        ?? fromSearch(rows, role, company);
      if (!person && sources.includes("search")) {
        const search = await treg("treg.people.search", { company_domain: domain, title: ROLES[role].title, limit: 5 }, {
          "X-Treg-Route-Max-Cost": "0.03",
        }, key, signal);
        spent += search.costUsd;
        result.costUsd += search.costUsd;
        const found = search.status === 200 && Array.isArray(search.body?.output?.people) ? search.body.output.people : [];
        rows.push(...found);
        person = fromSearch(rows, role, company);
        if (!person) misses.set(role, { role, found: false, searchStatus: search.status, searchServedBy: search.servedBy, searchRows: found.length });
      } else if (!person) {
        misses.set(role, { role, found: false, searchStatus: "not_searched", searchServedBy: null, searchRows: 0 });
      }
      if (person) chosen.push(person);
    }
    for (const role of [...misses.keys()]) {
      const person = fromSearch(rows, role, company);
      if (person) {
        chosen.push(person);
        misses.delete(role);
      }
    }
    result.people.push(...misses.values());
    const asked = new Set<string>();
    for (const person of chosen) {
      const role = person.role;
      // One person holding both roles ("CEO / CTO") is one contact.
      const mark = person.linkedinUrl || squash(person.name);
      if (asked.has(mark)) continue;
      asked.add(mark);
      const find = await treg("treg.people.email.find", {
        domain, full_name: person.name,
        ...(person.firstName && person.lastName ? { first_name: person.firstName, last_name: person.lastName } : {}),
        ...(person.linkedinUrl ? { linkedin_url: person.linkedinUrl.replace(/^(https?:\/\/)?(www\.)?/, "https://www.") } : {}),
      }, {
        "X-Treg-Route-Verify": "true", "X-Treg-Route-Domain-Match": "strict", "X-Treg-Route-Max-Cost": "0.1",
      }, key, signal);
      spent += find.costUsd;
      result.costUsd += find.costUsd;
      const meta = find.body?._treg ?? {};
      const email: string | null = find.status === 200 ? find.body?.output?.email ?? null : null;
      // An address at another domain is usually a former employer's: kept only as evidence. A domain named for the
      // company (langchain.dev for langchain.com, merakiplace.kr for my-doctor.io) is the company's.
      const emailHost = email?.split("@")[1]?.toLowerCase() ?? "";
      const ownDomain = meta.domain_match === true || ownNames.includes(squash(emailHost.split(".")[0]));
      const contact: FoundContact = {
        ...person, found: true,
        email: email && ownDomain ? email : null,
        offDomainEmail: email && !ownDomain ? email : null,
        verdict: meta.verification?.verdict ?? null,
        domainMatch: meta.domain_match ?? null,
        emailServedBy: find.servedBy,
        emailStatus: find.status,
        advice: meta.advice ?? null,
      };
      result.people.push(contact);
      options.log?.(`[contacts] ${workspace.company_name} ${role} ${person.name} → ${contact.email ?? "-"} (${contact.verdict ?? "-"}) spent $${spent.toFixed(3)}`);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 6) }, worker));
  return { spentUsd: spent, results };
}

/**
 * Keeps the people found in company_contacts, one row per company and name (finding the same person again updates
 * the row). Returns how many rows were written.
 */
export async function saveFoundContacts(admin: TalentAdminClient, results: readonly CompanyContactSearch[], run: string,
  checkedAt = new Date().toISOString()) {
  let written = 0;
  for (const result of results) for (const person of result.people) {
    if (!person.found) continue;
    const row = {
      company_workspace_id: result.companyWorkspaceId, name: person.name, title: person.title, role: person.role,
      linkedin_url: person.linkedinUrl, email: person.email, email_verdict: person.verdict,
      email_checked_at: person.verdict ? checkedAt : null, source: person.source, provider: person.emailServedBy,
      detail: { evidence: person.evidence, domainMatch: person.domainMatch, advice: person.advice, run, candidId: person.candidId ?? null },
      updated_at: new Date().toISOString(),
    };
    const { data: existing, error: readError } = await db(admin, "company_contacts").select("id")
      .eq("company_workspace_id", result.companyWorkspaceId).ilike("name", person.name).limit(1).maybeSingle();
    if (readError) throw new Error(readError.message);
    const { error: writeError } = existing
      ? await db(admin, "company_contacts").update(row).eq("id", existing.id)
      : await db(admin, "company_contacts").insert(row);
    if (writeError) throw new Error(writeError.message);
    written += 1;
  }
  return written;
}

/** No company_contacts table yet (the migration is not applied): what was found is shown, not kept. */
const MISSING_TABLE = /company_contacts|42P01|PGRST205/;

/**
 * For read_companies find_contacts: the companies without anyone on record whose mailbox takes mail get their CEO
 * and CTO looked up now and kept for every later reader. Returns a line per company saying what the lookup did, and
 * the people found that could not be kept (shown on the card in their place).
 */
export async function lookUpCompanyContacts(admin: TalentAdminClient, companyWorkspaceIds: readonly string[], signal?: AbortSignal) {
  const { contactEmailUsable, readCompanyContacts } = await import("./contacts");
  const notes = new Map<string, string>();
  const unsaved = new Map<string, import("./contacts").CompanyContact[]>();
  const onRecord = await readCompanyContacts(admin, companyWorkspaceIds);
  const ids = companyWorkspaceIds.filter(id => !(onRecord.get(id) ?? []).some(contactEmailUsable));
  for (const id of companyWorkspaceIds) if (!ids.includes(id)) notes.set(id, "Contacts: someone whose mailbox takes mail is already on record; not looked up again.");
  if (!ids.length) return { notes, unsaved };
  const key = tregKey();
  if (!key) {
    for (const id of ids) notes.set(id, "Contacts: the lookup is not available here (no treg key); none were looked up.");
    return { notes, unsaved };
  }
  const { results } = await findCompanyContacts(admin, ids, {
    key, budget: 0.5, concurrency: 3, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
  });
  let kept = true;
  try {
    await saveFoundContacts(admin, results, "read_companies");
  } catch (error) {
    if (!MISSING_TABLE.test(error instanceof Error ? error.message : String(error))) throw error;
    kept = false;
  }
  for (const result of results) {
    const found = result.people.filter((person): person is Extract<FoundContact, { found: true }> => person.found);
    if (!kept && found.length) unsaved.set(result.companyWorkspaceId, found.map(person => ({
      companyWorkspaceId: result.companyWorkspaceId, name: person.name, title: person.title, role: person.role,
      linkedinUrl: person.linkedinUrl, email: person.email, emailVerdict: person.verdict,
    })));
    notes.set(result.companyWorkspaceId, contactLookupNote(result));
  }
  return { notes, unsaved };
}

/** What one company's lookup found, as read_companies shows it under the card. It says what was found, not when. */
export function contactLookupNote(result: Pick<CompanyContactSearch, "people" | "skipped">) {
  if (result.skipped === "no_company_domain") return "Contacts: no company website on record, so no work address could be looked up.";
  const found = result.people.filter((person): person is Extract<FoundContact, { found: true }> => person.found);
  const usable = found.filter(person => person.email && person.verdict === "valid");
  const failed = found.filter(person => person.emailStatus !== 200);
  const names = (people: typeof found) => people.map(person => `${person.name} (${person.role.toUpperCase()})`).join(" and ");
  return usable.length
    ? `Contacts: the lookup found ${names(usable)}, with a work address whose mailbox takes mail.`
    : found.length
      ? `Contacts: the lookup found ${names(found)}, but no work address whose mailbox takes mail${failed.length ? ` (the address lookup failed this time for ${names(failed)})` : ""}.`
      : "Contacts: the lookup found no CEO or CTO.";
}
