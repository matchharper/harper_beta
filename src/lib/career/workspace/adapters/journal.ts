/**
 * journal/: what happened in each piece of work, one entry per piece (harness 4.6). The nightly
 * review writes the entries of the day it reviews as `talent_notes` rows of kind `journal`; every
 * other run reads them. Who writes is kept here: a history written by one run per day is not
 * rewritten by a later reply. An entry's created_at is the day it records, stamped by the server
 * from the review run, so the list follows the order things happened.
 */
import { dayBounds } from "@/lib/career/conversationDays";
import { db } from "../deps";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, formatDay, matchesId, parseRecordName, recordName } from "../paths";
import { ilikeAny, locateMatches, pageEntries } from "../readContract";
import { applyTextEdits } from "../rows";
import { noteText, splitNoteText } from "./notes";
import type { WorkspaceAdapter, WorkspaceCallOptions, WorkspaceFile, WorkspaceScope } from "../types";

type Row = Record<string, any>;

export type JournalEntry = {
  id: string;
  title: string;
  content: string;
  day: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
};

const PREFIX = "journal/";
const KIND = "journal";
const MEMORY_REVIEW_TRIGGER = "career_memory_review";
/** The review day is a Seoul day (enqueue_career_memory_reviews), and so is an entry's day. */
export const JOURNAL_TIME_ZONE = "Asia/Seoul";

const COLUMNS = "id,title,content,revision,created_at,updated_at";

function toEntry(row: Row): JournalEntry {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    content: String(row.content ?? ""),
    day: formatDay(row.created_at, JOURNAL_TIME_ZONE),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    revision: Number(row.revision),
  };
}

export const journalPath = (entry: Pick<JournalEntry, "id" | "title" | "day">) => `${PREFIX}${entry.day}-${recordName(entry.title, entry.id)}.md`;

/** Every entry, newest day first; bodies included only when asked. */
export async function readJournalEntries(scope: Pick<WorkspaceScope, "admin" | "userId">, options: { bodies?: boolean } = {}) {
  const entries: JournalEntry[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db(scope.admin, "talent_notes")
      .select(options.bodies ? COLUMNS : "id,title,revision,created_at,updated_at")
      .eq("talent_id", scope.userId).eq("kind", KIND)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (error) throw new Error(error.message);
    entries.push(...((data ?? []) as Row[]).map(toEntry));
    if (!data || data.length < 500) break;
  }
  return entries;
}

