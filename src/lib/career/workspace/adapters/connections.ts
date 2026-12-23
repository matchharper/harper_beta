/**
 * The connections files (src/lib/connections/README.md), for a person who has connections on:
 *
 *   MATCHING.md                    what introductions this person welcomes
 *   requests/<name>/…              what this person asked Harper to find someone for
 *   asks/<name>.md                 other people's requests that reached this person (read-only)
 *   open/<name>.md                 requests open to anyone on Harper (read-only)
 *   rooms/<room>/…                 rooms this person shares with others: ROOM.md, files/, requests/
 *   categories/<name>.md           what their 기회 page is divided into (./categories.ts)
 *
 * A request comes to exist when its first file is written; there is no tool for it. What crosses to another
 * person (asking, answering, connecting) is not a file write: those are the tools in harper/tools/connections.ts.
 */
import { FOUND_FILE_IS } from "@/lib/connections/widerSearch";
import { QUESTIONS_FILE_IS, requestChanged, turnOf } from "@/lib/connections/hiringDesk";
import { loadRoom, roomBySlug, roomFile, roomMaterial, roomsOf, ROOM_FILE } from "@/lib/connections/rooms";
import {
  FOUND_FILE, LOOKING_FILE, QUESTIONS_FILE, REQUEST_FILE, SHARE_FILE, asksFor, findRequest, makeRequest, matchingPath, requestFile, requestFolder,
  requestsAt, slugOf, syncOpenCopy, type RequestBundle,
} from "@/lib/connections/requests";
import { categoriesOf, categoryPage } from "@/lib/connections/categories";
import { rankOpenForPerson, readPersonCards } from "@/lib/connections/people";
import { connectionStore } from "@/lib/connections/store";
import { StoreConflict, type ConnectionStore, type Home, type StoredFile } from "@/lib/connections/types";
import { askIndexLine, askViews, bareLine, openViews, renderAskFile, renderPeopleFile, requestIndexLine, requestViewById, requestViews, type RequestView } from "@/lib/connections/views";
import type { RoomState } from "@/lib/connections/state";
import { categoriesIndex } from "./categories";
import { formatCareerInlineUiReference } from "@/lib/career/inlineUi";
import { CORE_BUDGET, refuseOversizeWrite } from "../budget";
import { FOUND_INDEX_LINE } from "./found";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, contentRevision, formatDay, formatTime } from "../paths";
import { fileTokens, locateMatches, newestFirst, pageEntries, plural } from "../readContract";
import { applyTextEdits } from "../rows";
import type { WorkspaceAdapter, WorkspaceCallOptions, WorkspaceFile, WorkspaceHit, WorkspaceListing, WorkspaceQuery, WorkspaceScope, WriteReceipt } from "../types";

export const MATCHING_FILE = "MATCHING.md";
const PEOPLE_FILE = "people.md";
const MEMBERS_FILE = "members.md";
/** MATCHING.md and ROOM.md are in the starting input whole, so they stay short. */
const MATCHING_BUDGET = CORE_BUDGET.preferences;
const ROOM_BUDGET = CORE_BUDGET.goal;
const CORE_LINES = 10;
/** Open requests named in every input: enough for Harper to see at a glance whether one is worth reading for them. */
const OPEN_LINES = 5;

const hidden = (scope: WorkspaceScope) => !scope.connections;
const store = (scope: WorkspaceScope) => connectionStore(scope.admin);
const clock = (scope: WorkspaceScope) => (value: string) => formatTime(value, scope.timeZone);
const day = (scope: WorkspaceScope) => (value: string) => formatDay(value, scope.timeZone);
const minute = (scope: WorkspaceScope) => (value: string) => formatTime(value, scope.timeZone);

/** A file name inside a request or a room's files: letters and digits of any language, ending in .md. */
const FILE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*\.md$/u;

function requireOn(scope: WorkspaceScope, path: string) {
  if (!scope.connections) throw notFound(path);
}

// --- stored files as workspace files ------------------------------------------

export function shown(path: string, file: StoredFile | null, writable: WorkspaceFile["writable"] = "whole"): WorkspaceFile {
  return {
    path,
    text: file?.body ?? "",
    revision: file ? String(file.revision) : null,
    updatedAt: file?.updatedAt ?? null,
    writable,
    ...(file ? {} : { missing: true }),
  };
}

function generated(path: string, text: string, updatedAt: string | null): WorkspaceFile {
  return { path, text, revision: contentRevision(text), updatedAt, writable: "none" };
}

export async function saveWhole(
  files: ConnectionStore, stored: string, path: string, content: string, revision: string | null,
  options: WorkspaceCallOptions | undefined, by: string, budget?: number,
): Promise<WriteReceipt & { created: boolean }> {
  const current = await files.readFile(stored);
  const expected = revision ?? (current && options?.heldRevision === String(current.revision) ? options.heldRevision : null);
  if (current && expected === null)
    throw new WorkspaceError(`${path} exists at revision ${current.revision}. A whole write replaces it and needs ${path}@${current.revision} after reading it to the end; edit changes part of it.`);
  if (!current && revision !== null) throw new WorkspaceError(`${path} does not exist yet; write ${path} without a revision creates it.`);
  if (current && String(current.revision) !== expected)
    throw new WorkspaceError(`${path} is at revision ${current.revision}, not ${expected}; nothing was saved.`);
  if (budget) refuseOversizeWrite(path, budget, current?.body ?? "", content);
  try {
    const saved = await files.writeFile(stored, content, current ? current.revision : null, by);
    return { path, revision: String(saved.revision), summary: `${path} ${current ? "replaced" : "created"} · revision ${saved.revision}.`, created: !current };
  } catch (error) {
    if (error instanceof StoreConflict) throw new WorkspaceError(`${path} changed while this was saved; nothing was saved.`);
    throw error;
  }
}

