/**
 * What the screens show and what their buttons do.
 *
 * The lists are built from the same views as the files Harper reads (views.ts), so a screen never shows a person
 * something their Harper's files contradict. A button is the person's own decision (`by: "person"`): the same
 * domain call Harper's tool makes for them, with the same boundaries.
 *
 * Shapes here are what the browser receives. Nothing identifying another person is in them before that person
 * said yes, and no contact before the two are connected: both come that way from the views.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { answerFound, foundNameOf, foundPath, foundStandings, foundTime, foundWhere, isFoundPath, payLine, type FoundAnswer } from "./found";
import { categoriesOf, categoryPage, categoryStandings, editCategory, isFilling, makeCategory, openCategory, removeCategory, type CategoryItem, type CategoryPage } from "./categories";
import { readPersonCards } from "./people";
import { ConnectionError, FOUND_FILE, answerAsk, answerPerson, closeRequest, matchingPath, requestFile, startLooking, type Wake } from "./requests";
import { askAtPath, personAmong, requestAtPath } from "./resolve";
import { ROOM_FILE, acceptInvites, cancelInvite, inviteToRoom, isInvited, leaveRoom, makeRoom, removeMember, renameRoom, roomBySlug, roomFile, roomFolder, roomMaterial, roomsOf, setRoomRole } from "./rooms";
import { knownToAsker, roomCan, type RoomState } from "./state";
import { CONNECTIONS_AVAILABLE, connectionStore, connectionsOn, turnConnectionsOn } from "./store";
import { StoreConflict, isRoomRole, isTurnDown, type ConnectionStore, type RoomMessage, type RoomRole, type TurnDown } from "./types";
import { ASKED_SHOWN_FROM, askViews, bareLine, openViews, requestViews, type AskView, type PairStage, type PersonView, type RequestView } from "./views";

export type ScreenNote = { at: string; mine: boolean; text: string };

export type ScreenPerson = {
  /** The id the buttons send back: p_1a2b3c4d. */
  ref: string;
  origin: "asked" | "raised";
  stage: PairStage;
  name: string | null;
  headline: string;
  location: string;
  bio: string;
  experience: string[];
  education: string[];
  /** Why Harper thought of them, as they were told. "" for someone who raised a hand. */
  why: string;
  /** Their mail address, once the two are connected. */
  contact: string | null;
  /** Harper has sent the two one mail that introduces them. */
  introduced: boolean;
  /** The meeting that stands between the two, once connected: when it is, its Google Meet room, and whether its time has passed. */
  meeting: { start: string; end: string; link: string; over: boolean } | null;
  /** Not a member: someone this side named, whom Harper writes to by mail. Never set for someone Harper found. */
  guest: boolean;
  /** The page of their own that says who they are, for someone without a profile here. */
  link: string | null;
  /** What they wrote when raising a hand or answering, and notes passed between the two sides. */
  notes: ScreenNote[];
  at: string;
  /** Since when they wait for this side's decision; null once it is made. */
  waitingSince: string | null;
};

export type ScreenRequest = {
  /** The folder Harper and the buttons name it by: requests/<name>/ or rooms/<room>/requests/<name>/. */
  path: string;
  title: string;
  /** SHARE.md: the only text people who are asked, or anyone when open, read. */
  share: string | null;
  /** Harper is looking for people for it. False for a draft of Harper's this side has not asked for. */
  started: boolean;
  reach: "asked" | "open";
  closed: boolean;
  closedAt: string | null;
  madeAt: string;
  /** When anything last happened on it. */
  movedAt: string;
  /** When Harper next looks at it by itself if nothing happens before: only while it looks for people, and never for a hire. */
  nextLookAt: string | null;
  /** REQUEST.md: what they asked for, as Harper wrote it down. */
  about: string | null;
  /** A full-time hire whose fee was agreed: the company it is for. */
  hiring: string | null;
  /** Who in the room made it; null for a person's own request. */
  madeBy: string | null;
  /** Whether anyone was asked or raised a hand yet. */
  reached: boolean;
  /** SEARCH.md: more of what Harper found for this side, beside the people below. */
  found: string | null;
  /** When that text was last written: it can be older than what the people below show. */
  foundAt: string | null;
  /** How many were asked, from ASKED_SHOWN_FROM people up; null below it, where a number would point to people. */
  asked: number | null;
  connected: number;
  /**
   * People who said yes: waiting for this side's decision, connected, passed on by this side, or left waiting when
   * the request was closed. Nobody else is here: before a yes this side knows nothing that identifies a person.
   */
  people: ScreenPerson[];
  /** What happened on it, oldest first, as far as this side may know it. */
  events: ScreenEvent[];
};

