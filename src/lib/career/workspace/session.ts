/**
 * One run's view of the workspace (README "읽기와 맥락 계약"): read, write, edit and search, each
 * returning the text the model sees, plus the read ledger a whole-file write is checked against.
 */
import type { TalentContextSourceRef } from "@/lib/talentOnboarding/talentContexts";
import type { OffloadStore } from "./offloads";
import { WorkspaceError, errorText } from "./errors";
import { WorkspacePathError, formatTime, normalizePath, asFolder, ledgerKey } from "./paths";

export { ledgerKey };
import { READ_CAP_TOKENS, ReadRangeError, renderListing, windowFile, pageEntries, type FileWindow } from "./readContract";
import { PARENT_FOLDERS, adapterFor, parentListing, rootListing } from "./registry";
import { RowEditError } from "./rows";
import { toolResultEntries } from "./adapters/static";
import { searchWorkspace } from "./search";
import type { WorkspaceCallOptions, WorkspaceCoreSnapshot, WorkspaceFile, WorkspaceListPage, WorkspaceScope } from "./types";

export type WorkspaceResult = { ok: boolean; text: string; path?: string; revision?: string | null };

const NOT_FOUND = / does not exist\.$/;

function describeWritable(file: WorkspaceFile) {
  if (file.writable === "none") return "read-only";
  if (file.writable === "rows") return "written row by row";
  return "";
}

export class WorkspaceSession {
  private readonly readLedger: Map<string, string>;
  /** Files this reply wrote whole. */
  private readonly written = new Set<string>();
  /** Line ranges read so far, per path and revision; a file read to its last line enters the ledger. */
  private readonly coverage = new Map<string, { revision: string; total: number; ranges: Array<[number, number]> }>();

  constructor(
    readonly scope: WorkspaceScope,
    readonly options: { offloads: OffloadStore; ledger?: Record<string, string> },
  ) {
    this.readLedger = new Map(Object.entries(options.ledger ?? {}));
  }

  /** The run read mail or a web page; Memory rows written afterwards carry that source. */
  markExternalRead(source: TalentContextSourceRef) {
    this.scope.provenance.externalRead = true;
    if (!this.scope.provenance.sourceRefs.some(ref => ref.type === source.type && (ref.originId ?? null) === (source.originId ?? null)))
      this.scope.provenance.sourceRefs.push(source);
  }

  /** Files the starting input showed whole count as read to the end at their revision. */
  noteCoreRead(core: WorkspaceCoreSnapshot) {
    for (const file of core.files) if (file.complete && file.revision) this.readLedger.set(ledgerKey(file.path), file.revision);
  }

  /** In a run kept to one folder (scope.within), whether a path lies outside it. This run's own saved tool results stay readable. */
  private outside(path: string) {
    const within = this.scope.within;
    if (!within) return false;
    return !(path === within.slice(0, -1) || path.startsWith(within) || path === "tool-results" || path.startsWith("tool-results/"));
  }

  private callOptions(extra?: WorkspaceCallOptions): WorkspaceCallOptions {
    return { ...(extra ?? {}), offloads: this.options.offloads };
  }

  private recordCoverage(file: WorkspaceFile, window: FileWindow) {
    if (!file.revision || file.writable === "none") return;
    const key = ledgerKey(file.path);
    if (!window.totalLines) {
      this.readLedger.set(key, file.revision);
      return;
    }
    let entry = this.coverage.get(key);
    if (!entry || entry.revision !== file.revision || entry.total !== window.totalLines)
      entry = { revision: file.revision, total: window.totalLines, ranges: [] };
    entry.ranges.push([window.startLine, window.endLine]);
    this.coverage.set(key, entry);
    const sorted = [...entry.ranges].sort((a, b) => a[0] - b[0]);
    let covered = 0;
    for (const [start, end] of sorted) {
      if (start > covered + 1) break;
      covered = Math.max(covered, end);
    }
    if (covered >= entry.total) this.readLedger.set(key, file.revision);
  }

