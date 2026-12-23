/**
 * What Harper's opportunity tools do with the categories of a person's 기회 page (src/lib/connections/categories.ts).
 * A category's name and instructions are a file Harper reads and writes; what is here is what a file cannot do: searching
 * for one (`goal: categories/<name>`, `work`) and putting what is published, or a request, into one (`category`).
 * People without connections see none of these parameters.
 */
import { HARPER_TOOL_CONNECTION_NOTES as N } from "@/lib/llm/toolDescriptions";
import { categoryAt, placeInCategory, placeOnPage, setCategorySearch, type Category } from "@/lib/connections/categories";
import { foundByName, foundNameOf, foundPath, isFoundPath } from "@/lib/connections/found";
import { ConnectionError, asksFor, outsideName } from "@/lib/connections/requests";
import { connectionStore } from "@/lib/connections/store";
import { openViews } from "@/lib/connections/views";
import type { HarperToolContext } from "./registry";
import { HarperToolInputError, list, oneOf, owner, params, readRows, record, str, table, text, type Row } from "./shared";

export const isCategoryPath = (value: string | undefined) => /^\/?categories\//i.test(value?.trim() ?? "");
/** An open request, or one that reached them: it goes into a category as it is, with nothing to publish. */
export const isRequestPath = (value: unknown) => typeof value === "string" && /^\/?(open|asks)\/[^/]+$/.test(value.trim());

const on = (context: HarperToolContext) => Boolean(context.workspace?.scope.connections) && !context.workspace?.scope.within;

/** A boundary the connections code refused reads as a mistake in the input, which is what it is here. */
async function asInput<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ConnectionError) throw new HarperToolInputError(error.message);
    throw error;
  }
}

/** The category a tool call names, by its path or its title. */
export async function categoryOf(context: HarperToolContext, written: string): Promise<Category> {
  if (!on(context)) throw new HarperToolInputError("This person's opportunities page has no categories.");
  const { admin, userId } = owner(context);
  return asInput(async () => categoryAt(await connectionStore(admin), userId, written));
}

/** The search a category's searches run in. `start` makes its first one. */
export async function categorySearch(context: HarperToolContext, written: string, start: (title: string) => Promise<string>): Promise<{ matchingId: string; started: string }> {
  const category = await categoryOf(context, written);
  if (category.matchingId) return { matchingId: category.matchingId, started: "" };
  const { admin, userId } = owner(context);
  const matchingId = await setCategorySearch(await connectionStore(admin), { personId: userId, name: category.name, matchingId: await start(category.title) });
  return { matchingId, started: `This was the first search for categories/${category.name}.md, so it became that category's search: its option numbers carry over to later searches for it.` };
}

// --- kinds of work ------------------------------------------------------------------------------

export const WORK_KINDS = ["full_time", "part_time", "contract", "internship"] as const;

/** `work` as the retrieval plan's conditions. Without it a search finds full-time postings, as it always has. */
export function workConditions(kinds: readonly string[]): Record<string, boolean> {
  const unknown = kinds.filter(kind => !(WORK_KINDS as readonly string[]).includes(kind));
  if (unknown.length) throw new HarperToolInputError(`work takes ${WORK_KINDS.join(", ")}; not ${unknown.join(", ")}.`);
  if (!kinds.length) return {};
  return {
    ...(kinds.includes("contract") ? { includeContract: true } : {}),
    ...(kinds.includes("part_time") ? { includeParttime: true } : {}),
    ...(kinds.includes("internship") ? { includeIntern: true } : {}),
    ...(kinds.includes("full_time") ? {} : { includeFulltime: false }),
  };
}

// --- putting things in ------------------------------------------------------------------------------

/** Puts one thing in a category; the receipt says where it is now. */
export async function place(context: HarperToolContext, category: Category, ref: string, why?: string): Promise<string> {
  const { admin, userId } = owner(context);
  const added = await placeInCategory(await connectionStore(admin), { personId: userId, name: category.name, items: [{ ref, why }] });
  return added ? `In categories/${category.name}.md.` : `Already in categories/${category.name}.md.`;
}

