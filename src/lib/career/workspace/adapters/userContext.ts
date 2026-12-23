/**
 * USER.md and companies/<company>.md: the person's Brief and Memory rows (`talent_contexts`).
 * Every change goes through the existing write_talent_context executor, so key conflicts,
 * company links, source references and embeddings behave as they do today.
 */
import { CORE_BUDGET, refuseOversizeWrite } from "../budget";
import type { TalentContextSourceRef } from "@/lib/talentOnboarding/talentContexts";
import { db, executorContext, workspaceDeps } from "../deps";
import { WorkspaceError, notFound } from "../errors";
import { asFolder, contentRevision, formatDay, matchesId, parseRecordName, recordName, uuidPrefixRange, UUID } from "../paths";
import { fileTokens, locateMatches, newestFirst, pageEntries, plural } from "../readContract";
import { applyTextEdits, diffRows, parseRowText, renderRowFile, rowWriteEdits, type RowFileModel, type RowItem, type RowSection } from "../rows";
import type { WorkspaceAdapter, WorkspaceCallOptions, WorkspaceFile, WorkspaceHit, WorkspaceListing, WorkspaceQuery, WorkspaceScope } from "../types";

type Row = Record<string, any>;

export type ContextRow = {
  id: number;
  ref: number;
  collection: "brief" | "memory";
  label: string | null;
  key: string | null;
  content: string;
  importance: 1 | 2 | 3;
  sourceRefs: TalentContextSourceRef[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  companyWorkspaceId: string | null;
  companyName: string | null;
};

/** Sources the workspace adds after a run read mail or a web page. Until a row is saved again without them, it waits for confirmation. */
export const EXTERNAL_SOURCE_TYPES = new Set(["gmail", "web", "company"]);

const SELECT = "id,ref,collection,label,key,content,importance,source_refs,revision,created_at,updated_at,company_workspace_id,company:company_workspace(company_name)";

function toContextRow(row: Row): ContextRow | null {
  const collection = row.collection === "brief" || row.collection === "memory" ? row.collection : null;
  const content = typeof row.content === "string" ? row.content.replace(/\r/g, "").trim() : "";
  if (!collection || !content || !Number.isSafeInteger(Number(row.ref))) return null;
  const importance = Number(row.importance);
  return {
    id: Number(row.id),
    ref: Number(row.ref),
    collection,
    label: typeof row.label === "string" && row.label.trim() ? row.label.trim() : null,
    key: typeof row.key === "string" && row.key.trim() ? row.key.trim() : null,
    content,
    importance: importance === 3 || importance === 2 || importance === 1 ? importance : 2,
    sourceRefs: Array.isArray(row.source_refs) ? row.source_refs.filter((ref: unknown) => ref && typeof ref === "object") : [],
    revision: Number(row.revision),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    companyWorkspaceId: typeof row.company_workspace_id === "string" ? row.company_workspace_id : null,
    companyName: typeof row.company?.company_name === "string" ? row.company.company_name : null,
  };
}

/** Every active Brief and Memory row of the person. */
export async function readContextRows(scope: Pick<WorkspaceScope, "admin" | "userId">) {
  const rows: ContextRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db(scope.admin, "talent_contexts").select(SELECT)
      .eq("talent_id", scope.userId).is("deleted_at", null).order("id", { ascending: true }).range(offset, offset + 499);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as Row[]).map(toContextRow).filter((row): row is ContextRow => Boolean(row)));
    if (!data || data.length < 500) break;
  }
  return rows;
}

/** "gmail", "web" or "company" when the row's latest source is outside text: mail, a web page, a company's message. */
export function unconfirmedSource(row: Pick<ContextRow, "sourceRefs">) {
  const last = row.sourceRefs.at(-1)?.type;
  return last && EXTERNAL_SOURCE_TYPES.has(last) ? last : null;
}

const SOURCE_TEXT: Record<string, string> = { gmail: "from mail, unconfirmed", web: "from a web page, unconfirmed", company: "from a company's message, unconfirmed" };

