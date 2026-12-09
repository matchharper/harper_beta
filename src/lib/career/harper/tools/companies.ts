import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import { writtenTargetRef } from "@/lib/career/companies/publicTarget";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, classifyOpportunityId, isOptionNumber, isUrl, legacy, list, modelText, objectItems, oneOf,
  owner, params, readRows, record, splitRevision, str, strings, table, text, withoutUndefined, type Row,
} from "./shared";

/** "company_workspace:<id>" (how receipts print a company) → that ID; anything else as written. */
function companyIdText(value: string) {
  const ref = writtenTargetRef(value);
  return ref && (ref.kind === "company_workspace" || ref.kind === "company") ? ref.id : value;
}

// --- upsert_company ----------------------------------------------------------------
/** A company string → today's public company target: a workspace, a public employer ref, or the official name. */
export async function companyTarget(context: HarperToolContext, written: string) {
  const value = companyIdText(written);
  if (UUID.test(value)) {
    const kind = await classifyOpportunityId(context, value);
    if (kind === "company") return { kind: "company_workspace", id: value };
    if (kind === "role") return { kind: "role", id: value };
    if (kind === "recommendation") return { kind: "opportunity", id: value };
    throw new HarperToolInputError(`company "${value}" is not a company, role or opportunity Harper knows.`);
  }
  if (isUrl(value)) {
    const { companyForTalent, companyIdentityOf, identityTarget } = await import("@/lib/career/companies/linked");
    let identity: ReturnType<typeof companyIdentityOf>;
    try { identity = companyIdentityOf(value); } catch (error) { throw new HarperToolInputError(`${value}: ${(error as Error).message}.`); }
    // The shared company the address matches; one it matches none of is added for this person only.
    const found = await companyForTalent(owner(context).admin, identityTarget(identity), owner(context).userId, identity.canAdd);
    if (!found) throw new HarperToolInputError(`No company in Harper's directory has the site of ${value}, and a page address does not add one. Name the company's own site or LinkedIn company page.`);
    // Public research about a Harper-connected company lives in that company's public record, found or made by its name and site.
    if (found.isInternal) return withoutUndefined({ name: found.name, officialWebsite: identity.homepageUrl, linkedinUrl: identity.linkedinUrl });
    return { kind: "company_workspace", id: found.id };
  }
  if (isOptionNumber(value)) {
    // Option numbers are this goal's search results.
    const { resolveCompanyRefs } = await import("@/lib/career/matching/searchRoutes");
    const { ids, notes } = await resolveCompanyRefs(owner(context).admin, context.researchMatchingId, [value], owner(context).userId);
    if (!ids.length) throw new HarperToolInputError(notes.join("; ") || `No company matches ${value}.`);
    return { kind: "company_workspace", id: ids[0] };
  }
  return { name: value };
}

/** A source string → a public observation: a URL (its saved page, or the URL alone when none is saved), or a source reference. */
export async function companySource(context: HarperToolContext, value: string) {
  if (isUrl(value)) {
    const { fetchCachedDocument, getUrlCacheVariants, normalizeOpenUrl } = await import("@/lib/tools/documentCache");
    const url = normalizeOpenUrl(value);
    const saved = await fetchCachedDocument({ admin: owner(context).admin, urlVariants: getUrlCacheVariants(value, url) });
    if (saved) return { kind: "web_resource", id: String(saved.documentId) };
    const { citedUrlRef } = await import("@/lib/career/resources/webResult");
    try { return await citedUrlRef({ admin: owner(context).admin }, url); }
    catch (error) { throw new HarperToolInputError(`${value}: ${(error as Error).message}`); }
  }
  const [, kind = "web_resource", rest] = /^(?:(observation|web_resource):)?(.+)$/.exec(value) ?? [];
  const { id, revision } = splitRevision(rest ?? value);
  return withoutUndefined({ kind, id: id.replace(/\s+revision\s+\S+$/i, ""), revision: revision ?? /\srevision\s+(\S+)$/i.exec(id)?.[1] });
}

