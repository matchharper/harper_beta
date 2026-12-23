/**
 * Which store the connections code uses, and who has connections turned on.
 *
 * Production builds use the Supabase tables. Every other build uses a local folder, so development and
 * evaluation runs never write requests, rooms or facts to the production database the dev server points at.
 */
import path from "node:path";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { CONNECTIONS_AVAILABLE, type ConnectionStore } from "./types";

export { CONNECTIONS_AVAILABLE };

/**
 * Kept on globalThis: one process can hold this module more than once (a test runner's two module graphs, the dev
 * server's separate route bundles), and all of them must see the same override.
 */
const OVERRIDE = Symbol.for("harper.connections.store");
const held = globalThis as unknown as Record<symbol, ConnectionStore | null | undefined>;
let local: ConnectionStore | null = null;

/** Tests and evaluation runs put their own store here (a temporary folder); null restores the default. */
export function setConnectionStore(store: ConnectionStore | null) {
  held[OVERRIDE] = store;
}

/** Where the local store keeps its files. `.local/` is git-ignored. */
export function localConnectionsRoot() {
  return process.env.HARPER_CONNECTIONS_DIR || path.join(process.cwd(), ".local", "connections");
}

export async function connectionStore(admin: TalentAdminClient): Promise<ConnectionStore> {
  const override = held[OVERRIDE];
  if (override) return override;
  if (process.env.NODE_ENV === "production") {
    const { SupabaseConnectionStore } = await import("./supabaseStore");
    return new SupabaseConnectionStore(admin);
  }
  if (!local) {
    const { LocalConnectionStore } = await import("./localStore");
    local = new LocalConnectionStore(localConnectionsRoot());
  }
  return local;
}

const onPath = (personId: string) => `on/${personId}`;

/**
 * Whether this person has connections: the new folders, tools, prompt sections and screens. On the dev server
 * (`next dev`) every account does, so what is being built shows whoever signs in. Scripts, evaluations and tests run
 * outside Next and go by the store's list (scripts/connections.ts). Who can be found and asked is always that list
 * (peopleWithConnections): the dev server reads the production members, and none of them may be asked from here.
 */
export async function connectionsOn(admin: TalentAdminClient, personId: string | null | undefined): Promise<boolean> {
  if (!CONNECTIONS_AVAILABLE || !personId) return false;
  if (process.env.NODE_ENV === "development" && process.env.NEXT_RUNTIME) return true;
  const store = await connectionStore(admin);
  return (await store.readFile(onPath(personId))) !== null;
}

export async function turnConnectionsOn(store: ConnectionStore, personId: string, note = "") {
  if (!(await store.readFile(onPath(personId)))) await store.writeFile(onPath(personId), note, null, null);
}

export async function turnConnectionsOff(store: ConnectionStore, personId: string) {
  await store.deleteFile(onPath(personId));
}

/** Everyone turned on in the store: the people `find_people` may return. */
export async function peopleWithConnections(store: ConnectionStore): Promise<string[]> {
  return (await store.listFiles("on/")).map(file => file.path.slice("on/".length));
}