/** The source a run without the person (background: the nightly review, the periodic run) adds to the rows it writes. */
const UNATTENDED_SOURCE = "unattended";
const unattended = (scope: WorkspaceScope) => scope.runKind === "background" && !scope.theirWord;

/**
 * Written by Harper while the person was away, and not said again since in conversation. It stays in
 * the input like any row, but it is Harper's record rather than their word, so a later run may correct it
 * (docs/career-agent-harness-ko.md 4.6).
 */
export function writtenWithoutThem(row: Pick<ContextRow, "sourceRefs">) {
  return row.sourceRefs.at(-1)?.type === UNATTENDED_SOURCE;
}

function rowMeta(row: ContextRow, timeZone: string) {
  const external = unconfirmedSource(row);
  const fromMail = !external && row.sourceRefs.some(ref => ref.type === "gmail_message");
  const source = external ? SOURCE_TEXT[external] : writtenWithoutThem(row) ? "written by Harper without them" : fromMail ? "from mail" : "";
  return [formatDay(row.updatedAt, timeZone), source].filter(Boolean).join(" · ");
}

export const BRIEF_SECTION: RowSection = { key: "brief", heading: "## Brief" };
export const MEMORY_SECTIONS: Array<RowSection & { importance: 1 | 2 | 3; note: string }> = [
  { key: "memory3", heading: "## Memory · changes matching", importance: 3, note: "Facts that can change which opportunities fit." },
  { key: "memory2", heading: "## Memory · supporting context", importance: 2, note: "Useful background." },
  { key: "memory1", heading: "## Memory · continuity", importance: 1, note: "Facts that keep later conversations continuous." },
];
const BRIEF_NOTE = "Conditions this person wants in an opportunity, one per row as `label: content`.";
const importanceSection = (importance: number) => MEMORY_SECTIONS.find(section => section.importance === importance) ?? MEMORY_SECTIONS[1];

export type ContextItem = RowItem & { row: ContextRow };

export function briefText(row: Pick<ContextRow, "label" | "key" | "content">) {
  return `${row.label ?? "Career criteria"}${row.key ? ` (key: ${row.key})` : ""}: ${row.content}`;
}

function contextItem(row: ContextRow, timeZone: string): ContextItem {
  return {
    id: `${row.collection === "brief" ? "b" : "m"}${row.ref}`,
    text: row.collection === "brief" ? briefText(row) : row.content,
    section: row.collection === "brief" ? BRIEF_SECTION.key : importanceSection(row.importance).key,
    meta: rowMeta(row, timeZone),
    row,
  };
}

/** Memory rows by importance, then the most recent change first. */
function memoryOrder(rows: ContextRow[]) {
  return newestFirst(rows.map(row => ({ row, updatedAt: row.updatedAt })))
    .map(entry => entry.row)
    .sort((a, b) => b.importance - a.importance);
}

const USER_PREAMBLE = ["# USER.md"];

export function userModel(rows: ContextRow[], timeZone: string): { model: RowFileModel; items: ContextItem[] } {
  const briefs = rows.filter(row => row.collection === "brief").sort((a, b) => a.ref - b.ref).map(row => contextItem(row, timeZone));
  const memories = memoryOrder(rows.filter(row => row.collection === "memory" && !row.companyWorkspaceId)).map(row => contextItem(row, timeZone));
  return {
    model: {
      preamble: USER_PREAMBLE,
      sections: [
        { ...BRIEF_SECTION, note: BRIEF_NOTE, rows: briefs },
        ...MEMORY_SECTIONS.map(section => ({ ...section, rows: memories.filter(item => item.section === section.key) })),
      ],
    },
    items: [...briefs, ...memories],
  };
}

const USER_ID_PATTERN = /^[bm]\d+$/;