export async function saveEdits(
  files: ConnectionStore, stored: string, path: string, edits: Array<{ old: string; new: string }>, by: string, budget?: number,
): Promise<WriteReceipt> {
  for (let attempt = 0; ; attempt++) {
    const current = await files.readFile(stored);
    if (!current) throw new WorkspaceError(`${path} does not exist yet; write creates it.`);
    const text = applyTextEdits(current.body, edits, path);
    if (budget) refuseOversizeWrite(path, budget, current.body, text);
    try {
      const saved = await files.writeFile(stored, text, current.revision, by);
      return { path, revision: String(saved.revision), summary: `${path} edited · revision ${saved.revision}.` };
    } catch (error) {
      // Another writer won the race; the edit is applied again to what it saved.
      if (attempt === 0 && error instanceof StoreConflict) continue;
      if (error instanceof StoreConflict) throw new WorkspaceError(`${path} changed while this edit was saved; nothing was saved.`);
      throw error;
    }
  }
}

export function hits(path: string, file: StoredFile | { body: string; updatedAt: string | null }, query: string): WorkspaceHit[] {
  return locateMatches(file.body, query).map(range => ({ path, ...range, date: file.updatedAt, dated: false }));
}

// --- MATCHING.md ----------------------------------------------------------------

export async function readMatchingFile(scope: WorkspaceScope): Promise<WorkspaceFile> {
  return shown(MATCHING_FILE, await (await store(scope)).readFile(matchingPath(scope.userId)));
}

/** After MATCHING.md changes, requests this person might now fit are looked at again by their owners' Harpers. */
async function matchingChanged(scope: WorkspaceScope) {
  try {
    const { personBecameAvailable } = await import("@/lib/career/harper/connectionWakes");
    await personBecameAvailable(scope.admin, scope.userId);
  } catch (error) {
    console.warn("[connections] could not signal a MATCHING.md change", error instanceof Error ? error.message : String(error));
  }
}

/**
 * The receipt of a write shows the file as others now read it. It is the one file of a person's that leaves them,
 * and it is written in the middle of their own private conversation (2026-12-22: "their employer must not learn they
 * are looking" was written here as a wish about introductions).
 */
async function seenByOthers<T extends WriteReceipt>(files: ConnectionStore, scope: WorkspaceScope, receipt: T): Promise<T> {
  const body = (await files.readFile(matchingPath(scope.userId)))?.body.trim();
  return body ? { ...receipt, summary: `${receipt.summary} From now on this is read on the side of anyone who asks for a person like them, before they have agreed to anything:\n\n${body}` } : receipt;
}

export const matchingFileAdapter: WorkspaceAdapter = {
  prefix: MATCHING_FILE,
  description: "Which requests from other people this person would welcome and what they could offer others, said and inferred, with dates. Other people's side reads it: their requests find this person by this file and their profile, and nothing else of theirs is shown outside. Their job search, their pay, what they think of their employer, and which requests were brought to them and how they answered are not written here.",
  hidden,
  async read(scope, path) {
    requireOn(scope, path);
    return readMatchingFile(scope);
  },
  async write(scope, path, content, revision, options) {
    requireOn(scope, path);
    const files = await store(scope);
    const receipt = await saveWhole(files, matchingPath(scope.userId), path, content, revision, options, scope.userId, MATCHING_BUDGET);
    await matchingChanged(scope);
    return seenByOthers(files, scope, receipt);
  },
  async edit(scope, path, edits) {
    requireOn(scope, path);
    const files = await store(scope);
    const receipt = await saveEdits(files, matchingPath(scope.userId), path, edits, scope.userId, MATCHING_BUDGET);
    await matchingChanged(scope);
    return seenByOthers(files, scope, receipt);
  },
  async search(scope, query) {
    if (!scope.connections) return [];
    const file = await (await store(scope)).readFile(matchingPath(scope.userId));
    return file ? hits(MATCHING_FILE, file, query.query) : [];
  },
};

// --- requests at a home (a person's own, or a room's) ---------------------------

type RequestPlace = { home: Home; base: string };

