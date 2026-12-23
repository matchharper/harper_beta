/**
 * Rooms: a place several people share with Harper. A room has members, files, requests and one conversation.
 * Harper in a room reads only that room's files (`scope.within` in the workspace adapter), so nothing from a member's own files shows up there.
 */
import { randomUUID } from "node:crypto";
import { ConnectionError, slugOf } from "./requests";
import { ROOM_KINDS, foldRooms, roomCan, type RoomState } from "./state";
import { StoreConflict, isRoomRole, type ConnectionStore, type RoomRole } from "./types";

export const ROOM_FILE = "ROOM.md";
export const roomFolder = (roomId: string) => `rooms/${roomId}/`;
export const roomFile = (roomId: string, name: string) => `${roomFolder(roomId)}${name}`;
export const roomMaterial = (roomId: string, name: string) => `${roomFolder(roomId)}files/${name}`;
const invitePath = (email: string, roomId: string) => `invites/${email}/${roomId}`;

export const normalizeEmail = (value: string) => value.trim().toLowerCase();

export async function loadRoom(store: ConnectionStore, roomId: string): Promise<RoomState | null> {
  return foldRooms(await store.facts({ roomId, kinds: ROOM_KINDS })).get(roomId) ?? null;
}

/** The rooms this person is a member of, newest first. */
export async function roomsOf(store: ConnectionStore, personId: string): Promise<RoomState[]> {
  const mine = await store.facts({ personId, kinds: ["room_joined"] });
  const ids = [...new Set(mine.flatMap(fact => (fact.roomId ? [fact.roomId] : [])))];
  if (!ids.length) return [];
  const rooms = foldRooms(await store.facts({ roomId: ids, kinds: ROOM_KINDS }));
  return ids.flatMap(id => {
    const room = rooms.get(id);
    return room && room.members.has(personId) ? [room] : [];
  }).reverse();
}

export async function roomBySlug(store: ConnectionStore, personId: string, slug: string): Promise<RoomState | null> {
  return (await roomsOf(store, personId)).find(room => room.slug === slug) ?? null;
}

/** Creates a room and makes its creator the first member. The folder name comes from the room's name. */
export async function makeRoom(store: ConnectionStore, args: { name: string; actorId: string }): Promise<RoomState> {
  const name = args.name.trim();
  const base = slugOf(name, 40);
  if (!base) throw new ConnectionError("A room needs a name.");
  const roomId = randomUUID();
  for (let attempt = 1; attempt <= 50; attempt++) {
    const slug = attempt === 1 ? base : `${base}-${attempt}`;
    const made = await store.addFact({ kind: "room_made", roomId, actorId: args.actorId, info: { slug, name }, key: `room:${slug}` });
    if (!made) continue;
    await store.addFact({ kind: "room_joined", roomId, personId: args.actorId, actorId: args.actorId });
    return (await loadRoom(store, roomId))!;
  }
  throw new ConnectionError("That room name is taken; choose another.");
}

async function memberRoom(store: ConnectionStore, roomId: string, personId: string) {
  const room = await loadRoom(store, roomId);
  if (!room || !room.members.has(personId)) throw new ConnectionError("That room does not exist.");
  return room;
}

/** The room, for a member who may change it: not one who is there only to read. */
async function writerRoom(store: ConnectionStore, roomId: string, personId: string) {
  const room = await memberRoom(store, roomId, personId);
  if (!roomCan(room.roles.get(personId)).write) throw new ConnectionError("A viewer of a room reads it and does not change it.");
  return room;
}

/** The room, for one of its owners: they decide who is in it. */
async function ownerRoom(store: ConnectionStore, roomId: string, personId: string) {
  const room = await memberRoom(store, roomId, personId);
  if (!roomCan(room.roles.get(personId)).members) throw new ConnectionError("Only an owner of the room decides who is in it.");
  return room;
}

const owners = (room: RoomState) => [...room.roles].filter(([, role]) => role === "owner").map(([personId]) => personId);

export async function renameRoom(store: ConnectionStore, args: { roomId: string; actorId: string; name: string }): Promise<RoomState> {
  await writerRoom(store, args.roomId, args.actorId);
  const name = args.name.trim();
  if (!name) throw new ConnectionError("A room needs a name.");
  await store.addFact({ kind: "room_renamed", roomId: args.roomId, actorId: args.actorId, info: { name } });
  return (await loadRoom(store, args.roomId))!;
}

/** An address as it can stand in a stored path: what mail addresses use in practice, without a slash or "..". */
const EMAIL = /^[a-z0-9_%+'-]+(\.[a-z0-9_%+'-]+)*@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/**
 * An owner invites an address to a room, with the role they will have in it. The invitation waits at
 * invites/<email>/<room id> until someone signs in with that address (`acceptInvites`). Returns false when that
 * address is already waiting. Someone who joined and left, or whose invitation was used or taken back, can be invited
 * again: each invitation is a fact of its own.
 */