/** `who` is a person's name, for the events about one person. `start` is when a meeting that was set begins. */
export type ScreenEvent = {
  at: string;
  kind: "made" | "said_yes" | "raised" | "met" | "passed" | "introduced" | "meeting_set" | "meeting_cancelled" | "closed";
  who: string | null;
  start?: string;
};

export type ScreenAsk = {
  /** asks/<name>.md, the name the buttons send back. */
  name: string;
  title: string;
  text: string;
  /** Why Harper thought of them, in the words written for them (career/harper/crossingNote.ts wordReason). "" for a hand they raised. */
  why: string;
  /** The asking side changed the text after this person last had it (when it reached them, when they answered). */
  changed: boolean;
  origin: "asked" | "raised";
  stage: PairStage;
  at: string;
  /** Who is on the asking side, once connected. */
  other: { name: string | null; email: string | null } | null;
  /** Harper has sent the two one mail that introduces them. */
  introduced: boolean;
  /** What the asking side wrote for the people still waiting when it closed the request. */
  closedWhy: string | null;
  /** The request was closed because the asking side did not answer when the decision was brought to it. */
  closedUnanswered: boolean;
  notes: ScreenNote[];
};

/** `why`: the line Harper wrote when it put the request on their page; "" for one that is only in a category. */
export type ScreenOpen = { name: string; title: string; text: string; at: string; why: string };

export type ScreenRoom = {
  slug: string;
  name: string;
  /** What this person may do in it. */
  role: RoomRole;
  members: number;
  /** Members' names, this person last: the faces on the room's row. */
  names: string[];
  requests: number;
  waiting: number;
};

/**
 * Found work on their page (found.ts): what the post states, as text the card shows. `respond` decides the button:
 * "interest" (Harper can carry it for them) or "apply_link" (they apply where it was posted, at `link`).
 */
export type ScreenFound = {
  name: string; title: string; poster: string | null; kind: string | null; pay: string; where: string; time: string; summary: string | null;
  link: string; respond: "interest" | "apply_link"; platform: string | null; deadline: string | null; openEnded: boolean | null; postedAt: string | null;
  /** The line Harper wrote when it put it there. */
  why: string; at: string;
};

/** A place on the 기회 page that Harper can add to: a category, or the page as a whole (전체). */
export type ScreenFill = {
  /** Harper is adding to it now. */
  filling: boolean;
  /** How the last fill they asked for ended, for a while after it did. `added` null: it could not be done. */
  lastFill: { at: string; added: number | null } | null;
};

export type ScreenCategory = ScreenFill & {
  name: string;
  title: string;
  /** What should come into it, in their or Harper's words: the one box of the window that edits it. */
  text: string;
  revision: number;
  /** What is in it and waits for their answer: role:<id>, company:<id>, open/<name>.md, asks/<name>.md. `why` is Harper's, for a request. */
  items: CategoryItem[];
};

export type ScreenOverview =
  | { on: false }
  | {
      on: true; asks: ScreenAsk[]; open: ScreenOpen[]; requests: ScreenRequest[]; rooms: ScreenRoom[];
      /** Found work Harper put on their page that still waits for them, newest first. */
      found: ScreenFound[];
      /** 기회 is divided into these; without any it is one list. */
      categories: ScreenCategory[];
      /** The page as a whole. */
      page: ScreenFill;
      /** MATCHING.md: what other people's requests read about them, for them to see and change. */
      matching: { text: string; revision: number | null };
    };

export type ScreenRoomDetail = {
  slug: string;
  name: string;
  /** ROOM.md: what the room is for, kept by Harper and the members. */
  about: string;
  /** What this person may do in it. */
  role: RoomRole;
  members: ScreenRoomMember[];
  invited: ScreenRoomInvite[];
  files: Array<{ name: string; body: string; revision: number; updatedAt: string }>;
  requests: ScreenRequest[];
};

