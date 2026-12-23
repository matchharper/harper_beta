import { HARPER_TOOL_CHANNEL_NOTES as N, HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, classifyOpportunityId, combine, harperToolDeps, int, isOptionNumber, isUrl,
  legacy, list, modelText, objectItems, oneOf, owner, params, printedRef, readRows, record, resolveGoal, roleRef, rolesForPostingUrl,
  str, strings, table, text, withoutUndefined, type Row,
} from "./shared";
import { categoryOf, categorySearch, isCategoryPath, isFoundPath, isRequestPath, place, placeFound, placeRequest, publishView, publishedRef, searchView, workConditions } from "./categories";
import type { Category } from "@/lib/connections/categories";
import { runDetached } from "@/lib/server/runDetached";
import { describeHarperPosting } from "@/lib/career/harperPostings";
import { HARPER_CONNECTED_NOTE } from "@/lib/career/matching/companyNames";
import { throwIfToolControlError } from "@/lib/llm/toolError";

// --- get_role_context ----------------------------------------------------------
export async function executeRoleContext(input: Record<string, unknown>, context: HarperToolContext) {
  const values = strings(input.roles).map(roleRef);
  if (!values.length) throw new HarperToolInputError("roles is needed.");
  const ids: Array<string | number> = [];
  const notes: string[] = [];
  // Posting URLs are looked up together; IDs and notes keep the order they were given in.
  const posted = await Promise.all(values.map(value =>
    !isOptionNumber(value) && !UUID.test(value) && isUrl(value) ? rolesForPostingUrl(context, value) : undefined));
  for (const [index, value] of values.entries()) {
    const found = posted[index];
    if (isOptionNumber(value)) ids.push(Number(value));
    else if (UUID.test(value)) ids.push(value);
    else if (found) {
      if (found.length) ids.push(...found);
      else notes.push(await describeHarperPosting(owner(context).admin, owner(context).userId, value) ?? `${value}: no saved posting has this URL.`);
    } else notes.push(`"${value}": not a role ID, option number or posting URL.`);
  }
  if (!ids.length) return { ok: false, modelOutput: notes.join("\n") };
  const read = (roleIds: Array<string | number>) =>
    legacy("get_role_context", { roleIds: [...new Set(roleIds)], jd: input.full === true ? "full" : "summary" }, context);
  let result = await read(ids);
  // A recommendation's ID names the role it recommends, as upsert_opportunities takes it: read that role. Looked up only
  // for IDs no role answered, so an ordinary read waits on nothing more.
  const missing = strings(result.missingRoleIds).filter(id => UUID.test(id));
  if (missing.length) {
    const recommended = await readRows(table(context, "talent_opportunity_recommendation").select("id,role_id")
      .eq("talent_id", owner(context).userId).in("id", missing));
    const roleOf = new Map(recommended.flatMap(row => text(row.role_id) ? [[String(row.id), String(row.role_id)] as const] : []));
    if (roleOf.size) {
      result = await read(ids.map(id => roleOf.get(String(id)) ?? id));
      notes.push(...[...roleOf].map(([id, roleId]) => `${id} is a recommendation; its role is role:${roleId}.`));
    }
  }
  return notes.length ? { ...result, modelOutput: [notes.join("\n"), modelText(result)].filter(Boolean).join("\n\n") } : result;
}

// --- search_opportunities --------------------------------------------------------
/**
 * A goal's search, started by its first search as a search was started before (upsert_matching create): the
 * person's current Search Brief as its conditions and the goal as its scope. The goal points at it from then on.
 */
async function startGoalSearch(context: HarperToolContext, goalId: string) {
  const { admin, userId } = owner(context);
  const [goal] = await readRows(table(context, "talent_notes").select("id,title,content").eq("talent_id", userId).eq("id", goalId).limit(1));
  const matchingId = await createSearch(context, text(goal?.title) ?? "Search", [text(goal?.title), text(goal?.content)].filter(Boolean).join("\n"));
  const { writeNote } = await import("@/lib/career/notes/store");
  await writeNote(admin, userId, { noteId: goalId, action: "update", matchingId });
  return matchingId;
}

/** A saved search (upsert_matching create) with the person's current Search Brief as its conditions. */
async function createSearch(context: HarperToolContext, title: string, scope: string) {
  const { admin, userId } = owner(context);
  const { fetchAllTalentContexts } = await import("@/lib/talentOnboarding/talentContexts");
  const brief = (await fetchAllTalentContexts({ admin, userId, collection: "brief" }))
    .map(row => ({ ref: row.ref, label: row.label ?? row.key ?? "", content: row.content }));
  const created = await legacy("upsert_matching", { action: "create", title, criteria: { brief, scope } }, context);
  const matchingId = record(created.matching).id;
  if (typeof matchingId !== "string") throw new Error("no search was created");
  return matchingId;
}

