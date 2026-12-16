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
import { asFolder, formatDay, formatTime, matchesId, parseRecordName, recordName } from "../paths";
import { briefDifference, optionText, withOptionDetails } from "../candidates";
import { RECENT_COMPANY_DAYS } from "../../matching/companyStanding";
import { readContextRows } from "./userContext";
import { fileTokens, ilikeAny, locateMatches, newestFirst, pageEntries } from "../readContract";
import { applyTextEdits } from "../rows";
import type { PoolOptionRow, WorkspaceAdapter, WorkspaceCallOptions, WorkspaceFile, WorkspaceHit, WorkspaceListing, WorkspaceQuery, WorkspaceScope } from "../types";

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

/**
 * Options of candidates.md's "not yet recommended" part that show what a search result shows (the posting's summary,
 * the company's facts, what has passed between the person and the company); the rest are one line each.
 * A request for more opportunities starts from the same options (agentTurnRuntime's readSearchCandidates).
 */
export const CANDIDATE_DETAIL_OPTIONS = 30;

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

/**
 * A search's history (docs/career-recommendation-speed-design-ko.md 3.2): what it scores against, whether the
 * person's brief has moved since its latest search, each search it ran, and the totals.
 */
async function searchText(scope: WorkspaceScope, matching: MatchingRecord) {
  const criteria = matching.criteria as Row | string | null;
  const scopeText = typeof criteria === "object" && criteria && typeof criteria.scope === "string" ? criteria.scope.trim() : "";
  const deps = workspaceDeps(scope);
  const current = await readContextRows(scope).then(rows => rows.filter(row => row.collection === "brief")).catch(() => null);
  const [exploration, history] = await Promise.all([
    deps.explorationSummary(scope.admin, { userId: scope.userId, matchingId: matching.id }).catch(() => "The exploration summary could not be read."),
    deps.searchHistory(scope.admin, { userId: scope.userId, matchingId: matching.id, timeZone: scope.timeZone, currentBrief: current }).catch(() => null),
  ]);
  const difference = current && history?.lines.length ? briefDifference(history.latestBrief, current) : null;
  const moved = !current ? "Whether their search brief has changed since the latest search could not be read."
    : difference?.changes.length
      ? `Their search brief has changed since the latest search${difference.latest ? ` (latest change ${formatTime(difference.latest, scope.timeZone)})` : ""}: ${difference.changes.join("; ")}. The options scored so far were judged by the earlier brief; the next search scores against the current one.`
      : "";
  return [
    `# ${matching.title}`,
    `Matching ${matching.id} · revision ${matching.revision} · ${matching.archivedAt ? "archived" : "active"} · created ${formatDay(matching.createdAt, scope.timeZone)} · updated ${formatDay(matching.updatedAt, scope.timeZone)}`,
    matching.description.trim(),
    "",
    "## Conditions",
    `Each search scores options against their search brief in USER.md as it stands when the search runs, within this search's scope, set ${formatDay(matching.createdAt, scope.timeZone)}:`,
    scopeText || "(no scope beyond their search brief)",
    ...(moved ? [moved] : []),
    "",
    "## Searches, newest first",
    ...(history === null ? ["The searches could not be read."] : history.lines.length ? history.lines : ["No search has run yet."]),
    "",
    "## Exploration so far",
    (exploration ?? "No options evaluated for this matching yet.").replace(/ Read them with section=pool\./g, ""),
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n").trim() + "\n";
}

async function candidatesText(scope: WorkspaceScope, matching: MatchingRecord) {
  const deps = workspaceDeps(scope);
  // The options Harper reads to bring more carry what a search result shows about them, so they can be chosen and
  // explained from the file; the rest stay one line each, so the file stays readable however large the search grew.
  const readDetails = (options: readonly PoolOptionRow[]) => options.length
    ? deps.poolOptionDetails(scope.admin, { userId: scope.userId, options, locale: scope.locale })
    : Promise.resolve([] as string[][]);
  const keyOf = (options: readonly PoolOptionRow[]) => options.map(option => option.text.split("\n")[0]).join("\n");
  // The first options are known from the pool's first page; their details are read while the rest of the pool loads.
  let early: { key: string; details: Promise<string[][]> } | null = null;
  const pool = await deps.poolOptions(scope.admin, {
    userId: scope.userId, matchingId: matching.id, timeZone: scope.timeZone, locale: scope.locale,
    leadingOpen: {
      count: CANDIDATE_DETAIL_OPTIONS,
      found: options => {
        early = { key: keyOf(options), details: readDetails(options) };
        early.details.catch(() => undefined);
      },
    },
  });
  if (!pool.total) return `# Options of "${matching.title}"\nNo options evaluated for this matching yet.\n`;
  const part = (standing: "open" | "recommended" | "closed") => pool.options.filter(option => option.standing === standing);
  const open = part("open"), recommended = part("recommended"), closed = part("closed");
  const leading = open.slice(0, CANDIDATE_DETAIL_OPTIONS);
  const started = early as { key: string; details: Promise<string[][]> } | null;
  let details: string[][] = [];
  let detailsNote = "";
  try {
    // The entries the first page settled are the start of the leading ones; only those after them are read now.
    const settled = started ? started.key.split("\n") : [];
    const count = settled.length && settled.length <= leading.length && keyOf(leading.slice(0, settled.length)) === started!.key ? settled.length : 0;
    details = count
      ? [...await started!.details, ...count < leading.length ? await readDetails(leading.slice(count)) : []]
      : await readDetails(leading);
  } catch {
    detailsNote = "What the first options' postings and companies are could not be read this time; their lines are short.";
  }
  const render = (options: typeof pool.options, withDetails: boolean) => options.map((option, index) => {
    const lines = (withDetails && details[index] ? withOptionDetails(option, details[index]) : optionText(option)).split("\n");
    return [lines[0], ...lines.slice(1).map(line => `  ${line}`)].join("\n");
  });
  const section = (title: string, options: typeof pool.options, withDetails = false) =>
    options.length ? ["", `## ${title} (${options.length.toLocaleString("en-US")})`, ...render(options, withDetails)] : [];
  return [
    `# Options of "${matching.title}"`,
    `${pool.total.toLocaleString("en-US")} options evaluated: ${(pool.openOptions ?? open.length).toLocaleString("en-US")} not yet recommended at ${open.length.toLocaleString("en-US")} companies, ${recommended.length.toLocaleString("en-US")} recommended to them, ${closed.length.toLocaleString("en-US")} postings closed since. Each score was given against their search brief as it stood at the search that evaluated the option (search.md). Not yet recommended lists one company per entry, at its best option, ordered by that option's score times the company's weight: a company recommended to them lately sits lower for ${RECENT_COMPANY_DAYS} days unless the option scores higher than what was recommended there, and a company you lowered sits lower (company_weights.md). The first ${CANDIDATE_DETAIL_OPTIONS} entries show what a search result shows: the posting's summary, the company's facts and what has passed between them and the company; the postings after them on the first page show their summary.`,
    detailsNote,
    ...section("Not yet recommended, one company per entry, first in the list's order", open, true),
    ...section("Recommended to them, newest first", recommended),
    ...section("Postings closed since they were evaluated", closed),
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
    { path: `${base}candidates.md`, kind: "file", tokens: -1, updatedAt: matching.updatedAt, description: "every option this search evaluated: not yet recommended (one company per entry in the list's order, the first with their postings and companies), recommended to them, closed since", depth },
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

/**
 * Options a search evaluated whose company or role title holds the words: one hit per candidates.md, with the matching
 * options and where each stands with the person. A company filter keeps options of that company.
 */
async function optionHits(scope: WorkspaceScope, prefix: "goals/" | "searches/", query: WorkspaceQuery): Promise<WorkspaceHit[]> {
  const state = await readState(scope);
  const goals = state.notes.filter(note => note.kind === "think" && note.matchingId && state.matchings.has(note.matchingId));
  const pointed = new Set(goals.map(goal => goal.matchingId!));
  const folders = new Map<string, string>(prefix === "goals/"
    ? goals.map(goal => [goal.matchingId!, goalPath(goal).replace(/GOAL\.md$/, "")])
    : [...state.matchings.values()].filter(matching => !pointed.has(matching.id) && !matching.archivedAt).map(matching => [matching.id, searchFolder(matching)]));
  if (!folders.size) return [];
  // A company filter asks for every option of that company, found by its name.
  const words = query.companyName && query.companyWorkspaceId ? query.companyName : query.query;
  const matches = await workspaceDeps(scope).poolSearch(scope.admin, {
    userId: scope.userId, matchingIds: [...folders.keys()], query: words, timeZone: scope.timeZone, limit: 40,
  });
  const byFile = new Map<string, typeof matches>();
  for (const match of matches) {
    if (query.companyWorkspaceId && match.companyWorkspaceId !== query.companyWorkspaceId) continue;
    const path = `${folders.get(match.matchingId)}candidates.md`;
    byFile.set(path, [...(byFile.get(path) ?? []), match]);
  }
  return [...byFile].map(([path, found]) => ({
    path, startLine: 0, endLine: 0, dated: true,
    date: found.map(match => match.date).filter(Boolean).sort().at(-1) ?? null,
    excerpt: `${found.length === 1 ? "an evaluated option" : `${found.length} evaluated options`}: ${found.slice(0, 4).map(match => match.text).join("; ")}${found.length > 4 ? "; …" : ""}`.slice(0, 700),
    score: Math.max(...found.map(match => match.score)),
  }));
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
    async write(scope, path, content, revision, options) {
      const { saved, savedPath, created } = await writeTarget(scope, path, current => {
        const expected = revision ?? (!current.missing && options?.heldRevision === String(current.revision) ? options.heldRevision : null);
        if (!current.missing && expected === null)
          throw new WorkspaceError(`${path} exists at revision ${current.revision}. A whole write replaces it and needs ${path}@${current.revision} after reading it to the end; edit changes part of it.`);
        if (current.missing && revision !== null) throw new WorkspaceError(`${path} does not exist yet; write it without a revision to create it.`);
        if (!current.missing && current.revision !== expected)
          throw new WorkspaceError(`${path} is at revision ${current.revision}, not ${expected}; nothing was saved.`);
        return { text: content, expectedRevision: expected === null ? undefined : Number(expected) };
      });
      return { path: savedPath, revision: String(saved.revision), summary: `${savedPath} ${created ? "created" : "replaced"} · revision ${saved.revision}.` };
    },
    async edit(scope, path, edits) {
      const { saved, savedPath, created } = await writeTarget(scope, path, current => ({ text: applyTextEdits(current.text, edits, path) }));
      return { path: savedPath, revision: String(saved.revision), summary: `${savedPath} ${created ? "created" : "edited"} · revision ${saved.revision}.` };
    },
    async search(scope, query) {
      const filter = ilikeAny(["title", "content"], query.query);
      if (!filter) return [];
      // searches/ holds no notes of its own (its notes are under notes/), only its search's options.
      const notes = prefix === "searches/" ? Promise.resolve([] as WorkspaceHit[])
        : Promise.resolve(db(scope.admin, "talent_notes").select(NOTE_COLUMNS)
          .eq("talent_id", scope.userId).eq("kind", prefix === "goals/" ? "think" : "work").or(filter)
          .order("updated_at", { ascending: false }).limit(200)).then(({ data, error }: { data: Row[] | null; error: { message: string } | null }) => {
            if (error) throw new Error(error.message);
            return searchNotes((data ?? []).map(toNote), query);
          });
      const options = prefix === "notes/" ? Promise.resolve([] as WorkspaceHit[]) : optionHits(scope, prefix, query);
      return (await Promise.all([notes, options])).flat();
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