  async readResult(input: { path: string; offset?: number; limit?: number; cursor?: string; pages?: string }, extra?: WorkspaceCallOptions): Promise<WorkspaceResult> {
    let path: string, folder: boolean;
    try {
      ({ path, folder } = normalizePath(input.path));
    } catch (error) {
      return { ok: false, text: errorText(error) };
    }
    // The root of a run kept to one folder is that folder.
    if (this.scope.within && path === "") path = this.scope.within.slice(0, -1);
    if (this.outside(path)) return { ok: false, text: `${path} does not exist. This conversation's files are in ${this.scope.within}.` };
    const options = this.callOptions(extra);
    try {
      if (folder || path in PARENT_FOLDERS || `${path}/` in PARENT_FOLDERS) return await this.listFolder(asFolder(path), input.cursor);
      const adapter = adapterFor(path);
      if (!adapter) return { ok: false, text: `${path} does not exist. The root (read "/") lists the workspace.` };
      let file: WorkspaceFile;
      try {
        file = await adapter.read(this.scope, path, { ...options, window: { offset: input.offset, limit: input.limit, pages: input.pages } });
      } catch (error) {
        // A folder named without its trailing slash.
        if (error instanceof WorkspaceError && NOT_FOUND.test(error.message) && adapter.list) {
          try {
            return await this.listFolder(asFolder(path), input.cursor);
          } catch {
            throw error;
          }
        }
        throw error;
      }
      return this.renderFile(file, input);
    } catch (error) {
      return { ok: false, text: this.failure("Reading", path, error) };
    }
  }

  private renderFile(file: WorkspaceFile, input: { offset?: number; limit?: number; pages?: string }): WorkspaceResult {
    if (file.missing) {
      return {
        ok: true,
        path: file.path,
        revision: null,
        text: `${file.path} does not exist yet; write creates it.`,
      };
    }
    const window = windowFile({ text: file.text, capTokens: READ_CAP_TOKENS[this.scope.runKind], offset: input.offset, limit: input.limit, pages: input.pages,
      plainWhenWhole: file.writable === "none" });
    this.recordCoverage(file, window);
    const meta = [file.path, file.revision ? `revision ${file.revision}` : "", file.updatedAt ? `updated ${formatTime(file.updatedAt, this.scope.timeZone)}` : "", file.pages ? `${file.pages} pages` : "", describeWritable(file)]
      .filter(Boolean).join(" · ");
    return {
      ok: true,
      path: file.path,
      revision: file.revision,
      text: [meta, file.header ?? "", window.header ?? "", window.text || "(empty)"].filter(Boolean).join("\n"),
    };
  }

  private async listPage(folder: string, cursor?: string | null): Promise<WorkspaceListPage> {
    if (!folder) return rootListing(this.scope);
    if (folder === "tool-results/") return pageEntries(toolResultEntries(this.options.offloads), cursor);
    if (folder in PARENT_FOLDERS) {
      const all = await parentListing(folder, child => this.listPage(child));
      return pageEntries(all, cursor);
    }
    const adapter = adapterFor(folder);
    if (!adapter?.list) throw new WorkspaceError(`${folder} does not exist.`);
    return adapter.list(this.scope, folder, cursor ?? undefined);
  }

  private async listFolder(folder: string, cursor?: string): Promise<WorkspaceResult> {
    const page = await this.listPage(folder, cursor);
    const header = folder === "" ? "Top-level files and folders." : folder in PARENT_FOLDERS ? PARENT_FOLDERS[folder].description : undefined;
    return {
      ok: true,
      path: folder || "/",
      text: renderListing({ folder: folder || "/", page, cursor, header, newestFirst: folder !== "", formatTime: value => formatTime(value, this.scope.timeZone) }),
    };
  }

  async writeResult(input: { path: string; content: string }, extra?: WorkspaceCallOptions): Promise<WorkspaceResult> {
    let path: string, folder: boolean, revision: string | null;
    try {
      ({ path, folder, revision } = normalizePath(input.path));
    } catch (error) {
      return { ok: false, text: errorText(error) };
    }
    if (folder) return { ok: false, text: `${path || "/"} is a folder; write takes a file path.` };
    if (this.outside(path)) return { ok: false, text: `${path} is not a place in this conversation; its files are in ${this.scope.within}.` };
    if (typeof input.content !== "string") return { ok: false, text: "content is the whole text of the file." };
    const adapter = adapterFor(path);
    if (!adapter) return { ok: false, text: `${path} is not a place in the workspace; the root (read "/") lists them.` };
    if (!adapter.write) return { ok: false, text: `${path} is read-only.` };
    const key = ledgerKey(path);
    if (revision !== null) {
      const read = this.readLedger.get(key);
      if (read !== revision)
        return {
          ok: false,
          text: read
            ? `Nothing was saved: this reply read ${path} to the end at revision ${read}, not ${revision}.`
            : `Nothing was saved: a whole write of ${path} needs the revision at which you saw the whole file, and neither your input nor a read this reply showed all of ${path}.`,
        };
    }
    // This reply wrote the whole text: writing it again needs no revision (a change by anyone else is still refused).
    const held = revision === null && this.written.has(key) ? this.readLedger.get(key) : undefined;
    try {
      const receipt = await adapter.write(this.scope, path, input.content, revision, { ...this.callOptions(extra), ...(held ? { heldRevision: held } : {}) });
      if (receipt.revision) this.readLedger.set(ledgerKey(receipt.path), receipt.revision);
      this.written.add(ledgerKey(receipt.path));
      return { ok: true, path: receipt.path, revision: receipt.revision, text: receipt.summary };
    } catch (error) {
      return { ok: false, text: this.failure("Writing", path, error) };
    }
  }