export async function searchInput(input: Record<string, unknown>, context: HarperToolContext, goal?: { matchingId?: string }) {
  const titles = strings(input.titles), keywords = strings(input.keywords), at = strings(input.at);
  const countries = strings(input.countries).map(country => country.toUpperCase());
  // Company size and place are weighed by the evaluation, not filtered (docs/career-good-opportunity-recommendation-ko.md 2.18).
  const like = strings(input.like), named = strings(input.named);
  const about = text(input.about);
  const companies = about || like.length;
  // keywords, countries and at narrow a posting search. Beside a company route without titles they have
  // nothing to narrow, so the company route runs and the result says they were not used.
  const narrowers = keywords.length + countries.length + at.length > 0;
  if (narrowers && !titles.length && !(companies || named.length))
    throw new HarperToolInputError("titles is needed for a posting search; keywords, countries and at narrow it.");
  const postings = titles.length > 0;
  const work = workConditions(strings(input.work));
  if (postings && !countries.length) throw new HarperToolInputError("countries is needed for a posting search: ISO codes such as KR or US.");
  return withoutUndefined({
    action: "search",
    matchingId: (goal ?? await resolveGoal(context, text(input.goal))).matchingId,
    postings: postings ? withoutUndefined({
      roleTitles: titles,
      countries: Object.fromEntries(countries.map(country => [country, { weight: 1 }])),
      ftsKeywords: keywords.length
        ? keywords.map(entry => ({ terms: entry.split("|").map(term => term.trim()).filter(Boolean), weight: 1 })) : undefined,
      at: at.length ? at : undefined,
      ...work,
    }) : undefined,
    companies: companies ? withoutUndefined({ about, like: like.length ? like : undefined }) : undefined,
    named: named.length ? named : undefined,
    evaluationLimit: typeof input.limit === "number" ? input.limit : undefined,
  });
}

/**
 * The search itself and the text Harper receives, once the goal or saved search it works in is known.
 * The ops search page runs this with no saved search, so its runs do not add searches to the person's account.
 */
export async function runSearch(input: Record<string, unknown>, context: HarperToolContext, goal: { matchingId?: string }) {
  const result = await legacy("search_opportunities", await searchInput(input, context, goal), context);
  // The shared renderer names today's paging (action=read, cursor); Harper reads a search's options from its candidates.md.
  const output = modelText(result)
    .replace(/ Read it again with action=read when it has finished\./g, " Its options will be in the search's candidates.md.")
    .replace(/ Read it again with action=read; nothing is evaluated again\./g, " The search's candidates.md lists them; nothing is evaluated again.")
    .replace(/ Next: cursor \S+?\./g, " The rest are in the search's candidates.md.");
  const unused = strings(input.titles).length ? [] : (["keywords", "countries", "at", "work"] as const)
    .filter(name => strings(input[name]).length);
  const note = unused.length ? `${unused.join(", ")} narrow posting searches (titles) and were not used here.` : "";
  return { ...result, modelOutput: [output, note].filter(Boolean).join("\n\n") };
}

// --- upsert_opportunities ---------------------------------------------------------
/**
 * Lines of today's list receipt that Harper has no use for: the time-zone header, and list revisions its
 * upsert_opportunities takes no argument for. Repeated under every item, they were most of a multi-item receipt.
 */
const RECEIPT_NOISE = [/^Matching result \(times: [^)]*\)\.$/, /expectedRevision: [0-9a-f]+\.?$/];
const SEARCH_WORK = /^Search work in this request so far: .*$/;

