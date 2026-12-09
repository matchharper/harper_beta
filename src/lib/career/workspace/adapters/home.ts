/**
 * What Career home and the person's calendar of record hold: open action items, things worth a
 * look (home.md), appointments, Harper's saved schedules, company follows and unanswered forms.
 * home.md and appointments.md are written row by row through their existing executors; the rest
 * is read-only here.
 */
import { createHash } from "node:crypto";
import type { CareerActionItem } from "@/lib/career/actionItems";
import { listCareerActionItems } from "@/lib/career/actionItems.server";
import { careerContentDateOnly, type CareerContentSuggestion } from "@/lib/career/contentSuggestions";
import { listCareerContentSuggestions } from "@/lib/career/contentSuggestions.server";
import { readTalentSchedules } from "@/lib/career/meetings/server";
import type { TalentMeetingSchedule } from "@/lib/career/meetings/types";
import { formatCareerSchedules, listCareerSchedules, readCareerSchedule } from "@/lib/career/schedules/server";
import { formatCareerFormForModel } from "@/lib/career/forms/format";
import { readCareerFormDrafts, typedAnswerLines } from "@/lib/career/forms/drafts";
import { parseCareerForm } from "@/lib/career/forms/schema";
import { executorContext, workspaceDeps } from "../deps";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, contentRevision, formatDay, formatTime, id8, matchesId, parseRecordName, recordName, slugify, zonedIso } from "../paths";
import { fileTokens, locateMatches, newestFirst, pageEntries } from "../readContract";
import { applyTextEdits, diffRows, parseRowText, renderRowFile, rowFields, rowWriteEdits, type RowFileModel, type RowItem } from "../rows";
import type { WorkspaceAdapter, WorkspaceFile, WorkspaceListing, WorkspaceScope } from "../types";

type Row = Record<string, any>;

const searchFile = (file: WorkspaceFile, query: { query: string }, dated: boolean) =>
  locateMatches(file.text, query.query).map(range => ({ path: file.path, ...range, date: file.updatedAt, dated }));

// action_items.md

/**
 * The person's to-do list on Career home, written row by row like home.md. A row's changes go through the
 * existing to-do executor (manage_action_items), which keeps its revision checks and creation identity.
 * The file's order is the display order; the server dates each card so Harper can tell how long it has waited.
 */
const ACTION_PREAMBLE = [
  "# action_items.md",
  "The person's to-do list on Career home, the first thing they see there: the steps waiting on them. A card's button does its step in one tap; tapping the rest of the card offers send, reply and close.",
];
const ACTION_SECTION = { key: "items", heading: "## Open" };
const ACTION_NOTE = "Cards show exactly as written, so write them in the language you use with the person. A row is a title line, then optional indented detail (what is waiting, what happens next), button (the short label on the card's button), send (what the button sends as their message; without it the button opens a reply with the card attached), open (form <id> or role <id>: the button opens that form beside the chat, or that opportunity's page, and sends nothing) and urgency (soon or urgent, only for a real time reason). The [id · dates] before a row is the server's name for it and is not shown; a new row has none. The top row shows first. Removing a row closes the card; the work behind it stays.";
const ACTION_FIELDS = ["detail", "button", "send", "open", "urgency"] as const;
const OPEN_TARGET = /^(form)\s+#?(\d+)$|^(role)\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const URGENCIES = new Set(["normal", "soon", "urgent"]);

type ActionRow = RowItem & { item: CareerActionItem };

function actionRow(item: CareerActionItem, timeZone: string): ActionRow {
  const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
  const lines = [
    oneLine(item.title),
    item.description.trim() ? `detail: ${oneLine(item.description)}` : "",
    item.buttonText.trim() ? `button: ${oneLine(item.buttonText)}` : "",
    item.action.type === "send_message" && item.action.text.trim() ? `send: ${oneLine(item.action.text)}` : "",
    item.action.open ? `open: ${item.action.open.kind} ${item.action.open.id}` : "",
    item.urgency !== "normal" ? `urgency: ${item.urgency}` : "",
  ].filter(Boolean);
  const added = item.createdAt ? formatDay(item.createdAt, timeZone) : "";
  const changed = item.updatedAt ? formatDay(item.updatedAt, timeZone) : "";
  const meta = [added && `added ${added}`, changed && changed !== added ? `changed ${changed}` : ""].filter(Boolean).join(" · ");
  return { id: `a${id8(item.id)}`, text: lines.join("\n"), section: ACTION_SECTION.key, ...(meta ? { meta } : {}), item };
}

