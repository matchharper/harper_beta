/**
 * People Harper writes to who are not members: someone the asker named, someone a person who was asked pointed to,
 * someone a wider search found. Here they are called guests.
 *
 * A guest is known by one mail address and lives in the connections store only: no account, no profile row, nothing
 * in the tables members are counted in. They never have to sign up. Everything between Harper and a guest is one
 * mail thread, kept here, and they have a Harper of their own for it (src/lib/career/harper/guestTurn.ts): a run that
 * sees only the requests that reached them, as a member's Harper does for a member. So the boundary between two
 * people is the same whether or not the other one is a member, and a guest's reply by mail is their own word: it is
 * what lets their Harper say yes for them.
 *
 * Their id is made from the address, in the shape of the ids members have, so every place that takes a person's id
 * takes theirs, and a lookup among members finds nobody.
 *
 * What protects a guest from Harper is Harper's own judgment and their word. Whether a request is worth a mail to
 * them is judged each time by the Harper on their side, which reads every mail that went to them and what came back
 * (guestTurn.ts, the skill outside-people): no count and no waiting time is kept in code (Hojin, 2026-12-22). One word
 * of theirs ("unsubscribe", or asking not to be written to) ends it for good, also for the other mail Harper sends to
 * people outside (the shared list `external_contact_suppressions`).
 */
import { createHash, randomBytes } from "node:crypto";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { guestReplyAddress } from "./guestAddress";
import { StoreConflict, type ConnectionStore } from "./types";

export { guestReplyAddress };

export type Guest = {
  id: string;
  email: string;
  name: string | null;
  /** The token of their reply address (guestAddress.ts). */
  token: string;
  /** The language Harper first writes to them in, and the time zone their times are shown in: the asker's, until they say otherwise. */
  locale: string | null;
  timeZone: string | null;
  addedAt: string;
  /** The member whose request first reached them. */
  addedBy: string | null;
  /** When they asked not to be written to again. */
  stoppedAt: string | null;
};

/** One entry of the thread between Harper and a guest. A notice is what woke Harper; it was never sent to anyone. */
export type GuestMail = {
  at: string;
  from: "harper" | "guest" | "notice";
  subject: string;
  text: string;
  /** The mail's Message-ID, to keep the thread together in their mail program. */
  messageId: string | null;
  /** A mail of theirs that came from another address than the one Harper wrote to. */
  sender?: string;
  /** Harper's mail: "sent", "recorded" (this build sends nothing to guests, or theirs is a test address) or "failed". */
  delivery?: "sent" | "recorded" | "failed";
  /** What makes the same mail or notice count once: a mail job's id, a wake's key. */
  key: string;
};

const guestPath = (id: string) => `guests/${id}`;
const tokenPath = (token: string) => `guest-tokens/${token}`;
const mailFolder = (id: string) => `guest-mail/${id}/`;

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

/** A mail address as it is compared and stored; null when it is not one. */
export function mailAddress(value: unknown): string | null {
  const address = typeof value === "string" ? value.trim().toLowerCase() : "";
  return ADDRESS.test(address) ? address : null;
}

