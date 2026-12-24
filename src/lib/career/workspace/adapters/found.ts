/**
 * found/: paid work from job boards that is not a full-time job, as files one person's Harper reads
 * (src/lib/connections/found.ts). Listing shows the ones closest to this person that are not on their page yet;
 * search finds by words among everything open to them; a file states only what its post states. Read-only: a post
 * gets onto the person's page through upsert_opportunities with its file as target.
 */
import { categoriesOf, categoryPage } from "@/lib/connections/categories";
import { FOUND_NOTE, FOUND_NUMBERS, FOUND_WHAT, addressFor, foundByName, foundByNames, foundFor, foundIndexLine, foundPath, foundState, isFoundPath, noteHanded, noteUnable, noteWeighed, renderFound, renderFoundList, wantedLines, weighedBefore, type FoundLeft, type FoundWork, noteShortSearch } from "@/lib/connections/found";
import { connectionStore } from "@/lib/connections/store";
import type { ConnectionStore } from "@/lib/connections/types";
import { runDetached } from "@/lib/server/runDetached";
import { notFound } from "../errors";
import { contentRevision, formatDay } from "../paths";
import { fileTokens, locateMatches, pageEntries } from "../readContract";
import type { WorkspaceAdapter, WorkspaceFile, WorkspaceHit, WorkspaceListing, WorkspaceScope } from "../types";

const hidden = (scope: WorkspaceScope) => !scope.connections || Boolean(scope.within);
const day = (scope: WorkspaceScope) => (value: string) => formatDay(value, scope.timeZone);

/** What is on their page already, in a category or in the list of everything, and what they answered: not offered again. */
export async function foundSeen(store: ConnectionStore, personId: string): Promise<string[]> {
  const [categories, page, state] = await Promise.all([categoriesOf(store, personId), categoryPage(store, personId), foundState(store, personId)]);
  return [...new Set([
    ...[...(page.items ?? []), ...categories.flatMap(category => category.items)].map(item => item.ref).filter(isFoundPath),
    ...Object.keys(state.answers).map(foundPath),
  ])];
}

/** The latest of those that are still open. `closest` leaves them out as nothing new; a search by words is also how a turn finds the one they are talking about. */
async function already(scope: WorkspaceScope): Promise<FoundWork[]> {
  return foundByNames(scope.admin, (await foundSeen(await connectionStore(scope.admin), scope.userId)).slice(-ALREADY_SEARCHED));
}
const ALREADY_SEARCHED = 30;

/** Posts left out because this person cannot take them are written down with why (found.ts noteUnable); what is read does not wait for it. */
const keepLeftOut = (store: ConnectionStore, personId: string, left: readonly FoundLeft[] | undefined) => {
  if (left?.length) runDetached("found work left out", () => noteUnable(store, { personId, left }));
};

async function closest(scope: WorkspaceScope, args: { limit: number; about?: string; words?: string[] }) {
  const store = await connectionStore(scope.admin);
  const result = await foundFor(scope.admin, store, { personId: scope.userId, exclude: await foundSeen(store, scope.userId), ...args });
  // A search that found too little is counted, so the collector looks for those words first (found.ts, SHORT_SEARCH).
  if (args.words?.length) await noteShortSearch(store, { personId: scope.userId, words: args.words, country: result.country, got: result.items.length });
  keepLeftOut(store, scope.userId, result.left);
  return result;
}

/**
 * The file of a post as this person's Harper reads it: what the post states and, once they said they want it, the
 * address and how it is written to. Read from their answer, so it stands there in every later turn.
 */
async function fileOf(scope: WorkspaceScope, item: FoundWork): Promise<string> {
  const answer = item.address ? (await foundState(await connectionStore(scope.admin), scope.userId)).answers[item.name] : undefined;
  const found = answer?.answer === "interested" ? await addressFor(scope.admin, item) : null;
  return renderFound(item, day(scope), found ? wantedLines(answer!.at, found, day(scope)) : []);
}

const listing = (scope: WorkspaceScope, item: FoundWork): WorkspaceListing => ({
  path: foundPath(item.name),
  kind: "file",
  tokens: fileTokens(renderFound(item, day(scope))),
  updatedAt: item.postedAt,
  description: foundIndexLine(item).replace(/^- found\/\S+ · /, "").slice(0, 200),
});