async function requestFilesListing(scope: WorkspaceScope, place: RequestPlace, bundle: RequestBundle): Promise<WorkspaceListing[]> {
  const folder = `${place.base}${bundle.request.slug}/`;
  const files = await (await store(scope)).listFiles(requestFolder(bundle.request.id));
  const order = (name: string) => (name === REQUEST_FILE ? 0 : name === SHARE_FILE ? 1 : 2);
  const entries = files
    .map(file => ({ name: file.path.slice(requestFolder(bundle.request.id).length), file }))
    .filter(({ name }) => name !== LOOKING_FILE || apart(scope))
    .sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name))
    .map(({ name, file }): WorkspaceListing => ({
      path: `${folder}${name}`,
      kind: "file",
      tokens: fileTokens(file.body),
      updatedAt: file.updatedAt,
      description: name === REQUEST_FILE ? "What they want and why, the conditions, what must not be told outside, and your thinking."
        : name === SHARE_FILE ? "Exactly what the people you ask are told (and anyone, while the request is open)."
          : name === FOUND_FILE ? FOUND_FILE_IS : name === QUESTIONS_FILE ? QUESTIONS_FILE_IS
            : name === LOOKING_FILE ? "Your own note from runs like this one: whom you considered and left out and why, where you looked, what you meant to do next." : "Your working note.",
    }));
  entries.push({
    path: `${folder}${PEOPLE_FILE}`,
    kind: "file",
    tokens: -1,
    updatedAt: bundle.request.movedAt,
    description: `Everyone this request reached and where each stands (${plural(bundle.pairs.length, "person", "people")}). Read-only.`,
  });
  return entries;
}

async function listRequests(scope: WorkspaceScope, place: RequestPlace, rest: string[], cursor?: string) {
  const files = await store(scope);
  if (!rest.length) {
    const views = await requestViews(scope.admin, files, place.home);
    return pageEntries(views.map((view): WorkspaceListing => ({
      path: `${place.base}${view.request.slug}/`,
      kind: "folder",
      tokens: 0,
      updatedAt: view.request.movedAt,
      description: requestIndexLine(view, "", day(scope), minute(scope)).replace(/^- {2}· /, ""),
    })), cursor);
  }
  const bundle = await findRequest(files, place.home, rest[0]);
  if (!bundle || rest.length > 1) throw notFound(`${place.base}${rest.join("/")}/`);
  return pageEntries(await requestFilesListing(scope, place, bundle), cursor);
}

const KNOWN_FILES = [REQUEST_FILE, SHARE_FILE, PEOPLE_FILE, FOUND_FILE, QUESTIONS_FILE, LOOKING_FILE];
/** A run without the asker: the only kind that reads and writes LOOKING.md. */
const apart = (scope: WorkspaceScope) => scope.runKind === "background";

function requestFileName(place: RequestPlace, rest: string[], path: string) {
  if (rest.length !== 2) throw new WorkspaceError(`${path} is not a file of a request; a request's files are ${place.base}<name>/${REQUEST_FILE}, ${SHARE_FILE} and your notes.`);
  // A file system may hand names over decomposed; stored paths are composed.
  const slug = rest[0].normalize("NFC");
  // SHARE.md, people.md and SEARCH.md mean one thing however their name is cased.
  const written = rest[1].normalize("NFC");
  const name = KNOWN_FILES.find(known => known.toLowerCase() === written.toLowerCase()) ?? written;
  if (slugOf(slug) !== slug) throw new WorkspaceError(`${place.base}${slug}/ is not a folder name; use lowercase letters, digits and hyphens, for example ${place.base}${slugOf(slug) || "weekend-frontend-help"}/.`);
  if (!FILE_NAME.test(name)) throw new WorkspaceError(`${name} is not a file name here; files end in .md.`);
  return { slug, name };
}

async function readRequestFile(scope: WorkspaceScope, place: RequestPlace, rest: string[], path: string): Promise<WorkspaceFile> {
  const { slug, name } = requestFileName(place, rest, path);
  if (name === LOOKING_FILE && !apart(scope)) throw notFound(path);
  const files = await store(scope);
  const bundle = await findRequest(files, place.home, slug);
  if (name === PEOPLE_FILE) {
    if (!bundle) throw notFound(path);
    const view = (await requestViewById(scope.admin, files, bundle.request.id))!;
    return generated(path, renderPeopleFile(view, path, clock(scope)), bundle.request.movedAt);
  }
  return shown(path, bundle ? await files.readFile(requestFile(bundle.request.id, name)) : null);
}

async function requestForWrite(scope: WorkspaceScope, place: RequestPlace, rest: string[], path: string, create: boolean) {
  const { slug, name } = requestFileName(place, rest, path);
  if (name === PEOPLE_FILE) throw readOnly(path, "it shows what the people tools recorded");
  if (name === FOUND_FILE) throw readOnly(path, `what the looking finds is written there as it comes; what the person who asked says about it goes in ${REQUEST_FILE}`);
  if (name === QUESTIONS_FILE) throw readOnly(path, `what is still needed from them is written there as it changes; what they answer goes in ${REQUEST_FILE}`);
  if (name === LOOKING_FILE && !apart(scope)) throw new WorkspaceError(`${path} is not a file of this conversation; what you think about the request goes in ${REQUEST_FILE}.`);
  const files = await store(scope);
  let bundle = await findRequest(files, place.home, slug);
  let made = false;
  if (!bundle) {
    if (!create) throw new WorkspaceError(`${path} does not exist yet; write creates it.`);
    const request = await makeRequest(files, { home: place.home, slug, actorId: scope.userId });
    bundle = { request, pairs: [] };
    made = true;
  }
  return { files, bundle, name, made };
}

async function afterRequestWrite(scope: WorkspaceScope, files: ConnectionStore, bundle: RequestBundle, name: string, options: WorkspaceCallOptions | undefined) {
  // While a request is open, anyone sees SHARE.md: the copy they see follows every change.
  if (name === SHARE_FILE) await syncOpenCopy(files, bundle.request);
  // What they said when this was written is kept with the request: the desk of a full-time hire judges people by it.
  if (name === REQUEST_FILE || name === SHARE_FILE)
    await requestChanged(scope.admin, files, bundle.request.id, { said: turnOf(options?.toolContext, bundle.request), later: options?.toolContext?.scheduleAfter });
}