/** A guest's id: made from the address, in the shape of a member's id. */
export function guestIdOf(email: string) {
  const hex = createHash("sha256").update(`harper-guest:${email.trim().toLowerCase()}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function guestById(store: ConnectionStore, id: string | null | undefined): Promise<Guest | null> {
  if (!id) return null;
  const file = await store.readFile(guestPath(id));
  return file ? JSON.parse(file.body) as Guest : null;
}

export async function guestByToken(store: ConnectionStore, token: string): Promise<Guest | null> {
  const file = await store.readFile(tokenPath(token));
  return file ? guestById(store, file.body.trim()) : null;
}

/** The guest with this address, made now when Harper has not written to it before. */
export async function guestFor(store: ConnectionStore, args: { email: string; name?: string | null; locale?: string | null; timeZone?: string | null; addedBy: string | null }): Promise<Guest> {
  const id = guestIdOf(args.email);
  const known = await guestById(store, id);
  if (known) return known;
  const guest: Guest = {
    id, email: args.email.trim().toLowerCase(), name: args.name?.trim() || null, token: randomBytes(16).toString("hex"),
    locale: args.locale ?? null, timeZone: args.timeZone ?? null, addedAt: new Date().toISOString(), addedBy: args.addedBy, stoppedAt: null,
  };
  try {
    await store.writeFile(guestPath(id), JSON.stringify(guest), null, args.addedBy);
  } catch (error) {
    if (!(error instanceof StoreConflict)) throw error;
    return (await guestById(store, id))!; // Two requests reached the same address at once.
  }
  await store.writeFile(tokenPath(guest.token), id, null, null);
  return guest;
}

/** They asked not to be written to: nothing more goes to this address. */
export async function stopGuest(store: ConnectionStore, guest: Guest, now: Date = new Date()): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const file = await store.readFile(guestPath(guest.id));
    if (!file) return;
    const current = JSON.parse(file.body) as Guest;
    if (current.stoppedAt) return;
    try {
      await store.writeFile(guestPath(guest.id), JSON.stringify({ ...current, stoppedAt: now.toISOString() }), file.revision, null);
      return;
    } catch (error) {
      if (!(error instanceof StoreConflict)) throw error;
    }
  }
}

// --- the thread -------------------------------------------------------------------------------------------------

/** The thread between Harper and a guest, oldest first. */
export async function guestMails(store: ConnectionStore, guestId: string): Promise<GuestMail[]> {
  return (await store.listFiles(mailFolder(guestId))).map(file => JSON.parse(file.body) as GuestMail).sort((a, b) => a.at.localeCompare(b.at));
}

const keyName = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 24);

/** Adds an entry to the thread. False when one with the same key is already there: the same mail or wake came twice. */
export async function addGuestMail(store: ConnectionStore, guestId: string, mail: GuestMail): Promise<boolean> {
  try {
    // The thread is read in the order of `at`: an entry never sorts before the one that was there when it was added.
    const last = (await guestMails(store, guestId)).at(-1)?.at;
    const at = last && mail.at <= last ? new Date(Date.parse(last) + 1).toISOString() : mail.at;
    await store.writeFile(`${mailFolder(guestId)}${keyName(mail.key)}`, JSON.stringify({ ...mail, at }), null, null);
    return true;
  } catch (error) {
    if (error instanceof StoreConflict) return false;
    throw error;
  }
}

/** Sets how Harper's mail went, once the mail service answered. */
export async function markGuestMail(store: ConnectionStore, guestId: string, key: string, change: Pick<GuestMail, "delivery" | "messageId">): Promise<void> {
  const path = `${mailFolder(guestId)}${keyName(key)}`;
  const file = await store.readFile(path);
  if (file) await store.writeFile(path, JSON.stringify({ ...JSON.parse(file.body) as GuestMail, ...change }), file.revision, null);
}

// --- who may be written to ---------------------------------------------------------------------------------------

/**
 * Mail to a guest goes out only from a production build: that is where their reply comes back (the reply address is
 * received by the deployed site). Anywhere else the mail is written and kept in the thread, and a reply is given by
 * hand (`scripts/connections.ts guest-reply`), so a developer's machine never writes to someone outside.
 */
export const guestMailGoesOut = () => process.env.NODE_ENV === "production";

/** An address as the stop list keeps it. The same hash as src/lib/org/agent/externalInvite.server.ts externalEmailHash; keep the two in step. */
async function stopListHash(email: string) {
  const [{ hashReplyToken }, { normalizeEmailAddress }] = await Promise.all([import("@/lib/email/security"), import("@/lib/email/parse")]);
  return hashReplyToken(`external-suppression:${normalizeEmailAddress(email) ?? email.trim().toLowerCase()}`);
}

/** Whether an address is on the list of people who told Harper to stop (shared with the other mail Harper sends outside). */
export async function onStopList(admin: TalentAdminClient, email: string): Promise<boolean> {
  const { data, error } = await (admin as any).from("external_contact_suppressions").select("email_hash").eq("email_hash", await stopListHash(email)).maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

/** Puts an address on that list: no mail Harper sends to people outside goes to it again. */
export async function putOnStopList(admin: TalentAdminClient, email: string): Promise<void> {
  if (await onStopList(admin, email)) return;
  const { error } = await (admin as any).from("external_contact_suppressions")
    .insert({ email_hash: await stopListHash(email), reason: "unsubscribed", external_intro_request_id: null });
  // 23505: another mail of theirs put it there in the meantime.
  if (error && error.code !== "23505") throw new Error(error.message);
}

/**
 * Whether a request may reach this guest at all: they have not told Harper to stop. True means it may. Whether it is
 * then worth a mail is their Harper's judgment, as it is for a member.
 */
export async function guestMayBeAsked(guest: Guest, options: { stopped: (email: string) => Promise<boolean> }): Promise<boolean> {
  return !guest.stoppedAt && !(await options.stopped(guest.email));
}

/** The member with this address, when there is one: a request to that address goes to them as a member. */
export async function memberByEmail(admin: TalentAdminClient, email: string): Promise<string | null> {
  const { data, error } = await (admin as any).from("talent_users").select("user_id,email,deleted_at")
    .ilike("email", email.replace(/[\\%_]/g, "\\$&")).limit(5);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as Array<{ user_id: string; email: string | null; deleted_at?: string | null }>)
    .filter(row => !row.deleted_at && row.email?.trim().toLowerCase() === email.trim().toLowerCase());
  return rows.length === 1 ? String(rows[0].user_id) : null;
}