async function actionModel(scope: WorkspaceScope) {
  const items = (await listCareerActionItems({ admin: scope.admin, userId: scope.userId })).map(item => actionRow(item, scope.timeZone));
  const model: RowFileModel = { preamble: ACTION_PREAMBLE, sections: [{ ...ACTION_SECTION, note: ACTION_NOTE, rows: items }] };
  return { model, items };
}

function actionFile(model: RowFileModel, items: ActionRow[]): WorkspaceFile {
  const rendered = renderRowFile(model);
  return {
    path: "action_items.md", text: rendered.text, revision: contentRevision(rendered.text),
    updatedAt: newestFirst(items.map(row => ({ updatedAt: row.item.updatedAt ?? null })))[0]?.updatedAt ?? null,
    writable: "rows", rows: rendered.rows, dated: true,
  };
}

export async function readActionItemsFile(scope: WorkspaceScope): Promise<WorkspaceFile> {
  const { model, items } = await actionModel(scope);
  return actionFile(model, items);
}

/** A row's text → the card it saves. A card without send still lets them reply; an old reply note is kept. */
function actionContent(text: string, old: CareerActionItem | null, priority: number) {
  const { title, fields, free } = rowFields(text, ACTION_FIELDS);
  const detail = [fields.detail, ...free].filter(Boolean).join(" ").trim();
  const send = (fields.send ?? "").trim();
  const urgency = (fields.urgency ?? "normal").trim().toLowerCase() || "normal";
  if (!title) throw new WorkspaceError("Nothing was saved: every row needs a title line.");
  if (/^\[[^\]]*\]/.test(title)) throw new WorkspaceError(`Nothing was saved: "${title}" starts with a [..] marker, which is the server's name for a row already in the file. Write a new card's title without one, and keep an existing row's marker exactly as read.`);
  if (!URGENCIES.has(urgency)) throw new WorkspaceError(`Nothing was saved: "${title}" has urgency "${urgency}"; use soon or urgent, or leave it out.`);
  const openText = (fields.open ?? "").trim();
  const target = openText ? OPEN_TARGET.exec(openText) : null;
  if (openText && !target) throw new WorkspaceError(`Nothing was saved: "${title}" has open "${openText}"; use form <id> or role <role id>, or leave it out.`);
  const open = target ? { kind: (target[1] ?? target[3])!.toLowerCase() as "form" | "role", id: (target[2] ?? target[4])!.toLowerCase() } : undefined;
  const base = send
    ? { type: "send_message" as const, text: send }
    : old?.action.type === "compose_reply" ? { type: old.action.type, text: old.action.text } : { type: "compose_reply" as const, text: "" };
  const action = open ? { ...base, open } : base;
  return { title, description: detail, buttonText: (fields.button ?? "").trim(), action, priority, urgency };
}

/**
 * The file's order is the display order (higher priority shows first). Cards that keep their order keep their
 * priorities, and a card added above or below them takes one past the end, so adding a card changes no other.
 * A reorder, or a card added between others, numbers the list again from the top.
 */
function displayPriorities(stored: Array<number | undefined>, renderedIds: string[], keptIds: Array<string | null>) {
  const oldIds = keptIds.filter((id): id is string => Boolean(id));
  const sameOrder = renderedIds.filter(id => oldIds.includes(id)).join() === oldIds.join();
  const first = stored.findIndex(value => value !== undefined);
  const last = stored.length - 1 - [...stored].reverse().findIndex(value => value !== undefined);
  const between = first >= 0 && stored.some((value, index) => value === undefined && index > first && index < last);
  if (first < 0 || !sameOrder || between) return stored.map((_, index) => stored.length - index);
  const known = stored.filter((value): value is number => value !== undefined);
  const top = Math.max(...known), bottom = Math.min(...known);
  return stored.map((value, index) => value ?? (index < first ? top + (first - index) : bottom - (index - last)));
}