/** Reads a row written as briefText: `label (key: k): content`, `label: content` or content alone. */
export function parseBrief(text: string) {
  // The key annotation has its own ": ", so it is read before looking for the label's separator.
  const keyed = /^(.*?)\s*\(key:\s*([^)]*)\):\s+([\s\S]*)$/.exec(text);
  if (keyed) return { label: keyed[1].trim() || null, key: keyed[2].trim() || null as string | null | undefined, content: keyed[3].trim() };
  const at = text.indexOf(": ");
  if (at < 0) return { label: null as string | null, key: undefined as string | null | undefined, content: text.trim() };
  return { label: text.slice(0, at).trim() || null, key: undefined as string | null | undefined, content: text.slice(at + 2).trim() };
}

type ContextChange = Record<string, unknown> & { op: "add" | "update" | "delete" };

/** Executor changes for an edited Brief/Memory row file. */
function contextChanges(args: {
  items: ContextItem[];
  text: string;
  path: string;
  preamble: string[];
  sections: RowSection[];
  company?: string;
  /** A run without the person (background): rows they stated are changed only once they confirm (README 6.6, 6.8). */
  unattended?: boolean;
  /** Rows this run wrote itself, which it may still correct. */
  own?: readonly number[];
}) {
  const parsed = parseRowText(args.text, { preamble: args.preamble, sections: args.sections, idPattern: USER_ID_PATTERN });
  if (parsed.problems.length) throw new WorkspaceError(`Nothing was saved: in ${args.path}, ${parsed.problems.join("; ")}.`);
  const diff = diffRows(args.items, parsed.rows, args.path);
  if (args.unattended) {
    // What came from mail or the web and is still unconfirmed, and what Harper wrote without them, is Harper's
    // to correct; what they stated waits for them.
    const theirs = [...diff.deleted, ...diff.updated.filter(({ old, text }) => text !== old.row.content).map(({ old }) => old)]
      .filter(old => !unconfirmedSource(old.row) && !writtenWithoutThem(old.row) && !args.own?.includes(old.row.ref));
    if (theirs.length)
      throw new WorkspaceError(`Nothing was saved: ${theirs.map(old => old.id).join(", ")} ${theirs.length > 1 ? "are" : "is"} what they told Harper, and this run has no one to confirm a change with. New rows can be added now; write in TO_BRING_UP.md what to confirm or change with them next time.`);
  }
  const changes: ContextChange[] = [];
  const labels: string[] = [];
  const sectionName = (key: string) => args.sections.find(section => section.key === key)?.heading.replace(/^#+\s*/, "") ?? key;
  for (const old of diff.deleted) {
    changes.push({ op: "delete", ref: old.row.ref });
    labels.push(`${old.id} removed`);
  }
  for (const { old, text, section } of diff.updated) {
    const toBrief = section === BRIEF_SECTION.key;
    if (toBrief !== (old.row.collection === "brief"))
      throw new WorkspaceError(`Nothing was saved: ${old.id} is a ${old.row.collection === "brief" ? "Brief" : "Memory"} row and cannot move to ${sectionName(section)}. Remove it and add a new row there.`);
    if (old.row.collection === "brief") {
      const brief = parseBrief(text);
      const change: ContextChange = { op: "update", ref: old.row.ref };
      if (brief.content !== old.row.content) change.content = brief.content;
      if (brief.label && brief.label !== old.row.label) change.label = brief.label;
      if (brief.label !== null) {
        if (brief.key === undefined && old.row.key) change.key = "";
        else if (brief.key !== undefined && (brief.key ?? "") !== (old.row.key ?? "")) change.key = brief.key ?? "";
      }
      if (Object.keys(change).length > 2) {
        changes.push(change);
        labels.push(`${old.id} updated`);
      }
      continue;
    }
    const importance = MEMORY_SECTIONS.find(item => item.key === section)?.importance;
    const change: ContextChange = { op: "update", ref: old.row.ref };
    if (text !== old.row.content) change.content = text;
    if (importance && importance !== old.row.importance) change.importance = importance;
    if (Object.keys(change).length > 2) {
      changes.push(change);
      labels.push(`${old.id} ${change.content === undefined ? `moved to ${sectionName(section)}` : "updated"}`);
    }
  }
  for (const added of diff.added) {
    const forcedBrief = /^\[brief\]\s*/i.test(added.text);
    const text = added.text.replace(/^\[brief\]\s*/i, "");
    if (forcedBrief || added.section === BRIEF_SECTION.key) {
      if (args.company) throw new WorkspaceError(`Nothing was saved: Brief rows live in USER.md; ${args.path} holds Memory about one company.`);
      const brief = parseBrief(text);
      changes.push({ op: "add", collection: "brief", content: brief.content, ...(brief.label ? { label: brief.label } : {}), ...(brief.key ? { key: brief.key } : {}) });
      labels.push("Brief row added");
    } else {
      const importance = MEMORY_SECTIONS.find(item => item.key === added.section)?.importance ?? 1;
      changes.push({ op: "add", collection: "memory", content: text, importance, ...(args.company ? { company: args.company } : {}) });
      labels.push(`Memory row added under ${sectionName(added.section)}`);
    }
  }
  return { changes, labels };
}

/**
 * Rows written from outside text (mail, a web page, a company's message) carry that source, and rows a run
 * without the person wrote carry `unattended`, until saved again in conversation. The executor records the
 * conversation for every write, which alone would make Harper's own writing read as their word.
 */
async function markRowSources(scope: WorkspaceScope, refs: number[]) {
  const sources: TalentContextSourceRef[] = scope.provenance.externalRead
    ? (scope.provenance.sourceRefs.length ? scope.provenance.sourceRefs : [{ type: "web" }])
    : unattended(scope) ? [{ type: UNATTENDED_SOURCE }] : [];
  if (!sources.length || !refs.length) return;
  const { data, error } = await db(scope.admin, "talent_contexts").select("id,ref,revision,source_refs")
    .eq("talent_id", scope.userId).in("ref", refs).is("deleted_at", null);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Row[]) {
    const current = Array.isArray(row.source_refs) ? row.source_refs : [];
    const { error: updateError } = await db(scope.admin, "talent_contexts")
      .update({ source_refs: [...current, ...sources.map(source => ({ ...source }))] })
      .eq("id", row.id).eq("talent_id", scope.userId).eq("revision", row.revision);
    if (updateError) throw new Error(updateError.message);
  }
}