/**
 * Said when SHARE.md is written: who reads it from here on, and the line that puts the file in a reply. Written out
 * again in the reply, a few words of it changed each time, so what the person approved was not what went out.
 */
function whoReadsIt(scope: WorkspaceScope, place: RequestPlace, bundle: RequestBundle, name: string): string {
  if (name !== SHARE_FILE) return "";
  const folder = `${place.base}${bundle.request.slug}/`;
  const waiting = bundle.pairs.filter(pair => pair.answer === "yes" && !pair.connectedAt && pair.decision !== "pass").length;
  // A full-time hire is written to from its desk, whose people are not in pairs until one says yes: from the day the
  // fee is agreed this text is already what people read.
  const read = bundle.pairs.length > 0 || bundle.request.reach === "open" || Boolean(bundle.request.hiring);
  const goes = !read
    ? " It is what the people you ask are told, as it stands when they are asked."
    : ` Anyone who opens it from here on reads it as it stands now, and so does everyone asked from now on.${waiting ? ` ${waiting === 1 ? "The person who said yes said it" : `The ${waiting} people who said yes said it`} to the text as it was, and hear${waiting === 1 ? "s" : ""} of the change only when you pass it to ${waiting === 1 ? "them" : "each of them"} with pass_note.` : ""}`;
  // Changed in a run without them: it is already what people read, and the person it speaks for has not seen it.
  const unseen = scope.runKind === "background" && read ? " The person who asked has not seen this change." : "";
  return `${goes}${unseen}${scope.inlineViews ? ` In your reply, this line on its own shows it to them: ${formatCareerInlineUiReference({ type: "share", request: folder })}` : ""}`;
}

async function writeRequestFile(scope: WorkspaceScope, place: RequestPlace, rest: string[], path: string, content: string, revision: string | null, options?: WorkspaceCallOptions): Promise<WriteReceipt> {
  // A first file with a revision would be refused below, after the request already came to exist.
  if (revision !== null && !(await findRequest(await store(scope), place.home, (rest[0] ?? "").normalize("NFC"))))
    throw new WorkspaceError(`${path} does not exist yet; write ${path} without a revision creates it.`);
  const { files, bundle, name, made } = await requestForWrite(scope, place, rest, path, true);
  const receipt = await saveWhole(files, requestFile(bundle.request.id, name), path, content, revision, options, scope.userId);
  await afterRequestWrite(scope, files, bundle, name, options);
  return {
    path: receipt.path,
    revision: receipt.revision,
    summary: `${made ? `${receipt.summary} ${place.base}${bundle.request.slug}/ is a new request; nobody outside knows of it yet.` : receipt.summary}${whoReadsIt(scope, place, bundle, name)}`,
  };
}

async function editRequestFile(scope: WorkspaceScope, place: RequestPlace, rest: string[], path: string, edits: Array<{ old: string; new: string }>, options?: WorkspaceCallOptions): Promise<WriteReceipt> {
  const { files, bundle, name } = await requestForWrite(scope, place, rest, path, false);
  const receipt = await saveEdits(files, requestFile(bundle.request.id, name), path, edits, scope.userId);
  await afterRequestWrite(scope, files, bundle, name, options);
  return { ...receipt, summary: `${receipt.summary}${whoReadsIt(scope, place, bundle, name)}` };
}

async function searchRequests(scope: WorkspaceScope, place: RequestPlace, query: WorkspaceQuery): Promise<WorkspaceHit[]> {
  const files = await store(scope);
  const views = await requestViews(scope.admin, files, place.home);
  const found: WorkspaceHit[] = [];
  for (const view of views) {
    const folder = `${place.base}${view.request.slug}/`;
    for (const file of await files.listFiles(requestFolder(view.request.id))) {
      const name = file.path.slice(requestFolder(view.request.id).length);
      if (name !== LOOKING_FILE || apart(scope)) found.push(...hits(`${folder}${name}`, file, query.query));
    }
    found.push(...hits(`${folder}${PEOPLE_FILE}`, { body: renderPeopleFile(view, `${folder}${PEOPLE_FILE}`, clock(scope)), updatedAt: view.request.movedAt }, query.query));
  }
  return found;
}

const ownPlace = (scope: WorkspaceScope): RequestPlace => ({ home: { kind: "person", id: scope.userId }, base: "requests/" });
const partsAfter = (path: string, prefix: string) => path.slice(prefix.length).split("/").filter(Boolean);

export const requestsAdapter: WorkspaceAdapter = {
  prefix: "requests/",
  description: "What this person asked you to find someone for, one folder each: REQUEST.md (what they want), SHARE.md (what others are told), people.md (who it reached and where each stands). Writing requests/<name>/REQUEST.md starts a request.",
  hidden,
  async list(scope, folder, cursor) {
    requireOn(scope, folder);
    return listRequests(scope, ownPlace(scope), partsAfter(asFolder(folder), "requests/"), cursor);
  },
  async read(scope, path) {
    requireOn(scope, path);
    return readRequestFile(scope, ownPlace(scope), partsAfter(path, "requests/"), path);
  },
  async write(scope, path, content, revision, options) {
    requireOn(scope, path);
    return writeRequestFile(scope, ownPlace(scope), partsAfter(path, "requests/"), path, content, revision, options);
  },
  async edit(scope, path, edits, options) {
    requireOn(scope, path);
    return editRequestFile(scope, ownPlace(scope), partsAfter(path, "requests/"), path, edits, options);
  },
  async search(scope, query) {
    return scope.connections ? searchRequests(scope, ownPlace(scope), query) : [];
  },
};