export const actionItemsAdapter: WorkspaceAdapter = {
  prefix: "action_items.md",
  description: "The person's to-do list on Career home: the steps waiting on them. Written row by row: add a row for a step, remove one to close it, reorder to change what shows first.",
  async read(scope, path) {
    if (path !== "action_items.md") throw notFound(path);
    return readActionItemsFile(scope);
  },
  async write(scope, path, content, revision, options) {
    if (path !== "action_items.md") throw notFound(path);
    const { model, items } = await actionModel(scope);
    return actionItemsAdapter.edit!(scope, path, rowWriteEdits(model, items, content, revision, path, { idPattern: /^a[0-9a-f]{8}$/, fields: ACTION_FIELDS }), options);
  },
  async edit(scope, path, edits, options) {
    const { model, items } = await actionModel(scope);
    const text = applyTextEdits(renderRowFile(model).text, edits, path);
    const parsed = parseRowText(text, { preamble: model.preamble, sections: model.sections, idPattern: /^a[0-9a-f]{8}$/, fields: ACTION_FIELDS });
    if (parsed.problems.length) throw new WorkspaceError(`Nothing was saved: in ${path}, ${parsed.problems.join("; ")}.`);
    const diff = diffRows(items, parsed.rows, path);
    const removed = new Set(diff.deleted.map(row => row.id));
    const edited = new Map(diff.updated.map(change => [change.old.id, change.text]));
    const byId = new Map(items.map(row => [row.id, row]));
    const kept = parsed.rows.filter(row => row.text.trim() && !(row.id && removed.has(row.id)));
    const priorities = displayPriorities(kept.map(row => (row.id ? byId.get(row.id)?.item.priority : undefined)), items.map(row => row.id), kept.map(row => row.id));
    const changes: Row[] = diff.deleted.map(row => ({ operation: "delete", id: row.item.id, expectedRevision: row.item.revision }));
    for (const [index, row] of kept.entries()) {
      const priority = priorities[index];
      const old = row.id ? byId.get(row.id) : undefined;
      if (!old) {
        changes.push({ operation: "create", item: actionContent(row.text.trim(), null, priority) });
        continue;
      }
      const text = edited.get(old.id);
      if (text === undefined && old.item.priority === priority) continue;
      const item = text === undefined ? { priority } : actionContent(text, old.item, priority);
      changes.push({ operation: "update", id: old.item.id, expectedRevision: old.item.revision, item });
    }
    if (!changes.length) return { path, revision: contentRevision(text), summary: `${path}: the edited text has the same rows; nothing changed.` };
    const context = executorContext(scope, options?.toolContext, options?.callId);
    const result = await workspaceDeps(scope).manageActionItems({ operation: "batch", changes }, context) as Row | null;
    const titleOf = (change: Row) => change.item?.title ?? items.find(row => row.item.id === change.id)?.item.title ?? "a card";
    const verbs: Record<string, string> = { create: "added", update: "changed", delete: "closed" };
    const done = new Set(["created", "already_created", "updated", "deleted"]);
    const results: Row[] = Array.isArray(result?.results) ? result.results : [];
    const lines = changes.map((change, index) => {
      const status = String(results[index]?.status ?? "unconfirmed");
      const what = change.operation === "update" && Object.keys(change.item).length === 1 ? "moved" : verbs[change.operation];
      return `- ${what} "${titleOf(change)}"${done.has(status) ? "" : `: ${status}`}`;
    });
    const after = await actionItemsAdapter.read(scope, path);
    return { path, revision: after.revision, summary: [`${path}:`, ...lines].join("\n") };
  },
  async search(scope, query) {
    return searchFile(await readActionItemsFile(scope), query, true);
  },
};

// home.md

const HOME_PREAMBLE = ["# home.md", "Things worth a look on Career home: events, sign-ups, articles and posts. Saved items stay until they expire."];
const HOME_SECTION = { key: "items", heading: "## Shown now" };
const HOME_NOTE = "A new row is a title line, then indented kind (event, signup, article, post), url and why lines; an event also needs when. Removing a row withdraws the item.";
const HOME_FIELDS = ["kind", "url", "why", "reason", "when", "ends", "where", "deadline", "source", "published"] as const;

type HomeItem = RowItem & { item: CareerContentSuggestion };

function homeRow(item: CareerContentSuggestion, timeZone: string): HomeItem {
  const when = item.startsAt
    ? careerContentDateOnly(item) ? `${item.startsAt.slice(0, 10)} (date only)`
      : `${formatTime(item.startsAt, timeZone)}${item.endsAt ? ` to ${formatTime(item.endsAt, timeZone)}` : ""}`
    : "";
  const lines = [
    item.title,
    `kind: ${item.kind}`,
    `url: ${item.url}`,
    when ? `when: ${when}` : "",
    item.location ? `where: ${item.location}` : "",
    item.deadline ? `deadline: ${formatTime(item.deadline, timeZone)}` : "",
    item.source ? `source: ${item.source}` : "",
    `why: ${item.reason}`,
    `shown until: ${formatDay(item.expiresAt, timeZone)}`,
  ].filter(Boolean);
  return { id: `c${id8(item.id)}`, text: lines.join("\n"), section: HOME_SECTION.key, meta: item.status, item };
}

async function homeModel(scope: WorkspaceScope) {
  const items = (await listCareerContentSuggestions({ admin: scope.admin, userId: scope.userId })).map(item => homeRow(item, scope.timeZone));
  const model: RowFileModel = { preamble: HOME_PREAMBLE, sections: [{ ...HOME_SECTION, note: HOME_NOTE, rows: items }] };
  return { model, items };
}

