import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, classifyOpportunityId, combine, int, isOptionNumber, isUrl, legacy, list,
  modelText, objectItems, oneOf, owner, params, readRows, record, resolveGoal, rolesForPostingUrl, str, strings, table,
  text, withoutUndefined, type Row,
} from "./shared";

// --- get_role_context ----------------------------------------------------------
export async function executeRoleContext(input: Record<string, unknown>, context: HarperToolContext) {
  const values = strings(input.roles);
  if (!values.length) throw new HarperToolInputError("roles is needed.");
  const ids: Array<string | number> = [];
  const notes: string[] = [];
  for (const value of values) {
    if (isOptionNumber(value)) ids.push(Number(value));
    else if (UUID.test(value)) ids.push(value);
    else if (isUrl(value)) {
      const found = await rolesForPostingUrl(context, value);
      if (found.length) ids.push(...found);
      else notes.push(`${value}: no saved posting has this URL.`);
    } else {
      // A Harper-connected posting the person named, matched by its title and company.
      const found = await legacy("get_internal_roles", { keywords: [value] }, context);
      const roles = (Array.isArray(found.roles) ? found.roles : []).map(record).filter(role => typeof role.id === "string");
      notes.push(roles.length
        ? `"${value}": ${roles.length} Harper-connected posting${roles.length > 1 ? "s" : ""} by name (possible matches): ${roles.map(role => role.id).join(", ")}.`
        : `"${value}": no Harper-connected posting matches this name. Names find only Harper-connected postings; a public posting is read by its option number, role ID or saved posting URL.`);
      ids.push(...roles.slice(0, 5).map(role => String(role.id)));
    }
  }
  if (!ids.length) return { ok: false, modelOutput: notes.join("\n") };
  const result = await legacy("get_role_context", { roleIds: [...new Set(ids)], jd: input.full === true ? "full" : "summary" }, context);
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
  const like = strings(input.like), named = strings(input.named), places = strings(input.places);
  const about = text(input.about), size = text(input.size);
  const companies = about || like.length || places.length || size;
  // keywords, countries and at narrow a posting search. Beside a company route without titles they have
  // nothing to narrow, so the company route runs and the result says they were not used.
  const narrowers = keywords.length + countries.length + at.length > 0;
  if (narrowers && !titles.length && !(companies || named.length))
    throw new HarperToolInputError("titles is needed for a posting search; keywords, countries and at narrow it.");
  const postings = titles.length > 0;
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
    }) : undefined,
    companies: companies ? withoutUndefined({ about, like: like.length ? like : undefined, size, places: places.length ? places : undefined }) : undefined,
    named: named.length ? named : undefined,
    evaluationLimit: typeof input.limit === "number" ? input.limit : undefined,
  });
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

async function runOpportunityItems(input: Record<string, unknown>, context: HarperToolContext) {
  const calls = await opportunityCalls(input, context);
  if (!calls.length) throw new HarperToolInputError("Each item needs explanation, rank, visible, stage or decision.");
  const parts = [];
  for (const call of calls) parts.push({ label: call.label, result: await legacy(call.name, call.input, context) });
  return combine(parts.length === 1 ? [{ result: parts[0].result }] : parts);
}

type Target = { recommendationId?: string; roleId?: string; companyWorkspaceId?: string; candidate?: number };