// --- asks/ ----------------------------------------------------------------------

export const asksAdapter: WorkspaceAdapter = {
  prefix: "asks/",
  description: "Other people's requests that reached this person: what you may tell them, why they came to mind, what was exchanged and where it stands. Read-only; answer_ask and pass_note act on them.",
  hidden,
  async list(scope, folder, cursor) {
    requireOn(scope, folder);
    const views = await askViews(scope.admin, await store(scope), scope.userId);
    return pageEntries(views.map((view): WorkspaceListing => ({
      path: `asks/${view.name}.md`,
      kind: "file",
      tokens: -1,
      updatedAt: view.pair.lines.at(-1)?.at ?? view.pair.startedAt,
      description: askIndexLine(view, day(scope)).replace(/^- asks\/\S+ · /, ""),
    })), cursor);
  },
  async read(scope, path) {
    requireOn(scope, path);
    const views = await askViews(scope.admin, await store(scope), scope.userId);
    const view = views.find(item => `asks/${item.name}.md` === path);
    if (!view) throw notFound(path);
    return generated(path, renderAskFile(view, clock(scope)), view.pair.lines.at(-1)?.at ?? view.pair.startedAt);
  },
  async search(scope, query) {
    if (!scope.connections) return [];
    const views = await askViews(scope.admin, await store(scope), scope.userId);
    return views.flatMap(view => hits(`asks/${view.name}.md`, { body: renderAskFile(view, clock(scope)), updatedAt: view.pair.startedAt }, query.query));
  },
};

// --- open/ ----------------------------------------------------------------------

/** Open requests this person may answer: not their own, not their rooms', and not ones that already reached them. */
async function openForPerson(scope: WorkspaceScope) {
  return openViews(scope.admin, await store(scope), scope.userId);
}

const openText = (request: { name: string; body: string }) => `# open/${request.name}.md\nOpen to anyone on Harper. answer_ask with this name raises this person's hand: the asking side then has their name and profile (not their contact), and a question or condition of theirs goes with it as the note. Until a hand is raised the asking side knows nothing of this person, and nothing can be passed to it.\n\n${request.body.trim()}\n`;