function homeFile(model: RowFileModel, items: HomeItem[]): WorkspaceFile {
  const rendered = renderRowFile(model);
  return {
    path: "home.md", text: rendered.text, revision: contentRevision(rendered.text),
    updatedAt: newestFirst(items.map(item => ({ updatedAt: item.item.createdAt })))[0]?.updatedAt ?? null,
    writable: "rows", rows: rendered.rows, dated: true,
  };
}

const resultLines = (result: unknown) => {
  const value = result as Row | null;
  return typeof value?.modelOutput === "string" ? value.modelOutput.trim() : "";
};

export const homeAdapter: WorkspaceAdapter = {
  prefix: "home.md",
  description: "Things worth a look on Career home (events, sign-ups, articles, posts). Written row by row: add a row to save an item, remove one to withdraw it.",
  async read(scope, path) {
    if (path !== "home.md") throw notFound(path);
    const { model, items } = await homeModel(scope);
    return homeFile(model, items);
  },
  async write(scope, path, content, revision, options) {
    if (path !== "home.md") throw notFound(path);
    const { model, items } = await homeModel(scope);
    return homeAdapter.edit!(scope, path, rowWriteEdits(model, items, content, revision, path, { idPattern: /^c[0-9a-f]{8}$/ }), options);
  },
  async edit(scope, path, edits, options) {
    const { model, items } = await homeModel(scope);
    const text = applyTextEdits(renderRowFile(model).text, edits, path);
    const parsed = parseRowText(text, { preamble: model.preamble, sections: model.sections, idPattern: /^c[0-9a-f]{8}$/ });
    if (parsed.problems.length) throw new WorkspaceError(`Nothing was saved: in ${path}, ${parsed.problems.join("; ")}.`);
    const diff = diffRows(items, parsed.rows, path);
    if (diff.updated.length)
      throw new WorkspaceError(`Nothing was saved: a saved item cannot be changed (${diff.updated.map(change => change.old.id).join(", ")}). Remove it and add a new row.`);
    const context = executorContext(scope, options?.toolContext, options?.callId);
    const deps = workspaceDeps(scope);
    const out: string[] = [];
    if (diff.deleted.length) {
      out.push(resultLines(await deps.manageContentSuggestions({ operation: "remove", ids: diff.deleted.map(row => row.item.id) }, context)));
    }
    if (diff.added.length) {
      const additions = diff.added.map(added => {
        const { title, fields } = rowFields(added.text, HOME_FIELDS);
        const [start, end] = (fields.when ?? "").split(/\s+to\s+/);
        const startsAt = start ? zonedIso(start.replace(/\s*\(date only\)\s*$/, ""), scope.timeZone) ?? start : undefined;
        const endsAt = end ? zonedIso(end, scope.timeZone) ?? end : fields.ends ? zonedIso(fields.ends, scope.timeZone) ?? fields.ends : undefined;
        return {
          kind: fields.kind?.trim(),
          url: fields.url?.trim(),
          title,
          reason: (fields.why ?? fields.reason ?? "").trim(),
          ...(fields.source ? { source: fields.source.trim() } : {}),
          ...(startsAt ? { startsAt } : {}),
          ...(endsAt ? { endsAt } : {}),
          ...(fields.where ? { location: fields.where.trim() } : {}),
          ...(fields.deadline ? { deadline: zonedIso(fields.deadline, scope.timeZone) ?? fields.deadline.trim() } : {}),
          ...(fields.published ? { publishedAt: zonedIso(fields.published, scope.timeZone) ?? fields.published.trim() } : {}),
        };
      });
      const missing = additions.flatMap(item => [!item.kind && "kind", !item.url && "url", !item.title && "a title line", !item.reason && "why"].filter(Boolean).map(field => `"${item.title || "new row"}" needs ${field}`));
      if (missing.length) throw new WorkspaceError(`Nothing was saved: ${missing.join("; ")}.`);
      try {
        out.push(resultLines(await deps.manageContentSuggestions({ operation: "add", items: additions }, context)));
      } catch (error) {
        throw new WorkspaceError(`New rows were not saved: ${error instanceof Error ? error.message : String(error)}${diff.deleted.length ? " The removals above were applied." : ""}`);
      }
    }
    if (!out.length) return { path, revision: contentRevision(text), summary: `${path}: the edited text has the same rows; nothing changed.` };
    const after = await homeAdapter.read(scope, path);
    return { path, revision: after.revision, summary: `${path}:\n${out.filter(Boolean).join("\n")}` };
  },
  async search(scope, query) {
    return searchFile(await homeAdapter.read(scope, "home.md"), query, true);
  },
};