/** The entry a write corrects: "company_datum:<id> revision <n>", "<id>@<n>" or an ID (its current revision). */
export async function correctedEntry(context: HarperToolContext, value: string) {
  const plain = value.replace(/^company_datum:/i, "").trim();
  const spaced = /^(\S+)\s+revision\s+(\d+)$/i.exec(plain);
  const { id, revision } = spaced ? { id: spaced[1], revision: spaced[2] } : splitRevision(plain);
  if (!UUID.test(id)) throw new HarperToolInputError(`replaces: "${value}" is not an entry ID.`);
  if (revision) return { kind: "company_datum", id, revision };
  const [row] = await readRows(table(context, "company_datas").select("revision").eq("id", id).limit(1));
  if (!row) throw new HarperToolInputError(`replaces: no saved entry ${id}.`);
  return { kind: "company_datum", id, revision: String(row.revision) };
}

/** Lookups shared by one write: entries about the same company or page resolve it once. */
type EntryLookups = Map<string, Promise<unknown>>;

function once<T>(lookups: EntryLookups, key: string, read: () => Promise<T>): Promise<T> {
  if (!lookups.has(key)) lookups.set(key, read());
  return lookups.get(key) as Promise<T>;
}

/** The same company written two ways ("site" and "site/") is one lookup, so it is added at most once. */
async function companyKey(written: string) {
  const value = companyIdText(written).trim();
  if (!isUrl(value)) return `company:${value}`;
  const { companyIdentityOf } = await import("@/lib/career/companies/linked");
  try {
    const identity = companyIdentityOf(value);
    return `company:${identity.column}:${identity.match}`;
  } catch {
    return `company:${value}`;
  }
}

