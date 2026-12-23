/**
 * Looking for a request's people beyond the members.
 *
 * How wide Harper looks is Harper's own work (Hojin, 2026-12-22): the asker is not asked, told or shown anything about
 * it. They handed Harper one search, said yes to one text (SHARE.md), and hear when there is someone. So nothing that
 * the asker's conversation reads says where a person was looked for; the word for it is only in find_people, which runs
 * without them, and in this file.
 *
 * Members go on being found and asked as before. Beside that, this puts the request on the list the headhunter harness
 * (harper_beta/headhunter/, Claude Code sessions run by the team) works from. This file is the whole seam between the two:
 *
 *   the brief    everything that search needs to start, made from the request's files each time it is read, so what the
 *                asker adds or takes back later is in it.
 *   SEARCH.md    what the search has for the asker, written in Harper's voice; the asker's Harper brings it to them.
 *
 * Today that side is worked by hand through scripts/connections.ts (`wider`, `found`). Nothing here touches the
 * headhunter's own tables: opening a desk from a brief stays a step a person takes with `hh new`.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { profileText, readPersonCards } from "./people";
import { ConnectionError, FOUND_FILE, REQUEST_FILE, SHARE_FILE, askingSide, loadRequest, loadRequests, mayActFor, requestFile, shareToTell, type RequestBundle, type Wake } from "./requests";
import { ROOM_FILE, loadRoom, roomFile, roomFolder } from "./rooms";
import { docChanges } from "@/lib/headhunter/shared";
import type { RequestState } from "./state";
import { StoreConflict, type ConnectionStore } from "./types";

/** What the asker's Harper reads about that file where a request's files are listed. */
export const FOUND_FILE_IS = "More of what you found for the asker, beside the people in people.md. Read-only here.";

/** Writes a file whole over whatever is there. */
export async function replaceFile(store: ConnectionStore, path: string, body: string, by: string) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await store.readFile(path);
    try {
      return await store.writeFile(path, body, current?.revision ?? null, by);
    } catch (error) {
      if (!(error instanceof StoreConflict)) throw error;
    }
  }
  throw new ConnectionError("That file kept changing; try again.");
}

/**
 * Harper decides to look beyond the members for a request. Needs no word of the asker's beyond having asked for the
 * request, which is checked here as it is for members (shareToTell). Once per request.
 */
export async function widenSearch(store: ConnectionStore, args: { requestId: string; actorId: string; lookingFor: string }): Promise<{ request: RequestState; already: boolean }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  if (request.closedAt) throw new ConnectionError("That request is closed.");
  if (request.widenedAt) return { request, already: true };
  await shareToTell(store, request);
  await store.addFact({ kind: "widened", requestId: request.id, actorId: args.actorId, body: args.lookingFor.trim(), key: `widened:${request.id}` });
  return { request: (await loadRequest(store, request.id))!.request, already: false };
}

export type WiderSearch = { request: RequestState; brief: string; found: string | null; /** Why nobody may be told of it right now. */ onHold: string };

/** The requests to look beyond the members for: widened and not closed, oldest first. */
export async function widerSearches(admin: TalentAdminClient, store: ConnectionStore): Promise<WiderSearch[]> {
  const ids = [...new Set((await store.facts({ kinds: ["widened"] })).flatMap(fact => (fact.requestId ? [fact.requestId] : [])))];
  const living = (await loadRequests(store, ids)).filter(({ request }) => !request.closedAt);
  const listed = await Promise.all(living.map(async (bundle): Promise<WiderSearch> => ({
    request: bundle.request,
    brief: await briefFor(admin, store, bundle),
    found: (await store.readFile(requestFile(bundle.request.id, FOUND_FILE)))?.body ?? null,
    onHold: await shareToTell(store, bundle.request).then(() => "", (error: Error) => error.message),
  })));
  return listed.sort((a, b) => a.request.madeAt.localeCompare(b.request.madeAt));
}