export async function opportunityTarget(context: HarperToolContext, raw: unknown): Promise<Target> {
  const value = typeof raw === "number" ? String(raw) : text(raw);
  if (!value) throw new HarperToolInputError("target is needed for every item.");
  if (isOptionNumber(value)) return { candidate: Number(value) };
  if (isUrl(value)) {
    const [roleId] = await rolesForPostingUrl(context, value);
    if (!roleId) throw new HarperToolInputError(`${value}: no saved posting has this URL.`);
    return { roleId };
  }
  if (!UUID.test(value)) throw new HarperToolInputError(`target "${value}" is not an option number, ID or posting URL.`);
  const kind = await classifyOpportunityId(context, value);
  if (kind === "recommendation") return { recommendationId: value };
  if (kind === "role") return { roleId: value };
  if (kind === "company") return { companyWorkspaceId: value };
  throw new HarperToolInputError(`target "${value}" is not an opportunity, role or company Harper knows.`);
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

export async function opportunityCalls(input: Record<string, unknown>, context: HarperToolContext) {
  const items = Array.isArray(input.items) ? input.items.map(record) : [];
  if (!items.length) throw new HarperToolInputError("items is needed.");
  const apply: string[] = [], add: Row[] = [], archive: Row[] = [], stage: Row[] = [], decisions: Row[] = [];
  for (const item of items) {
    let target = await opportunityTarget(context, item.target);
    const explanation = text(item.explanation);
    const publish = item.visible === true || (item.visible !== false && (explanation !== undefined || typeof item.rank === "number"));
    if (publish) add.push(withoutUndefined({ ...target, explanation, rank: typeof item.rank === "number" ? item.rank : undefined }));
    if (item.visible === false) archive.push({ ...target });
    const savedStage = text(item.stage), decision = text(item.decision);
    if (savedStage || decision) target = await withoutNumber(context, target);
    if (savedStage) stage.push({ ...target, savedStage });
    if (!decision) continue;
    if (!(DECISIONS as readonly string[]).includes(decision)) throw new HarperToolInputError("decision is like, keep or dislike.");
    if (decision !== "dislike" && target.roleId && !publish && await unsavedConnectedRole(context, target.roleId)) {
      apply.push(target.roleId);
      if (decision !== "keep") continue;
    }
    decisions.push(withoutUndefined({ ...(await decisionRef(context, target)), feedback: decision, feedbackReason: text(item.reason) }));
  }
  return [
    ...apply.map(roleId => ({ label: "Saved", name: "apply_to_internal_role", input: { roleId } })),
    ...(add.length ? [{ label: "Published", name: "upsert_opportunities", input: { action: "add", items: add } }] : []),
    ...(archive.length ? [{ label: "Hidden", name: "upsert_opportunities", input: { action: "archive", items: archive } }] : []),
    ...(stage.length ? [{ label: "Stage", name: "upsert_opportunities", input: { action: "set_stage", items: stage } }] : []),
    ...(decisions.length ? [{ label: "Decisions", name: "update_recommended_opportunity_feedback", input: { items: decisions } }] : []),
  ];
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
    parameters: params({
      goal: str("A goals/ or searches/ path or ID."),
      titles: list("A posting search needs titles and countries."),
      keywords: list(),
      countries: list("ISO codes such as KR or US. Needed with titles."),
      at: list(),
      about: str(),
      like: list(),
      size: oneOf(["startup", "scaleup", "large"], "≤50, 51–1000, >1000 people"),
      places: list("e.g. Seoul, South Korea"),
      named: list(),
      limit: int("Options a route evaluates (default 600 postings, 150 companies; max 1200)."),
    }),
    channels: ALL_CHANNELS,
    legacy: ["search_opportunities"],
    execute: async (input, context) => {
      let goal = await resolveGoal(context, text(input.goal));
      let started = "";
      if (goal.goalId && !goal.matchingId) {
        try {
          goal = { ...goal, matchingId: await startGoalSearch(context, goal.goalId) };
          started = "This was the goal's first search, so it became the goal's search: its search.md, candidates.md and notes/ are under the goal's folder, and its option numbers carry over to later searches.";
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
      const result = await legacy("search_opportunities", await searchInput(input, context, goal), context);
      // The shared renderer names today's paging (action=read, cursor); Harper reads a search's options from its candidates.md.
      const output = modelText(result)
        .replace(/ Read it again with action=read when it has finished\./g, " Its options will be in the search's candidates.md.")
        .replace(/ Read it again with action=read; nothing is evaluated again\./g, " The search's candidates.md lists them; nothing is evaluated again.")
        .replace(/ Next: cursor \S+?\./g, " The rest are in the search's candidates.md.");
      const unused = strings(input.titles).length ? [] : (["keywords", "countries", "at"] as const)
        .filter(name => strings(input[name]).length);
      const note = unused.length ? `${unused.join(", ")} narrow posting searches (titles) and were not used here.` : "";
      return { ...result, modelOutput: [output, note, started].filter(Boolean).join("\n\n") };
    },
  },
  {
    name: "upsert_opportunities",
    description: D.upsert_opportunities,
    parameters: params({
      items: list(undefined, objectItems({
        target: str(),
        explanation: str(),
        rank: int(),
        visible: bool(),
        stage: oneOf(STAGES),
        decision: oneOf(DECISIONS),
        reason: str(),
      }, ["target"])),
    }, ["items"]),
    channels: ALL_CHANNELS,
    legacy: ["upsert_opportunities", "update_recommended_opportunity_feedback", "apply_to_internal_role"],
    async execute(input, context) {
      const items = Array.isArray(input.items) ? input.items : [];
      // Items run in order, each with its own receipt: one closed role or wrong target doesn't stop the others.
      if (items.length > 1) {
        const parts: Array<{ label: string; result: Row }> = [];
        for (const [index, item] of items.entries()) {
          const target = String(record(item).target ?? "");
          try {
            parts.push({ label: `Item ${index + 1} (${target})`, result: record(await runOpportunityItems({ ...input, items: [item] }, context)) });
          } catch (error) {
            parts.push({ label: `Item ${index + 1} (${target})`, result: { ok: false, modelOutput: `Not done: ${error instanceof Error ? error.message : String(error)}` } });
          }
        }
        const combined = combine(parts);
        return { ...combined, modelOutput: tidyOpportunityReceipt(String(combined.modelOutput ?? "")) };
      }
      const result = record(await runOpportunityItems(input, context));
      return typeof result.modelOutput === "string" ? { ...result, modelOutput: tidyOpportunityReceipt(result.modelOutput) } : result;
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
