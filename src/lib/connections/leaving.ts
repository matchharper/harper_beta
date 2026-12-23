/**
 * What happens to requests, asks and rooms when a person deletes their account.
 *
 * Their requests end, so nobody goes on waiting for an answer that cannot come (people who said yes are told), what
 * others asked them is answered not now, so nobody decides to meet someone who is gone, they leave their rooms, and
 * what others were matched against (MATCHING.md) and what their page was divided into are deleted. What already
 * crossed stays in the other people's records, as mail already sent would.
 */
import { answerAsk, asksFor, closeRequest, matchingPath, requestsAt, type Wake } from "./requests";
import { deleteCategories } from "./categories";
import { deleteFoundState } from "./found";
import { leaveRoom, roomsOf } from "./rooms";
import { turnConnectionsOff } from "./store";
import type { ConnectionStore } from "./types";

export async function leaveConnections(store: ConnectionStore, personId: string): Promise<Wake[]> {
  const wakes: Wake[] = [];
  const close = async (home: { kind: "person" | "room"; id: string }) => {
    for (const { request } of await requestsAt(store, home))
      if (!request.closedAt) wakes.push(...(await closeRequest(store, { requestId: request.id, actorId: personId, why: "" })).wakes);
  };
  await close({ kind: "person", id: personId });
  for (const { request, pair } of await asksFor(store, personId))
    if (!request.closedAt && !pair.connectedAt && pair.decision !== "pass" && pair.answer !== "no")
      wakes.push(...(await answerAsk(store, { requestId: request.id, personId, answer: "no", by: "person", note: "" })).wakes);
  for (const room of await roomsOf(store, personId)) {
    // A room's requests go on with whoever is left in it.
    if (room.members.size === 1) await close({ kind: "room", id: room.id });
    await leaveRoom(store, { roomId: room.id, personId, gone: true });
  }
  await store.deleteFile(matchingPath(personId));
  await deleteCategories(store, personId);
  await deleteFoundState(store, personId);
  for (const folder of ["held", "told"]) for (const file of await store.listFiles(`${folder}/${personId}/`)) await store.deleteFile(file.path);
  await turnConnectionsOff(store, personId);
  return wakes.filter(wake => wake.personId !== personId);
}