// appointments.md

const APPOINTMENT_PREAMBLE = ["# appointments.md", "The person's actual appointments (interviews, calls, events they signed up for), in each appointment's own time zone."];
const UPCOMING = { key: "upcoming", heading: "## Upcoming" };
const PAST = { key: "past", heading: "## Past" };
const APPOINTMENT_NOTE = "A row is a title line, then indented `when: <date> <start> (<time zone>)`, with ` to <end>` after the start when the end is known, and optional position (role id), notes and source key lines. Removing a row cancels the appointment.";
const APPOINTMENT_FIELDS = ["when", "position", "notes", "link", "source key", "role"] as const;

type AppointmentItem = RowItem & { schedule: TalentMeetingSchedule };

function appointmentWhen(row: TalentMeetingSchedule) {
  const date = row.source_refs?.calendarDate;
  if (typeof date === "string" && date) return `${date.slice(0, 10)} (date only)`;
  if (!row.confirmed_start_at) return "unconfirmed";
  const start = formatTime(row.confirmed_start_at, row.timezone);
  const end = row.confirmed_end_at ? formatTime(row.confirmed_end_at, row.timezone) : "";
  const endShown = end && end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end;
  return `${start}${endShown ? ` to ${endShown}` : ""} (${row.timezone})`;
}

function appointmentRow(row: TalentMeetingSchedule, section: string): AppointmentItem {
  const notes = (row.content ?? "").trim().split("\n").filter(line => line.trim());
  const lines = [
    row.title,
    `when: ${appointmentWhen(row)}`,
    row.role ? `position: ${row.role.company_workspace?.company_name ?? ""} / ${row.role.name} (role ${row.role_id})` : row.role_id ? `position: role ${row.role_id}` : "",
    row.calendar?.conference_url ? `link: ${row.calendar.conference_url}` : "",
    row.source_key ? `source key: ${row.source_key}` : "",
    ...(notes.length ? [`notes: ${notes[0]}`, ...notes.slice(1)] : []),
  ].filter(Boolean);
  return { id: `a${id8(row.id)}`, text: lines.join("\n"), section, meta: `v${row.version}`, schedule: row };
}

async function appointmentModel(scope: WorkspaceScope) {
  const schedules: TalentMeetingSchedule[] = [];
  for (let offset: number | null = 0; offset !== null && schedules.length < 500;) {
    const page = await readTalentSchedules({ admin: scope.admin, userId: scope.userId, offset, limit: 100 });
    schedules.push(...page.schedules);
    offset = page.nextOffset;
  }
  const now = workspaceDeps(scope).now();
  const startOf = (row: TalentMeetingSchedule) => {
    const date = row.source_refs?.calendarDate;
    return Date.parse(typeof date === "string" && date ? `${date.slice(0, 10)}T23:59:59Z` : row.confirmed_start_at ?? "");
  };
  const upcoming = schedules.filter(row => startOf(row) >= now.getTime()).sort((a, b) => startOf(a) - startOf(b));
  const past = schedules.filter(row => !(startOf(row) >= now.getTime())).sort((a, b) => (startOf(b) || 0) - (startOf(a) || 0));
  const items = [...upcoming.map(row => appointmentRow(row, UPCOMING.key)), ...past.map(row => appointmentRow(row, PAST.key))];
  const model: RowFileModel = {
    preamble: APPOINTMENT_PREAMBLE,
    sections: [
      { ...UPCOMING, note: APPOINTMENT_NOTE, rows: items.filter(item => item.section === UPCOMING.key) },
      { ...PAST, rows: items.filter(item => item.section === PAST.key) },
    ],
  };
  return { model, items, upcoming };
}

/** `when` back into instants: "2026-11-26 14:00 to 15:00 (Asia/Seoul)". */
function parseWhen(value: string, fallbackZone: string) {
  const zone = /\(([^()]+)\)\s*$/.exec(value)?.[1]?.trim() || fallbackZone;
  const text = value.replace(/\([^()]*\)\s*$/, "").trim();
  if (/date only/.test(value)) return { dateOnly: true as const, zone };
  const [start, endRaw] = text.split(/\s+to\s+/);
  const end = endRaw && /^\d{1,2}:\d{2}$/.test(endRaw.trim()) ? `${start.trim().slice(0, 10)} ${endRaw.trim()}` : endRaw?.trim();
  const toLocal = (part: string | undefined) => part ? part.trim().replace(" ", "T") : undefined;
  return { dateOnly: false as const, zone, start: toLocal(start), end: toLocal(end) };
}