/** All results, or the first failure in the given order (not the first to arrive). */
async function inOrder<T extends readonly unknown[]>(promises: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
  const settled = await Promise.allSettled(promises as readonly Promise<unknown>[]);
  const failed = settled.find(result => result.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
  return settled.map(result => (result as PromiseFulfilledResult<unknown>).value) as unknown as T;
}

export async function companyEntries(input: Record<string, unknown>, context: HarperToolContext, lookups: EntryLookups = new Map()) {
  const entries = Array.isArray(input.entries) ? input.entries.map(record) : [];
  if (!entries.length) throw new HarperToolInputError("entries is needed.");
  return inOrder(entries.map(async (entry, index) => {
    const company = text(entry.company), label = text(entry.label), content = text(entry.content);
    const sources = strings(entry.sources);
    if (!company || !label || !content || !sources.length)
      throw new HarperToolInputError(`Entry ${index + 1} needs company, label, content and sources.`);
    const replaces = text(entry.replaces);
    const key = await companyKey(company);
    const [target, sourceRefs, dataRef] = await inOrder([
      once(lookups, key, () => companyTarget(context, company)),
      inOrder(sources.map(source => once(lookups, `source:${source}`, () => companySource(context, source)))),
      replaces ? correctedEntry(context, replaces) : Promise.resolve(undefined),
    ] as const);
    return withoutUndefined({ target, label, content, sourceRefs, dataRef });
  }));
}

// --- follow_company ----------------------------------------------------------------
type Follow = { id: string; revision: number; company_workspace_id: string | null; company_name: string | null; names: string[] };

async function activeFollows(context: HarperToolContext): Promise<Follow[]> {
  const found = await readRows(table(context, "talent_company_follow")
    .select("id,revision,company_workspace_id,company_name,company:company_db(name),workspace:company_workspace(company_name)")
    .eq("talent_id", owner(context).userId).is("unfollowed_at", null).limit(500));
  return found.map(row => ({
    id: String(row.id), revision: Number(row.revision), company_workspace_id: row.company_workspace_id ?? null, company_name: row.company_name ?? null,
    names: [row.company_name, record(row.workspace).company_name, record(row.company).name].flatMap(name => text(name) ? [text(name)!.toLowerCase()] : []),
  }));
}

export async function followItems(input: Record<string, unknown>, context: HarperToolContext) {
  const action = text(input.action) ?? "follow";
  if (action !== "follow" && action !== "unfollow") throw new HarperToolInputError("action is follow or unfollow.");
  const companies = strings(input.companies);
  if (!companies.length) throw new HarperToolInputError("companies is needed.");
  const instruction = typeof input.instruction === "string" ? input.instruction : undefined;
  const follows = await activeFollows(context);
  const items: Row[] = [], notFollowed: string[] = [];
  for (const value of companies.map(companyIdText)) {
    const follow = follows.find(item => item.id === value || item.company_workspace_id === value || item.names.includes(value.toLowerCase()));
    if (action === "unfollow") {
      if (!follow) { notFollowed.push(value); continue; }
      items.push({ follow_id: follow.id, expected_revision: follow.revision });
      continue;
    }
    if (follow) items.push(withoutUndefined({ company_workspace_id: follow.company_workspace_id ?? undefined, company_name: follow.company_workspace_id ? undefined : follow.company_name ?? value, instruction }));
    else if (UUID.test(value) && await classifyOpportunityId(context, value) === "company") items.push(withoutUndefined({ company_workspace_id: value, instruction }));
    else items.push(withoutUndefined({ company_name: value, instruction }));
  }
  if (!items.length && notFollowed.length)
    throw new HarperToolInputError(`${notFollowed.map(value => `"${value}"`).join(", ")} ${notFollowed.length > 1 ? "are" : "is"} not among the companies the person follows.`);
  return { action, companies: items, notFollowed };
}

export const COMPANY_TOOLS: HarperToolDefinition[] = [
  {
    name: "read_companies",
    description: D.read_companies,
    parameters: params({ companies: list(), topics: list(), check: bool(), find_contacts: bool() }, ["companies"]),
    channels: ALL_CHANNELS,
    legacy: ["read_companies"],
    async execute(input, context) {
      const companies = strings(input.companies);
      if (!companies.length) throw new HarperToolInputError("companies is needed.");
      const topics = strings(input.topics);
      return legacy("read_companies", {
        companies, ...(topics.length ? { topics } : {}), ...(input.check === true ? { check: true } : {}),
        ...(input.find_contacts === true ? { find_contacts: true } : {}),
      }, context);
    },
  },
  {
    name: "upsert_company",
    description: D.upsert_company,
    parameters: params({
      entries: list(undefined, objectItems({ company: str(), label: str(), content: str(), sources: list(), replaces: str() },
        ["company", "label", "content", "sources"])),
    }, ["entries"]),
    channels: ALL_CHANNELS,
    legacy: ["upsert_company"],
    execute: async (input, context) => {
      // One entry with an unreadable source or company is that entry's failure; the others are saved.
      const raw = Array.isArray(input.entries) ? input.entries : [];
      if (raw.length <= 1) return legacy("upsert_company", { entries: await companyEntries(input, context) }, context);
      const entries: Row[] = [], failed: string[] = [];
      const lookups: EntryLookups = new Map();
      const resolved = await Promise.allSettled(raw.map(entry => companyEntries({ entries: [entry] }, context, lookups)));
      for (const [index, result] of resolved.entries()) {
        if (result.status === "fulfilled") entries.push(...result.value);
        else failed.push(`Entry ${index + 1} not saved: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
      }
      if (!entries.length) throw new HarperToolInputError(failed.join("\n"));
      const result = record(await legacy("upsert_company", { entries }, context));
      return failed.length ? { ...result, modelOutput: [modelText(result), ...failed].filter(Boolean).join("\n") } : result;
    },
  },
  {
    name: "follow_company",
    description: D.follow_company,
    parameters: params({ action: oneOf(["follow", "unfollow"]), companies: list(), instruction: str() }, ["companies"]),
    channels: ALL_CHANNELS,
    legacy: ["follow_company"],
    execute: async (input, context) => {
      const { notFollowed, ...call } = await followItems(input, context);
      const result = record(await legacy("follow_company", call, context));
      return notFollowed.length
        ? { ...result, modelOutput: [modelText(result), `Not followed, so nothing to unfollow: ${notFollowed.join(", ")}.`].filter(Boolean).join("\n") }
        : result;
    },
  },
];
