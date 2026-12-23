/**
 * categories/: what this person's 기회 page is divided into (src/lib/connections/categories.ts), one file each. The
 * first line is the name the page shows; the rest says what should come into it. The person edits the same files on
 * the page. Writing a new file makes a category, and writing one empty takes it off the page.
 */
import {
  CATEGORY_NUMBERS, categoriesOf, categoryFile, categoryPage, categoryNamed, categoryStandings, isFilling, readCategoryText, recordCategory, removeCategory,
  type Category,
} from "@/lib/connections/categories";
import { slugOf } from "@/lib/connections/requests";
import { connectionStore } from "@/lib/connections/store";
import { CORE_BUDGET } from "../budget";
import { WorkspaceError, notFound } from "../errors";
import { formatDay } from "../paths";
import { fileTokens, pageEntries, plural } from "../readContract";
import type { WorkspaceAdapter, WorkspaceListing, WorkspaceScope } from "../types";
import { hits, saveEdits, saveWhole, shown } from "./connections";

const PREFIX = "categories/";
/** Instructions are a few sentences; a goal's file is the largest thing they are ever like. */
const BUDGET = CORE_BUDGET.goal;
const SHOWN_IN_LINE = 200;

const store = (scope: WorkspaceScope) => connectionStore(scope.admin);
const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > SHOWN_IN_LINE ? `${line.slice(0, SHOWN_IN_LINE).trimEnd()}…` : line;
};

function nameOf(path: string) {
  const name = /^categories\/([^/]+)\.md$/i.exec(path.normalize("NFC"))?.[1];
  if (!name) throw new WorkspaceError(`${path} is not a category; a category is one file, categories/<name>.md.`);
  return name;
}

function facts(scope: WorkspaceScope, category: Category, unanswered: number) {
  const day = (at: string) => formatDay(at, scope.timeZone);
  return [
    `made ${day(category.madeAt)}${category.madeBy === "person" ? " by them on the page" : " by you"}`,
    category.items.length ? `${plural(category.items.length, "thing")} in it${unanswered ? `, ${unanswered} not answered` : ""}` : "nothing in it yet",
    isFilling(category) ? "being filled by a run now" : category.filledAt ? `last filled ${day(category.filledAt)}` : "never filled",
  ].join(" · ");
}

async function listed(scope: WorkspaceScope) {
  const files = await store(scope);
  const categories = await categoriesOf(files, scope.userId);
  // How many wait is a count for Harper's judgment; without it the list is still right.
  const { unanswered } = await categoryStandings(scope.admin, files, scope.userId, categories).catch(() => ({ unanswered: new Map<string, number>() }));
  return { files, categories, unanswered };
}

/** One line per category for every input of a person with connections. */
export async function categoriesIndex(scope: WorkspaceScope): Promise<string> {
  const { files, categories, unanswered } = await listed(scope);
  const removed = (await categoryPage(files, scope.userId)).removed;
  const gone = removed.length ? ` Taken off the page: ${removed.map(item => `"${item.title}" (${formatDay(item.at, scope.timeZone)}, by ${item.by === "person" ? "them" : "you"})`).join(", ")}.` : "";
  if (!categories.length) return `categories/ · their opportunities page is one list, not divided.${gone}`;
  return [
    `categories/ · their opportunities page is divided into ${plural(categories.length, "category", "categories")}, beside the list of everything:${gone}`,
    ...categories.map(category => `- categories/${category.name}.md · "${category.title}" · ${facts(scope, category, unanswered.get(category.name) ?? 0)}${category.text ? ` · ${oneLine(category.text)}` : ""}`),
  ].join("\n");
}

function requireOn(scope: WorkspaceScope, path: string) {
  if (!scope.connections) throw notFound(path);
}

