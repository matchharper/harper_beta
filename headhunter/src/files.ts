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
import { type DeskId, hashOf, isPool, refsIn, REVIEW_DESK, type Store } from "./store.js";

export type DeskView = {
  root: string;
  desk: DeskId;
  linked: Set<string>; // a person: searches that asked about them; a search: people it is talking with, and the company's other searches as `searches/<id>`
  snapshot: Map<string, string>; // the files as they were taken out, by the hash of their text
  own?: string; // a person's desk: their file in pool/
  request?: string; // a search's desk: the request it works, when a member asked for it in their own conversation
};

// What a desk can see, as path prefixes in the database.
function readablePrefixes(desk: DeskId, linked: Set<string>) {
  const kind = desk.split("/")[0];
  const others = [...linked].map((l) => (l.includes("/") ? `${l}/` : `${kind === "searches" ? "people" : "searches"}/${l}/`));
  return [`${desk}/`, "playbook/", ...(kind === "searches" ? ["library/", "pool/"] : []), ...others];
}

export async function openView(store: Store, desk: DeskId, now: Date, root?: string): Promise<DeskView> {
  const dir = root ?? fs.mkdtempSync(path.join(os.tmpdir(), "harper-wake-"));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, desk), { recursive: true });
  // The guides are copied in so that Harper reads them by the paths they use for themselves.
  fs.cpSync(DESK_SRC, path.join(dir, "desk"), { recursive: true });
  const id = desk.split("/")[1];
  const linked = new Set<string>(
    desk.startsWith("people/")
      ? (await store.linksOfPerson(id)).map((l) => l.search)
      : desk.startsWith("searches/")
        ? [...(await store.linksOfSearch(id)).map((l) => l.person), ...(await store.sameCompany(id)).map((s) => `searches/${s.id}`)]
        : [],
  );
  const snapshot = new Map<string, string>();
  const person = desk.startsWith("people/") ? await store.person(id) : null;
  const ownFile = person ? await store.poolFileOf(person) : null;
  const own = ownFile?.path;
  const groups = await Promise.all([
    store.filesUnder(...readablePrefixes(desk, linked), ...(own ? [own] : [])),
    desk.startsWith("searches/") ? store.matchingFiles() : desk.startsWith("people/") ? store.openingFiles() : desk === REVIEW_DESK ? lastReview(store).then((at) => store.filesChangedSince(at)) : [],
  ]);
  for (const files of groups) {
    for (const f of files) {
      if (fileAccess(linked, desk, f.path, own) === "none") continue;
      const file = path.join(dir, f.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, f.body);
      // The file's time is when it was last written, so "changed 3 days ago" stays true.
      const at = new Date(f.updated_at);
      fs.utimesSync(file, at, at);
      snapshot.set(f.path, hashOf(f.body));
    }
  }
  const request = desk.startsWith("searches/") ? (await store.search(id))?.requestId : undefined;
  const view = { root: dir, desk, linked, snapshot, own, request };
  await Promise.all([writeSystemFiles(store, view, now), writeLinkedThreads(store, view)]);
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

// Puts back what the wake changed among the files this desk may write: the paths saved, and, in
// words, what was not and why. Other wakes write in `pool/` and `library/` too, so a file someone
// else has changed since it was taken out is not written over: their text is put in the folder for
// this wake to bring together with its own.
export async function saveView(store: Store, view: DeskView, at: string, wakeId?: string): Promise<{ saved: string[]; notes: string[] }> {
  const writable = (rel: string) => fileAccess(view.linked, view.desk, rel, view.own) === "rw" && !isSystemFile(view.desk, rel);
  const bodies = new Map<string, string>();
  for (const rel of walk(view.root)) if (!rel.startsWith(`desk${path.sep}`) && writable(rel)) bodies.set(rel, fs.readFileSync(path.join(view.root, rel), "utf8"));
  const changes = [
    ...[...bodies].filter(([rel, body]) => view.snapshot.get(rel) !== hashOf(body)).map(([rel, body]) => ({ path: rel, body: body as string | null, was: view.snapshot.get(rel) ?? "" })),
    ...[...view.snapshot.keys()].filter((rel) => !bodies.has(rel) && writable(rel)).map((rel) => ({ path: rel, body: null, was: view.snapshot.get(rel)! })),
  ];
  const clashes = await store.writeFiles(changes, at, wakeId);
  const put = (rel: string, body: string) => {
    const file = path.join(view.root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  const saved: string[] = [];
  const notes: string[] = [];
  for (const c of changes) {
    const clash = clashes.find((x) => x.path === c.path);
    if (!clash) {
      if (c.body === null) view.snapshot.delete(c.path);
      else view.snapshot.set(c.path, hashOf(c.body));
      saved.push(c.path);
      if (c.body !== null && !c.was && isPool(c.path) && !refsIn(c.body).length) notes.push(`${c.path} is saved, but no page or id of theirs stands right under its title, so a later search that meets this person will not know the file is about them.`);
    } else if (clash.other) {
      const { path: other, body } = clash.other;
      // Their file as it is now, unless this wake has been writing in it.
      const mine = bodies.get(other);
      if (mine === undefined || view.snapshot.get(other) === hashOf(mine)) {
        put(other, body);
        view.snapshot.set(other, hashOf(body));
      }
      notes.push(`${c.path} is not saved: ${other} is already about this person. It is in your folder; bring what you learned into it and remove ${c.path}.`);
    } else if (clash.now === null) {
      view.snapshot.delete(c.path);
      notes.push(`${c.path} is not saved: another wake removed it while you were working. If what you have still belongs there, it is saved with your next command; if not, remove it.`);
    } else {
      view.snapshot.set(c.path, hashOf(clash.now));
      if (c.body === null) notes.push(`${c.path} is not removed: another wake changed it while you were working. It is at ${put(c.path, clash.now)} again.`);
      else notes.push(`${c.path} is not saved: another wake changed it while you were working. Its text is at ${put(path.join(".changed", c.path), clash.now)}. Bring the two together in ${c.path}; it is saved with your next command.`);
    }
  }
  return { saved, notes };
}

// A file written by a tool during the wake: it goes to the database at once (another desk
// may be woken by the same call and must find it) and into this wake's folder if the desk
// can see it there.
export async function writeThrough(store: Store, view: DeskView, rel: string, body: string, at: string, wakeId?: string) {
  await store.writeFile(rel, body, at, wakeId);
  if (fileAccess(view.linked, view.desk, rel, view.own) !== "none") {
    const file = path.join(view.root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    view.snapshot.set(rel, hashOf(body));
  }
}

export function closeView(view: DeskView) {
  fs.rmSync(view.root, { recursive: true, force: true });
}