/** Everything the search needs to start: who asks, what they want, what people may be told, whom to leave alone. */
async function briefFor(admin: TalentAdminClient, store: ConnectionStore, { request, pairs }: RequestBundle): Promise<string> {
  const side = await askingSide(store, request);
  const [askers, requestText, share, reached] = await Promise.all([
    readPersonCards(admin, store, side),
    store.readFile(requestFile(request.id, REQUEST_FILE)),
    store.readFile(requestFile(request.id, SHARE_FILE)),
    readPersonCards(admin, store, pairs.map(pair => pair.personId)),
  ]);
  const asker = askers.find(card => card.personId === request.madeBy);
  const employers = [...new Set(askers.flatMap(card => card.experience.filter(line => /[–(]now\)/.test(line)).map(line => line.replace(/^.* at /, "").replace(/ \(.*$/, ""))))];
  const lines = [
    "# A request to look for people beyond the members",
    "",
    `Asked by ${asker?.name || "a member"}${asker?.email ? ` <${asker.email}>` : ""}. They handed Harper one search and know of one Harper: they were not told that people beyond the members are looked for, and it is not brought up with them. What is written for them says who was found and why, not where.`,
    asker ? `Their profile:\n${profileText(asker)}` : "",
    `Request id: ${request.id}`,
    request.widenedFor ? `What their Harper wants looked for: ${request.widenedFor}` : "",
    "",
    `## What they asked for (${REQUEST_FILE}, as it is now)`,
    "",
    requestText?.body.trim() || "(empty)",
    "",
    `## What people may be told (${SHARE_FILE}: this text, and nothing beyond it)`,
    "",
    share?.body.trim() || "(not written)",
    "",
    "## Whom to leave alone",
    "",
    employers.length ? `Anyone who works where the asking side works (${employers.join(", ")}), as with members, unless the request says otherwise.` : "Anyone who works where the asking side works, as with members, unless the request says otherwise.",
    reached.length ? `Members Harper already reached for it, who hear nothing more from here: ${reached.map(card => `${card.name || card.ref} (${card.personId})`).join(", ")}.` : "",
  ];
  if (request.home.kind === "room") {
    const room = await loadRoom(store, request.home.id);
    const files = (await store.listFiles(roomFolder(request.home.id))).filter(file => file.path === roomFile(request.home.id, ROOM_FILE) || file.path.startsWith(`${roomFolder(request.home.id)}files/`));
    lines.push("", `## The team's room: ${room?.name ?? ""}`, "", `Members: ${askers.map(card => `${card.name || card.ref}${card.email ? ` <${card.email}>` : ""}`).join(", ")}`);
    for (const file of files) lines.push("", `### ${file.path.slice(roomFolder(request.home.id).length)}`, "", file.body.trim());
  }
  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

/**
 * What the search has for the asker so far: replaces SEARCH.md and wakes their Harper to bring it to them. `by` is the
 * account the write is recorded under (the asker's, when the search has none of its own).
 */
export async function writeFound(store: ConnectionStore, args: { requestId: string; text: string; by: string }): Promise<{ wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle?.request.widenedAt && !bundle?.request.hiring) throw new ConnectionError("Nobody is looked for beyond the members on that request (find_people with look_further starts it).");
  if (bundle.request.closedAt) throw new ConnectionError("That request is closed.");
  if (!args.text.trim()) throw new ConnectionError("What was found needs words.");
  const before = (await store.readFile(requestFile(bundle.request.id, FOUND_FILE)))?.body ?? "";
  await replaceFile(store, requestFile(bundle.request.id, FOUND_FILE), args.text.trim(), args.by);
  await store.addFact({ kind: "found_more", requestId: bundle.request.id, actorId: args.by, info: before ? { changes: docChanges(before, args.text.trim()) } : {} });
  return { wakes: [{ personId: bundle.request.madeBy, kind: "found_more", requestId: bundle.request.id, otherId: null }] };
}
