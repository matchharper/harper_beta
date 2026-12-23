/**
 * The categories a person's 기회 page is divided into (docs: "Linkedin v2.0" 3-design.md 15).
 *
 * A category is one Markdown file, `categories/<name>.md`: its first line is the name the page shows, the rest is
 * what should come into it, in the person's or Harper's own words. The person edits it on the page and Harper with
 * its file tools; there is no tool that makes or edits one.
 *
 * Beside the file the code keeps what neither of them writes: who made it and when, when it was last opened and
 * filled, the saved search it uses, and what is in it. What is in it only points at things kept elsewhere
 * (recommendations, requests), so removing a category takes nothing away from the person.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { foundStandings } from "./found";
import { ConnectionError, asksFor, outsideName, slugOf } from "./requests";
import { StoreConflict, type ConnectionStore } from "./types";
import { openViews } from "./views";

/** First values, set by Claude on 2026-12-22 and not yet confirmed (2-behaviour.md 54, 55). */
export const CATEGORY_NUMBERS = {
  /** A fill (더보기, a new category) adds up to this many. */
  addedPerFill: 5,
  /** Scored options not yet shown that a fill starts from. */
  fillCandidates: 12,
  /** Open requests a fill starts from, and the 전체 page shows. */
  openShown: 5,
  /** A default run fills at most this many places: categories, and what belongs to none. */
  placesPerRun: 3,
  /** A category with this many unanswered items is not filled by a default run. */
  unansweredFull: 5,
  /** Nor is one nobody opened or answered in for this many days. */
  restsAfterDays: 28,
  /** A fill that has not ended after this many minutes no longer blocks the next one. */
  fillLapsesMinutes: 15,
} as const;

/** What a category can hold: `role:<id>`, `company:<id>`, `open/<name>.md`, `asks/<name>.md`, `found/<name>.md` (found.ts). */
export type CategoryItem = {
  ref: string;
  at: string;
  /** Why Harper put a request here. A posting's or a company's reason is on its recommendation. */
  why?: string;
};

/** One fill at a time: the background run doing it. */
export type Filling = { runId: string; at: string };

/** A place a run can fill: a category, or everything that belongs to none. */
type FillRecord = {
  filledAt: string | null;
  /** The default run that last took this place, so a retry of the run takes the same ones. */
  filledBy: string | null;
  filling: Filling | null;
  /** How the last fill the person asked for ended (null: it could not be done). The page says so when it added nothing. */
  lastFill: { at: string; added: number | null } | null;
};

export type CategoryState = FillRecord & {
  madeBy: "person" | "harper";
  madeAt: string;
  openedAt: string | null;
  /** The saved search (talent_matchings) this category's searches run in, from its first search on. */
  matchingId: string | null;
  items: CategoryItem[];
};

export type Category = CategoryState & {
  /** The file's name without .md. It stays when the title changes. */
  name: string;
  title: string;
  /** The instructions: the file without its title line. */
  text: string;
  revision: number;
  updatedAt: string;
};

/** What is kept for the page as a whole. */
export type CategoryPage = FillRecord & {
  /** Categories that were removed, newest first: a fact for the next run, not a refusal. */
  removed: Array<{ title: string; text: string; at: string; by: "person" | "harper" }>;
  /**
   * Open requests Harper judged to be for this person, with why. The list of everything shows these and no others: a
   * request anyone may answer is still only on someone's page when it is for them, as one they were chosen for reaches
   * them only after their Harper read it (screens.ts reachedThem). Shown by closeness alone, the five closest were all
   * there were, and a designer's page opened with a customer-support shift (world `verify3`, 2026-12-23).
   */
  items?: CategoryItem[];
};

const REMOVED_KEPT = 5;

export const categoryFolder = (personId: string) => `people/${personId}/categories/`;
export const categoryFile = (personId: string, name: string) => `${categoryFolder(personId)}${name}.md`;
const categoryStateFile = (personId: string, name: string) => `${categoryFolder(personId)}${name}.json`;
const pageFile = (personId: string) => `people/${personId}/opportunities-page.json`;