export const openAdapter: WorkspaceAdapter = {
  prefix: "open/",
  description: "Requests their owners opened to anyone on Harper, newest first: what each asks for, in the owner's words. Read-only; answer_ask raises this person's hand on one.",
  hidden,
  async list(scope, folder, cursor) {
    requireOn(scope, folder);
    return pageEntries((await openForPerson(scope)).map((request): WorkspaceListing => ({
      path: `open/${request.name}.md`,
      kind: "file",
      tokens: fileTokens(request.body),
      updatedAt: request.openedAt,
      description: request.body.split("\n").map(line => line.replace(/^#+\s*/, "").trim()).find(Boolean)?.slice(0, 140) ?? "",
    })), cursor);
  },
  async read(scope, path) {
    requireOn(scope, path);
    const request = (await openForPerson(scope)).find(item => `open/${item.name}.md` === path);
    if (!request) throw notFound(path);
    return generated(path, openText(request), request.openedAt);
  },
  async search(scope, query) {
    if (!scope.connections) return [];
    return (await openForPerson(scope)).flatMap(request => hits(`open/${request.name}.md`, { body: openText(request), updatedAt: request.openedAt }, query.query));
  },
};

// --- rooms/ ---------------------------------------------------------------------

async function membersText(scope: WorkspaceScope, room: RoomState, path: string) {
  const cards = await readPersonCards(scope.admin, await store(scope), [...room.members.keys()]);
  return `${[
    `# ${path}`,
    `Members of ${room.name}:`,
    ...cards.map(card => `- ${[card.name ?? "(no name)", card.email, card.headline, room.roles.get(card.personId), `joined ${formatDay(room.members.get(card.personId) ?? null, scope.timeZone)}`].filter(Boolean).join(" · ")}`),
    room.invited.length ? `Invited, not joined yet: ${room.invited.map(email => `${email} (${room.invites.get(email)?.role ?? "admin"})`).join(", ")}` : "",
  ].filter(Boolean).join("\n")}\n`;
}

async function roomOf(scope: WorkspaceScope, slug: string, path: string) {
  const room = await roomBySlug(await store(scope), scope.userId, slug);
  if (!room) throw notFound(path);
  return room;
}

const roomPlace = (room: RoomState): RequestPlace => ({ home: { kind: "room", id: room.id }, base: `rooms/${room.slug}/requests/` });

/** Where a path inside rooms/<room>/ points: the room's own file, a material, or a request's file. */
function roomTarget(rest: string[], path: string) {
  if (rest.length === 1 && rest[0] === ROOM_FILE) return { kind: "room" as const };
  if (rest.length === 1 && rest[0] === MEMBERS_FILE) return { kind: "members" as const };
  if (rest[0] === "files" && rest.length === 2) {
    if (!FILE_NAME.test(rest[1])) throw new WorkspaceError(`${rest[1]} is not a file name here; files end in .md.`);
    return { kind: "material" as const, name: rest[1] };
  }
  if (rest[0] === "requests") return { kind: "request" as const, rest: rest.slice(1) };
  throw new WorkspaceError(`${path} is not a place in a room; a room has ${ROOM_FILE}, ${MEMBERS_FILE}, files/<name>.md and requests/<name>/.`);
}

export const roomsAdapter: WorkspaceAdapter = {
  prefix: "rooms/",
  description: "Rooms this person shares with others (a team, a company): each has ROOM.md, members.md, files/ and its own requests/. What is written here is seen by every member.",
  hidden,
  async list(scope, folder, cursor) {
    requireOn(scope, folder);
    const [slug, ...rest] = partsAfter(asFolder(folder), "rooms/");
    const files = await store(scope);
    if (!slug) {
      return pageEntries((await roomsOf(files, scope.userId)).map((room): WorkspaceListing => ({
        path: `rooms/${room.slug}/`,
        kind: "folder",
        tokens: 0,
        updatedAt: room.madeAt,
        description: `${room.name} · ${plural(room.members.size, "member")}`,
      })), cursor);
    }
    const room = await roomOf(scope, slug, folder);
    const base = `rooms/${room.slug}/`;
    if (!rest.length) {
      const [roomText, materials, requests] = await Promise.all([
        files.readFile(roomFile(room.id, ROOM_FILE)),
        files.listFiles(roomMaterial(room.id, "")),
        requestViews(scope.admin, files, { kind: "room", id: room.id }),
      ]);
      return pageEntries<WorkspaceListing>([
        { path: `${base}${ROOM_FILE}`, kind: "file", tokens: roomText ? fileTokens(roomText.body) : 0, updatedAt: roomText?.updatedAt ?? null, description: roomText ? "What this room is and what you should know to work for it." : "Not written yet: what this room is and what you should know to work for it." },
        { path: `${base}${MEMBERS_FILE}`, kind: "file", tokens: -1, updatedAt: null, description: `${plural(room.members.size, "member")}${room.invited.length ? `, ${room.invited.length} invited` : ""}. Read-only.` },
        { path: `${base}files/`, kind: "folder", tokens: 0, updatedAt: newestFirst(materials.map(file => ({ updatedAt: file.updatedAt })))[0]?.updatedAt ?? null, description: "The room's materials.", count: materials.length },
        { path: `${base}requests/`, kind: "folder", tokens: 0, updatedAt: requests[0]?.request.movedAt ?? null, description: "What this room asked you to find someone for.", count: requests.length },
      ], cursor);
    }
    if (rest[0] === "files" && rest.length === 1) {
      const materials = await files.listFiles(roomMaterial(room.id, ""));
      return pageEntries(newestFirst(materials.map((file): WorkspaceListing => ({
        path: `${base}files/${file.path.slice(roomMaterial(room.id, "").length)}`,
        kind: "file",
        tokens: fileTokens(file.body),
        updatedAt: file.updatedAt,
        description: file.body.split("\n").map(line => line.replace(/^#+\s*/, "").trim()).find(Boolean)?.slice(0, 120) ?? "",
      }))), cursor);
    }
    if (rest[0] === "requests") return listRequests(scope, roomPlace(room), rest.slice(1), cursor);
    throw notFound(folder);
  },
  async read(scope, path) {
    requireOn(scope, path);
    const [slug, ...rest] = partsAfter(path, "rooms/");
    const room = await roomOf(scope, slug ?? "", path);
    const target = roomTarget(rest, path);
    const files = await store(scope);
    if (target.kind === "room") return shown(path, await files.readFile(roomFile(room.id, ROOM_FILE)));
    if (target.kind === "members") return generated(path, await membersText(scope, room, path), null);
    if (target.kind === "material") {
      const file = await files.readFile(roomMaterial(room.id, target.name));
      return shown(path, file);
    }
    return readRequestFile(scope, roomPlace(room), target.rest, path);
  },
  async write(scope, path, content, revision, options) {
    requireOn(scope, path);
    const [slug, ...rest] = partsAfter(path, "rooms/");
    const room = await roomOf(scope, slug ?? "", path);
    const target = roomTarget(rest, path);
    const files = await store(scope);
    if (target.kind === "members") throw readOnly(path, "members join through an invitation");
    if (target.kind === "room") return saveWhole(files, roomFile(room.id, ROOM_FILE), path, content, revision, options, scope.userId, ROOM_BUDGET);
    if (target.kind === "material") return saveWhole(files, roomMaterial(room.id, target.name), path, content, revision, options, scope.userId);
    return writeRequestFile(scope, roomPlace(room), target.rest, path, content, revision, options);
  },
  async edit(scope, path, edits, options) {
    requireOn(scope, path);
    const [slug, ...rest] = partsAfter(path, "rooms/");
    const room = await roomOf(scope, slug ?? "", path);
    const target = roomTarget(rest, path);
    const files = await store(scope);
    if (target.kind === "members") throw readOnly(path, "members join through an invitation");
    if (target.kind === "room") return saveEdits(files, roomFile(room.id, ROOM_FILE), path, edits, scope.userId, ROOM_BUDGET);
    if (target.kind === "material") return saveEdits(files, roomMaterial(room.id, target.name), path, edits, scope.userId);
    return editRequestFile(scope, roomPlace(room), target.rest, path, edits, options);
  },
  async search(scope, query) {
    if (!scope.connections) return [];
    const files = await store(scope);
    const found: WorkspaceHit[] = [];
    for (const room of await roomsOf(files, scope.userId)) {
      const base = `rooms/${room.slug}/`;
      const roomText = await files.readFile(roomFile(room.id, ROOM_FILE));
      if (roomText) found.push(...hits(`${base}${ROOM_FILE}`, roomText, query.query));
      for (const file of await files.listFiles(roomMaterial(room.id, "")))
        found.push(...hits(`${base}files/${file.path.slice(roomMaterial(room.id, "").length)}`, file, query.query));
      found.push(...await searchRequests(scope, roomPlace(room), query));
    }
    return found;
  },
};

// --- the starting input -----------------------------------------------------------

/**
 * QUESTIONS.md of each full-time hire, whole: it is what the desk needs from them next, and the talk they come with is
 * where it can be asked. Not one of them is worth a message of its own unless the desk said so (needs_answer).
 */
async function stillToAsk(files: ConnectionStore, views: readonly RequestView[], base: string) {
  const asked = await Promise.all(views.filter(view => view.request.hiring).map(async view => ({ view, file: await files.readFile(requestFile(view.request.id, QUESTIONS_FILE)) })));
  return asked.filter(({ file }) => file?.body.trim())
    .map(({ view, file }) => `\n\n${base}${view.request.slug}/${QUESTIONS_FILE} (for you alone):\n${file!.body.trim().split("\n").map(line => `  ${line}`.trimEnd()).join("\n")}`).join("");
}

/**
 * What every input of a person with connections carries: MATCHING.md whole, and one line for each living request,
 * ask and room. A request's line says when it was made and last moved, which is what Harper judges "is this still
 * wanted?" from.
 */
export async function readConnectionsCore(scope: WorkspaceScope): Promise<{ matching: WorkspaceFile; indexes: string[] }> {
  const files = await store(scope);
  const [matching, own, asks, rooms, open, categories] = await Promise.all([
    readMatchingFile(scope),
    requestViews(scope.admin, files, { kind: "person", id: scope.userId }),
    askViews(scope.admin, files, scope.userId),
    roomsOf(files, scope.userId),
    openForPerson(scope),
    categoriesIndex(scope),
  ]);
  const indexes: string[] = [categories];
  const living = own.filter(view => !view.request.closedAt);
  indexes.push(living.length
    ? [`requests/ · ${plural(living.length, "request")} this person asked you to find someone for${own.length > living.length ? ` (${own.length - living.length} closed)` : ""}:`,
        ...living.slice(0, CORE_LINES).map(view => requestIndexLine(view, `requests/${view.request.slug}/`, day(scope), minute(scope)))].join("\n")
      + await stillToAsk(files, living, "requests/")
    : `requests/ · they have not asked you to find anyone${own.length ? ` (${plural(own.length, "closed request")})` : ""}`);
  const alive = asks.filter(view => view.stage === "waiting_for_them" || view.stage === "waiting_for_requester" || view.stage === "connected");
  indexes.push(alive.length
    ? [`asks/ · ${plural(alive.length, "request")} from other people that reached them:`, ...alive.slice(0, CORE_LINES).map(view => askIndexLine(view, day(scope)))].join("\n")
    : "asks/ · no request from anyone else is waiting on them");
  const openTitle = (body: string) => body.split("\n").map(bareLine).find(Boolean)?.slice(0, 120) ?? "";
  indexes.push(open.length
    ? [`open/ · ${plural(open.length, "request")} open to anyone on Harper${open.length > OPEN_LINES ? `, the newest ${OPEN_LINES} here (list or search open/ for the rest)` : ""}:`,
        ...open.slice(0, OPEN_LINES).map(request => `- open/${request.name}.md · opened ${day(scope)(request.openedAt)} · ${openTitle(request.body)}`)].join("\n")
    : "open/ · no request is open to anyone on Harper");
  indexes.push(FOUND_INDEX_LINE);
  if (rooms.length) {
    const lines = await Promise.all(rooms.slice(0, CORE_LINES).map(async room => {
      const requests = await requestViews(scope.admin, files, { kind: "room", id: room.id });
      const open = requests.filter(view => !view.request.closedAt);
      return [`- rooms/${room.slug}/ · ${room.name} · ${plural(room.members.size, "member")} · ${plural(open.length, "open request")}`,
        ...open.slice(0, 5).map(view => `  ${requestIndexLine(view, `rooms/${room.slug}/requests/${view.request.slug}/`, day(scope), minute(scope))}`)].join("\n");
    }));
    indexes.push([`rooms/ · ${plural(rooms.length, "room")} they share with others:`, ...lines].join("\n"));
  } else indexes.push("rooms/ · they are in no room");
  return { matching, indexes };
}

/**
 * The default run's requests from other people, whole and beside its job candidates: those chosen for this person that
 * they have not answered, and the open ones likeliest to suit them. "" when there is none.
 */
export async function requestsToWeigh(scope: WorkspaceScope): Promise<string> {
  const files = await store(scope);
  const [asks, open, page, categories] = await Promise.all([
    askViews(scope.admin, files, scope.userId), openForPerson(scope), categoryPage(files, scope.userId), categoriesOf(files, scope.userId),
  ]);
  const reached = asks.filter(view => view.stage === "waiting_for_them");
  if (!reached.length && !open.length) return "";
  // An open request is on their page only where this Harper put it (connections/categories.ts CategoryPage.items).
  const shown = new Set([...(page.items ?? []), ...categories.flatMap(category => category.items)].map(item => item.ref));
  const quoted = (text: string) => text.trim().split("\n").map(line => `  ${line}`.trimEnd()).join("\n");
  return [
    "## Requests from other people this person could answer",
    "Each is what the asking side lets them read. Whether you already told them of one is in what you sent them.",
    ...reached.slice(0, CORE_LINES).map(view => `- asks/${view.name}.md · chosen for them, since ${day(scope)(view.pair.startedAt)}${view.pair.why.trim() ? ` · why they came to mind: ${view.pair.why.trim()}` : ""}\n${quoted(view.shareText)}`),
    ...(await rankOpenForPerson(scope.admin, files, { personId: scope.userId, open, limit: OPEN_LINES }))
      .map(request => `- open/${request.name}.md · open to anyone since ${day(scope)(request.openedAt)} · ${shown.has(`open/${request.name}.md`) ? "on their opportunities page" : "not on their opportunities page"}\n${quoted(request.body)}`),
    open.length > OPEN_LINES ? `${open.length - OPEN_LINES} more are in open/.` : "",
  ].filter(Boolean).join("\n");
}

/**
 * Whether this person has requests of their own (or of a room they are in) that are not closed, and requests from
 * others to weigh for them: ones that reached them and are not finished, or open ones they could answer. A run
 * for them starts with the matching skill when they do (harper/input.ts). `hires`: a full-time hire is open, which has
 * skills of its own; `shown`: there are people of one for them to look at.
 */
export async function connectionsOpenWork(scope: WorkspaceScope): Promise<OpenWork> {
  const files = await store(scope);
  const rooms = await roomsOf(files, scope.userId);
  const [own, reached, open, ...ofRooms] = await Promise.all([
    requestsAt(files, { kind: "person", id: scope.userId }),
    asksFor(files, scope.userId),
    openForPerson(scope),
    ...rooms.map(room => requestsAt(files, { kind: "room", id: room.id })),
  ]);
  const living = [own, ...ofRooms].flat().filter(bundle => !bundle.request.closedAt).map(bundle => bundle.request);
  const hires = living.filter(request => request.hiring);
  return {
    requests: living.length > hires.length,
    hires: hires.length > 0,
    shown: await anyShown(files, hires.map(request => request.id)),
    // An open request they could answer is something from others to weigh for them, like one that reached them.
    asks: open.length > 0 || reached.some(({ request, pair }) => (!request.closedAt || pair.connectedAt) && pair.answer !== "no" && pair.decision !== "pass"),
  };
}

export type OpenWork = { requests: boolean; hires: boolean; shown: boolean; asks: boolean };

/** Whether SEARCH.md of one of these hires has been written: there are people to talk about. */
async function anyShown(files: ConnectionStore, requestIds: readonly string[]) {
  return (await Promise.all(requestIds.map(id => files.readFile(requestFile(id, FOUND_FILE))))).some(file => Boolean(file?.body.trim()));
}

/** A room's starting input: the room's own files and requests, and nothing of any member's own. */
export async function readRoomCore(scope: WorkspaceScope, roomId: string): Promise<{ room: RoomState; text: string } | null> {
  const files = await store(scope);
  const room = await loadRoom(files, roomId);
  if (!room || !room.members.has(scope.userId)) return null;
  const base = `rooms/${room.slug}/`;
  const [roomText, materials, requests, members] = await Promise.all([
    files.readFile(roomFile(room.id, ROOM_FILE)),
    files.listFiles(roomMaterial(room.id, "")),
    requestViews(scope.admin, files, { kind: "room", id: room.id }),
    membersText(scope, room, `${base}${MEMBERS_FILE}`),
  ]);
  const open = requests.filter(view => !view.request.closedAt);
  return {
    room,
    text: [
      `### ${base}${ROOM_FILE}${roomText ? ` · revision ${roomText.revision}` : ""}\n${roomText?.body.trim() || "Not written yet."}`,
      `### ${base}${MEMBERS_FILE}\n${members.split("\n").slice(1).join("\n").trim()}`,
      materials.length
        ? [`${base}files/ · ${plural(materials.length, "file")}:`, ...materials.slice(0, 20).map(file => `- ${base}files/${file.path.slice(roomMaterial(room.id, "").length)} · ${formatDay(file.updatedAt, scope.timeZone)}`)].join("\n")
        : `${base}files/ · no files yet`,
      open.length
        ? [`${base}requests/ · ${plural(open.length, "open request")}${requests.length > open.length ? ` (${requests.length - open.length} closed)` : ""}:`,
            ...open.slice(0, CORE_LINES).map(view => requestIndexLine(view, `${base}requests/${view.request.slug}/`, day(scope), minute(scope)))].join("\n")
          + await stillToAsk(files, open, `${base}requests/`)
        : `${base}requests/ · this room has not asked you to find anyone${requests.length ? ` (${plural(requests.length, "closed request")})` : ""}`,
    ].join("\n\n"),
  };
}