/** An item whose target is a request: it takes only a category, and why it is there. */
export async function placeRequest(context: HarperToolContext, item: Row): Promise<string> {
  const target = String(item.target).trim().replace(/^\/+/, "");
  const written = text(item.category);
  const file = target.endsWith(".md") ? target : `${target}.md`;
  // One chosen for them is at the top of their page from the moment it reached them; an open one is there once it is put there.
  if (!written && !file.startsWith("open/")) throw new HarperToolInputError(`${target} is a request chosen for them, which their page already shows: with category it also goes into one of its categories.`);
  const unused = ["rank", "visible", "stage", "decision"].filter(key => item[key] !== undefined && item[key] !== null);
  if (unused.length) throw new HarperToolInputError(`${target} is a request: ${unused.join(", ")} ${unused.length > 1 ? "do" : "does"} not apply to it. Their answer to it goes through answer_ask.`);
  const category = written ? await categoryOf(context, written) : null;
  const { admin, userId } = owner(context);
  const store = await connectionStore(admin);
  const known = file.startsWith("open/")
    ? (await openViews(admin, store, userId)).map(open => `open/${open.name}.md`)
    : (await asksFor(store, userId)).filter(({ request, pair }) => !request.closedAt && !pair.answer).map(({ request }) => `asks/${outsideName(request)}.md`);
  if (!known.includes(file)) throw new HarperToolInputError(`${target} is not a request waiting for this person.`);
  if (category) return place(context, category, file, text(item.explanation));
  const why = text(item.explanation);
  if (!why) throw new HarperToolInputError(`${target} goes on their page with explanation: one line on why it is for them, which they read under it.`);
  return (await placeOnPage(store, { personId: userId, items: [{ ref: file, why }] })) ? "On the list of everything on their opportunities page." : "Already on the list of everything on their opportunities page.";
}

export { isFoundPath };

/**
 * An item whose target is found work (found/<name>.md): it goes on their page as it is, with the line they read under
 * it. No recommendation is written for it; the page reads the post where the collector keeps it.
 */
export async function placeFound(context: HarperToolContext, item: Row): Promise<string> {
  const target = String(item.target).trim().replace(/^\/+/, "");
  if (!on(context)) throw new HarperToolInputError("This person's opportunities page does not show found work.");
  const unused = ["rank", "visible", "stage", "decision"].filter(key => item[key] !== undefined && item[key] !== null);
  if (unused.length) throw new HarperToolInputError(`${target} is found work: ${unused.join(", ")} ${unused.length > 1 ? "do" : "does"} not apply to it. It takes explanation and, when it belongs in one, category.`);
  const name = foundNameOf(target);
  const { admin, userId } = owner(context);
  const found = name ? await foundByName(admin, name) : null;
  if (!found) throw new HarperToolInputError(`${target} is not found work that is open now; found/ lists what is.`);
  const why = text(item.explanation);
  if (!why) throw new HarperToolInputError(`${target} goes on their page with explanation: one line on why it is for them, which they read under it.`);
  const written = text(item.category);
  if (written) return place(context, await categoryOf(context, written), foundPath(found.name), why);
  return (await placeOnPage(await connectionStore(admin), { personId: userId, items: [{ ref: foundPath(found.name), why }] }))
    ? "On the list of everything on their opportunities page." : "Already on the list of everything on their opportunities page.";
}

/** Where a recommendation points, as a category keeps it. Only what is already among their opportunities has one. */
export async function publishedRef(context: HarperToolContext, target: { recommendationId?: string; roleId?: string; companyWorkspaceId?: string }): Promise<string> {
  let query = table(context, "talent_opportunity_recommendation").select("role_id,company_workspace_id").eq("talent_id", owner(context).userId);
  query = target.recommendationId ? query.eq("id", target.recommendationId)
    : target.roleId ? query.eq("role_id", target.roleId) : query.eq("company_workspace_id", target.companyWorkspaceId).is("role_id", null);
  const [row] = await readRows(query.limit(1));
  if (!row) throw new HarperToolInputError("It is not among their opportunities yet; publish it with an explanation in the same item.");
  return row.role_id ? `role:${row.role_id}` : `company:${row.company_workspace_id}`;
}

// --- what a person with connections sees of the two tools ------------------------------------------

type View = { description: string; parameters: Record<string, unknown> };

export function searchView(view: View): View {
  const properties = record(view.parameters.properties);
  return {
    description: `${view.description}\n${N.search_opportunities}`,
    parameters: { ...view.parameters, properties: {
      ...properties,
      goal: str("A goals/, searches/ or categories/ path, or an ID."),
      work: { ...list(), items: oneOf(WORK_KINDS) },
    } },
  };
}

export function publishView(view: View): View {
  const items = record(record(view.parameters.properties).items);
  const item = record(items.items);
  return {
    description: `${view.description}\n${N.upsert_opportunities}`,
    parameters: params({ items: { ...items, items: { ...item, properties: { ...record(item.properties), category: str() } } } }, ["items"]),
  };
}
