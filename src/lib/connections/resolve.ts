/**
 * Turns what Harper writes in a tool call (a path it saw in its files, an id from find_people) into the stored
 * request, ask or person. A path that is not this person's to act on reads the same as one that does not exist.
 */
import { roomBySlug } from "./rooms";
import { ConnectionError, asksFor, findRequest, loadRequest, openRequests, outsideName, personRef, type RequestBundle } from "./requests";
import type { PairState, RequestState } from "./state";
import type { ConnectionStore } from "./types";

export type RequestAtPath = { bundle: RequestBundle; folder: string };

/** requests/<name>/… or rooms/<room>/requests/<name>/…, with or without a file name or trailing slash. */
export async function requestAtPath(store: ConnectionStore, personId: string, written: string): Promise<RequestAtPath> {
  const parts = written.trim().replace(/^\/+/, "").split("/").filter(Boolean);
  const missing = () => new ConnectionError(`${written.trim() || "(empty)"} is not a request. A request is its folder: requests/<name>/ or rooms/<room>/requests/<name>/.`);
  // A folder of their own that is not there yet: writing REQUEST.md in it is what makes the request.
  const notYet = (folder: string) => new ConnectionError(`${folder} is not a request yet. Writing ${folder}REQUEST.md makes it; then this works.`);
  if (parts[0] === "requests" && parts[1]) {
    const bundle = await findRequest(store, { kind: "person", id: personId }, parts[1]);
    if (!bundle) throw notYet(`requests/${parts[1]}/`);
    return { bundle, folder: `requests/${bundle.request.slug}/` };
  }
  if (parts[0] === "rooms" && parts[1] && parts[2] === "requests" && parts[3]) {
    const room = await roomBySlug(store, personId, parts[1]);
    const bundle = room ? await findRequest(store, { kind: "room", id: room.id }, parts[3]) : null;
    if (!room) throw missing();
    if (!bundle) throw notYet(`rooms/${room.slug}/requests/${parts[3]}/`);
    return { bundle, folder: `rooms/${room.slug}/requests/${bundle.request.slug}/` };
  }
  throw missing();
}

export type AskAtPath = { request: RequestState; pair: PairState | null; name: string };

/** asks/<name>.md (a request that reached this person) or open/<name>.md (an open request they may answer). */
export async function askAtPath(store: ConnectionStore, personId: string, written: string): Promise<AskAtPath> {
  const name = written.trim().replace(/^\/+/, "").replace(/^(asks|open)\//, "").replace(/\.md$/, "");
  const reached = (await asksFor(store, personId)).find(item => outsideName(item.request) === name);
  if (reached) return { request: reached.request, pair: reached.pair, name };
  const open = (await openRequests(store)).find(item => item.name === name);
  const bundle = open ? await loadRequest(store, open.requestId) : null;
  if (bundle) return { request: bundle.request, pair: null, name };
  throw new ConnectionError(`${written.trim() || "(empty)"} is not a request that reached this person. Those are the files in asks/, and the open ones in open/.`);
}

/** An id like p_1a2b3c4d (or a whole id) among the given people. */
export function personAmong(candidates: readonly string[], written: string): string {
  const wanted = written.trim().toLowerCase();
  const matches = [...new Set(candidates)].filter(id => id.toLowerCase() === wanted || personRef(id) === wanted);
  if (matches.length === 1) return matches[0];
  throw new ConnectionError(matches.length
    ? `${written} names more than one person; use the whole id.`
    : `${written.trim() || "(empty)"} is not a person on this request. People are named by the id their profile shows, such as p_1a2b3c4d.`);
}