function appointmentInput(text: string, scope: WorkspaceScope, fallbackZone: string) {
  const { title, fields, free } = rowFields(text, APPOINTMENT_FIELDS);
  const when = fields.when ? parseWhen(fields.when, fallbackZone) : null;
  const role = /role\s+([0-9a-f-]{36})/i.exec(fields.position ?? fields.role ?? "")?.[1] ?? null;
  const notes = [fields.notes, ...free].filter(Boolean).join("\n").trim();
  return { title, when, role, notes, sourceKey: fields["source key"]?.trim() || null, zone: when?.zone ?? scope.timeZone };
}

export const appointmentsAdapter: WorkspaceAdapter = {
  prefix: "appointments.md",
  description: "The person's actual appointments (interviews, calls, events), upcoming first. Written row by row: a new row records one, a changed row updates it, a removed row cancels it. Nothing is sent to anyone.",
  async read(scope, path) {
    if (path !== "appointments.md") throw notFound(path);
    const { model, items } = await appointmentModel(scope);
    const rendered = renderRowFile(model);
    return { path, text: rendered.text, revision: contentRevision(rendered.text), updatedAt: null, writable: "rows", rows: rendered.rows };
  },
  async write(scope, path, content, revision, options) {
    if (path !== "appointments.md") throw notFound(path);
    const { model, items } = await appointmentModel(scope);
    return appointmentsAdapter.edit!(scope, path, rowWriteEdits(model, items, content, revision, path, { idPattern: /^a[0-9a-f]{8}$/ }), options);
  },
  async edit(scope, path, edits, options) {
    const { model, items } = await appointmentModel(scope);
    const text = applyTextEdits(renderRowFile(model).text, edits, path);
    const parsed = parseRowText(text, { preamble: model.preamble, sections: model.sections, idPattern: /^a[0-9a-f]{8}$/ });
    if (parsed.problems.length) throw new WorkspaceError(`Nothing was saved: in ${path}, ${parsed.problems.join("; ")}.`);
    // The section follows the time; moving a row between Upcoming and Past changes nothing by itself.
    const diff = diffRows(items, parsed.rows.map(row => ({ ...row, section: row.id ? items.find(item => item.id === row.id)?.section ?? row.section : row.section })), path);
    const context = executorContext(scope, options?.toolContext, options?.callId);
    const deps = workspaceDeps(scope);
    const done: string[] = [];
    for (const old of diff.deleted) {
      await deps.upsertTalentSchedules({ action: "cancel", schedule_id: old.schedule.id, expected_version: old.schedule.version }, context);
      done.push(`${old.id} cancelled`);
    }
    for (const { old, text: rowText } of diff.updated) {
      const before = appointmentInput(old.text, scope, old.schedule.timezone);
      const after = appointmentInput(rowText, scope, old.schedule.timezone);
      const input: Record<string, unknown> = { action: "update", schedule_id: old.schedule.id, expected_version: old.schedule.version };
      if (after.title && after.title !== before.title) input.title = after.title;
      if (after.notes !== before.notes) input.content = after.notes;
      if (after.role !== before.role) input.role_id = after.role;
      if (after.when && !after.when.dateOnly && JSON.stringify(after.when) !== JSON.stringify(before.when)) {
        if (!after.when.start) throw new WorkspaceError(`Nothing more was saved: ${old.id} needs a start in when.`);
        Object.assign(input, { starts_at: after.when.start, ends_at: after.when.end ?? null, timezone: after.when.zone });
      }
      if (Object.keys(input).length === 3) continue;
      await deps.upsertTalentSchedules(input, context);
      done.push(`${old.id} updated`);
    }
    for (const added of diff.added) {
      const input = appointmentInput(added.text, scope, scope.timeZone);
      if (!input.title || !input.when || input.when.dateOnly || !input.when.start)
        throw new WorkspaceError(`Nothing more was saved: a new appointment needs a title line and when with a start time.${done.length ? ` Already applied: ${done.join(", ")}.` : ""}`);
      const sourceKey = input.sourceKey ?? `workspace:${createHash("sha256").update(`${input.title}\n${input.when.start}`).digest("hex").slice(0, 16)}`;
      const result = await deps.upsertTalentSchedules({
        action: "create", title: input.title, content: input.notes, starts_at: input.when.start,
        ...(input.when.end ? { ends_at: input.when.end } : {}), timezone: input.when.zone, source_key: sourceKey,
        ...(input.role ? { role_id: input.role } : {}),
      }, context) as Row | null;
      done.push(`${result?.schedule?.id ? `a${id8(result.schedule.id)}` : "new appointment"} recorded`);
    }
    const after = await appointmentsAdapter.read(scope, path);
    return {
      path,
      revision: after.revision,
      summary: done.length ? `${path}: ${done.join(" · ")}. No company message or calendar invitation was sent.` : `${path}: the edited text has the same rows; nothing changed.`,
    };
  },
  async search(scope, query) {
    return searchFile(await appointmentsAdapter.read(scope, "appointments.md"), query, true);
  },
};