async function applyContextChanges(scope: WorkspaceScope, args: {
  path: string;
  changes: ContextChange[];
  labels: string[];
  options?: WorkspaceCallOptions;
}) {
  if (!args.changes.length) return `${args.path}: the edited text has the same rows; nothing changed.`;
  if (args.changes.length > 20) throw new WorkspaceError(`Nothing was saved: one edit of ${args.path} changes up to 20 rows; this one changes ${args.changes.length}.`);
  const deps = workspaceDeps(scope);
  const result = await deps.writeTalentContext({ changes: args.changes }, executorContext(scope, args.options?.toolContext, args.options?.callId)) as Row | null;
  const applied: Array<{ ref?: number }> = Array.isArray(result?.applied) ? result!.applied : [];
  const written = args.changes.flatMap((change, index) => change.op === "delete" ? [] : [Number(applied[index]?.ref)])
    .filter(ref => Number.isSafeInteger(ref));
  await markRowSources(scope, written);
  scope.provenance.writtenRefs = [...(scope.provenance.writtenRefs ?? []), ...written];
  const labels = args.labels.map((label, index) => {
    const change = args.changes[index];
    const ref = applied[index]?.ref;
    if (change?.op !== "add" || !ref) return label;
    return `${change.collection === "brief" ? "b" : "m"}${ref} added${label.includes("under") ? ` ${label.slice(label.indexOf("under"))}` : ""}`;
  });
  const linked = Array.isArray(result?.linkedCompanies) && result!.linkedCompanies.length
    ? ` Linked: ${result!.linkedCompanies.map((item: Row) => `m${item.ref} → ${item.company ?? "no company"}`).join(", ")}.` : "";
  const external = scope.provenance.externalRead && written.length
    ? " These rows carry the outside source they came from (mail, a web page, a company's message) and stay out of your starting input until saved again in conversation." : "";
  return `${args.path}: ${labels.join(" · ")}.${linked}${external}`;
}

