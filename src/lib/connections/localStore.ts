/**
 * The local-development store: a folder of real files. Markdown files sit under `files/` exactly at their stored
 * path, so `ls` and `cat` show what Harper reads; facts and room messages are JSON lines.
 * A file edited by hand is picked up: its revision moves when its content no longer matches what was recorded.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StoreConflict, type ConnectionStore, type Fact, type FactFilter, type NewFact, type RoomMessage, type StoredFile } from "./types";

type Recorded = { revision: number; hash: string; updatedAt: string; updatedBy: string | null };

const hashOf = (body: string) => createHash("sha1").update(body).digest("hex");

function safeRelative(stored: string) {
  const parts = stored.split("/");
  if (!stored || parts.some(part => !part || part === "." || part === ".."))
    throw new Error(`"${stored}" is not a stored path.`);
  return parts.join(path.sep);
}

export class LocalConnectionStore implements ConnectionStore {
  constructor(private readonly root: string) {}

  private filePath(stored: string) {
    return path.join(this.root, "files", safeRelative(stored));
  }
  private get revisionsPath() {
    return path.join(this.root, "revisions.json");
  }
  private get ledgerPath() {
    return path.join(this.root, "ledger.jsonl");
  }
  private get messagesPath() {
    return path.join(this.root, "room-messages.jsonl");
  }

  /** One writer at a time across processes: the lock is a directory, which the OS creates atomically. */
  private locked<T>(work: () => T): T {
    fs.mkdirSync(this.root, { recursive: true });
    const lock = path.join(this.root, ".lock");
    const deadline = Date.now() + 5000;
    for (;;) {
      try {
        fs.mkdirSync(lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        // A lock left by a stopped process is removed after a few seconds.
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > 4000) fs.rmdirSync(lock);
        } catch {}
        if (Date.now() > deadline) throw new Error("The local connections store stayed locked.");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
      }
    }
    try {
      return work();
    } finally {
      try {
        fs.rmdirSync(lock);
      } catch {}
    }
  }

  private revisions(): Record<string, Recorded> {
    try {
      return JSON.parse(fs.readFileSync(this.revisionsPath, "utf8")) as Record<string, Recorded>;
    } catch {
      return {};
    }
  }
  private saveRevisions(all: Record<string, Recorded>) {
    const next = `${this.revisionsPath}.${process.pid}.tmp`;
    fs.writeFileSync(next, JSON.stringify(all, null, 1));
    fs.renameSync(next, this.revisionsPath);
  }

  /** The file with its revision, counting an edit made outside this store as a new revision. */
  private stat(stored: string, all: Record<string, Recorded>): { file: StoredFile | null; moved: boolean } {
    let body: string;
    try {
      body = fs.readFileSync(this.filePath(stored), "utf8");
    } catch {
      return { file: null, moved: false };
    }
    const recorded = all[stored];
    const hash = hashOf(body);
    if (recorded && recorded.hash === hash)
      return { file: { path: stored, body, revision: recorded.revision, updatedAt: recorded.updatedAt, updatedBy: recorded.updatedBy }, moved: false };
    const updatedAt = fs.statSync(this.filePath(stored)).mtime.toISOString();
    all[stored] = { revision: (recorded?.revision ?? 0) + 1, hash, updatedAt, updatedBy: null };
    return { file: { path: stored, body, revision: all[stored].revision, updatedAt, updatedBy: null }, moved: true };
  }

  async readFile(stored: string) {
    return this.locked(() => {
      const all = this.revisions();
      const { file, moved } = this.stat(stored, all);
      if (moved) this.saveRevisions(all);
      return file;
    });
  }

  async listFiles(prefix: string) {
    return this.locked(() => {
      const base = path.join(this.root, "files");
      const found: string[] = [];
      const walk = (folder: string) => {
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(folder, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const full = path.join(folder, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.isFile() && !entry.name.startsWith(".")) found.push(path.relative(base, full).split(path.sep).join("/"));
        }
      };
      // Start from the deepest folder the prefix names, then keep only real prefix matches.
      const folder = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix.split("/").slice(0, -1).join("/");
      walk(folder ? path.join(base, safeRelative(folder)) : base);
      const all = this.revisions();
      let moved = false;
      const files = found.filter(stored => stored.startsWith(prefix)).sort().flatMap(stored => {
        const result = this.stat(stored, all);
        moved ||= result.moved;
        return result.file ? [result.file] : [];
      });
      if (moved) this.saveRevisions(all);
      return files;
    });
  }

  async writeFile(stored: string, body: string, expected: number | null, by: string | null) {
    return this.locked(() => {
      const all = this.revisions();
      const { file } = this.stat(stored, all);
      if (expected === null ? file !== null : !file || file.revision !== expected) throw new StoreConflict(stored);
      const target = this.filePath(stored);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const next = `${target}.${process.pid}.tmp`;
      fs.writeFileSync(next, body);
      fs.renameSync(next, target);
      const updatedAt = new Date().toISOString();
      all[stored] = { revision: (file?.revision ?? all[stored]?.revision ?? 0) + 1, hash: hashOf(body), updatedAt, updatedBy: by };
      this.saveRevisions(all);
      return { path: stored, body, revision: all[stored].revision, updatedAt, updatedBy: by };
    });
  }

  async deleteFile(stored: string, expected?: number) {
    this.locked(() => {
      if (expected !== undefined && this.stat(stored, this.revisions()).file?.revision !== expected) throw new StoreConflict(stored);
      try {
        fs.unlinkSync(this.filePath(stored));
      } catch {}
      const all = this.revisions();
      // The revision is kept so a file written again at this path does not reuse an old revision number.
      if (all[stored]) {
        all[stored] = { ...all[stored], hash: "" };
        this.saveRevisions(all);
      }
    });
  }

  private lines<T>(file: string): T[] {
    try {
      return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as T);
    } catch {
      return [];
    }
  }

  async addFact(fact: NewFact) {
    return this.locked(() => {
      const all = this.lines<Fact>(this.ledgerPath);
      if (fact.key && all.some(row => row.key === fact.key)) return null;
      const row: Fact = {
        id: randomUUID(),
        kind: fact.kind,
        requestId: fact.requestId ?? null,
        roomId: fact.roomId ?? null,
        personId: fact.personId ?? null,
        actorId: fact.actorId ?? null,
        body: fact.body ?? "",
        info: fact.info ?? {},
        key: fact.key ?? null,
        // Facts are read in the order written; a clock that repeats a millisecond must not reorder them.
        at: laterThan(all[all.length - 1]?.at),
      };
      fs.appendFileSync(this.ledgerPath, `${JSON.stringify(row)}\n`);
      return row;
    });
  }

  async facts(filter: FactFilter) {
    const any = (value: string | readonly string[] | undefined, actual: string | null) =>
      value === undefined || (typeof value === "string" ? actual === value : actual !== null && value.includes(actual));
    return this.lines<Fact>(this.ledgerPath).filter(row =>
      any(filter.requestId, row.requestId) && any(filter.roomId, row.roomId)
      && (filter.personId === undefined || row.personId === filter.personId)
      && (filter.actorId === undefined || row.actorId === filter.actorId)
      && (!filter.kinds || filter.kinds.includes(row.kind)));
  }

  async addRoomMessage(message: Pick<RoomMessage, "roomId" | "authorId" | "body">) {
    return this.locked(() => {
      const all = this.lines<RoomMessage>(this.messagesPath);
      const row: RoomMessage = { id: String(all.length + 1), ...message, at: laterThan(all[all.length - 1]?.at) };
      fs.appendFileSync(this.messagesPath, `${JSON.stringify(row)}\n`);
      return row;
    });
  }

  async roomMessages(roomId: string, options: { after?: string; limit?: number } = {}) {
    const after = options.after ? Number(options.after) : 0;
    const rows = this.lines<RoomMessage>(this.messagesPath).filter(row => row.roomId === roomId && Number(row.id) > after);
    return options.limit ? rows.slice(-options.limit) : rows;
  }
}

function laterThan(previous: string | undefined) {
  const now = Date.now();
  const last = previous ? Date.parse(previous) : 0;
  return new Date(now > last ? now : last + 1).toISOString();
}