export async function upcomingAppointmentLines(scope: WorkspaceScope, withinHours = 72) {
  const now = workspaceDeps(scope).now();
  const { upcoming } = await appointmentModel(scope);
  const until = now.getTime() + withinHours * 3_600_000;
  return upcoming
    .filter(row => Date.parse(row.confirmed_start_at ?? `${String(row.source_refs?.calendarDate ?? "").slice(0, 10)}T00:00:00Z`) <= until)
    .map(row => `- ${row.title} · ${appointmentWhen(row)}`);
}

// schedules/

const scheduleName = (schedule: { id: string; title: string }) => `schedules/${recordName(schedule.title, schedule.id)}.md`;
const withoutEnd = (text: string) => text.replace(/\n\n(?:End of schedules\.|More schedules: offset \d+)$/, "").trim();

async function listAllSchedules(scope: WorkspaceScope) {
  const page = await listCareerSchedules({ admin: scope.admin, userId: scope.userId, limit: 200 });
  return page.schedules;
}

export const schedulesAdapter: WorkspaceAdapter = {
  prefix: "schedules/",
  description: "Harper's saved runs: each schedule's instruction, timing, last run and last change. Read-only here; the schedule tool changes them.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "schedules/") throw notFound(folder);
    const schedules = await listAllSchedules(scope);
    const entries = schedules.map((schedule): WorkspaceListing => ({
      path: scheduleName(schedule),
      kind: "file",
      tokens: fileTokens(withoutEnd(formatCareerSchedules([schedule]))),
      updatedAt: (schedule as Row).updated_at ?? (schedule as Row).created_at ?? null,
      description: `${schedule.status} · ${schedule.title}${schedule.next_run_at ? ` · next ${formatTime(schedule.next_run_at, scope.timeZone)}` : ""}`,
    }));
    return pageEntries(newestFirst(entries), cursor);
  },
  async read(scope, path) {
    const name = path.slice("schedules/".length);
    const { id } = parseRecordName(name);
    if (!id) throw notFound(path);
    const match = (await listAllSchedules(scope)).filter(schedule => matchesId(schedule.id, id));
    if (match.length !== 1) throw match.length ? new WorkspaceError(`${id} starts more than one schedule id.`) : notFound(path);
    const schedule = await readCareerSchedule({ admin: scope.admin, userId: scope.userId, scheduleId: match[0].id });
    const text = `${withoutEnd(formatCareerSchedules([schedule]))}\n`;
    return { path, text, revision: String(schedule.revision), updatedAt: (schedule as Row).updated_at ?? null, writable: "none" };
  },
  async write(_scope, path) {
    throw readOnly(path, "the schedule tool changes schedules");
  },
  async edit(_scope, path) {
    throw readOnly(path, "the schedule tool changes schedules");
  },
};

export async function scheduleIndexLines(scope: WorkspaceScope) {
  const schedules = await listAllSchedules(scope);
  return newestFirst(schedules.map(schedule => ({ schedule, updatedAt: (schedule as Row).updated_at ?? null })))
    .map(({ schedule }) => `- ${scheduleName(schedule)} · ${schedule.status} · ${schedule.title}${schedule.next_run_at ? ` · next ${formatTime(schedule.next_run_at, scope.timeZone)}` : ""}`);
}

// follows.md

async function readFollowsFile(scope: WorkspaceScope): Promise<WorkspaceFile> {
  const { listCareerCompanyFollows, COMPANY_FOLLOW_COVERAGE } = await import("@/lib/career/companies/server");
  const page = await listCareerCompanyFollows({ admin: scope.admin, userId: scope.userId, limit: 200 });
  const lines = page.follows.map(follow => [
    `- ${follow.workspace?.company_name ?? follow.company?.name ?? follow.company_name ?? "company"}`,
    `followed ${formatDay(follow.followed_at, scope.timeZone)}`,
    `scope ${follow.scope}`,
    follow.company_workspace_id ? `company ${follow.company_workspace_id}` : "",
    follow.instruction ? `instruction: ${follow.instruction}` : "",
    `follow ${follow.id} · revision ${follow.revision}`,
  ].filter(Boolean).join(" · "));
  const text = `# follows.md\n${lines.length ? lines.join("\n") : "No companies followed."}\n`;
  return {
    path: "follows.md", text, revision: contentRevision(text),
    updatedAt: page.follows[0]?.followed_at ?? null, writable: "none", header: COMPANY_FOLLOW_COVERAGE,
  };
}