/** `ref` is the id the buttons send back: p_1a2b3c4d. */
export type ScreenRoomMember = { ref: string; name: string; email: string | null; headline: string; role: RoomRole; joinedAt: string; me: boolean };
export type ScreenRoomInvite = { email: string; role: RoomRole; at: string };

export type ScreenRoomMessage = { id: string; author: string | null; mine: boolean; body: string; at: string };

/** The page says how a fill ended for this long. */
const FILL_SAID_MS = 60 * 60_000;
const screenFill = (record: Pick<CategoryPage, "filling" | "lastFill">): ScreenFill => ({
  filling: isFilling(record),
  lastFill: record.lastFill && Date.now() - Date.parse(record.lastFill.at) < FILL_SAID_MS ? record.lastFill : null,
});

/** A title is cut after two lines on the page: about this many characters on a phone. */
const TITLE_FITS = 48;

/**
 * SHARE.md as a title and what goes under it. Harper often writes it as one paragraph; what a title would cut off is
 * then said whole under it, because this text is all the reader has to decide on.
 */
export const splitTitle = (text: string) => {
  const [first = "", ...rest] = text.trim().split("\n");
  const line = bareLine(first);
  if (line.length <= TITLE_FITS) return { title: line, body: rest.join("\n").trim() };
  return { title: line.split(/(?<=[.!?])\s/)[0], body: text.trim().replace(/^#+\s*/, "") };
};

const notesOf = (lines: PersonView["lines"], me: "requester" | "person"): ScreenNote[] =>
  lines.flatMap(line => (line.text && !line.kept && (line.kind === "note" || line.kind === "raised" || line.kind === "answered" || line.kind === "decided")
    ? [{ at: line.at, mine: line.from === me, text: line.text }]
    : []));

function screenPerson(person: PersonView): ScreenPerson {
  const card = person.card;
  return {
    ref: person.ref,
    origin: person.origin,
    stage: person.stage,
    name: card?.name ?? null,
    headline: card?.headline ?? "",
    location: card?.location ?? "",
    bio: card?.bio ?? "",
    experience: card?.experience ?? [],
    education: card?.education ?? [],
    why: person.origin === "asked" ? person.why.trim() : "",
    contact: person.contact,
    introduced: person.lines.some(line => line.kind === "introduced"),
    meeting: person.meeting
      ? { start: person.meeting.start, end: person.meeting.end, link: person.meeting.link, over: Date.parse(person.meeting.end) <= Date.now() }
      : null,
    guest: Boolean(card?.guest) && person.named,
    link: card?.link ?? null,
    notes: notesOf(person.lines, "requester"),
    at: person.lines.at(-1)?.at ?? person.startedAt,
    waitingSince: person.stage === "waiting_for_requester" ? person.answeredAt : null,
  };
}

/**
 * What the page gets of a request. How many were asked comes only from ASKED_SHOWN_FROM up, and how many declined or
 * have not answered never does: only this function decides what leaves the server.
 */
/** The stages at which this side knows who the person is. */
const NAMED_STAGES: readonly PairStage[] = ["waiting_for_requester", "connected", "passed", "closed_after_yes"];

/** What happened on a request, from what this side may know: when it was made and closed, and what the people who said yes did. */
function requestEvents(view: RequestView, named: readonly PersonView[]): ScreenEvent[] {
  const events: ScreenEvent[] = [{ at: view.request.madeAt, kind: "made", who: null }];
  for (const person of named) {
    const who = person.card?.name ?? null;
    for (const line of person.lines) {
      if (line.kind === "raised") events.push({ at: line.at, kind: "raised", who });
      else if (line.kind === "answered" && line.value === "yes") events.push({ at: line.at, kind: "said_yes", who });
      else if (line.kind === "decided") events.push({ at: line.at, kind: line.value === "meet" ? "met" : "passed", who });
      else if (line.kind === "introduced") events.push({ at: line.at, kind: "introduced", who });
      else if (line.kind === "meeting_set") events.push({ at: line.at, kind: "meeting_set", who, start: line.meeting?.start });
      else if (line.kind === "meeting_cancelled") events.push({ at: line.at, kind: "meeting_cancelled", who });
    }
  }
  for (const intro of view.back.introduced) {
    events.push({ at: intro.at, kind: "introduced", who: intro.name });
    if (intro.meeting) events.push({ at: intro.at, kind: "meeting_set", who: intro.name, start: intro.meeting.at });
  }
  if (view.request.closedAt) events.push({ at: view.request.closedAt, kind: "closed", who: null });
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Someone outside Harper whom a hire's search introduced to this side by mail, as the page shows a connected person:
 * their name, the talk set with the introduction and its room. Without them the page of a hire said "looking" and
 * still asked for a time after the two had a meeting (world `hiring2`, 2026-12-23).
 */
function introducedPerson(intro: RequestView["back"]["introduced"][number], index: number): ScreenPerson {
  const end = intro.meeting ? new Date(Date.parse(intro.meeting.at) + intro.meeting.minutes * 60_000).toISOString() : "";
  return {
    ref: `introduced_${index + 1}`, origin: "asked", stage: "connected", name: intro.name, headline: "", location: "", bio: "", experience: [], education: [],
    why: "", contact: null, introduced: true,
    meeting: intro.meeting ? { start: intro.meeting.at, end, link: intro.meeting.link, over: Date.parse(end) <= Date.now() } : null,
    guest: false, link: intro.page, notes: [], at: intro.at, waitingSince: null,
  };
}

async function screenRequest(store: ConnectionStore, view: RequestView, path: string, madeBy: string | null): Promise<ScreenRequest> {
  const { request, counts } = view;
  const found = request.widenedAt || request.hiring ? await store.readFile(requestFile(request.id, FOUND_FILE)) : null;
  // A person is listed once they said yes: before that this side knows nothing that identifies them.
  const named = view.people.filter(person => NAMED_STAGES.includes(person.stage));
  return {
    path,
    title: view.title,
    share: view.shareText,
    started: view.started,
    reach: request.reach,
    closed: Boolean(request.closedAt),
    closedAt: request.closedAt,
    madeAt: request.madeAt,
    movedAt: request.movedAt,
    // A hire is looked for all the time, apart from this conversation. The date here is only when Harper next checks
    // what waits for them, and shown on the page it read as "nothing happens until then" (a founder, 2026-12-23).
    nextLookAt: request.hiring ? null : view.nextLookAt,
    about: view.requestText?.trim() || null,
    hiring: request.hiring?.company ?? null,
    madeBy,
    found: found?.body.trim() || null,
    foundAt: found?.body.trim() ? found.updatedAt : null,
    reached: counts.asked + counts.raised > 0,
    asked: counts.asked >= ASKED_SHOWN_FROM ? counts.asked : null,
    connected: counts.connected + view.back.introduced.length,
    people: [...named.map(screenPerson), ...view.back.introduced.map(introducedPerson)],
    events: requestEvents(view, named),
  };
}

function screenAsk(view: AskView): ScreenAsk {
  const { title, body } = splitTitle(view.shareText);
  return {
    name: view.name,
    title: title || view.name,
    text: body,
    why: view.pair.origin === "asked" ? view.pair.why.trim() : "",
    changed: view.readBefore !== null,
    origin: view.pair.origin,
    stage: view.stage,
    at: view.pair.lines.at(-1)?.at ?? view.pair.startedAt,
    other: view.other,
    introduced: view.pair.introducedAt !== null,
    closedWhy: view.request.closedWhy || null,
    closedUnanswered: Boolean(view.request.closedAt) && view.request.closedUnanswered,
    notes: notesOf(view.pair.lines.filter(line => line.kind !== "asked"), "person"),
  };
}

type Session = { admin: TalentAdminClient; store: ConnectionStore; personId: string };

/** The store for a person who has connections on; null for everyone else, who has none of these screens. */
export async function screenSession(admin: TalentAdminClient, personId: string): Promise<Session | null> {
  if (!(await connectionsOn(admin, personId))) return null;
  return { admin, store: await connectionStore(admin), personId };
}

/** The same when their screens open: someone a room waits for has connections from then on, or the room is closed to them. */
export async function openScreens(admin: TalentAdminClient, person: { id: string; email?: string | null }): Promise<Session | null> {
  const session = await screenSession(admin, person.id);
  if (session || !CONNECTIONS_AVAILABLE) return session;
  const store = await connectionStore(admin);
  if (!(await isInvited(store, person.email))) return null;
  await turnConnectionsOn(store, person.id, "Invited to a room.");
  return screenSession(admin, person.id);
}

async function roomRequests(session: Session, room: RoomState): Promise<ScreenRequest[]> {
  const views = await requestViews(session.admin, session.store, { kind: "room", id: room.id });
  const makers = await readPersonCards(session.admin, session.store, [...new Set(views.map(view => view.request.madeBy))]);
  const nameOf = new Map(makers.map(card => [card.personId, card.name]));
  return Promise.all(views.map(view => screenRequest(session.store, view, `rooms/${room.slug}/requests/${view.request.slug}/`, nameOf.get(view.request.madeBy) ?? null)));
}

/** A request nobody read for them after this long is shown all the same: a run that failed must not keep it from them. */
const UNREAD_SHOWN_MS = 24 * 60 * 60_000;
/**
 * Whether a request someone else made has reached the person themselves. Their Harper reads it first: what it turned
 * down for them never reached them, and what it has not read yet is not in front of them so far.
 */
const reachedThem = ({ pair }: AskView) => pair.answer ? !(pair.answer === "no" && pair.answeredBy === "harper")
  : pair.weighedAt !== null || Date.now() - Date.parse(pair.startedAt) > UNREAD_SHOWN_MS;

/** Everything the 기회 and 요청 pages and the list of rooms show. Joining rooms that invited this address happens here. */
export async function screenOverview(session: Session, email: string | null | undefined): Promise<ScreenOverview> {
  const { admin, store, personId } = session;
  await acceptInvites(store, { personId, email });
  const [asks, open, own, rooms, categories, page, matching] = await Promise.all([
    askViews(admin, store, personId),
    openViews(admin, store, personId),
    requestViews(admin, store, { kind: "person", id: personId }),
    roomsOf(store, personId),
    categoriesOf(store, personId),
    categoryPage(store, personId),
    store.readFile(matchingPath(personId)),
  ]);
  const [perRoom, { waitingItems }] = await Promise.all([
    Promise.all(rooms.map(room => requestViews(admin, store, { kind: "room", id: room.id }))),
    categoryStandings(admin, store, personId, categories),
  ]);
  const everyMember = await readPersonCards(admin, store, [...new Set(rooms.flatMap(room => [...room.members.keys()]))]);
  const memberName = new Map(everyMember.map(card => [card.personId, card.name || card.email || card.ref]));
  // 전체 shows the open requests Harper judged to be for them: put on the page itself, or in a category.
  const onPage = new Map((page.items ?? []).map(item => [item.ref, item.why ?? ""]));
  const placed = new Set([...onPage.keys(), ...[...waitingItems.values()].flat().map(item => item.ref)]);
  const shownOpen = open.filter(item => placed.has(`open/${item.name}.md`));
  // Found work: the page's own, then each category's, with the line Harper wrote for it where it was first put.
  const foundPlaced = new Map<string, CategoryItem>();
  for (const item of [...(page.items ?? []), ...categories.flatMap(category => category.items)])
    if (isFoundPath(item.ref) && (!foundPlaced.has(item.ref) || (!foundPlaced.get(item.ref)!.why && item.why))) foundPlaced.set(item.ref, item);
  const foundWaiting = (await foundStandings(admin, store, personId, [...foundPlaced.keys()])).waiting;
  return {
    on: true,
    found: [...foundWaiting].map(([ref, item]): ScreenFound => ({
      name: item.name, title: item.title, poster: item.poster, kind: item.kind, pay: payLine(item.pay), where: foundWhere(item), time: foundTime(item),
      summary: item.summary, link: item.link, respond: item.respond, platform: item.platform, deadline: item.deadline, openEnded: item.openEnded, postedAt: item.postedAt,
      why: foundPlaced.get(ref)?.why ?? "", at: foundPlaced.get(ref)?.at ?? "",
    })).sort((a, b) => b.at.localeCompare(a.at)),
    asks: asks.filter(reachedThem).map(screenAsk),
    open: shownOpen.map(item => ({
      name: item.name, at: item.openedAt, why: onPage.get(`open/${item.name}.md`) ?? "",
      ...(({ title, body }) => ({ title: title || item.name, text: body }))(splitTitle(item.body)),
    })),
    requests: await Promise.all(own.map(view => screenRequest(store, view, `requests/${view.request.slug}/`, null))),
    rooms: rooms.map((room, index) => ({
      slug: room.slug,
      name: room.name,
      role: room.roles.get(personId) ?? "viewer",
      members: room.members.size,
      names: [...room.members.keys()].sort((a, b) => Number(a === personId) - Number(b === personId)).map(id => memberName.get(id) ?? "?"),
      requests: perRoom[index].filter(view => !view.request.closedAt).length,
      waiting: perRoom[index].reduce((sum, view) => sum + (view.request.closedAt ? 0 : view.counts.yes), 0),
    })),
    categories: categories.map(category => ({
      name: category.name, title: category.title, text: category.text, revision: category.revision,
      items: waitingItems.get(category.name) ?? [], ...screenFill(category),
    })),
    page: screenFill(page),
    // Harper sometimes heads the file with its own name; the settings page has its own heading.
    matching: { text: (matching?.body ?? "").replace(/^\s*#\s*MATCHING(?:\.md)?[ \t]*(?:\n+|$)/i, ""), revision: matching?.revision ?? null },
  };
}

async function memberRoom(session: Session, slug: string): Promise<RoomState> {
  const room = await roomBySlug(session.store, session.personId, slug);
  if (!room) throw new ConnectionError("That room does not exist.");
  return room;
}

/** The room, for a member who may change it. */
export async function writerRoom(session: Session, slug: string): Promise<RoomState> {
  const room = await memberRoom(session, slug);
  if (!roomCan(room.roles.get(session.personId)).write) throw new ConnectionError("A viewer of a room reads it and does not change it.");
  return room;
}

export async function screenRoom(session: Session, slug: string): Promise<ScreenRoomDetail> {
  const { admin, store, personId } = session;
  const room = await memberRoom(session, slug);
  const [members, about, files, requests] = await Promise.all([
    readPersonCards(admin, store, [...room.members.keys()]),
    store.readFile(roomFile(room.id, ROOM_FILE)),
    store.listFiles(`${roomFolder(room.id)}files/`),
    roomRequests(session, room),
  ]);
  const prefix = `${roomFolder(room.id)}files/`;
  return {
    slug: room.slug,
    name: room.name,
    about: about?.body ?? "",
    role: room.roles.get(personId) ?? "viewer",
    members: members.map(card => ({
      ref: card.ref,
      name: card.name || card.email || card.ref,
      email: card.email,
      headline: card.headline,
      role: room.roles.get(card.personId) ?? "viewer",
      joinedAt: room.members.get(card.personId) ?? room.madeAt,
      me: card.personId === personId,
    })).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)),
    invited: room.invited.map(email => ({ email, role: room.invites.get(email)?.role ?? "admin", at: room.invites.get(email)?.at ?? room.madeAt })),
    files: files.map(file => ({ name: file.path.slice(prefix.length), body: file.body, revision: file.revision, updatedAt: file.updatedAt })),
    requests,
  };
}

export async function screenRoomMessages(session: Session, slug: string, after?: string): Promise<ScreenRoomMessage[]> {
  const room = await memberRoom(session, slug);
  const messages = await session.store.roomMessages(room.id, { after, limit: 200 });
  return namedMessages(session, messages);
}

export async function namedMessages(session: Session, messages: readonly RoomMessage[]): Promise<ScreenRoomMessage[]> {
  const authors = await readPersonCards(session.admin, session.store, [...new Set(messages.flatMap(message => (message.authorId ? [message.authorId] : [])))]);
  const nameOf = new Map(authors.map(card => [card.personId, card.name || card.email || card.ref]));
  return messages.map(message => ({
    id: message.id,
    // null is Harper; a member always has a name here, even one whose profile is gone.
    author: message.authorId ? nameOf.get(message.authorId) ?? "?" : null,
    mine: message.authorId === session.personId,
    body: message.body,
    at: message.at,
  }));
}

// --- what the buttons do ---------------------------------------------------------

/** A material's name as a file under rooms/<room>/files/: the characters Harper's file paths take (workspace/adapters/connections.ts FILE_NAME). */
function materialName(written: unknown) {
  const name = String(written ?? "").normalize("NFC").trim().replace(/\.md$/i, "").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ")
    .replace(/^[ ._-]+/, "").slice(0, 80).trim();
  if (!name) throw new ConnectionError("A file needs a name.");
  return `${name}.md`;
}

export type ScreenAction =
  /** `reason`: why they turned it down, in one tap. It stays on their own side. */
  | { action: "answer_ask"; name: string; answer: "yes" | "no"; note?: string; reason?: TurnDown }
  /** What other people's requests read about them, as they changed it. `revision` is the one they saw. */
  | { action: "write_matching"; text: string; revision: number | null }
  | { action: "decide"; request: string; person: string; decision: "meet" | "pass"; note?: string }
  | { action: "set_request"; request: string; state: "asking" | "open" | "closed" }
  | { action: "make_room"; name: string }
  | { action: "rename_room"; room: string; name: string }
  /** The four below are an owner's: who is in the room and what each may do. `person` is a member's ref. */
  | { action: "invite"; room: string; email: string; role?: RoomRole }
  | { action: "cancel_invite"; room: string; email: string }
  | { action: "set_role"; room: string; person: string; role: RoomRole }
  | { action: "remove_member"; room: string; person: string }
  | { action: "leave_room"; room: string }
  | { action: "write_file"; room: string; name: string; body: string; revision?: number | null }
  | { action: "delete_file"; room: string; name: string }
  | { action: "answer_found"; name: string; answer: FoundAnswer; reason?: string }
  | { action: "make_category"; title: string; text: string }
  | { action: "edit_category"; name: string; title: string; text: string; revision: number }
  | { action: "remove_category"; name: string }
  | { action: "open_category"; name: string }
  /** 더보기: `name` null is the page as a whole. */
  | { action: "more"; name: string | null };

/** The most a person's MATCHING.md holds here: Harper keeps it shorter than this (workspace/adapters/connections.ts). */
const MATCHING_MOST = 4000;

/** A fill of the 기회 page the caller starts (career/harper/categoryRuns.ts), as it delivers the wakes. */
export type StartFill = { name: string | null; why: "asked_for_more" | "made_on_the_page" };

/**
 * One button. Throws ConnectionError when a boundary refuses it (the request closed meanwhile, a file changed
 * since it was read); the route answers with that message. `wakes` are the other people's Harpers to wake: the
 * caller delivers them (career/harper/connectionWakes.ts), as the tools do. `fill` is a run that adds to their page.
 * `hire`: a full-time hire the action was on, whose desk hears of it (hiringDesk.ts).
 * `matchingChanged`: requests they might fit now are to be looked at again (personBecameAvailable).
 */
export async function screenAct(session: Session, input: ScreenAction): Promise<{ data: Record<string, unknown>; wakes: Wake[]; fill?: StartFill; wanted?: { name: string }; hire?: string; matchingChanged?: true }> {
  const { admin, store, personId } = session;
  const done = (data: Record<string, unknown> = {}, wakes: Wake[] = []) => ({ data, wakes });
  switch (input.action) {
    case "answer_ask": {
      if (input.answer !== "yes" && input.answer !== "no") throw new ConnectionError("An answer is yes or no.");
      const ask = await askAtPath(store, personId, input.name);
      // Nobody asked them: a hand can be raised only on an open request they are shown.
      if (!ask.pair && !(await openViews(admin, store, personId)).some(open => open.requestId === ask.request.id))
        throw new ConnectionError("That request is no longer open.");
      const result = await answerAsk(store, { requestId: ask.request.id, personId, answer: input.answer, by: "person", note: input.note ?? "", reason: isTurnDown(input.reason) ? input.reason : undefined });
      return done({}, result.wakes);
    }
    case "write_matching": {
      const text = String(input.text ?? "").trim();
      if (text.length > MATCHING_MOST) throw new ConnectionError("That is longer than others would read; shorten it.");
      try {
        const file = await store.writeFile(matchingPath(personId), text, input.revision ?? null, personId);
        return { ...done({ revision: file.revision }), matchingChanged: true };
      } catch (error) {
        if (error instanceof StoreConflict) throw new ConnectionError("It changed meanwhile; open it again.");
        throw error;
      }
    }
    case "decide": {
      if (input.decision !== "meet" && input.decision !== "pass") throw new ConnectionError("A decision is meet or pass.");
      const at = await requestAtPath(store, personId, input.request);
      const other = personAmong(at.bundle.pairs.filter(pair => knownToAsker(at.bundle.request, pair)).map(pair => pair.personId), input.person);
      const result = await answerPerson(store, {
        requestId: at.bundle.request.id, personId: other, decision: input.decision, actorId: personId, byPerson: true, note: input.note ?? "",
      });
      return done({}, result.wakes);
    }
    case "set_request": {
      const at = await requestAtPath(store, personId, input.request);
      const requestId = at.bundle.request.id;
      if (input.state === "closed") {
        const result = await closeRequest(store, { requestId, actorId: personId, why: "" });
        return { ...done({}, result.wakes), ...(result.request.hiring ? { hire: requestId } : {}) };
      }
      if (input.state !== "asking" && input.state !== "open") throw new ConnectionError("A request is asking, open or closed.");
      const result = await startLooking(store, { requestId, reach: input.state === "open" ? "open" : "asked", actorId: personId, byPerson: true });
      return done({}, result.wakes);
    }
    case "make_room":
      return done({ slug: (await makeRoom(store, { name: input.name, actorId: personId })).slug });
    case "rename_room": {
      const room = await memberRoom(session, input.room);
      await renameRoom(store, { roomId: room.id, actorId: personId, name: input.name });
      return done();
    }
    case "invite": {
      const room = await memberRoom(session, input.room);
      return done({ invited: (await inviteToRoom(store, { roomId: room.id, actorId: personId, email: String(input.email ?? ""), role: isRoomRole(input.role) ? input.role : undefined })).invited });
    }
    case "cancel_invite": {
      const room = await memberRoom(session, input.room);
      await cancelInvite(store, { roomId: room.id, actorId: personId, email: String(input.email ?? "") });
      return done();
    }
    case "set_role": {
      const room = await memberRoom(session, input.room);
      await setRoomRole(store, { roomId: room.id, actorId: personId, personId: personAmong([...room.members.keys()], String(input.person ?? "")), role: input.role });
      return done();
    }
    case "remove_member": {
      const room = await memberRoom(session, input.room);
      await removeMember(store, { roomId: room.id, actorId: personId, personId: personAmong([...room.members.keys()], String(input.person ?? "")) });
      return done();
    }
    case "leave_room": {
      const room = await memberRoom(session, input.room);
      await leaveRoom(store, { roomId: room.id, personId });
      return done();
    }
    case "write_file": {
      const room = await writerRoom(session, input.room);
      const path = roomMaterial(room.id, materialName(input.name));
      try {
        const file = await store.writeFile(path, String(input.body ?? ""), input.revision ?? null, personId);
        return done({ revision: file.revision });
      } catch (error) {
        if (error instanceof StoreConflict)
          throw new ConnectionError(input.revision == null ? "A file with that name is already there." : "Someone changed that file meanwhile; open it again.");
        throw error;
      }
    }
    case "delete_file": {
      const room = await writerRoom(session, input.room);
      await store.deleteFile(roomMaterial(room.id, materialName(input.name)));
      return done();
    }
    case "answer_found": {
      // Their own click: interested, opened the link to apply, or not for them. It leaves the page's waiting list.
      if (!["interested", "applied", "dismissed"].includes(input.answer)) throw new ConnectionError("An answer to found work is interested, applied or dismissed.");
      const ref = foundPath(foundNameOf(input.name) ?? "");
      const [page, categories] = await Promise.all([categoryPage(store, personId), categoriesOf(store, personId)]);
      if (![...(page.items ?? []), ...categories.flatMap(category => category.items)].some(item => item.ref === ref)) throw new ConnectionError("That is not on your page.");
      await answerFound(store, { personId, name: input.name, answer: input.answer, reason: input.reason });
      // Wanting it is their word to go on: the caller has their Harper see to it (career/harper/foundRuns.ts).
      return input.answer === "interested" ? { ...done(), wanted: { name: foundNameOf(input.name) ?? "" } } : done();
    }
    case "make_category": {
      const made = await makeCategory(store, { personId, title: String(input.title ?? ""), text: String(input.text ?? "") });
      return { ...done({ name: made.name }), fill: { name: made.name, why: "made_on_the_page" } };
    }
    case "edit_category":
      await editCategory(store, { personId, name: input.name, title: String(input.title ?? ""), text: String(input.text ?? ""), revision: input.revision });
      return done();
    case "remove_category":
      await removeCategory(store, { personId, name: input.name, by: "person" });
      return done();
    case "open_category":
      await openCategory(store, { personId, name: input.name });
      return done();
    case "more":
      return { ...done(), fill: { name: input.name ?? null, why: "asked_for_more" } };
  }
}