  async editResult(input: { path: string; edits: Array<{ old: string; new: string }> }, extra?: WorkspaceCallOptions): Promise<WorkspaceResult> {
    let path: string, folder: boolean;
    try {
      ({ path, folder } = normalizePath(input.path));
    } catch (error) {
      return { ok: false, text: errorText(error) };
    }
    if (folder) return { ok: false, text: `${path || "/"} is a folder; edit takes a file path.` };
    if (this.outside(path)) return { ok: false, text: `${path} is not a place in this conversation; its files are in ${this.scope.within}.` };
    if (!Array.isArray(input.edits) || !input.edits.length) return { ok: false, text: "edits is a list of {old, new}; give at least one." };
    const adapter = adapterFor(path);
    if (!adapter) return { ok: false, text: `${path} is not a place in the workspace; the root (read "/") lists them.` };
    if (!adapter.edit) return { ok: false, text: `${path} is read-only.` };
    const key = ledgerKey(path);
    const before = this.readLedger.get(key);
    try {
      const receipt = await adapter.edit(this.scope, path, input.edits, this.callOptions(extra));
      const after = ledgerKey(receipt.path);
      // Read to the end at the revision just before this edit: the whole new text is known.
      if (before && /^\d+$/.test(before) && receipt.revision && Number(receipt.revision) === Number(before) + 1) this.readLedger.set(after, receipt.revision);
      else this.readLedger.delete(after);
      return { ok: true, path: receipt.path, revision: receipt.revision, text: receipt.summary };
    } catch (error) {
      return { ok: false, text: this.failure("Editing", path, error) };
    }
  }

  async searchResult(input: { query: string; path?: string; since?: string; company?: string; limit?: number }, _extra?: WorkspaceCallOptions): Promise<WorkspaceResult> {
    try {
      const within = this.scope.within;
      // A run kept to one folder searches that folder, whatever path was asked for.
      const kept = within && (!input.path || this.outside(normalizePath(input.path).path)) ? { ...input, path: within } : input;
      return { ok: true, text: await searchWorkspace(this.scope, kept) };
    } catch (error) {
      return { ok: false, text: this.failure("Searching", input.path ?? "the workspace", error) };
    }
  }

  async read(input: { path: string; offset?: number; limit?: number; cursor?: string; pages?: string }, extra?: WorkspaceCallOptions): Promise<string> {
    return (await this.readResult(input, extra)).text;
  }

  /** "path" creates; "path@rev" replaces a file read to the end at that revision. */
  async write(input: { path: string; content: string }, extra?: WorkspaceCallOptions): Promise<string> {
    return (await this.writeResult(input, extra)).text;
  }

  async edit(input: { path: string; edits: Array<{ old: string; new: string }> }, extra?: WorkspaceCallOptions): Promise<string> {
    return (await this.editResult(input, extra)).text;
  }

  async search(input: { query: string; path?: string; since?: string; company?: string; limit?: number }, extra?: WorkspaceCallOptions): Promise<string> {
    return (await this.searchResult(input, extra)).text;
  }

  ledger(): Record<string, string> {
    return Object.fromEntries(this.readLedger);
  }

  private failure(action: string, path: string, error: unknown) {
    if (error instanceof WorkspaceError || error instanceof ReadRangeError || error instanceof WorkspacePathError || error instanceof RowEditError) return error.message;
    console.warn("[career-workspace] call failed", { action, path, userId: this.scope.userId, error: errorText(error) });
    return `${action} ${path || "/"} failed: ${errorText(error)}`;
  }
}