export const followsAdapter: WorkspaceAdapter = {
  prefix: "follows.md",
  description: "Companies the person follows, newest first. Read-only here; follow_company changes them.",
  async read(scope, path) {
    if (path !== "follows.md") throw notFound(path);
    return readFollowsFile(scope);
  },
  async write(_scope, path) {
    throw readOnly(path, "follow_company changes follows");
  },
  async edit(_scope, path) {
    throw readOnly(path, "follow_company changes follows");
  },
  async search(scope, query) {
    return searchFile(await readFollowsFile(scope), query, true);
  },
};

export async function followsSummary(scope: WorkspaceScope) {
  const { listCareerCompanyFollows } = await import("@/lib/career/companies/server");
  const page = await listCareerCompanyFollows({ admin: scope.admin, userId: scope.userId, limit: 12 });
  if (!page.follows.length) return "follows.md · no companies followed";
  const names = page.follows.map(follow => follow.workspace?.company_name ?? follow.company?.name ?? follow.company_name ?? "company");
  return `follows.md · ${names.join(", ")}${page.nextOffset !== null ? " and more" : ""}`;
}

// forms/

type OpenForm = { formId: number; revision: number; title: string; text: string; createdAt: string | null; typed: number };

async function readOpenForms(scope: WorkspaceScope): Promise<OpenForm[]> {
  if (!scope.conversationId) return [];
  const { data, error } = await (scope.admin.rpc as any)("read_open_career_forms", { p_user_id: scope.userId, p_conversation_id: scope.conversationId });
  if (error) throw new Error(error.message);
  const seen = new Set<number>();
  const forms = ((data ?? []) as Row[]).flatMap(row => {
    const form = parseCareerForm({ ...(row.payload ?? {}), formId: row.payload?.formId ?? row.id });
    if (!form || form.hidden || seen.has(form.formId)) return [];
    seen.add(form.formId);
    return [{ form, createdAt: row.created_at ?? null }];
  });
  // What they have typed in and not sent, kept as they type (forms/drafts.ts): Harper reads it with the form.
  const drafts = await readCareerFormDrafts({ ...scope, conversationId: scope.conversationId }, forms.map(({ form }) => form.formId));
  return forms.map(({ form, createdAt }) => {
    const typed = typedAnswerLines(form, drafts.get(form.formId));
    const text = [formatCareerFormForModel(form),
      ...(typed.length ? ["Typed in by them and not sent yet; not an answer, an approval or consent:", ...typed] : [])].join("\n");
    return { formId: form.formId, revision: form.revision, title: form.title ?? "", text: `${text}\n`, createdAt, typed: typed.length };
  });
}

const formName = (form: Pick<OpenForm, "formId" | "title">) => `forms/${slugify(form.title || "form")}--${form.formId}.md`;

export const formsAdapter: WorkspaceAdapter = {
  prefix: "forms/",
  description: "Forms shown in this conversation that the person has not answered yet. Read-only.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "forms/") throw notFound(folder);
    const forms = await readOpenForms(scope);
    return pageEntries(newestFirst(forms.map((form): WorkspaceListing => ({
      path: formName(form), kind: "file", tokens: fileTokens(form.text), updatedAt: form.createdAt,
      description: `form ${form.formId} · revision ${form.revision}${form.title ? ` · ${form.title}` : ""}`,
    }))), cursor);
  },
  async read(scope, path) {
    const formId = Number(/(?:^|--)(\d+)\.md$/.exec(path.slice("forms/".length))?.[1]);
    const form = (await readOpenForms(scope)).find(item => item.formId === formId);
    if (!form) throw new WorkspaceError(`${path} is not an unanswered form in this conversation.`);
    return { path, text: form.text, revision: String(form.revision), updatedAt: form.createdAt, writable: "none" };
  },
  async write(_scope, path) {
    throw readOnly(path, "forms are shown and changed through messages");
  },
  async edit(_scope, path) {
    throw readOnly(path, "forms are shown and changed through messages");
  },
};

export async function formIndexLines(scope: WorkspaceScope) {
  const forms = await readOpenForms(scope);
  return forms.slice(0, 20).map(form => `- ${formName(form)} · revision ${form.revision}${form.title ? ` · ${form.title}` : ""}${form.typed ? ` · ${form.typed} answers typed in, not sent` : ""}`)
    .concat(forms.length > 20 ? [`- ${forms.length - 20} more in forms/`] : []);
}

export { readFollowsFile };