function rowFile(path: string, model: RowFileModel, items: ContextItem[], missing = false): WorkspaceFile {
  const rendered = renderRowFile(model);
  const updatedAt = newestFirst(items.map(item => ({ updatedAt: item.row.updatedAt })))[0]?.updatedAt ?? null;
  return {
    path,
    text: rendered.text,
    revision: contentRevision(rendered.text),
    updatedAt,
    writable: "rows",
    rows: rendered.rows,
    ...(missing ? { missing: true } : {}),
  };
}

function searchRows(path: string, file: WorkspaceFile, query: WorkspaceQuery, items: ContextItem[]): WorkspaceHit[] {
  return locateMatches(file.text, query.query).map(range => {
    const row = file.rows?.find(entry => entry.startLine <= range.startLine && range.startLine <= entry.endLine);
    const item = row ? items.find(entry => entry.id === row.id) : undefined;
    return {
      path,
      ...range,
      date: item?.row.updatedAt ?? file.updatedAt,
      // Facts the person said or confirmed keep their rank as they age.
      dated: item ? Boolean(unconfirmedSource(item.row)) : false,
    };
  });
}

export const userAdapter: WorkspaceAdapter = {
  prefix: "USER.md",
  description: "Facts and conditions the person said or confirmed: Brief rows (conditions they want) and Memory rows by how much they change matching. Written row by row.",
  async read(scope, path) {
    if (path !== "USER.md") throw notFound(path);
    const rows = await readContextRows(scope);
    const { model, items } = userModel(rows, scope.timeZone);
    return rowFile("USER.md", model, items);
  },
  async write(scope, path, content, revision, options) {
    if (path !== "USER.md") throw notFound(path);
    const { model, items } = userModel(await readContextRows(scope), scope.timeZone);
    const edits = rowWriteEdits(model, items, content, revision, path, { idPattern: USER_ID_PATTERN, defaultSection: MEMORY_SECTIONS[1].key });
    return userAdapter.edit!(scope, path, edits, options);
  },
  async edit(scope, path, edits, options) {
    const rows = await readContextRows(scope);
    const { model, items } = userModel(rows, scope.timeZone);
    const current = renderRowFile(model).text;
    const text = applyTextEdits(current, edits, path);
    refuseOversizeWrite("USER.md", CORE_BUDGET.user, current, text);
    const plan = contextChanges({ items, text, path, preamble: model.preamble, sections: model.sections, unattended: unattended(scope), own: scope.provenance.writtenRefs });
    const summary = await applyContextChanges(scope, { path, ...plan, options });
    const after = await userAdapter.read(scope, path);
    return { path, revision: after.revision, summary };
  },
  async search(scope, query) {
    const file = await userAdapter.read(scope, "USER.md");
    const { items } = userModel(await readContextRows(scope), scope.timeZone);
    return searchRows("USER.md", file, query, items);
  },
};

// companies/<company>.md

type CompanyRecord = {
  id: string;
  name: string;
  rows: ContextRow[];
  notes: Array<{ id: string; kind: string; title: string; updatedAt: string }>;
  reactions: Array<{ feedback: string; reason: string | null; title: string; at: string }>;
};