export const foundAdapter: WorkspaceAdapter = {
  prefix: "found/",
  description: `Paid work found on ${FOUND_WHAT} (contract, freelance, part-time, advising), and a few posts that look for a co-founder, a teammate or a coffee chat, the closest to this person first and without what is already on their page. Read-only; search finds by words among all of it.`,
  hidden,
  async list(scope, folder, cursor) {
    if (hidden(scope)) throw notFound(folder);
    return pageEntries((await closest(scope, { limit: FOUND_NUMBERS.listed })).items.map(item => listing(scope, item)), cursor);
  },
  async read(scope, path): Promise<WorkspaceFile> {
    if (hidden(scope)) throw notFound(path);
    const item = await foundByName(scope.admin, path);
    if (!item) throw notFound(path);
    const text = await fileOf(scope, item);
    return { path: foundPath(item.name), text, revision: contentRevision(text), updatedAt: item.postedAt, writable: "none" };
  },
  async search(scope, query): Promise<WorkspaceHit[]> {
    if (hidden(scope)) return [];
    const words = query.query.split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const [{ items }, before] = await Promise.all([closest(scope, { limit: Math.min(query.limit ?? 10, 30), words }), already(scope)]);
    return [...before, ...items].flatMap(item => locateMatches(renderFound(item, day(scope)), query.query, { maxRanges: 1 })
      .map(range => ({ path: foundPath(item.name), ...range, date: item.postedAt, dated: true })));
  },
};

/** The one line every input carries: that the folder exists and how it is ordered. Nothing is read for it. */
export const FOUND_INDEX_LINE = `found/ · paid work from ${FOUND_WHAT}, the closest to them first (list it, or search it by words)`;

/**
 * What a fill of their page starts from, beside scored postings and open requests: the found work closest to them and
 * to the category being filled. "" when there is none or it could not be read; the folder can still be listed.
 */
export async function foundToWeigh(scope: Pick<WorkspaceScope, "admin" | "userId">, args: { about?: string; limit: number }): Promise<string> {
  const store = await connectionStore(scope.admin);
  const { items, method, left } = await foundFor(scope.admin, store, { personId: scope.userId, exclude: await foundSeen(store, scope.userId), about: args.about, limit: args.limit });
  keepLeftOut(store, scope.userId, left);
  if (!items.length) return "";
  await noteHanded(store, { personId: scope.userId, items }).catch(() => undefined);
  return [
    // Dates as the scored candidates beside it give theirs (reengagementOpportunities.ts).
    `## Paid work found on ${FOUND_WHAT} (dates: Asia/Seoul)`,
    `${FOUND_NOTE}${method === "meaning" ? " Closest to them first." : " Their order here says nothing: meaning could not be compared this time."}`,
    renderFoundList(items, value => formatDay(value, "Asia/Seoul")),
    "More are in found/.",
  ].join("\n\n");
}

/**
 * What a default run starts from beside its scored postings: the found work closest to them that no default run of
 * theirs has started from yet. When there is less of that than the run takes, the closest of what an earlier run
 * weighed and left off their page fills the rest, said as such. "" when there is none or it could not be read.
 *
 * Without this a person whose closest few did not suit them would be shown the same few every week. It changes what
 * Harper is shown, not what Harper decides: nothing is put on the page here.
 */
export async function foundForDefaultRun(scope: Pick<WorkspaceScope, "admin" | "userId">, args: { runId: string; limit: number; now?: Date }): Promise<string> {
  const store = await connectionStore(scope.admin);
  const [seen, state] = await Promise.all([foundSeen(store, scope.userId), foundState(store, scope.userId)]);
  const before = weighedBefore(state, args.runId).map(foundPath);
  const fresh = await foundFor(scope.admin, store, { personId: scope.userId, exclude: [...seen, ...before], limit: args.limit });
  const earlier = fresh.items.length < args.limit && before.length
    ? (await foundFor(scope.admin, store, { personId: scope.userId, exclude: [...seen, ...fresh.items.map(item => foundPath(item.name))], limit: args.limit - fresh.items.length }))
      .items.filter(item => before.includes(foundPath(item.name)))
    : [];
  // A background run: written before it goes on, so the two writes to their file do not cross.
  if (fresh.left?.length) await noteUnable(store, { personId: scope.userId, left: fresh.left, at: args.now }).catch(() => false);
  if (!fresh.items.length && !earlier.length) return "";
  await noteWeighed(store, { personId: scope.userId, names: [...fresh.items, ...earlier].map(item => item.name), runId: args.runId, at: args.now });
  await noteHanded(store, { personId: scope.userId, items: fresh.items, at: args.now }).catch(() => undefined);
  const day = (value: string) => formatDay(value, "Asia/Seoul");
  return [
    `## Paid work found on ${FOUND_WHAT} (dates: Asia/Seoul)`,
    `${FOUND_NOTE}${fresh.method === "meaning" ? " Closest to them first." : " Their order here says nothing: meaning could not be compared this time."}`,
    fresh.items.length ? renderFoundList(fresh.items, day) : "",
    earlier.length ? `An earlier default run started from ${earlier.length === 1 ? "this one" : "these"} and did not put ${earlier.length === 1 ? "it" : "them"} on their page; nothing newer is as close:\n\n${renderFoundList(earlier, day)}` : "",
    "More are in found/.",
  ].filter(Boolean).join("\n\n");
}
