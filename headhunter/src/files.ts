// A wake works in a folder of its own: the runner takes out of the database every file the
// desk may read, writes the system records next to them, lets the model work with ordinary
// file tools, and afterwards puts back only the files this desk may write that changed.
// Wakes of different desks, in one runner or several, never share a folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DESK_SRC } from "./config.js";
import { fileAccess, PERSON_SYSTEM_FILES, REVIEW_SYSTEM_FILES, SEARCH_SYSTEM_FILES } from "./guard.js";
import { writeLinkedThreads, writeSystemFiles } from "./render.js";
import { type DeskId, REVIEW_DESK, type Store } from "./store.js";

export type DeskView = {
  root: string;
  desk: DeskId;
  linked: Set<string>; // a person: searches that asked about them; a search: people it is talking with
  snapshot: Map<string, string>; // the files as they were taken out
};

// What a desk can see, as path prefixes in the database.
function readablePrefixes(desk: DeskId, linked: Set<string>) {
  const kind = desk.split("/")[0];
  const others = [...linked].map((l) => `${kind === "searches" ? "people" : "searches"}/${l}/`);
  return [`${desk}/`, "playbook/", ...(kind === "searches" ? ["library/"] : []), ...others];
}

export async function openView(store: Store, desk: DeskId, now: Date, root?: string): Promise<DeskView> {
  const dir = root ?? fs.mkdtempSync(path.join(os.tmpdir(), "harper-wake-"));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, desk), { recursive: true });
  // The guides are copied in so that Harper reads them by the paths they use for themselves.
  fs.cpSync(DESK_SRC, path.join(dir, "desk"), { recursive: true });
  const id = desk.split("/")[1];
  const linked = new Set<string>(
    desk.startsWith("people/") ? (await store.linksOfPerson(id)).map((l) => l.search) : desk.startsWith("searches/") ? (await store.linksOfSearch(id)).map((l) => l.person) : [],
  );
  const snapshot = new Map<string, string>();
  const known = desk.startsWith("searches/") ? await store.matchingFiles() : desk.startsWith("people/") ? await store.openingFiles() : desk === REVIEW_DESK ? await store.filesChangedSince(await lastReview(store)) : [];
  for (const files of [...(await Promise.all(readablePrefixes(desk, linked).map((p) => store.filesUnder(p)))), known]) {
    for (const f of files) {
      if (fileAccess(linked, desk, f.path) === "none") continue;
      const file = path.join(dir, f.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, f.body);
      // The file's time is when it was last written, so "changed 3 days ago" stays true.
      const at = new Date(f.updated_at);
      fs.utimesSync(file, at, at);
      snapshot.set(f.path, f.body);
    }
  }
  const view = { root: dir, desk, linked, snapshot };
  await writeSystemFiles(store, view, now);
  await writeLinkedThreads(store, view);
  return view;
}

// The start of what a review looks back on: the last one, or everything.
export async function lastReview(store: Store) {
  return (await store.lastWake(REVIEW_DESK))?.at ?? new Date(0).toISOString();
}

function walk(root: string, rel = ""): string[] {
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const child = path.join(rel, e.name);
    return e.isDirectory() ? walk(root, child) : [child];
  });
}

function isSystemFile(desk: DeskId, rel: string) {
  const segs = rel.split(path.sep);
  if (segs.length !== 3) return false;
  return (desk.startsWith("searches/") ? SEARCH_SYSTEM_FILES : desk === REVIEW_DESK ? REVIEW_SYSTEM_FILES : PERSON_SYSTEM_FILES).has(segs[2]);
}

// Puts back what the wake changed among the files this desk may write. Returns the paths.
export async function saveView(store: Store, view: DeskView, at: string, wakeId?: string) {
  const changed: string[] = [];
  const writable = (rel: string) => fileAccess(view.linked, view.desk, rel) === "rw" && !isSystemFile(view.desk, rel);
  const present = new Set<string>();
  for (const rel of walk(view.root)) {
    if (rel.startsWith(`desk${path.sep}`) || !writable(rel)) continue;
    present.add(rel);
    const body = fs.readFileSync(path.join(view.root, rel), "utf8");
    if (view.snapshot.get(rel) === body) continue;
    await store.writeFile(rel, body, at, wakeId);
    view.snapshot.set(rel, body);
    changed.push(rel);
  }
  for (const rel of [...view.snapshot.keys()]) {
    if (present.has(rel) || !writable(rel)) continue;
    await store.deleteFile(rel, at, wakeId);
    view.snapshot.delete(rel);
    changed.push(rel);
  }
  return changed;
}

// A file written by a tool during the wake: it goes to the database at once (another desk
// may be woken by the same call and must find it) and into this wake's folder if the desk
// can see it there.
export async function writeThrough(store: Store, view: DeskView, rel: string, body: string, at: string, wakeId?: string) {
  await store.writeFile(rel, body, at, wakeId);
  if (fileAccess(view.linked, view.desk, rel) !== "none") {
    const file = path.join(view.root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    view.snapshot.set(rel, body);
  }
}

export function closeView(view: DeskView) {
  fs.rmSync(view.root, { recursive: true, force: true });
}