/** The companies this person has Memory or notes about, with what they hold. */
async function readCompanyRecords(scope: WorkspaceScope, onlyIds?: string[], startingRows?: Promise<ContextRow[]>) {
  const rows = (await (startingRows ?? readContextRows(scope))).filter(row => row.collection === "memory" && row.companyWorkspaceId);
  let notesQuery = db(scope.admin, "talent_notes").select("id,kind,title,updated_at,company_workspace_id")
    .eq("talent_id", scope.userId).not("company_workspace_id", "is", null).in("kind", ["think", "work"]);
  if (onlyIds?.length) notesQuery = notesQuery.in("company_workspace_id", onlyIds);
  const notes = await notesQuery.order("updated_at", { ascending: false });
  if (notes.error) throw new Error(notes.error.message);
  const ids = [...new Set([
    ...rows.map(row => row.companyWorkspaceId!),
    ...((notes.data ?? []) as Row[]).map(note => String(note.company_workspace_id)),
    ...(onlyIds ?? []),
  ])].filter(id => !onlyIds || onlyIds.includes(id));
  const records = new Map<string, CompanyRecord>();
  if (!ids.length) return records;
  const [names, personal] = await Promise.all([
    db(scope.admin, "company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", ids),
    startingRows ? Promise.resolve(new Map()) : import("@/lib/career/companies/personalContext").then(module => module.readCompanyPersonalContext(scope.admin, scope.userId, ids)).catch(() => new Map()),
  ]);
  const nameOf = new Map<string, string>(((names.data ?? []) as Row[]).map(row => [String(row.company_workspace_id), String(row.company_name ?? "")]));
  for (const id of ids) {
    records.set(id, {
      id,
      name: nameOf.get(id) || rows.find(row => row.companyWorkspaceId === id)?.companyName || "Company",
      rows: rows.filter(row => row.companyWorkspaceId === id),
      notes: ((notes.data ?? []) as Row[]).filter(note => note.company_workspace_id === id)
        .map(note => ({ id: String(note.id), kind: String(note.kind), title: String(note.title ?? ""), updatedAt: String(note.updated_at ?? "") })),
      reactions: (personal.get(id)?.reactions ?? []) as CompanyRecord["reactions"],
    });
  }
  return records;
}

export const companyFilePath = (record: { id: string; name: string }) => `companies/${recordName(record.name, record.id)}.md`;

function notePath(note: { id: string; kind: string; title: string }) {
  return note.kind === "think" ? `goals/${recordName(note.title, note.id)}/GOAL.md` : `notes/${recordName(note.title, note.id)}.md`;
}

function companyModel(record: CompanyRecord, timeZone: string) {
  const preamble = [
    `# ${record.name}`,
    `Company ${record.id}. What this company means to this person: Memory rows linked to it.`,
    ...(record.reactions.length
      ? [`Reactions: ${record.reactions.map(reaction => `${reaction.feedback} "${reaction.title}" ${formatDay(reaction.at, timeZone)}${reaction.reason ? ` (${reaction.reason})` : ""}`).join(" · ")}`]
      : []),
    ...(record.notes.length ? [`Notes: ${record.notes.map(note => `${notePath(note)} (${formatDay(note.updatedAt, timeZone)})`).join(" · ")}`] : []),
  ];
  const items = memoryOrder(record.rows).map(row => contextItem(row, timeZone));
  const model: RowFileModel = {
    preamble,
    sections: MEMORY_SECTIONS.map(section => ({ ...section, rows: items.filter(item => item.section === section.key) })),
  };
  return { model, items };
}