const NOT_FILLED: FillRecord = { filledAt: null, filledBy: null, filling: null, lastFill: null };

/** The name the page shows and the instructions under it. A file without a heading is named by its first line. */
export function readCategoryText(body: string): { title: string; text: string } {
  const lines = body.split("\n");
  const first = lines.findIndex(line => line.trim());
  if (first < 0) return { title: "", text: "" };
  return { title: lines[first].replace(/^#+\s*/, "").trim(), text: lines.slice(first + 1).join("\n").trim() };
}

export const categoryBody = (title: string, text: string) => `# ${title.trim().replace(/\s+/g, " ")}\n${text.trim()}\n`;

function parse<T>(body: string | undefined): Partial<T> {
  try { return body ? JSON.parse(body) as Partial<T> : {}; } catch { return {}; }
}

const newState = (at: string, by: CategoryState["madeBy"]): CategoryState =>
  ({ ...NOT_FILLED, madeBy: by, madeAt: at, openedAt: null, matchingId: null, items: [] });

/** Changes a kept record and saves it, again on what another writer saved meanwhile. */
async function change<T extends object>(store: ConnectionStore, path: string, empty: () => T, edit: (value: T) => T | null): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const file = await store.readFile(path);
    const next = edit({ ...empty(), ...parse<T>(file?.body) });
    if (!next) return null;
    try {
      await store.writeFile(path, JSON.stringify(next, null, 1), file?.revision ?? null, null);
      return next;
    } catch (error) {
      if (!(error instanceof StoreConflict) || attempt >= 4) throw error;
    }
  }
}

/** This person's categories in the order they were made. */
export async function categoriesOf(store: ConnectionStore, personId: string): Promise<Category[]> {
  const folder = categoryFolder(personId);
  const files = await store.listFiles(folder);
  const states = new Map(files.filter(file => file.path.endsWith(".json")).map(file => [file.path.slice(folder.length, -5), file]));
  return files.filter(file => file.path.endsWith(".md")).map((file): Category => {
    const name = file.path.slice(folder.length, -3);
    const { title, text } = readCategoryText(file.body);
    return {
      ...newState(file.updatedAt, "harper"), ...parse<CategoryState>(states.get(name)?.body),
      name, title: title || name, text, revision: file.revision, updatedAt: file.updatedAt,
    };
  }).sort((a, b) => a.madeAt.localeCompare(b.madeAt) || a.name.localeCompare(b.name));
}

export async function categoryPage(store: ConnectionStore, personId: string): Promise<CategoryPage> {
  return { ...NOT_FILLED, removed: [], ...parse<CategoryPage>((await store.readFile(pageFile(personId)))?.body) };
}