/** A category Harper makes with the person there is filled by a run of its own, so the conversation goes on meanwhile. */
async function fillNew(scope: WorkspaceScope, name: string): Promise<string> {
  if (scope.runKind === "background") return " Nothing is in it yet.";
  try {
    const { startCategoryFill } = await import("@/lib/career/harper/categoryRuns");
    const started = await startCategoryFill(scope.admin, { personId: scope.userId, name, why: "made_in_conversation" });
    if (started) return ` A run of yours starts filling it once this reply is out: up to ${CATEGORY_NUMBERS.addedPerFill} things, shown on their opportunities page without a message to them.`;
  } catch (error) {
    console.warn("[categories] fill not started", error instanceof Error ? error.message : String(error));
  }
  return " Nothing is in it yet; the default run fills it when its turn comes.";
}

export const categoriesAdapter: WorkspaceAdapter = {
  prefix: PREFIX,
  description: "What this person's opportunities page is divided into, one file each: the first line is its name there, the rest says what should come into it. They edit the same files on the page. Writing a new file makes a category; writing one empty takes it off the page.",
  hidden: scope => !scope.connections,
  async list(scope, folder, cursor) {
    requireOn(scope, folder);
    const { categories, unanswered } = await listed(scope);
    return pageEntries(categories.map((category): WorkspaceListing => ({
      path: `${PREFIX}${category.name}.md`, kind: "file", tokens: fileTokens(category.text), updatedAt: category.updatedAt,
      description: `"${category.title}" · ${facts(scope, category, unanswered.get(category.name) ?? 0)}`,
    })), cursor);
  },
  async read(scope, path) {
    requireOn(scope, path);
    const { files, categories, unanswered } = await listed(scope);
    const category = categoryNamed(categories, nameOf(path));
    if (!category) return shown(path, null);
    const file = shown(path, await files.readFile(categoryFile(scope.userId, category.name)));
    return { ...file, header: `${facts(scope, category, unanswered.get(category.name) ?? 0)}${category.items.length ? `\nIn it: ${category.items.map(item => item.ref).join(", ")}` : ""}` };
  },
  async write(scope, path, content, revision, options) {
    requireOn(scope, path);
    const name = nameOf(path);
    if (slugOf(name) !== name) throw new WorkspaceError(`${path} is not a category's file name; use letters, digits and hyphens, for example ${PREFIX}${slugOf(name) || "weekend-work"}.md. The name the page shows is the file's first line.`);
    const files = await store(scope);
    const exists = await files.readFile(categoryFile(scope.userId, name));
    if (!content.trim()) {
      if (!exists) throw new WorkspaceError(`${path} does not exist; nothing was taken off the page.`);
      await removeCategory(files, { personId: scope.userId, name, by: "harper" });
      return { path, revision: null, summary: `${path} is off their page. What was in it stays in the list of everything, and nothing fills it any more.` };
    }
    if (!readCategoryText(content).title) throw new WorkspaceError(`${path} needs a first line: the name the page shows.`);
    const receipt = await saveWhole(files, categoryFile(scope.userId, name), path, content, revision, options, scope.userId, BUDGET);
    await recordCategory(files, { personId: scope.userId, name, by: "harper" });
    return { path: receipt.path, revision: receipt.revision, summary: receipt.created
      ? `${receipt.summary} It is a new category on their opportunities page, and they can change its text there.${await fillNew(scope, name)}`
      : `${receipt.summary} Used from the next time it is filled; what is already in it stays.` };
  },
  async edit(scope, path, edits) {
    requireOn(scope, path);
    const receipt = await saveEdits(await store(scope), categoryFile(scope.userId, nameOf(path)), path, edits, scope.userId, BUDGET);
    return { ...receipt, summary: `${receipt.summary} Used from the next time it is filled; what is already in it stays.` };
  },
  async search(scope, query) {
    if (!scope.connections) return [];
    const files = await store(scope);
    return (await categoriesOf(files, scope.userId)).flatMap(category =>
      hits(`${PREFIX}${category.name}.md`, { body: `# ${category.title}\n${category.text}`, updatedAt: category.updatedAt }, query.query));
  },
};