/** The company a `companies/` path names: an id prefix among this person's companies or in the directory, a full id, or a name. */
async function resolveCompany(scope: WorkspaceScope, name: string, known: Map<string, CompanyRecord>) {
  const { slug, id } = parseRecordName(name);
  if (id) {
    const mine = [...known.keys()].filter(candidate => matchesId(candidate, id));
    if (mine.length === 1) return mine[0];
    let query = db(scope.admin, "company_workspace").select("company_workspace_id,company_name");
    if (UUID.test(id)) query = query.eq("company_workspace_id", id);
    else {
      const [low, high] = uuidPrefixRange(id);
      query = query.gte("company_workspace_id", low).lte("company_workspace_id", high);
    }
    const { data, error } = await query.limit(5);
    if (error) throw new Error(error.message);
    const found = (data ?? []) as Row[];
    if (found.length === 1) return String(found[0].company_workspace_id);
    if (found.length > 1)
      throw new WorkspaceError(`${id} starts more than one company id: ${found.map(row => `${row.company_name} (${row.company_workspace_id})`).join(", ")}. Use the full id.`);
    throw new WorkspaceError(`No company has an id starting ${id}.`);
  }
  const { resolveLinkedCompany } = await import("@/lib/career/companies/linked");
  const label = slug.replace(/-/g, " ");
  const byName = [...known.values()].filter(record => record.name.toLowerCase() === label.toLowerCase());
  if (byName.length === 1) return byName[0].id;
  try {
    return (await resolveLinkedCompany(scope.admin, label, { register: false, talentId: scope.userId })).id;
  } catch (error) {
    throw new WorkspaceError(error instanceof Error ? error.message : String(error));
  }
}

async function companyFile(scope: WorkspaceScope, path: string) {
  const name = path.slice("companies/".length);
  if (!name || name.includes("/")) throw notFound(path);
  const known = await readCompanyRecords(scope);
  const id = await resolveCompany(scope, name, known);
  let record = known.get(id);
  if (!record) {
    const extra = await readCompanyRecords(scope, [id]);
    record = extra.get(id);
  }
  if (!record) throw notFound(path);
  const { model, items } = companyModel(record, scope.timeZone);
  const canonical = companyFilePath(record);
  return { record, model, items, file: rowFile(canonical, model, items, !record.rows.length && !record.notes.length) };
}

export const companiesAdapter: WorkspaceAdapter = {
  prefix: "companies/",
  description: "What each company means to this person: Memory rows linked to the company, reactions and note paths. Adding a row links new Memory to that company.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "companies/") throw notFound(folder);
    const records = await readCompanyRecords(scope);
    const entries: WorkspaceListing[] = [...records.values()].map(record => {
      const { model, items } = companyModel(record, scope.timeZone);
      const text = renderRowFile(model).text;
      const updatedAt = newestFirst([
        ...items.map(item => ({ updatedAt: item.row.updatedAt })),
        ...record.notes.map(note => ({ updatedAt: note.updatedAt })),
      ])[0]?.updatedAt ?? null;
      return {
        path: companyFilePath(record),
        kind: "file",
        tokens: fileTokens(text),
        updatedAt,
        description: [record.name, plural(record.rows.length, "memory row"), record.notes.length ? plural(record.notes.length, "note") : ""].filter(Boolean).join(" · "),
      };
    });
    return pageEntries(newestFirst(entries), cursor);
  },
  async read(scope, path) {
    return (await companyFile(scope, path)).file;
  },
  async write(scope, path, content, revision, options) {
    const { model, items, file } = await companyFile(scope, path);
    const edits = rowWriteEdits(model, items, content, revision, file.path, { idPattern: USER_ID_PATTERN, defaultSection: MEMORY_SECTIONS[1].key });
    return companiesAdapter.edit!(scope, file.path, edits, options);
  },
  async edit(scope, path, edits, options) {
    const { record, model, items, file } = await companyFile(scope, path);
    const text = applyTextEdits(file.text, edits, file.path);
    const plan = contextChanges({ items, text, path: file.path, preamble: model.preamble, sections: model.sections, company: record.id, unattended: unattended(scope), own: scope.provenance.writtenRefs });
    const summary = await applyContextChanges(scope, { path: file.path, ...plan, options });
    const after = await companiesAdapter.read(scope, file.path);
    return { path: file.path, revision: after.revision, summary };
  },
  async search(scope, query) {
    const records = await readCompanyRecords(scope, query.companyWorkspaceId ? [query.companyWorkspaceId] : undefined);
    return [...records.values()].flatMap(record => {
      const { model, items } = companyModel(record, scope.timeZone);
      return searchRows(companyFilePath(record), rowFile(companyFilePath(record), model, items), query, items);
    });
  },
};


export { companyModel, readCompanyRecords };