/** The category a path, a file name or a title names. */
export function categoryNamed(categories: readonly Category[], written: string): Category | null {
  const wanted = written.normalize("NFC").trim().replace(/^\/+/, "").replace(/^categories\//i, "").replace(/\.md$/i, "").replace(/\/+$/, "");
  const lower = wanted.toLowerCase();
  return categories.find(category => category.name === wanted)
    ?? categories.find(category => category.name.toLowerCase() === lower || category.title.toLowerCase() === lower) ?? null;
}

export async function categoryAt(store: ConnectionStore, personId: string, written: string): Promise<Category> {
  const categories = await categoriesOf(store, personId);
  const found = categoryNamed(categories, written);
  if (found) return found;
  throw new ConnectionError(`${written.trim() || "(empty)"} is not a category of their opportunities page. ${categories.length
    ? `They have ${categories.map(category => `categories/${category.name}.md`).join(", ")}.` : "They have none."} Writing categories/<name>.md makes one.`);
}

/** Records who made a category whose file was just written. A file written again keeps what is recorded. */
export async function recordCategory(store: ConnectionStore, args: { personId: string; name: string; by: CategoryState["madeBy"] }) {
  const path = categoryStateFile(args.personId, args.name);
  if (!(await store.readFile(path))) await change(store, path, () => newState(new Date().toISOString(), args.by), value => value);
}

/** The person made one on the page. The file's name comes from the title and never changes after. */
export async function makeCategory(store: ConnectionStore, args: { personId: string; title: string; text: string }): Promise<Category> {
  const title = args.title.trim().replace(/\s+/g, " ");
  if (!title) throw new ConnectionError("A category needs a name.");
  const base = slugOf(title, 40) || "category";
  for (let number = 1; ; number++) {
    const name = number === 1 ? base : `${base}-${number}`;
    try {
      await store.writeFile(categoryFile(args.personId, name), categoryBody(title, args.text), null, args.personId);
    } catch (error) {
      if (error instanceof StoreConflict && number < 50) continue;
      throw error;
    }
    await recordCategory(store, { personId: args.personId, name, by: "person" });
    return categoryAt(store, args.personId, name);
  }
}

/** The person changed its name or instructions on the page. Used from the next fill on; what is in it stays. */
export async function editCategory(store: ConnectionStore, args: { personId: string; name: string; title: string; text: string; revision: number }) {
  if (!args.title.trim()) throw new ConnectionError("A category needs a name.");
  const category = await categoryAt(store, args.personId, args.name);
  try {
    await store.writeFile(categoryFile(args.personId, category.name), categoryBody(args.title, args.text), args.revision, args.personId);
  } catch (error) {
    if (error instanceof StoreConflict) throw new ConnectionError("Harper changed this category meanwhile; open it again.");
    throw error;
  }
}

/** Takes a category off the page. What was in it stays on the page as before; the next run learns that it was removed. */
export async function removeCategory(store: ConnectionStore, args: { personId: string; name: string; by: "person" | "harper" }) {
  const category = await categoryAt(store, args.personId, args.name);
  await change(store, pageFile(args.personId), (): CategoryPage => ({ ...NOT_FILLED, removed: [] }), page => ({
    ...page, removed: [{ title: category.title, text: category.text, at: new Date().toISOString(), by: args.by }, ...page.removed].slice(0, REMOVED_KEPT),
  }));
  await store.deleteFile(categoryFile(args.personId, category.name));
  await store.deleteFile(categoryStateFile(args.personId, category.name));
}

/** Changes what the code keeps about a category; nothing when it was removed meanwhile. */
async function changeCategory(store: ConnectionStore, personId: string, name: string, edit: (state: CategoryState) => CategoryState | null) {
  const file = await store.readFile(categoryFile(personId, name));
  if (!file) return null;
  return change(store, categoryStateFile(personId, name), () => newState(file.updatedAt, "harper"), edit);
}

/** The saved search its first search made. A second search started at the same moment keeps the first one's. */
export async function setCategorySearch(store: ConnectionStore, args: { personId: string; name: string; matchingId: string }): Promise<string> {
  const saved = await changeCategory(store, args.personId, args.name, state => ({ ...state, matchingId: state.matchingId ?? args.matchingId }));
  return saved?.matchingId ?? args.matchingId;
}

/** Puts open requests on the page as a whole (전체), each with why it is for them. Returns how many are new there. */
export async function placeOnPage(store: ConnectionStore, args: { personId: string; items: ReadonlyArray<{ ref: string; why?: string }> }): Promise<number> {
  let added = 0;
  await change(store, pageFile(args.personId), (): CategoryPage => ({ ...NOT_FILLED, removed: [] }), page => {
    const items = [...(page.items ?? [])];
    added = 0;
    for (const { ref, why } of args.items) {
      const at = items.findIndex(item => item.ref === ref);
      if (at >= 0) { if (why) items[at] = { ...items[at], why }; continue; }
      items.push({ ref, at: new Date().toISOString(), ...(why ? { why } : {}) });
      added++;
    }
    return { ...page, items };
  });
  return added;
}

/** Puts things in a category. One already in it keeps its place and takes the new reason. Returns how many are new to it. */
export async function placeInCategory(store: ConnectionStore, args: { personId: string; name: string; items: ReadonlyArray<{ ref: string; why?: string }> }): Promise<number> {
  let added = 0;
  await changeCategory(store, args.personId, args.name, state => {
    const items = [...state.items];
    added = 0;
    for (const { ref, why } of args.items) {
      const at = items.findIndex(item => item.ref === ref);
      if (at >= 0) { if (why) items[at] = { ...items[at], why }; continue; }
      items.push({ ref, at: new Date().toISOString(), ...(why ? { why } : {}) });
      added++;
    }
    return { ...state, items };
  });
  return added;
}

/** The person looked at a category. */
export async function openCategory(store: ConnectionStore, args: { personId: string; name: string }) {
  await changeCategory(store, args.personId, args.name, state => ({ ...state, openedAt: new Date().toISOString() }));
}

// --- filling --------------------------------------------------------------------------

/** Whether a fill is running: one whose run never came back stops counting after a while. */
export const isFilling = (record: Pick<FillRecord, "filling">, now = Date.now()) =>
  Boolean(record.filling && now - Date.parse(record.filling.at) < CATEGORY_NUMBERS.fillLapsesMinutes * 60_000);

const changeFill = (store: ConnectionStore, personId: string, name: string | null, edit: <T extends FillRecord>(record: T) => T | null) =>
  name === null
    ? change(store, pageFile(personId), (): CategoryPage => ({ ...NOT_FILLED, removed: [] }), edit)
    : changeCategory(store, personId, name, edit);

/** Takes the place for one fill. False while another one is filling it. `name` null: the page as a whole (전체). */
export async function beginFill(store: ConnectionStore, args: { personId: string; name: string | null; runId: string }): Promise<boolean> {
  return Boolean(await changeFill(store, args.personId, args.name, record =>
    isFilling(record) ? null : { ...record, filling: { runId: args.runId, at: new Date().toISOString() } }));
}

/** The fill ended. A run that is no longer the one filling changes nothing. */
export async function endFill(store: ConnectionStore, args: { personId: string; name: string | null; runId: string; added: number | null }) {
  await changeFill(store, args.personId, args.name, record => {
    if (record.filling?.runId !== args.runId) return null;
    const at = new Date().toISOString();
    // null: the run could not be done, so neither "filled" nor "nothing to add" is true.
    return { ...record, filling: null, lastFill: { at, added: args.added }, ...(args.added === null ? {} : { filledAt: at }) };
  });
}

/** How many of a category's items came in since a moment. */
export const itemsSince = (category: Pick<Category, "items">, at: string) => category.items.filter(item => item.at >= at).length;

/**
 * Which places the default run fills: `null` is what belongs to no category. The one filled longest ago comes first,
 * and one never filled before any of those. A category that is full of unanswered things, or that nobody has looked
 * at for weeks, waits. A run that starts over takes the places it took before.
 */
export function placesToFill(args: {
  categories: readonly Category[];
  page: Pick<CategoryPage, "filledAt" | "filledBy">;
  /** How many of each category's items the person has not answered, by name. */
  unanswered: ReadonlyMap<string, number>;
  /** When they last answered something in each category, by name. */
  answeredAt?: ReadonlyMap<string, string>;
  runId: string;
  now: Date;
}): Array<Category | null> {
  type Place = { category: Category | null; filledAt: string | null; filledBy: string | null };
  const places: Place[] = [
    ...args.categories.map((category): Place => ({ category, filledAt: category.filledAt, filledBy: category.filledBy })),
    { category: null, filledAt: args.page.filledAt, filledBy: args.page.filledBy },
  ];
  const taken = places.filter(place => place.filledBy === args.runId);
  if (taken.length) return taken.map(place => place.category);
  const rests = (category: Category) => {
    const looked = [category.madeAt, category.openedAt, args.answeredAt?.get(category.name)].filter((at): at is string => Boolean(at)).sort().at(-1)!;
    return args.now.getTime() - Date.parse(looked) > CATEGORY_NUMBERS.restsAfterDays * 86_400_000;
  };
  return places
    .filter(({ category }) => !category || ((args.unanswered.get(category.name) ?? 0) < CATEGORY_NUMBERS.unansweredFull && !rests(category)))
    .sort((a, b) => (a.filledAt ?? "").localeCompare(b.filledAt ?? ""))
    .slice(0, CATEGORY_NUMBERS.placesPerRun)
    .map(place => place.category);
}

/** The default run starts with these places. */
export async function takePlaces(store: ConnectionStore, args: { personId: string; names: ReadonlyArray<string | null>; runId: string }) {
  for (const name of args.names)
    await changeFill(store, args.personId, name, record => record.filledBy === args.runId ? null : { ...record, filledAt: new Date().toISOString(), filledBy: args.runId });
}

/** How a number of candidates is split among places: 15 in 2 is 8 and 7. */
export const shareOut = (total: number, places: number) =>
  Array.from({ length: places }, (_, index) => Math.floor(total / places) + (index < total % places ? 1 : 0));

/** Where the things in each category stand with the person: which wait for them, how many, and when they last answered one. */
export async function categoryStandings(admin: TalentAdminClient, store: ConnectionStore, personId: string, categories: readonly Category[]) {
  const unanswered = new Map<string, number>(), answeredAt = new Map<string, string>(), waitingItems = new Map<string, CategoryItem[]>();
  const refs = new Set(categories.flatMap(category => category.items.map(item => item.ref)));
  if (!refs.size) return { unanswered, answeredAt, waitingItems };
  const idsOf = (kind: "role" | "company") => [...refs].flatMap(ref => (ref.startsWith(`${kind}:`) ? [ref.slice(kind.length + 1)] : []));
  // What is waiting, and when what is not was answered. A thing that is in neither is gone from the page.
  const waiting = new Set<string>(), answered = new Map<string, string>();
  const readRows = async (column: "role_id" | "company_workspace_id", kind: "role" | "company") => {
    const ids = idsOf(kind);
    for (let from = 0; from < ids.length; from += 100) {
      const { data, error } = await (admin as any).from("talent_opportunity_recommendation")
        .select("role_id,company_workspace_id,feedback,feedback_at,saved_stage,updated_at").eq("talent_id", personId).in(column, ids.slice(from, from + 100));
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        // A role's recommendation names its company too; only a company's own recommendation answers for the company.
        if (kind === "company" && row.role_id) continue;
        const ref = `${kind}:${row[column]}`;
        if (row.feedback || row.saved_stage) answered.set(ref, String(row.feedback_at ?? row.updated_at ?? ""));
        else waiting.add(ref);
      }
    }
  };
  const requests = async () => {
    if (![...refs].some(ref => /^(asks|open)\//.test(ref))) return;
    const [asks, open] = await Promise.all([asksFor(store, personId), openViews(admin, store, personId)]);
    for (const item of open) waiting.add(`open/${item.name}.md`);
    for (const { request, pair } of asks) for (const folder of ["asks", "open"]) {
      const ref = `${folder}/${outsideName(request)}.md`;
      if (pair.answer) answered.set(ref, pair.lines.at(-1)?.at ?? pair.startedAt);
      else if (!request.closedAt) waiting.add(ref);
    }
  };
  // Found work waits while its post is open and they have not answered it on the page.
  const found = async () => {
    const standing = await foundStandings(admin, store, personId, [...refs]);
    for (const ref of standing.waiting.keys()) waiting.add(ref);
    for (const [ref, at] of standing.answered) answered.set(ref, at);
  };
  await Promise.all([readRows("role_id", "role"), readRows("company_workspace_id", "company"), requests(), found()]);
  for (const category of categories) {
    const left = category.items.filter(item => waiting.has(item.ref) && !answered.has(item.ref));
    waitingItems.set(category.name, left);
    unanswered.set(category.name, left.length);
    const last = category.items.flatMap(item => answered.get(item.ref) ?? []).filter(Boolean).sort().at(-1);
    if (last) answeredAt.set(category.name, last);
  }
  return { unanswered, answeredAt, waitingItems };
}

/** The person deleted their account. */
export async function deleteCategories(store: ConnectionStore, personId: string) {
  for (const file of await store.listFiles(categoryFolder(personId))) await store.deleteFile(file.path);
  await store.deleteFile(pageFile(personId));
}
