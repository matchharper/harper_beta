/**
 * goals/, searches/ and notes/: Harper's think and work notes (`talent_notes`) and the matchings
 * they belong to. GOAL.md is a think note; notes/ holds work notes. A matching's fixed conditions,
 * exploration so far and options are read-only files beside its goal (or under searches/ when no
 * goal points at it).
 */
import { CORE_BUDGET, refuseOversizeWrite } from "../budget";
import { conversationMailSources, writeNote } from "@/lib/career/notes/store";
import { db, workspaceDeps } from "../deps";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, formatDay, matchesId, parseRecordName, recordName } from "../paths";
import { fileTokens, ilikeAny, locateMatches, newestFirst, pageEntries } from "../readContract";
import { applyTextEdits } from "../rows";
import type { WorkspaceAdapter, WorkspaceCallOptions, WorkspaceFile, WorkspaceHit, WorkspaceListing, WorkspaceQuery, WorkspaceScope } from "../types";

type Row = Record<string, any>;

export type NoteRecord = {
  id: string;
  kind: "think" | "work";
  title: string;
  content: string;
  matchingId: string | null;
  companyWorkspaceId: string | null;
  companyName: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type MatchingRecord = {
  id: string;
  title: string;
  description: string;
  criteria: unknown;
  revision: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** How many options candidates.md lists, highest score first. */
export const CANDIDATE_LIST_SIZE = 100;

const NOTE_COLUMNS = "id,kind,title,content,matching_id,company_workspace_id,revision,created_at,updated_at,company:company_workspace(company_name)";

function toNote(row: Row): NoteRecord {
  return {
    id: String(row.id),
    kind: row.kind === "think" ? "think" : "work",
    title: String(row.title ?? ""),
    content: String(row.content ?? ""),
    matchingId: row.matching_id ? String(row.matching_id) : null,
    companyWorkspaceId: row.company_workspace_id ? String(row.company_workspace_id) : null,
    companyName: typeof row.company?.company_name === "string" ? row.company.company_name : null,
    revision: Number(row.revision),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

export async function readNoteRecords(scope: Pick<WorkspaceScope, "admin" | "userId">, kind?: "think" | "work") {
  const notes: NoteRecord[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = db(scope.admin, "talent_notes").select(NOTE_COLUMNS).eq("talent_id", scope.userId);
    query = kind ? query.eq("kind", kind) : query.in("kind", ["think", "work"]);
    const { data, error } = await query.order("updated_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (error) throw new Error(error.message);
    notes.push(...((data ?? []) as Row[]).map(toNote));
    if (!data || data.length < 500) break;
  }
  return notes;
}

export async function readMatchingRecords(scope: Pick<WorkspaceScope, "admin" | "userId">) {
  const { data, error } = await db(scope.admin, "talent_matchings")
    .select("id,title,description,criteria,revision,archived_at,created_at,updated_at")
    .eq("talent_id", scope.userId).order("updated_at", { ascending: false }).order("id").limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Row[]).map((row): MatchingRecord => ({
    id: String(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    criteria: row.criteria ?? null,
    revision: Number(row.revision),
    archivedAt: row.archived_at ?? null,
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  }));
}

export const goalFolder = (note: Pick<NoteRecord, "id" | "title">) => `goals/${recordName(note.title, note.id)}/`;
export const goalPath = (note: Pick<NoteRecord, "id" | "title">) => `${goalFolder(note)}GOAL.md`;
export const notePath = (note: Pick<NoteRecord, "id" | "title">) => `notes/${recordName(note.title, note.id)}.md`;
export const searchFolder = (matching: Pick<MatchingRecord, "id" | "title">) => `searches/${recordName(matching.title, matching.id)}/`;

export function noteText(note: Pick<NoteRecord, "title" | "content">) {
  const body = note.content.trim();
  return `# ${note.title}\n${body ? `\n${body}\n` : ""}`;
}

/** A note file back into title and content: a leading `# ` line is the title. */
export function splitNoteText(text: string, fallbackTitle: string) {
  const normalized = text.replace(/\r\n?/g, "\n");
  const heading = /^#[ \t]+(.+)(?:\n|$)/.exec(normalized);
  if (!heading) return { title: fallbackTitle, content: normalized.trim() };
  return { title: heading[1].trim() || fallbackTitle, content: normalized.slice(heading[0].length).replace(/^\n+/, "").trimEnd() };
}

function noteDescription(note: NoteRecord, matchings: Map<string, MatchingRecord>) {
  const matching = note.matchingId ? matchings.get(note.matchingId) : undefined;
  return [
    note.title,
    matching ? `search "${matching.title}"` : "",
    note.companyWorkspaceId ? `company "${note.companyName ?? note.companyWorkspaceId}"` : "",
  ].filter(Boolean).join(" · ");
}

function noteFile(path: string, note: NoteRecord): WorkspaceFile {
  return { path, text: noteText(note), revision: String(note.revision), updatedAt: note.updatedAt, writable: "whole", dated: true };
}

function brief(value: unknown) {
  return (Array.isArray(value) ? value : [])
    .map((row: Row) => `- ${row?.ref ? `[${row.ref}] ` : ""}${row?.label ?? ""}: ${row?.content ?? ""}`)
    .join("\n");
}

async function searchText(scope: WorkspaceScope, matching: MatchingRecord) {
  const criteria = matching.criteria as Row | string | null;
  const conditions = typeof criteria === "string" ? criteria : brief(criteria?.brief ?? criteria?.searchBrief);
  const scopeText = typeof criteria === "object" && criteria && typeof criteria.scope === "string" ? criteria.scope : "";
  let exploration: string | undefined;
  try {
    exploration = await workspaceDeps(scope).explorationSummary(scope.admin, { userId: scope.userId, matchingId: matching.id });
  } catch {
    exploration = "The exploration summary could not be read.";
  }
  return [
    `# ${matching.title}`,
    `Matching ${matching.id} · revision ${matching.revision} · ${matching.archivedAt ? "archived" : "active"} · created ${formatDay(matching.createdAt, scope.timeZone)} · updated ${formatDay(matching.updatedAt, scope.timeZone)}`,
    matching.description.trim(),
    "",
    "## Fixed conditions",
    conditions || "(none recorded)",
    scopeText,
    "",
    "## Exploration so far",
    (exploration ?? "No options evaluated for this matching yet.").replace(/ Read them with section=pool\./g, ""),
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n").trim() + "\n";
}

async function candidatesText(scope: WorkspaceScope, matching: MatchingRecord) {
  const deps = workspaceDeps(scope);
  const pool = await deps.poolOptions(scope.admin, { userId: scope.userId, matchingId: matching.id, limit: CANDIDATE_LIST_SIZE });
  if (!pool.total) return `# Options of "${matching.title}"\nNo options evaluated for this matching yet.\n`;
  const companyIds = [...new Set(pool.options.flatMap(option => option.companyWorkspaceId ? [option.companyWorkspaceId] : []))];
  let cards = new Map<string, string>();
  let cardsNote = "";
  try {
    cards = await deps.renderCompanyCards(scope.admin, companyIds, { userId: scope.userId, locale: scope.locale });
    if (cards.size) cardsNote = await import("@/lib/career/companies/card").then(module => module.COMPANY_CARD_NOTE ?? "").catch(() => "");
  } catch {
    cardsNote = "Company cards are unavailable for this read.";
  }
  const shownCards = new Set<string>();
  const options = pool.options.map(option => {
    const lines = option.text.split("\n");
    const id = option.companyWorkspaceId;
    if (id && cards.has(id) && !shownCards.has(id)) {
      shownCards.add(id);
      lines.push(...cards.get(id)!.split("\n"));
    }
    return [lines[0], ...lines.slice(1).map(line => `  ${line}`)].join("\n");
  });
  return [
    `# Options of "${matching.title}"`,
    `${pool.total} options evaluated, highest score first${pool.total > pool.options.length ? `; the ${pool.options.length} highest are below` : ""}. A company's card follows its first option.`,
    cardsNote,
    "",
    ...options,
  ].filter((line, index) => line !== "" || index > 0).join("\n") + "\n";
}

type NotesState = { notes: NoteRecord[]; matchings: Map<string, MatchingRecord> };

async function readState(scope: WorkspaceScope): Promise<NotesState> {
  const [notes, matchings] = await Promise.all([readNoteRecords(scope), readMatchingRecords(scope)]);
  return { notes, matchings: new Map(matchings.map(matching => [matching.id, matching])) };
}

function findById<T extends { id: string }>(items: readonly T[], name: string, path: string, what: string) {
  const { id } = parseRecordName(name);
  if (!id) return null;
  const found = items.filter(item => matchesId(item.id, id));
  if (found.length > 1) throw new WorkspaceError(`${path}: ${id} starts more than one ${what}; use the full id.`);
  return found[0] ?? null;
}

/** Where a notes path points: a goal's files, a search's files, or a note. */
type Target =
  | { kind: "goal"; goal: NoteRecord; file: "GOAL.md" | "search.md" | "candidates.md" }
  | { kind: "search"; matching: MatchingRecord; file: "search.md" | "candidates.md" }
  | { kind: "note"; note: NoteRecord | null; name: string; matchingId: string | null }
  | { kind: "new-goal"; name: string };

function resolveTarget(state: NotesState, path: string): Target {
  const parts = path.split("/");
  if (parts[0] === "notes" && parts.length === 2) {
    return { kind: "note", note: findById(state.notes.filter(note => note.kind === "work"), parts[1], path, "note"), name: parts[1], matchingId: null };
  }
  if (parts[0] === "goals" && parts.length >= 3) {
    const goal = findById(state.notes.filter(note => note.kind === "think"), parts[1], path, "goal");
    if (!goal) {
      if (parts.length === 3 && parts[2] === "GOAL.md" && !parseRecordName(parts[1]).id) return { kind: "new-goal", name: parts[1] };
      throw notFound(path);
    }
    if (parts.length === 3 && (parts[2] === "GOAL.md" || ((parts[2] === "search.md" || parts[2] === "candidates.md") && goal.matchingId)))
      return { kind: "goal", goal, file: parts[2] as "GOAL.md" | "search.md" | "candidates.md" };
    if (parts.length === 4 && parts[2] === "notes" && goal.matchingId) {
      const notes = state.notes.filter(note => note.kind === "work" && note.matchingId === goal.matchingId);
      return { kind: "note", note: findById(notes, parts[3], path, "note"), name: parts[3], matchingId: goal.matchingId };
    }
    if (parts.length === 4 && parts[2] === "notes")
      throw new WorkspaceError(`${path}: this goal has no search, so it has no earlier work notes.`);
    throw notFound(path);
  }
  if (parts[0] === "searches" && parts.length >= 3) {
    const matching = findById([...state.matchings.values()], parts[1], path, "search");
    if (!matching) throw notFound(path);
    if (parts.length === 3 && (parts[2] === "search.md" || parts[2] === "candidates.md")) return { kind: "search", matching, file: parts[2] };
    if (parts.length === 4 && parts[2] === "notes") {
      const notes = state.notes.filter(note => note.kind === "work" && note.matchingId === matching.id);
      return { kind: "note", note: findById(notes, parts[3], path, "note"), name: parts[3], matchingId: matching.id };
    }
  }
  throw notFound(path);
}

async function noteSources(scope: WorkspaceScope) {
  const mail = await conversationMailSources(scope.admin, { userId: scope.userId, conversationId: scope.conversationId }).catch(() => []);
  const read = scope.provenance.sourceRefs
    .filter(ref => ref.type === "gmail" && ref.originId)
    .map(ref => ({ type: "gmail", generation: String(ref.originId) }));
  const seen = new Set<string>();
  return [...mail, ...read].filter(ref => {
    const key = JSON.stringify(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const titleFromName = (name: string) => parseRecordName(name).slug.replace(/\.(md|txt)$/i, "").replace(/-+/g, " ").trim() || "Untitled";

async function saveNote(scope: WorkspaceScope, args: {
  note: NoteRecord | null;
  kind: "think" | "work";
  text: string;
  fallbackTitle: string;
  matchingId: string | null;
  expectedRevision?: number;
}) {
  const { title, content } = splitNoteText(args.text, args.note?.title ?? args.fallbackTitle);
  const sourceRefs = await noteSources(scope);
  try {
    const result = await writeNote(scope.admin, scope.userId, args.note
      ? { action: "update", noteId: args.note.id, expectedRevision: args.expectedRevision ?? args.note.revision, title, content, sourceRefs }
      : { action: "create", kind: args.kind, title, content, matchingId: args.matchingId ?? undefined, sourceRefs });
    if (result.deleted) throw new WorkspaceError("The note was deleted while saving.");
    return result.note;
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(error instanceof Error ? error.message : String(error));
  }
}

function folderEntries(state: NotesState, scope: WorkspaceScope, folder: string): WorkspaceListing[] {
  const think = state.notes.filter(note => note.kind === "think");
  const work = state.notes.filter(note => note.kind === "work");
  const workOf = (matchingId: string | null) => matchingId ? work.filter(note => note.matchingId === matchingId) : [];
  const noteEntry = (note: NoteRecord, path: string, depth: 1 | 2): WorkspaceListing => ({
    path, kind: "file", tokens: fileTokens(noteText(note)), updatedAt: note.updatedAt,
    description: noteDescription(note, state.matchings), depth,
  });
  const matchingFiles = (base: string, matching: MatchingRecord, depth: 1 | 2): WorkspaceListing[] => [
    { path: `${base}search.md`, kind: "file", tokens: -1, updatedAt: matching.updatedAt, description: "fixed conditions and exploration so far of this search", depth },
    { path: `${base}candidates.md`, kind: "file", tokens: -1, updatedAt: matching.updatedAt, description: "options evaluated for this search, highest score first, with company cards", depth },
  ];
  const notesFolder = (base: string, notes: NoteRecord[], depth: 1 | 2): WorkspaceListing[] => notes.length
    ? [{ path: `${base}notes/`, kind: "folder", tokens: 0, updatedAt: newestFirst(notes)[0].updatedAt, description: "earlier work notes of this search, read-only", count: notes.length, depth }]
    : [];
  if (folder === "goals/") {
    return newestFirst(think).flatMap(goal => {
      const base = goalFolder(goal);
      const matching = goal.matchingId ? state.matchings.get(goal.matchingId) : undefined;
      const children = [
        noteEntry(goal, `${base}GOAL.md`, 2),
        ...(matching ? matchingFiles(base, matching, 2) : []),
        ...notesFolder(base, workOf(goal.matchingId), 2),
      ];
      return [{ path: base, kind: "folder" as const, tokens: 0, updatedAt: goal.updatedAt, description: goal.title, count: children.length, depth: 1 as const }, ...children];
    });
  }
  if (folder === "searches/") {
    const goalMatchings = new Set(think.flatMap(goal => goal.matchingId ? [goal.matchingId] : []));
    return newestFirst([...state.matchings.values()].filter(matching => !goalMatchings.has(matching.id))).flatMap(matching => {
      const base = searchFolder(matching);
      const children = [...matchingFiles(base, matching, 2), ...notesFolder(base, workOf(matching.id), 2)];
      return [{ path: base, kind: "folder" as const, tokens: 0, updatedAt: matching.updatedAt, description: `${matching.title}${matching.archivedAt ? " · archived" : ""}`, count: children.length, depth: 1 as const }, ...children];
    });
  }
  if (folder === "notes/") return newestFirst(work).map(note => noteEntry(note, notePath(note), 1));
  const parts = folder.split("/").filter(Boolean);
  if (parts[0] === "goals" && parts.length === 2) {
    const goal = findById(think, parts[1], folder, "goal");
    if (!goal) throw notFound(folder);
    const matching = goal.matchingId ? state.matchings.get(goal.matchingId) : undefined;
    const notes = newestFirst(workOf(goal.matchingId));
    return [
      noteEntry(goal, `${folder}GOAL.md`, 1),
      ...(matching ? matchingFiles(folder, matching, 1) : []),
      ...notesFolder(folder, notes, 1),
      ...notes.map(note => noteEntry(note, `${folder}notes/${recordName(note.title, note.id)}.md`, 2)),
    ];
  }
  if (parts[0] === "searches" && parts.length === 2) {
    const matching = findById([...state.matchings.values()], parts[1], folder, "search");
    if (!matching) throw notFound(folder);
    const notes = newestFirst(workOf(matching.id));
    return [
      ...matchingFiles(folder, matching, 1),
      ...notesFolder(folder, notes, 1),
      ...notes.map(note => noteEntry(note, `${folder}notes/${recordName(note.title, note.id)}.md`, 2)),
    ];
  }
  if ((parts[0] === "goals" || parts[0] === "searches") && parts.length === 3 && parts[2] === "notes") {
    const owner = parts[0] === "goals"
      ? findById(think, parts[1], folder, "goal")?.matchingId ?? null
      : findById([...state.matchings.values()], parts[1], folder, "search")?.id ?? null;
    if (!owner) throw notFound(folder);
    return newestFirst(workOf(owner)).map(note => noteEntry(note, `${folder}${recordName(note.title, note.id)}.md`, 1));
  }
  throw notFound(folder);
}

async function readTarget(scope: WorkspaceScope, path: string, state: NotesState): Promise<WorkspaceFile> {
  const target = resolveTarget(state, path);
  if (target.kind === "new-goal") return { path, text: "", revision: null, updatedAt: null, writable: "whole", missing: true };
  if (target.kind === "note") {
    if (!target.note) {
      if (parseRecordName(target.name).id) throw notFound(path);
      return { path, text: "", revision: null, updatedAt: null, writable: "whole", missing: true };
    }
    return noteFile(path, target.note);
  }
  if (target.kind === "goal" && target.file === "GOAL.md") return noteFile(path, target.goal);
  const matching = target.kind === "goal" ? state.matchings.get(target.goal.matchingId ?? "") : target.matching;
  if (!matching) throw notFound(path);
  const text = target.file === "search.md" ? await searchText(scope, matching) : await candidatesText(scope, matching);
  return { path, text, revision: null, updatedAt: matching.updatedAt, writable: "none" };
}

async function writeTarget(scope: WorkspaceScope, path: string, compute: (current: WorkspaceFile) => { text: string; expectedRevision?: number }) {
  for (let attempt = 0; ; attempt++) {
    const state = await readState(scope);
    const target = resolveTarget(state, path);
    if (target.kind === "goal" && target.file !== "GOAL.md") throw readOnly(path, "it is computed from the search's records");
    if (target.kind === "search") throw readOnly(path, "it is computed from the search's records");
    // Work notes are what the previous runtime wrote while working. What was done is now told once, by the
    // nightly review's journal, and judgment lives in GOAL.md (harness 4.1, 4.6).
    if (target.kind === "note") throw readOnly(path, `work notes are earlier records and stay as written. Judgment goes in the goal's GOAL.md; what was done is in the server's records, and the nightly review tells it in journal/`);
    const current = await readTarget(scope, path, state);
    const next = compute(current);
    // The active goal is read whole by every reply (budget.ts).
    refuseOversizeWrite("GOAL.md", CORE_BUDGET.goal, current.missing ? "" : current.text, next.text);
    const note = target.kind === "goal" ? target.goal : null;
    try {
      const saved = await saveNote(scope, {
        note,
        kind: "think",
        text: next.text,
        fallbackTitle: titleFromName(target.kind === "new-goal" ? target.name : ""),
        matchingId: null,
        expectedRevision: next.expectedRevision,
      });
      const savedPath = goalPath(saved);
      return { saved, savedPath, created: !note };
    } catch (error) {
      // A concurrent edit of the same note: apply the edit again to what was saved.
      if (attempt === 0 && error instanceof WorkspaceError && /changed \(expected revision/.test(error.message) && next.expectedRevision === undefined) continue;
      throw error;
    }
  }
}

function searchNotes(notes: NoteRecord[], query: WorkspaceQuery): WorkspaceHit[] {
  return notes.flatMap(note => {
    if (query.companyWorkspaceId && note.companyWorkspaceId !== query.companyWorkspaceId) return [];
    const path = note.kind === "think" ? goalPath(note) : notePath(note);
    return locateMatches(noteText(note), query.query).map(range => ({ path, ...range, date: note.updatedAt, dated: true }));
  });
}

function notesAdapter(prefix: "goals/" | "searches/" | "notes/", description: string): WorkspaceAdapter {
  return {
    prefix,
    description,
    async list(scope, folder, cursor) {
      const state = await readState(scope);
      return pageEntries(folderEntries(state, scope, asFolder(folder)), cursor);
    },
    async read(scope, path) {
      return readTarget(scope, path, await readState(scope));
    },
    async write(scope, path, content, revision) {
      const { saved, savedPath, created } = await writeTarget(scope, path, current => {
        if (!current.missing && revision === null)
          throw new WorkspaceError(`${path} exists at revision ${current.revision}. A whole write replaces it and needs ${path}@${current.revision} after reading it to the end; edit changes part of it.`);
        if (current.missing && revision !== null) throw new WorkspaceError(`${path} does not exist yet; write it without a revision to create it.`);
        if (!current.missing && current.revision !== revision)
          throw new WorkspaceError(`${path} is at revision ${current.revision}, not ${revision}; nothing was saved.`);
        return { text: content, expectedRevision: revision === null ? undefined : Number(revision) };
      });
      return { path: savedPath, revision: String(saved.revision), summary: `${savedPath} ${created ? "created" : "replaced"} · revision ${saved.revision}.` };
    },
    async edit(scope, path, edits) {
      const { saved, savedPath, created } = await writeTarget(scope, path, current => ({ text: applyTextEdits(current.text, edits, path) }));
      return { path: savedPath, revision: String(saved.revision), summary: `${savedPath} ${created ? "created" : "edited"} · revision ${saved.revision}.` };
    },
    async search(scope, query) {
      // searches/ holds no notes of its own; its notes are under notes/.
      const filter = ilikeAny(["title", "content"], query.query);
      if (prefix === "searches/" || !filter) return [];
      const { data, error } = await db(scope.admin, "talent_notes").select(NOTE_COLUMNS)
        .eq("talent_id", scope.userId).eq("kind", prefix === "goals/" ? "think" : "work").or(filter)
        .order("updated_at", { ascending: false }).limit(200);
      if (error) throw new Error(error.message);
      return searchNotes(((data ?? []) as Row[]).map(toNote), query);
    },
  };
}

export const goalsAdapter = notesAdapter("goals/", "Goals: each GOAL.md holds a goal's direction, reasons, signals that would change it and the plan; the goal's search files (and any earlier work notes) sit beside it.");
export const searchesAdapter = notesAdapter("searches/", "Searches no goal points at: fixed conditions, exploration so far, options and any earlier work notes.");
export const workNotesAdapter = notesAdapter("notes/", "Earlier work notes: records of larger work written while working, before the journal kept what was done. Read-only.");

/** The goal the starting input shows: the one named, else the most recently edited. */
/**
 * Searches made before goals existed (the matchings of the earlier runtime, 3,843 of 3,854 active ones on
 * 2026-11-26) have no GOAL.md, so Harper kept working in the search's notes and its judgment never had a home.
 * Each active one gets its goal the first time the workspace is read, started from the conditions the search
 * was set up with and dated to the search's last change, so it does not jump ahead of a goal touched since.
 */
async function goalsWithSearches(scope: WorkspaceScope, goals: NoteRecord[], matchings: MatchingRecord[]) {
  const linked = new Set(goals.flatMap(goal => goal.matchingId ? [goal.matchingId] : []));
  const orphans = matchings.filter(matching => !matching.archivedAt && !linked.has(matching.id));
  if (!orphans.length) return goals;
  for (const matching of orphans) {
    // A reply and a run of the same person can read at once; the later one finds the goal already made.
    const { data: made } = await db(scope.admin, "talent_notes").select("id").eq("talent_id", scope.userId)
      .eq("kind", "think").eq("matching_id", matching.id).limit(1);
    if (made?.length) continue;
    const criteria = matching.criteria && typeof matching.criteria === "object" ? matching.criteria as Record<string, unknown> : {};
    const content = [`Conditions this search was set up with on ${formatDay(matching.createdAt, scope.timeZone)}:`,
      matching.description, typeof criteria.scope === "string" ? criteria.scope : ""].filter(Boolean).join("\n");
    const created = await writeNote(scope.admin, scope.userId, {
      action: "create", kind: "think", title: matching.title || "Finding a better opportunity", content, matchingId: matching.id, sourceRefs: [],
    });
    if (!created.deleted) await db(scope.admin, "talent_notes").update({ updated_at: matching.updatedAt })
      .eq("id", created.note.id).eq("talent_id", scope.userId);
  }
  return readNoteRecords(scope, "think");
}

export async function readActiveGoal(scope: WorkspaceScope, activeGoal?: string, matchingRead?: Promise<MatchingRecord[]>) {
  const [think, matchings] = await Promise.all([readNoteRecords(scope, "think"), matchingRead ?? readMatchingRecords(scope)]);
  const goals = await goalsWithSearches(scope, think, matchings);
  if (!goals.length) return null;
  let goal: NoteRecord | undefined;
  if (activeGoal) {
    const name = activeGoal.replace(/^goals\//, "").split("/")[0];
    const { id } = parseRecordName(name);
    const wanted = id ?? name;
    // A goal by its id, or the goal whose search this work continues (a search id).
    goal = goals.find(candidate => matchesId(candidate.id, wanted))
      ?? goals.find(candidate => candidate.matchingId && matchesId(candidate.matchingId, wanted));
  }
  goal ??= newestFirst(goals)[0];
  return { goal, path: goalPath(goal), text: noteText(goal), revision: String(goal.revision), others: newestFirst(goals).filter(other => other.id !== goal!.id) };
}

export function goalIndexLine(goal: NoteRecord, timeZone: string) {
  return `- ${goalPath(goal)} · ${formatDay(goal.updatedAt, timeZone)} · ${goal.title}`;
}