/** One receipt per item, without the noise; the request's search-work line once, from the last item that has it. */
export function tidyOpportunityReceipt(text: string) {
  const lines = text.split("\n").filter(line => !RECEIPT_NOISE.some(pattern => pattern.test(line.trim())));
  const work = lines.filter(line => SEARCH_WORK.test(line.trim())).at(-1);
  const kept = lines.filter(line => !SEARCH_WORK.test(line.trim()));
  return [...kept, ...(work ? [work] : [])].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Puts a written item in its category. What was written stands whether or not this works, so a failure is a line of the receipt. */
async function placeWritten(plan: ItemPlan, context: HarperToolContext): Promise<string> {
  if (!plan.category || !plan.target) return "";
  try {
    return await place(context, plan.category, await publishedRef(context, plan.target));
  } catch (error) {
    stopOn(error, context);
    return `Not put in categories/${plan.category.name}.md: ${errorText(error)}`;
  }
}

/** One item: its calls run in order and their receipts are the result; a failure is thrown. */
async function runOpportunityItem(plan: ItemPlan, context: HarperToolContext) {
  const parts = [];
  for (const kind of KINDS) {
    const row = plan[kind.key];
    if (row !== undefined) parts.push({ label: kind.label, result: await legacy(kind.name, callInput(kind, [row]), context) });
  }
  const result = parts.length ? combine(parts.length === 1 ? [{ result: parts[0].result }] : parts) : { ok: true };
  const placed = result.ok === false ? "" : await placeWritten(plan, context);
  return plan.note || placed ? { ...result, modelOutput: [plan.note, modelText(result), placed].filter(Boolean).join("\n") } : result;
}

/**
 * Several items: every target is resolved at once, and each kind of change is one write for all the items that ask
 * for it, so the turn checks, the write and the read-back of what was published happen once instead of once per item.
 * Each item still gets its own receipt in input order: a target that can't be resolved is that item's "Not done", and a
 * write the database refuses as a whole (one closed role) is retried item by item, so one bad item doesn't stop the others.
 */
async function runOpportunityBatch(items: Row[], plans: Array<PromiseSettledResult<ItemPlan>>, context: HarperToolContext,
  done?: (index: number) => void) {
  const entries: Array<{ parts: Array<{ label: string; result: Row }>; note?: string; error?: string }> = plans.map(plan =>
    plan.status === "fulfilled" ? { parts: [], note: plan.value.note } : { parts: [], error: errorText(plan.reason) });
  const shared: string[] = [];
  let researchMatchingId: unknown;
  async function write(kind: Kind, group: Array<{ index: number; row: unknown }>): Promise<void> {
    let result: Row;
    try {
      result = await legacy(kind.name, callInput(kind, group.map(member => member.row)), context);
    } catch (error) {
      stopOn(error, context);
      if (group.length === 1) { entries[group[0].index].error = errorText(error); return; }
      for (const member of group) await write(kind, [member]);
      return;
    }
    researchMatchingId ??= typeof result.researchMatchingId === "string" ? result.researchMatchingId : undefined;
    const split = await splitReceipt(kind, result, group.length, context);
    if (split) shared.push(...split.shared);
    else shared.push(`${kind.label} (items ${group.map(member => member.index + 1).join(", ")})\n${modelText(result)}`);
    group.forEach((member, at) => entries[member.index].parts.push({ label: kind.label,
      result: split?.items[at] ?? { ok: result.ok, modelOutput: `Written with items ${group.map(other => other.index + 1).join(", ")}; the receipt is below.` } }));
  }
  for (const kind of KINDS) {
    // An item that has already failed takes no further step, as when it ran alone.
    const group = plans.flatMap((plan, index) => plan.status === "fulfilled" && plan.value[kind.key] !== undefined && !entries[index].error
      ? [{ index, row: plan.value[kind.key] }] : []);
    if (!group.length) continue;
    // Saving a Harper-connected role takes one role per call.
    if (kind.key === "apply") for (const member of group) await write(kind, [member]);
    else await write(kind, group);
  }
  // One after another: several items often go into the same category.
  for (const [index, plan] of plans.entries()) {
    if (plan.status !== "fulfilled" || !plan.value.category || entries[index].error || entries[index].parts.some(part => part.result.ok === false)) continue;
    entries[index].parts.push({ label: "Category", result: { ok: true, modelOutput: await placeWritten(plan.value, context) } });
  }
  const published = entries.filter(entry => !entry.error && entry.parts.length && entry.parts.every(part => part.result.ok !== false));
  entries.forEach((entry, index) => { if (published.includes(entry)) done?.(index); });
  const combined = combine(items.map((item, index) => {
    const { parts, note, error } = entries[index];
    const done = parts.length === 1 ? modelText(parts[0].result) : parts.length ? modelText(combine(parts)) : "";
    return { label: `Item ${index + 1} (${String(item.target ?? "")})`, result: {
      ok: !error && parts.every(part => part.result.ok !== false),
      modelOutput: [note, done, error ? `Not done: ${error}` : ""].filter(Boolean).join("\n"),
    } };
  }));
  // Some items published and some not: the reply written beside it still holds (harper/runtime.ts keepsReply).
  const partial = published.length > 0 && published.length < entries.length;
  return { ...combined, ...(partial ? { status: "partial" } : {}), ...(researchMatchingId ? { researchMatchingId } : {}),
    modelOutput: tidyOpportunityReceipt([modelText(combined), ...shared].filter(Boolean).join("\n\n")) };
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
/** A Stop or another runtime control ends the request; it is never one item's failure. */
function stopOn(error: unknown, context: HarperToolContext) {
  throwIfToolControlError(error);
  context.abortSignal?.throwIfAborted();
}

/**
 * Each item's part of a write's receipt, and what belongs to the write as a whole (the employer cards and pay of what
 * was published, the request's search work) once. Undefined when the receipt doesn't have one entry per item.
 */
async function splitReceipt(kind: Kind, result: Row, count: number, context: HarperToolContext): Promise<{ items: Row[]; shared: string[] } | undefined> {
  const rows = (value: unknown) => Array.isArray(value) ? value.map(record) : undefined;
  if (kind.key === "apply") return { items: [result], shared: [] };
  if (kind.key === "decision") {
    const results = rows(result.results);
    if (results?.length !== count) return undefined;
    return { shared: [], items: results.map(item => ({ ...item, modelOutput: [
      `Decision${item.roleId ? `; roleId ${item.roleId}` : ""}${item.opportunityId ? `; opportunityId ${item.opportunityId}` : ""}${item.feedback ? `; feedback ${item.feedback}` : ""}`,
      modelText(item)].filter(Boolean).join("\n") })) };
  }
  // The rest are rendered as the list receipt renders them when the item is written alone.
  const { formatCareerMatchingResult } = await import("@/lib/career/matching/formatters");
  const render = (view: Row) => formatCareerMatchingResult(view, context.responseLocale, { roleIdsOnly: context.backgroundInvocation?.scheduledWork });
  if (kind.key === "stage") {
    const updates = rows(result.stageUpdates);
    if (updates?.length !== count) return undefined;
    return { shared: [], items: updates.map(update => ({ ok: !update.error, modelOutput: render({ stageUpdates: [update] }) })) };
  }
  // The list write returns one recommendation per item, in item order.
  const ids = Array.isArray(result.recommendationIds) ? result.recommendationIds : undefined;
  if (ids?.length !== count) return undefined;
  const targets = rows(result.recommendationTargets);
  return {
    items: ids.map(id => {
      const target = targets?.find(item => item.recommendationId === id);
      return { modelOutput: render(withoutUndefined({
        action: result.action,
        recommendationIds: [id],
        roleIds: Array.isArray(result.roleIds) ? (target?.roleId ? [target.roleId] : []) : undefined,
        companyWorkspaceIds: Array.isArray(result.companyWorkspaceIds) ? (target?.companyWorkspaceId ? [target.companyWorkspaceId] : []) : undefined,
        opportunityReferences: rows(result.opportunityReferences)?.filter(item => item.recommendationId === id),
      })) };
    }),
    shared: [result.companyOverviews, result.searchWork, result.roleReadError].filter((value): value is string => typeof value === "string" && Boolean(value)),
  };
}

type Target = { recommendationId?: string; roleId?: string; companyWorkspaceId?: string; candidate?: number };
/** What a URL or name target is, as the caller says: a job posting, or the company itself. */
const TARGET_KINDS = ["company", "posting"] as const;
type TargetKind = (typeof TARGET_KINDS)[number];
/** What resolving a target did beyond looking it up: a company added to the directory, a posting imported. */
type Resolved = Target & { note?: string; registered?: string };

/**
 * Anything that points at an opportunity becomes one Harper can publish (docs/career-recommendation-speed-design-ko.md 3.3):
 * an option number, an ID or a printed reference (role:<id>, company_workspace:<id>), a posting's URL whether or not Harper
 * saved it, a company's official site or LinkedIn company page, or a company name the directory knows as one company.
 * `kind` is what the caller says a URL or name is. A page Harper has no posting for can be either (a company's about page
 * was once imported as a posting for everyone, 2026-11-30), so that one is resolved only as the caller says.
 */
export async function opportunityTarget(context: HarperToolContext, raw: unknown, kind?: TargetKind): Promise<Resolved> {
  const value = typeof raw === "number" ? String(raw) : text(raw);
  if (!value) throw new HarperToolInputError("target is needed for every item.");
  if (isOptionNumber(value)) return { candidate: Number(value) };
  const id = printedRef(value)?.id ?? (UUID.test(value) ? value : undefined);
  if (id) {
    const found = await classifyOpportunityId(context, id);
    if (found === "recommendation") return { recommendationId: id };
    if (found === "role") return { roleId: id };
    if (found === "company") return { companyWorkspaceId: id };
    throw new HarperToolInputError(`target "${value}" is not an opportunity, role or company Harper knows.`);
  }
  if (isUrl(value)) return urlTarget(context, value, kind);
  if (kind === "posting") throw new HarperToolInputError(`${value}: a posting is named by its URL, ID or option number.`);
  return companyTarget(context, value);
}

/** A company's own site or LinkedIn company page, a saved posting, a hiring post, or a posting to import. */
async function urlTarget(context: HarperToolContext, url: string, kind?: TargetKind): Promise<Resolved> {
  // A site's front page or a LinkedIn company page is the company, even where a scraped role carries that address.
  const { companyIdentityOf } = await import("@/lib/career/companies/linked");
  let identifiesCompany = false;
  try { identifiesCompany = companyIdentityOf(url).canAdd; } catch { /* a LinkedIn page other than a company page */ }
  if (identifiesCompany) {
    if (kind === "posting") throw new HarperToolInputError(`${url} is a company's front page or LinkedIn company page, not a posting. Give the posting's own URL, or kind company.`);
    return companyTarget(context, url);
  }
  const [roleId] = await rolesForPostingUrl(context, url);
  if (kind === "company") {
    // A saved posting's address names its employer; any other page is the company whose site it is.
    if (!roleId) return companyTarget(context, url);
    const [role] = await readRows(table(context, "company_roles").select("company_workspace_id").eq("role_id", roleId).limit(1));
    if (role?.company_workspace_id) return { companyWorkspaceId: String(role.company_workspace_id) };
    return companyTarget(context, url);
  }
  if (roleId) return { roleId };
  // A social post asks people to reach out in its own way, which only save_job_posting records.
  if (/^https?:\/\/([\w-]+\.)?(linkedin\.com\/(posts|feed)\/|(x|twitter)\.com\/[^/]+\/status\/)/i.test(url))
    throw new HarperToolInputError(`${url} is a social post: save it with save_job_posting as a hiring post (mode suggest), which publishes it.`);
  if (kind !== "posting") throw new HarperToolInputError(
    `${url}: Harper has no posting at this address. Say what it is: kind posting imports it as a job posting, kind company publishes the company whose site it is.`);
  const imported = record(await legacy("save_job_posting", { postings: [{ url, mode: "index" }] }, context));
  const [importedRole] = strings(imported.postingRoleIds);
  if (importedRole) return { roleId: importedRole, note: `${url}: imported into Harper's postings.` };
  if (Array.isArray(imported.results) && imported.results.some(result => record(result).code === "harper_posting"))
    throw new HarperToolInputError(modelText(imported));
  throw new HarperToolInputError([modelText(imported),
    "A page whose title and company can't be read is saved with save_job_posting giving them."]
    .filter(Boolean).join("\n"));
}

/** A company by its official site, LinkedIn company page or a name the directory holds once. */
async function companyTarget(context: HarperToolContext, value: string): Promise<Resolved> {
  // Several companies can share one site (a group's subsidiaries); a recommendation needs the one meant. The directory
  // lookup runs alongside: where several share the site it finds them too, so it adds no company then.
  const sharedSite = async () => {
    if (!isUrl(value)) return [];
    const { companyIdentityOf } = await import("@/lib/career/companies/linked");
    const identity = companyIdentityOf(value);
    return identity.column === "homepage_url" ? readRows(table(context, "company_workspace").select("company_name")
      .eq("is_internal", false).is("private_to_talent_id", null).ilike("homepage_url", identity.match).limit(5)) : [];
  };
  const [sharing, lookup] = await Promise.allSettled([sharedSite(), harperToolDeps.resolveCompanies(context, [value])]);
  if (sharing.status === "rejected") throw sharing.reason;
  if (sharing.value.length > 1) throw new HarperToolInputError(
    `${value}: several companies share this site (${sharing.value.map(row => text(row.company_name)).filter(Boolean).join(", ")}). Give the LinkedIn company page of the one you mean.`);
  if (lookup.status === "rejected") throw lookup.reason;
  const found = lookup.value;
  const notes = found.notes.join("; ");
  if (found.ids.length === 1 && !/no exact name/.test(notes))
    return { companyWorkspaceId: found.ids[0], note: notes || undefined, registered: found.registered[0] };
  if (notes.includes(HARPER_CONNECTED_NOTE)) throw new HarperToolInputError(notes);
  // The directory's own notes name the company and what would identify it.
  throw new HarperToolInputError(found.ids.length > 1 || /no exact name/.test(notes)
    ? `${notes || `${value}: several companies match`}. Give its official website or LinkedIn company page.`
    : notes || `${value}: not in Harper's company directory; give its official website or LinkedIn company page.`);
}

/** Option numbers name a role or a company in the goal this request works on. */
async function withoutNumber(context: HarperToolContext, target: Target): Promise<Target> {
  if (target.candidate === undefined) return target;
  const { resolvePoolNumbers } = await import("@/lib/career/matching/candidatePool");
  const option = (await resolvePoolNumbers(owner(context).admin, context.researchMatchingId, [target.candidate])).get(target.candidate);
  return option?.roleId ? { roleId: option.roleId } : { companyWorkspaceId: option?.companyWorkspaceId ?? undefined };
}

/** A decision names the person's opportunity: a company one by its recommendation, a role one by role ID. */
async function decisionRef(context: HarperToolContext, target: Target) {
  if (target.recommendationId) return { opportunityId: target.recommendationId };
  if (target.roleId) return { roleId: target.roleId };
  const [row] = await readRows(table(context, "talent_opportunity_recommendation").select("id").eq("talent_id", owner(context).userId)
    .eq("company_workspace_id", target.companyWorkspaceId).order("created_at", { ascending: false }).limit(1));
  if (!row) throw new HarperToolInputError("The person has no opportunity for that company yet; publish it first.");
  return { opportunityId: String(row.id) };
}

/** A Harper-connected role the person chose that isn't among their opportunities yet. */
async function unsavedConnectedRole(context: HarperToolContext, roleId: string) {
  const [role] = await readRows(table(context, "company_roles").select("source_type").eq("role_id", roleId).limit(1));
  if (role?.source_type !== "internal") return false;
  return !(await readRows(table(context, "talent_opportunity_recommendation").select("id").eq("talent_id", owner(context).userId).eq("role_id", roleId).limit(1))).length;
}

const STAGES = ["saved", "applied", "connected", "offer", "closed", "hidden"] as const;
const DECISIONS = ["like", "keep", "dislike"] as const;

/** The kinds of change an item asks for, in the order they run: today's call for each and its receipt label. */
const KINDS = [
  { key: "apply", label: "Saved", name: "apply_to_internal_role" },
  { key: "add", label: "Published", name: "upsert_opportunities", action: "add" },
  { key: "archive", label: "Hidden", name: "upsert_opportunities", action: "archive" },
  { key: "stage", label: "Stage", name: "upsert_opportunities", action: "set_stage" },
  { key: "decision", label: "Decisions", name: "update_recommended_opportunity_feedback" },
] as const;
type Kind = (typeof KINDS)[number];
const callInput = (kind: Kind, rows: unknown[]): Record<string, unknown> =>
  kind.key === "apply" ? { roleId: rows[0] } : "action" in kind ? { action: kind.action, items: rows } : { items: rows };

/**
 * One item's row for each kind of change it asks for, and what resolving its target did. `category` is where it goes on
 * their opportunities page once the rest is done, `target` what is put there.
 */
type ItemPlan = { apply?: string; add?: Row; archive?: Row; stage?: Row; decision?: Row; note?: string; category?: Category; target?: Target };

/** Resolves each distinct target once, so two items naming one new site or posting add it once. */
function targetResolver(context: HarperToolContext) {
  const seen = new Map<string, Promise<Resolved>>();
  return (raw: unknown, kind?: TargetKind) => {
    const key = `${kind ?? ""}:${typeof raw === "number" ? String(raw) : text(raw) ?? ""}`;
    if (!seen.has(key)) seen.set(key, opportunityTarget(context, raw, kind));
    return seen.get(key)!;
  };
}

async function planItem(context: HarperToolContext, item: Row, resolve: (raw: unknown, kind?: TargetKind) => Promise<Resolved>, registered: Set<string>): Promise<ItemPlan> {
  const kind = text(item.kind);
  if (kind !== undefined && !(TARGET_KINDS as readonly string[]).includes(kind)) throw new HarperToolInputError("kind is company or posting.");
  // Named before anything is written: an item whose category does not exist is not published into the open list.
  const category = text(item.category) ? await categoryOf(context, text(item.category)!) : undefined;
  const { note, registered: added, ...resolved } = await resolve(item.target, kind as TargetKind | undefined);
  let target: Target = resolved;
  if (added) registered.add(added);
  const plan: ItemPlan = { note };
  const explanation = text(item.explanation);
  const publish = item.visible === true || (item.visible !== false && (explanation !== undefined || typeof item.rank === "number"));
  if (publish) plan.add = withoutUndefined({ ...target, explanation, rank: typeof item.rank === "number" ? item.rank : undefined });
  if (item.visible === false) plan.archive = { ...target };
  const savedStage = text(item.stage), decision = text(item.decision);
  if (savedStage || decision) target = await withoutNumber(context, target);
  if (savedStage) plan.stage = { ...target, savedStage };
  if (decision) {
    if (!(DECISIONS as readonly string[]).includes(decision)) throw new HarperToolInputError("decision is like, keep or dislike.");
    if (decision !== "dislike" && target.roleId && !publish && await unsavedConnectedRole(context, target.roleId)) plan.apply = target.roleId;
    if (!plan.apply || decision === "keep")
      plan.decision = withoutUndefined({ ...(await decisionRef(context, target)), feedback: decision, feedbackReason: text(item.reason) });
  }
  if (category) {
    plan.category = category;
    plan.target = await withoutNumber(context, target);
    // With nothing else to do, it must be among their opportunities already.
    if (!KINDS.some(kind => plan[kind.key] !== undefined)) await publishedRef(context, plan.target);
  }
  if (!category && !KINDS.some(kind => plan[kind.key] !== undefined)) throw new HarperToolInputError("Each item needs explanation, rank, visible, stage or decision.");
  return plan;
}

/** Every item's plan, resolved together. A company added from the web stays this person's and is not indexed for others. */
async function planItems(context: HarperToolContext, items: Row[]) {
  const resolve = targetResolver(context), registered = new Set<string>();
  const plans = await Promise.allSettled(items.map(item => planItem(context, item, resolve, registered)));
  for (const plan of plans) if (plan.status === "rejected") stopOn(plan.reason, context);
  return plans;
}

/**
 * A reply brings one opportunity per company, a company or one of its roles (2026-11-30, the person's rule: three of
 * one company's postings in one reply). What a reply published is kept with its workspace session, which every tool
 * call of the reply shares, so a later call in the same reply is held to it too. Publishing the same option again
 * (a new explanation or rank) is not a second one.
 */
const PUBLISHED_IN_REPLY = new WeakMap<object, Map<string, string>>();

/** Each publishing item's company and the option it publishes, read together. */
async function publishingTargets(context: HarperToolContext, plans: Array<PromiseSettledResult<ItemPlan>>) {
  const adds = plans.map(plan => plan.status === "fulfilled" ? plan.value.add : undefined);
  const numbers = [...new Set(adds.flatMap(add => typeof add?.candidate === "number" ? [add.candidate] : []))];
  const recommendationIds = [...new Set(adds.flatMap(add => typeof add?.recommendationId === "string" ? [add.recommendationId] : []))];
  const [options, recommendations] = await Promise.all([
    numbers.length ? import("@/lib/career/matching/candidatePool")
      .then(({ resolvePoolNumbers }) => resolvePoolNumbers(owner(context).admin, context.researchMatchingId, numbers)) : new Map(),
    recommendationIds.length ? readRows(table(context, "talent_opportunity_recommendation").select("id,role_id,company_workspace_id")
      .eq("talent_id", owner(context).userId).in("id", recommendationIds)) : [] as Row[],
  ]);
  const recommendationOf = new Map(recommendations.map(row => [String(row.id), row]));
  const pointed = adds.map(add => {
    if (!add) return undefined;
    const option = typeof add.candidate === "number" ? options.get(add.candidate) : undefined;
    const recommendation = typeof add.recommendationId === "string" ? recommendationOf.get(add.recommendationId) : undefined;
    const roleId = text(add.roleId) ?? text(option?.roleId) ?? text(recommendation?.role_id);
    const companyId = text(add.companyWorkspaceId) ?? text(option?.companyWorkspaceId) ?? text(recommendation?.company_workspace_id);
    return roleId ? { roleId } : companyId ? { companyId } : undefined;
  });
  const roleIds = [...new Set(pointed.flatMap(target => target?.roleId ? [target.roleId] : []))];
  const roles = roleIds.length ? await readRows(table(context, "company_roles").select("role_id,company_workspace_id").in("role_id", roleIds)) : [];
  const employerOf = new Map(roles.map(row => [String(row.role_id), text(row.company_workspace_id)]));
  return pointed.map(target => {
    const company = target?.roleId ? employerOf.get(target.roleId) : target?.companyId;
    return company ? { company, option: target?.roleId ? `role:${target.roleId}` : `company:${company}` } : undefined;
  });
}

/** Holds back a publishing item whose company this reply already brings; `done` records an item once it was published. */
async function onePerCompany(context: HarperToolContext, plans: Array<PromiseSettledResult<ItemPlan>>) {
  const published = PUBLISHED_IN_REPLY.get(context.workspace) ?? new Map<string, string>();
  // A number or ID that can't be read fails in the write itself, with its own receipt; the check stands aside then.
  const targets = await publishingTargets(context, plans).catch(error => { stopOn(error, context); return [] as Awaited<ReturnType<typeof publishingTargets>>; });
  const inCall = new Map<string, { option: string; item: number }>();
  const checked = plans.map((plan, index): PromiseSettledResult<ItemPlan> => {
    const target = targets[index];
    if (!target || plan.status !== "fulfilled") return plan;
    const earlier = inCall.get(target.company);
    const before = published.get(target.company);
    const other = earlier && earlier.option !== target.option ? `item ${earlier.item + 1} of this call`
      : before && before !== target.option ? `${before}, published earlier in this reply` : "";
    if (other) return { status: "rejected", reason: new HarperToolInputError(
      `Its company already has an opportunity in this reply (${other}). A reply brings one opportunity per company: keep the one that serves them best; the company's other openings are on its page.`) };
    if (!earlier) inCall.set(target.company, { option: target.option, item: index });
    return plan;
  });
  return {
    plans: checked,
    done(index: number) {
      const target = targets[index];
      if (!target || checked[index].status !== "fulfilled") return;
      published.set(target.company, target.option);
      if (context.workspace) PUBLISHED_IN_REPLY.set(context.workspace, published);
    },
  };
}

/** What an items call publishes and records, one receipt per item. */
async function publishItems(items: Row[], context: HarperToolContext) {
  const { plans, done } = await onePerCompany(context, await planItems(context, items));
  // Several items get one receipt each: one closed role or wrong target doesn't stop the others.
  if (items.length > 1) return runOpportunityBatch(items, plans, context, done);
  if (plans[0].status === "rejected") throw plans[0].reason;
  const result = record(await runOpportunityItem(plans[0].value, context));
  if (result.ok !== false) done(0);
  return typeof result.modelOutput === "string" ? { ...result, modelOutput: tidyOpportunityReceipt(result.modelOutput) } : result;
}

// --- save_job_posting -----------------------------------------------------------------
export function postingInput(raw: unknown) {
  const item = record(raw);
  const contact = text(item.contact);
  const reach = text(item.reach);
  const email = reach && !/:\/\//.test(reach) && reach.includes("@") ? reach : undefined;
  return withoutUndefined({
    url: text(item.url),
    title: text(item.title),
    company_name: text(item.company),
    deadline: text(item.deadline),
    // A hiring post is always a personal suggestion.
    mode: text(item.mode) ?? (contact ? "suggest" : undefined),
    hiring_post: contact ? withoutUndefined({
      contact_method: contact,
      poster_name: text(item.poster),
      poster_title: text(item.poster_title),
      poster_profile_url: text(item.poster_url),
      contact_email: email,
      apply_url: email ? undefined : reach,
      posted_at: text(item.posted_at),
    }) : undefined,
  });
}

const SEARCH_PARAMETERS = params({
  goal: str("A goals/ or searches/ path or ID."),
  titles: list("A posting search needs titles and countries."),
  keywords: list(),
  countries: list("ISO codes such as KR or US. Needed with titles."),
  at: list(),
  about: str(),
  like: list(),
  named: list(),
  limit: int("Options a route evaluates (default 300 postings, 150 companies; max 1200)."),
});

const UPSERT_OPPORTUNITIES_PARAMETERS = params({
  items: list(undefined, objectItems({
    target: str(),
    kind: oneOf(TARGET_KINDS),
    explanation: str(),
    rank: int(),
    visible: bool(),
    stage: oneOf(STAGES),
    decision: oneOf(DECISIONS),
    reason: str(),
  }, ["target"])),
}, ["items"]);

export const OPPORTUNITY_TOOLS: HarperToolDefinition[] = [
  {
    name: "get_role_context",
    description: D.get_role_context,
    parameters: params({ roles: list(), full: bool() }, ["roles"]),
    channels: ALL_CHANNELS,
    legacy: ["get_role_context", "get_internal_roles"],
    execute: executeRoleContext,
  },
  {
    name: "search_opportunities",
    description: D.search_opportunities,
    parameters: SEARCH_PARAMETERS,
    view: (_channel, connections) => {
      const view = { description: D.search_opportunities, parameters: SEARCH_PARAMETERS };
      return connections ? searchView(view) : view;
    },
    channels: ALL_CHANNELS,
    legacy: ["search_opportunities"],
    execute: async (input, context) => {
      if (isCategoryPath(text(input.goal))) {
        // Its conditions are the person's own, not the category's text: an option scored for one category then keeps its
        // score for the others. The text is for Harper, who chooses what goes in.
        const { matchingId, started: first } = await categorySearch(context, text(input.goal)!, title => createSearch(context, title, ""));
        const found = await runSearch(input, context, { matchingId });
        return { ...found, modelOutput: [modelText(found), first].filter(Boolean).join("\n\n") };
      }
      let goal = await resolveGoal(context, text(input.goal));
      let started = "";
      if (goal.goalId && !goal.matchingId) {
        try {
          goal = { ...goal, matchingId: await startGoalSearch(context, goal.goalId) };
          started = "This was the goal's first search, so it became the goal's search: its search.md and candidates.md are under the goal's folder, and its option numbers carry over to later searches.";
        } catch (error) {
          started = `The goal's search could not be started, so this search ran on its own: ${(error as Error).message}`;
        }
      }
      // Every search is kept: with no goal and no search this request works on, it starts a search of its own, so
      // its options keep their numbers and later turns and runs start from them (redesign README 6.1, 6.5).
      if (!goal.matchingId && !goal.goalId && !context.researchMatchingId) {
        const title = [...strings(input.titles).slice(0, 3), text(input.about), ...strings(input.named).slice(0, 2)]
          .filter(Boolean).join(" · ").slice(0, 80) || "Search";
        try {
          goal = { matchingId: await createSearch(context, title, "") };
          started = `This search was saved as the search "${title}"; later searches without a goal continue it, and its option numbers carry over.`;
        } catch (error) {
          started = `The search could not be saved, so its options are not numbered for later: ${(error as Error).message}`;
        }
      }
      const result = await runSearch(input, context, goal);
      return { ...result, modelOutput: [modelText(result), started].filter(Boolean).join("\n\n") };
    },
  },
  {
    name: "upsert_opportunities",
    description: D.upsert_opportunities,
    // Only a live web chat ends its reply on text beside a publish (harper/runtime.ts closesReply).
    view: (channel, connections) => {
      const view = { description: channel === "web_chat" ? `${D.upsert_opportunities}\n${N.upsert_opportunities_chat}` : D.upsert_opportunities, parameters: UPSERT_OPPORTUNITIES_PARAMETERS };
      return connections ? publishView(view) : view;
    },
    parameters: UPSERT_OPPORTUNITIES_PARAMETERS,
    channels: ALL_CHANNELS,
    legacy: ["upsert_opportunities", "update_recommended_opportunity_feedback", "apply_to_internal_role"],
    async execute(input, context) {
      const given = Array.isArray(input.items) ? input.items.map(record) : [];
      if (!given.length) throw new HarperToolInputError("items is needed.");
      // A request or found work is a file: it goes on the page as it is, and no recommendation is written for it.
      const requests = given.filter(item => isRequestPath(item.target) || isFoundPath(item.target));
      const items = given.filter(item => !requests.includes(item));
      if (requests.length) {
        // These go onto the page on their own; what is published runs as it always does.
        const receipts: Array<{ label?: string; result: Row }> = [];
        for (const item of requests) receipts.push({ label: String(item.target), result: await (isFoundPath(item.target) ? placeFound(context, item) : placeRequest(context, item))
          .then(modelOutput => ({ ok: true, modelOutput }), error => { stopOn(error, context); return { ok: false, modelOutput: `Not done: ${errorText(error)}` }; }) });
        if (items.length) receipts.push({ result: record(await publishItems(items, context)) });
        return combine(receipts);
      }
      return publishItems(items, context);
    },
  },
  {
    name: "save_job_posting",
    description: D.save_job_posting,
    parameters: params({
      postings: list(undefined, objectItems({
        url: str(),
        title: str(),
        company: str(),
        deadline: str(),
        mode: oneOf(["save", "suggest", "index"]),
        contact: oneOf(["email", "message", "apply_link", "comment", "unknown"]),
        poster: str(),
        poster_title: str(),
        poster_url: str(),
        reach: str(),
        posted_at: str(),
      }, ["url"])),
    }, ["postings"]),
    channels: ALL_CHANNELS,
    legacy: ["save_job_posting"],
    async execute(input, context) {
      const postings = Array.isArray(input.postings) ? input.postings.map(postingInput) : [];
      if (!postings.length) throw new HarperToolInputError("postings is needed.");
      return legacy("save_job_posting", { postings }, context);
    },
  },
];