export async function inviteToRoom(store: ConnectionStore, args: { roomId: string; actorId: string; email: string; role?: RoomRole }): Promise<{ room: RoomState; invited: boolean }> {
  const room = await ownerRoom(store, args.roomId, args.actorId);
  const email = normalizeEmail(args.email);
  if (!EMAIL.test(email)) throw new ConnectionError(`"${args.email}" is not an email address.`);
  if (room.invited.includes(email)) return { room, invited: false };
  const before = (await store.facts({ roomId: room.id, kinds: ["room_invited"] })).filter(fact => fact.info.email === email).length;
  // The file is what lets them in, so it is there before the invitation is recorded.
  try {
    await store.writeFile(invitePath(email, room.id), "", null, args.actorId);
  } catch (error) {
    if (!(error instanceof StoreConflict)) throw error;
  }
  const role = isRoomRole(args.role) ? args.role : "admin";
  const fact = await store.addFact({ kind: "room_invited", roomId: room.id, actorId: args.actorId, info: { email, role }, key: `invite:${room.id}:${email}:${before}` });
  if (!fact) return { room, invited: false };
  return { room: (await loadRoom(store, room.id))!, invited: true };
}

/** An owner takes back an invitation nobody used yet: that address no longer gets in. */
export async function cancelInvite(store: ConnectionStore, args: { roomId: string; actorId: string; email: string }): Promise<void> {
  const room = await ownerRoom(store, args.roomId, args.actorId);
  const email = normalizeEmail(args.email);
  if (!room.invited.includes(email)) throw new ConnectionError("That invitation is no longer waiting.");
  // The file goes first: once it is gone the address cannot join, whatever happens to the record of it.
  await store.deleteFile(invitePath(email, room.id));
  await store.addFact({ kind: "room_uninvited", roomId: room.id, actorId: args.actorId, info: { email } });
}

/** Whether a room is waiting for this address. */
export async function isInvited(store: ConnectionStore, email: string | null | undefined): Promise<boolean> {
  const address = normalizeEmail(email ?? "");
  return Boolean(address) && (await store.listFiles(`invites/${address}/`)).length > 0;
}

/** Joins every room that invited this address. Called when the person's rooms are read. */
export async function acceptInvites(store: ConnectionStore, args: { personId: string; email: string | null | undefined }): Promise<RoomState[]> {
  const email = normalizeEmail(args.email ?? "");
  if (!email) return [];
  const waiting = await store.listFiles(`invites/${email}/`);
  const joined: RoomState[] = [];
  for (const file of waiting) {
    const roomId = file.path.slice(`invites/${email}/`.length);
    const room = await loadRoom(store, roomId);
    if (room) {
      // A member who was invited once more stays where they were; the invitation is used up either way.
      await store.addFact({ kind: "room_joined", roomId, personId: args.personId, actorId: args.personId, info: { email, role: room.invites.get(email)?.role ?? "admin" } });
      if (!room.members.has(args.personId)) joined.push((await loadRoom(store, roomId))!);
    }
    await store.deleteFile(file.path);
  }
  return joined;
}

/** A room always has an owner: its last one stays one until another member is. */
function keepsAnOwner(room: RoomState, personId: string) {
  if (room.roles.get(personId) === "owner" && owners(room).length === 1)
    throw new ConnectionError("This is the room's only owner. Make another member an owner first.");
}

/** An owner changes what a member may do. */
export async function setRoomRole(store: ConnectionStore, args: { roomId: string; actorId: string; personId: string; role: RoomRole }): Promise<void> {
  const room = await ownerRoom(store, args.roomId, args.actorId);
  if (!isRoomRole(args.role)) throw new ConnectionError("A role is owner, admin or viewer.");
  if (!room.members.has(args.personId)) throw new ConnectionError("That person is not in the room.");
  if (room.roles.get(args.personId) === args.role) return;
  if (args.role !== "owner") keepsAnOwner(room, args.personId);
  await store.addFact({ kind: "room_role_set", roomId: room.id, personId: args.personId, actorId: args.actorId, info: { role: args.role } });
}

/** An owner takes another member out of the room. What that member decided for the room's requests stays. */
export async function removeMember(store: ConnectionStore, args: { roomId: string; actorId: string; personId: string }): Promise<void> {
  const room = await ownerRoom(store, args.roomId, args.actorId);
  if (args.personId === args.actorId) throw new ConnectionError("Leaving the room is how a member takes themselves out.");
  if (!room.members.has(args.personId)) throw new ConnectionError("That person is not in the room.");
  await store.addFact({ kind: "room_left", roomId: room.id, personId: args.personId, actorId: args.actorId });
}

/**
 * A member leaves. The last member stays, and so does the only owner while others are in the room. `gone`: their
 * account is being deleted, so they leave all the same, and the member who has been there longest owns the room after them.
 */
export async function leaveRoom(store: ConnectionStore, args: { roomId: string; personId: string; gone?: boolean }) {
  const room = await memberRoom(store, args.roomId, args.personId);
  if (!args.gone) {
    if (room.members.size === 1) throw new ConnectionError("The last member cannot leave a room.");
    keepsAnOwner(room, args.personId);
  } else if (room.roles.get(args.personId) === "owner" && owners(room).length === 1) {
    const [next] = [...room.members].filter(([personId]) => personId !== args.personId).sort((a, b) => a[1].localeCompare(b[1]));
    if (next) await store.addFact({ kind: "room_role_set", roomId: room.id, personId: next[0], actorId: args.personId, info: { role: "owner" } });
  }
  await store.addFact({ kind: "room_left", roomId: args.roomId, personId: args.personId, actorId: args.personId });
}
