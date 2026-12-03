/**
 * HARPER.md, PREFERENCES.md and TO_BRING_UP.md: one `talent_notes` row per person with kind `harper`,
 * `preferences` or `bring_up`. The note RPC creates only think and work notes, so these rows are written
 * here directly, with the revision compared on every update.
 */
import { db } from "../deps";
import { WorkspaceError, notFound } from "../errors";
import { applyTextEdits } from "../rows";
import { locateMatches } from "../readContract";
import { CORE_BUDGET, refuseOversizeWrite } from "../budget";
import type { WorkspaceAdapter, WorkspaceFile, WorkspaceScope } from "../types";

type Row = Record<string, any>;

export const SELF_FILES = {
  "HARPER.md": {
    kind: "harper",
    description: "What you have learned about working with this person: how they like to work with you.",
  },
  "PREFERENCES.md": {
    kind: "preferences",
    description: "What the person wants from you when you reach out first: what, when and how, in their own words.",
  },
  "TO_BRING_UP.md": {
    kind: "bring_up",
    description: "What you decided to tell or ask the person later rather than now, and their steps that can't be taken yet, each with why it matters to them and when it fits; an item leaves once raised, on their to-do list or no longer relevant.",
  },
} as const;

export type SelfFileName = keyof typeof SELF_FILES;
const SELF_BUDGET: Record<SelfFileName, number> = {
  "HARPER.md": CORE_BUDGET.harper,
  "PREFERENCES.md": CORE_BUDGET.preferences,
  "TO_BRING_UP.md": CORE_BUDGET.bringUp,
};

async function readSelfRow(scope: WorkspaceScope, kind: string): Promise<Row | null> {
  // One row per person; if two were ever created at once, the first one is the file.
  const { data, error } = await db(scope.admin, "talent_notes").select("id,content,revision,updated_at,created_at")
    .eq("talent_id", scope.userId).eq("kind", kind).order("created_at", { ascending: true }).order("id").limit(1);
  if (error) throw new Error(error.message);
  return (data ?? [])[0] ?? null;
}

export async function readSelfFile(scope: WorkspaceScope, name: SelfFileName): Promise<WorkspaceFile> {
  const row = await readSelfRow(scope, SELF_FILES[name].kind);
  return {
    path: name,
    text: row ? String(row.content ?? "") : "",
    revision: row ? String(row.revision) : null,
    updatedAt: row?.updated_at ?? null,
    writable: "whole",
    ...(row ? {} : { missing: true }),
  };
}

async function saveSelfFile(scope: WorkspaceScope, name: SelfFileName, content: string, expected: Row | null) {
  const kind = SELF_FILES[name].kind;
  const now = new Date().toISOString();
  if (!expected) {
    const { data, error } = await db(scope.admin, "talent_notes")
      .insert({ talent_id: scope.userId, kind, title: name, content, source_refs: [], revision: 1 })
      .select("id,revision,updated_at").single();
    if (error) throw new Error(error.message);
    return { revision: String(data.revision ?? 1), created: true };
  }
  const next = Number(expected.revision) + 1;
  const { data, error } = await db(scope.admin, "talent_notes")
    .update({ content, revision: next, updated_at: now })
    .eq("id", expected.id).eq("talent_id", scope.userId).eq("revision", expected.revision)
    .select("id,revision");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new WorkspaceError(`${name} changed while this edit was saved; nothing was saved.`);
  return { revision: String(next), created: false };
}

/**
 * PREFERENCES.md is the person's own words. A run without them (the nightly review, a periodic run) adds to it
 * but changes or removes nothing they said, as USER.md rows do (redesign README 6.6, 6.8).
 */
function refuseUnattendedChange(scope: WorkspaceScope, name: SelfFileName, before: string, after: string) {
  if (name !== "PREFERENCES.md" || scope.runKind !== "background") return;
  const lines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
  const kept = new Set(lines(after));
  if (lines(before).some(line => !kept.has(line)))
    throw new WorkspaceError("Nothing was saved: PREFERENCES.md holds what they said about hearing from Harper, and this run has no one to confirm a change with. Lines can be added now; write in TO_BRING_UP.md what to confirm or change with them next time.");
}

function selfAdapter(name: SelfFileName): WorkspaceAdapter {
  return {
    prefix: name,
    description: SELF_FILES[name].description,
    async read(scope, path) {
      if (path !== name) throw notFound(path);
      return readSelfFile(scope, name);
    },
    async write(scope, path, content, revision, options) {
      const row = await readSelfRow(scope, SELF_FILES[name].kind);
      const expected = revision ?? (row && options?.heldRevision === String(row.revision) ? options.heldRevision : null);
      if (row && expected === null)
        throw new WorkspaceError(`${name} exists at revision ${row.revision}. A whole write replaces it and needs ${name}@${row.revision} after reading it to the end; edit changes part of it.`);
      if (!row && revision !== null) throw new WorkspaceError(`${name} does not exist yet; write ${name} without a revision creates it.`);
      if (row && String(row.revision) !== expected)
        throw new WorkspaceError(`${name} is at revision ${row.revision}, not ${expected}; nothing was saved.`);
      refuseUnattendedChange(scope, name, String(row?.content ?? ""), content);
      refuseOversizeWrite(name, SELF_BUDGET[name], String(row?.content ?? ""), content);
      const saved = await saveSelfFile(scope, name, content, row);
      return { path, revision: saved.revision, summary: `${name} ${saved.created ? "created" : "replaced"} · revision ${saved.revision}.` };
    },
    async edit(scope, path, edits) {
      for (let attempt = 0; ; attempt++) {
        const row = await readSelfRow(scope, SELF_FILES[name].kind);
        const text = applyTextEdits(row ? String(row.content ?? "") : "", edits, name);
        refuseUnattendedChange(scope, name, String(row?.content ?? ""), text);
        refuseOversizeWrite(name, SELF_BUDGET[name], String(row?.content ?? ""), text);
        try {
          const saved = await saveSelfFile(scope, name, text, row);
          return { path, revision: saved.revision, summary: `${name} ${saved.created ? "created" : "edited"} · revision ${saved.revision}.` };
        } catch (error) {
          // Another writer won the race; the edit is applied again to what it saved.
          if (attempt === 0 && error instanceof WorkspaceError && /changed while/.test(error.message)) continue;
          throw error;
        }
      }
    },
    async search(scope, query) {
      const file = await readSelfFile(scope, name);
      return locateMatches(file.text, query.query).map(range => ({ path: name, ...range, date: file.updatedAt, dated: false }));
    },
  };
}

export const harperFileAdapter = selfAdapter("HARPER.md");
export const preferencesFileAdapter = selfAdapter("PREFERENCES.md");
export const bringUpFileAdapter = selfAdapter("TO_BRING_UP.md");