/** One page of entries with bodies for the person's own work list, newest day first. */
export async function listJournalPage(scope: Pick<WorkspaceScope, "admin" | "userId">, options: { offset?: number; limit?: number } = {}) {
  const offset = Math.max(0, options.offset ?? 0), limit = options.limit ?? 30;
  const { data, error, count } = await db(scope.admin, "talent_notes")
    .select(COLUMNS, { count: "exact" })
    .eq("talent_id", scope.userId).eq("kind", KIND)
    .order("created_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  const entries = ((data ?? []) as Row[]).map(toEntry).map(({ id, title, content, day, createdAt }) => ({ id, title, content, day, createdAt }));
  return { entries, total: count as number | null, nextOffset: offset + limit < (count ?? 0) ? offset + limit : null };
}

export type JournalListEntry = Awaited<ReturnType<typeof listJournalPage>>["entries"][number];

export function journalIndexLine(entry: JournalEntry) {
  return `- ${journalPath(entry)} · ${entry.title}`;
}

/** The day the review run of this call reviews; null outside a review run. */
async function reviewDayOf(scope: WorkspaceScope, options?: WorkspaceCallOptions) {
  const invocation = options?.toolContext?.backgroundInvocation;
  if (invocation?.trigger !== MEMORY_REVIEW_TRIGGER || !invocation.runId) return null;
  const { data, error } = await db(scope.admin, "opportunity_discovery_run").select("trigger_payload").eq("id", String(invocation.runId)).maybeSingle();
  if (error) throw new Error(error.message);
  const day = String(data?.trigger_payload?.reviewDay ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new WorkspaceError("This review run has no review day; nothing was saved.");
  return day;
}

const refuse = (path: string) => readOnly(path, "the nightly review writes the journal; a fact that changed is changed where it lives");

/** Mail read that day: an entry written from it goes when the person disconnects that mailbox (harness 4.1). */
async function mailSourcesOn(scope: WorkspaceScope, day: string) {
  const bounds = dayBounds(day, JOURNAL_TIME_ZONE);
  if (!bounds) return [];
  const { data, error } = await db(scope.admin, "talent_external_operations").select("request")
    .eq("user_id", scope.userId).eq("kind", "resource_search").gte("created_at", bounds.start).lt("created_at", bounds.end)
    .not("request->>mailboxGeneration", "is", null).limit(50);
  if (error) throw new Error(error.message);
  const generations = new Set<string>(((data ?? []) as Row[]).flatMap(row => row.request?.mailboxGeneration ? [String(row.request.mailboxGeneration)] : []));
  return [...generations].map(generation => ({ type: "gmail", generation }));
}

async function findEntry(scope: WorkspaceScope, path: string) {
  const name = path.slice(PREFIX.length);
  if (!name || name.includes("/")) throw notFound(path);
  const { id } = parseRecordName(name);
  if (!id) return { entry: null, name };
  const entries = await readJournalEntries(scope, { bodies: true });
  const found = entries.filter(entry => matchesId(entry.id, id));
  if (found.length > 1) throw new WorkspaceError(`${path}: ${id} starts more than one entry; use the full id.`);
  if (!found.length) throw notFound(path);
  return { entry: found[0], name };
}

function entryFile(path: string, entry: JournalEntry): WorkspaceFile {
  return {
    path, text: noteText(entry), revision: String(entry.revision), updatedAt: entry.createdAt, writable: "whole", dated: true,
    header: `What happened on ${entry.day}, as Harper's nightly review of that day wrote it.`,
  };
}

/** A new entry's title from a path without one: the readable part of the name, without a leading date. */
const titleFromName = (name: string) =>
  parseRecordName(name).slug.replace(/\.(md|txt)$/i, "").replace(/^\d{4}-\d{2}-\d{2}-?/, "").replace(/-+/g, " ").trim() || "Untitled";

async function createEntry(scope: WorkspaceScope, day: string, text: string, name: string) {
  const { title, content } = splitNoteText(text, titleFromName(name));
  const bounds = dayBounds(day, JOURNAL_TIME_ZONE);
  if (!bounds) throw new WorkspaceError(`The review day ${day} could not be read; nothing was saved.`);
  const { data: sameDay, error: countError } = await db(scope.admin, "talent_notes").select("id")
    .eq("talent_id", scope.userId).eq("kind", KIND).gte("created_at", bounds.start).lt("created_at", bounds.end);
  if (countError) throw new Error(countError.message);
  // Entries of a day keep the order they were written in: one second apart from the day's start.
  const createdAt = new Date(Date.parse(bounds.start) + ((sameDay ?? []) as Row[]).length * 1000).toISOString();
  const { data, error } = await db(scope.admin, "talent_notes")
    .insert({ talent_id: scope.userId, kind: KIND, title, content, source_refs: await mailSourcesOn(scope, day), revision: 1, created_at: createdAt, updated_at: new Date().toISOString() })
    .select(COLUMNS).single();
  if (error) throw new Error(error.message);
  return toEntry(data);
}

async function updateEntry(scope: WorkspaceScope, day: string, entry: JournalEntry, text: string) {
  const { title, content } = splitNoteText(text, entry.title);
  const { data: current, error: readError } = await db(scope.admin, "talent_notes").select("source_refs").eq("id", entry.id).maybeSingle();
  if (readError) throw new Error(readError.message);
  const refs = [...(Array.isArray(current?.source_refs) ? current.source_refs : []), ...(await mailSourcesOn(scope, day))];
  const unique = [...new Map(refs.map((ref: Row) => [JSON.stringify(ref), ref])).values()];
  const next = entry.revision + 1;
  const { data, error } = await db(scope.admin, "talent_notes")
    .update({ title, content, source_refs: unique, revision: next, updated_at: new Date().toISOString() })
    .eq("id", entry.id).eq("talent_id", scope.userId).eq("revision", entry.revision).select(COLUMNS);
  if (error) throw new Error(error.message);
  if (!data?.length) throw new WorkspaceError(`${journalPath(entry)} changed while this edit was saved; nothing was saved.`);
  return toEntry(data[0]);
}

export const journalAdapter: WorkspaceAdapter = {
  prefix: PREFIX,
  description: "What happened in each piece of work, one entry per piece, written by Harper's nightly review of the day. Newest day first.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== PREFIX) throw notFound(folder);
    const entries = await readJournalEntries(scope);
    return pageEntries(entries.map(entry => ({
      path: journalPath(entry), kind: "file" as const, tokens: -1, updatedAt: entry.createdAt, description: `${entry.day} · ${entry.title}`,
    })), cursor);
  },
  async read(scope, path) {
    const { entry } = await findEntry(scope, path);
    if (!entry) return { path, text: "", revision: null, updatedAt: null, writable: "whole", missing: true };
    return entryFile(path, entry);
  },
  async write(scope, path, content, revision, options) {
    const day = await reviewDayOf(scope, options);
    if (!day) throw refuse(path);
    const { entry, name } = await findEntry(scope, path);
    if (!entry) {
      if (revision !== null) throw new WorkspaceError(`${path} does not exist yet; write it without a revision to create it.`);
      const saved = await createEntry(scope, day, content, name);
      return { path: journalPath(saved), revision: String(saved.revision), summary: `${journalPath(saved)} created · revision ${saved.revision}.` };
    }
    const expected = revision ?? (options?.heldRevision === String(entry.revision) ? options.heldRevision : null);
    if (expected === null)
      throw new WorkspaceError(`${path} exists at revision ${entry.revision}. A whole write replaces it and needs ${path}@${entry.revision} after reading it to the end; edit changes part of it.`);
    if (String(entry.revision) !== expected) throw new WorkspaceError(`${path} is at revision ${entry.revision}, not ${expected}; nothing was saved.`);
    const saved = await updateEntry(scope, day, entry, content);
    return { path: journalPath(saved), revision: String(saved.revision), summary: `${journalPath(saved)} replaced · revision ${saved.revision}.` };
  },
  async edit(scope, path, edits, options) {
    const day = await reviewDayOf(scope, options);
    if (!day) throw refuse(path);
    for (let attempt = 0; ; attempt++) {
      const { entry, name } = await findEntry(scope, path);
      const text = applyTextEdits(entry ? noteText(entry) : "", edits, path);
      try {
        const saved = entry ? await updateEntry(scope, day, entry, text) : await createEntry(scope, day, text, name);
        return { path: journalPath(saved), revision: String(saved.revision), summary: `${journalPath(saved)} ${entry ? "edited" : "created"} · revision ${saved.revision}.` };
      } catch (error) {
        // Another write won the race; the edit is applied again to what it saved.
        if (attempt === 0 && error instanceof WorkspaceError && /changed while/.test(error.message)) continue;
        throw error;
      }
    }
  },
  async search(scope, query) {
    const filter = ilikeAny(["title", "content"], query.query);
    if (!filter) return [];
    const { data, error } = await db(scope.admin, "talent_notes").select(COLUMNS)
      .eq("talent_id", scope.userId).eq("kind", KIND).or(filter).order("created_at", { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Row[]).map(toEntry).flatMap(entry =>
      locateMatches(noteText(entry), query.query).map(range => ({ path: journalPath(entry), ...range, date: entry.createdAt, dated: true })));
  },
};
