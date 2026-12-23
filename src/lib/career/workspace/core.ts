/**
 * The workspace part of the starting input (implementation plan B2 "기본 입력"): the small files in
 * full and indexes of the folders that grow. It is read once per reply and stays fixed for the whole
 * reply; writes reach the model as tool results and the next reply reads the files again.
 */
import { readCareerPromptValue, readCareerResourceValue } from "@/lib/career/promptReadCache.server";
import { countCareerTokens } from "@/lib/career/modelInputFit";
import { CORE_BUDGET } from "./budget";
import { readActionItemsFile, followsSummary, formIndexLines, scheduleIndexLines, upcomingAppointmentLines } from "./adapters/home";
import { companyFilePath, readCompanyRecords, readContextRows, unconfirmedSource, userModel, type ContextItem } from "./adapters/userContext";
import { readSelfFile } from "./adapters/selfFiles";
import { readConnectionsCore } from "./adapters/connections";
import { goalIndexLine, notePath, readActiveGoal, readMatchingRecords, readNoteRecords, searchFolder } from "./adapters/notes";
import { workspaceDeps } from "./deps";
import { briefDifference } from "./candidates";
import { journalIndexLine, readJournalEntries } from "./adapters/journal";
import { documentIndexLine, readDocumentRows, readProfileFile, type WorkspaceProfileInputs } from "./adapters/profile";
import { recordIndexLines } from "./adapters/records";
import { contentRevision, formatDay } from "./paths";
import { displayLines, formatCount, newestFirst, plural } from "./readContract";
import { renderRowFile, type RowFileModel } from "./rows";
import type { WorkspaceCoreSnapshot, WorkspaceScope } from "./types";

export { CORE_BUDGET };
/** How many entries the notes and companies indexes show. */
export const CORE_INDEX_SIZE = 10;

type CoreFile = WorkspaceCoreSnapshot["files"][number];

/** A plain file within its budget: whole lines from the top, and the fact of the cut. */
export function fitFile(path: string, text: string, budget: number, revision: string | null): CoreFile {
  const total = countCareerTokens(text);
  if (total <= budget) return { path, text, tokens: total, revision, complete: true };
  const lines = displayLines(text);
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = countCareerTokens(`${line}\n`);
    if (kept.length && used + cost > budget) break;
    kept.push(line);
    used += cost;
  }
  const header = `${path} is ${formatCount(total)} tokens; its first ${formatCount(kept.length)} of ${formatCount(lines.length)} lines (${formatCount(used)} tokens) are below, and the rest stays in the file.`;
  const body = `${header}\n${kept.join("\n")}`;
  return { path, text: body, tokens: countCareerTokens(body), revision, complete: false };
}

/** USER.md within its budget: every Brief row, then Memory by importance and recency until the budget. */
export function fitUserFile(model: RowFileModel, items: ContextItem[], budget: number, waiting: number, timeZone: string): CoreFile {
  const full = renderRowFile(model).text;
  const total = countCareerTokens(full);
  const waitingLine = waiting
    ? `${waiting} ${waiting === 1 ? "row was" : "rows were"} written from outside text (mail, a web page, a company's message); ${waiting === 1 ? "it stays" : "they stay"} out of this input until saved again in conversation and ${waiting === 1 ? "is" : "are"} in USER.md.`
    : "";
  if (total <= budget) {
    const text = waitingLine ? `${waitingLine}\n${full}` : full;
    // With no row held back it is the file a read gives, at that revision, so it counts as read to the end.
    return { path: "USER.md", text, tokens: countCareerTokens(text), revision: waiting ? null : contentRevision(full), complete: !waiting };
  }
  // Memory sections are ordered by importance and each by recency; the tail goes first.
  const memory = model.sections.filter(section => section.key !== "brief");
  const order = memory.flatMap(section => section.rows).reverse();
  const dropped = new Set<string>();
  const render = () => renderRowFile({ ...model, sections: model.sections.map(section => ({ ...section, rows: section.rows.filter(row => !dropped.has(row.id)) })) }).text;
  // Drop by each row's own cost, then confirm on the rendered text.
  let estimate = total;
  for (const row of order) {
    if (estimate <= budget) break;
    dropped.add(row.id);
    estimate -= countCareerTokens(`[${row.id}${row.meta ? ` · ${row.meta}` : ""}] ${row.text}\n`);
  }
  let text = render();
  for (const row of order) {
    if (dropped.has(row.id)) continue;
    if (countCareerTokens(text) <= budget) break;
    dropped.add(row.id);
    text = render();
  }
  const shownMemory = items.filter(item => item.row.collection === "memory" && !item.row.companyWorkspaceId && !dropped.has(item.id));
  const oldest = newestFirst(shownMemory.map(item => ({ updatedAt: item.row.updatedAt }))).at(-1)?.updatedAt;
  const header = `USER.md is ${formatCount(total)} tokens; this input shows every Brief row and the Memory rows that fit ${formatCount(budget)} tokens by importance and recency${oldest ? ` (down to ${formatDay(oldest, timeZone)})` : ""}; ${dropped.size} Memory ${dropped.size === 1 ? "row is" : "rows are"} only in USER.md.`;
  const body = [header, waitingLine, text].filter(Boolean).join("\n");
  return { path: "USER.md", text: body, tokens: countCareerTokens(body), revision: null, complete: false };
}

async function settle<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    console.warn("[career-workspace] core part unavailable", error instanceof Error ? error.message : String(error));
    return { ok: false };
  }
}

export async function readWorkspaceCore(scope: WorkspaceScope, options: {
  activeGoal?: string | Promise<string | undefined>;
  profile?: WorkspaceProfileInputs;
  /** Whether the person has connections on, when the caller is still finding out (it reads the flag alongside these parts). */
  connections?: boolean | Promise<boolean>;
} = {}): Promise<WorkspaceCoreSnapshot> {
  const contextRead = readCareerPromptValue(scope.userId, "workspace-context-rows", () => readContextRows(scope));
  const matchingRead = readCareerResourceValue(scope.userId, "workspace-matchings", () => readMatchingRecords(scope));
  // People with connections on (src/lib/connections) also see MATCHING.md and one line for each request, ask and
  // room. Started here so it is read alongside the parts below.
  const connectionsRead = (async () => {
    const on = scope.connections || await Promise.resolve(options.connections).catch(() => false);
    return on ? settle(() => readConnectionsCore(scope.connections ? scope : { ...scope, connections: true })) : null;
  })();
  const [rows, harper, preferences, bringUp, goal, actions, profile, notes, matchings, companies, documents, records, schedules, follows, appointments, forms, journal] = await Promise.all([
    settle(() => contextRead),
    settle(() => readSelfFile(scope, "HARPER.md")),
    settle(() => readSelfFile(scope, "PREFERENCES.md")),
    settle(() => readSelfFile(scope, "TO_BRING_UP.md")),
    // Reading the goal can create a missing note for an old search. Wait for focus before that path.
    settle(async () => {
      const active = await readActiveGoal(scope, await options.activeGoal, matchingRead);
      // The goal's search history is read when Harper chooses to; the input says only that it is there and how large.
      const matchingId = active?.goal.matchingId;
      const search = matchingId ? await workspaceDeps(scope).poolCounts(scope.admin, { userId: scope.userId, matchingId, timeZone: scope.timeZone })
        .catch(() => null) : null;
      return active ? { ...active, search } : active;
    }),
    settle(() => readActionItemsFile(scope)),
    settle(() => readProfileFile(scope, options.profile)),
    settle(() => readNoteRecords(scope, "work")),
    settle(() => matchingRead),
    settle(() => readCompanyRecords(scope, undefined, contextRead)),
    settle(() => readCareerResourceValue(scope.userId, "workspace-documents", () => readDocumentRows(scope))),
    settle(() => recordIndexLines(scope)),
    settle(() => scheduleIndexLines(scope)),
    settle(() => followsSummary(scope)),
    settle(() => upcomingAppointmentLines(scope)),
    settle(() => formIndexLines(scope)),
    settle(() => readJournalEntries(scope)),
  ]);
  const files: CoreFile[] = [];
  const unread = (path: string) => files.push({ path, text: `${path} could not be read for this input; what it holds is unknown here.`, tokens: 0, revision: null, complete: false });

  if (rows.ok) {
    const userRows = rows.value.filter(row => row.collection === "brief" || !row.companyWorkspaceId);
    const waiting = userRows.filter(row => unconfirmedSource(row)).length;
    const confirmed = rows.value.filter(row => !unconfirmedSource(row));
    const { model, items } = userModel(confirmed, scope.timeZone);
    files.push(fitUserFile(model, items, CORE_BUDGET.user, waiting, scope.timeZone));
  } else unread("USER.md");
  for (const [name, result, budget] of [
    ["HARPER.md", harper, CORE_BUDGET.harper],
    ["PREFERENCES.md", preferences, CORE_BUDGET.preferences],
    ["TO_BRING_UP.md", bringUp, CORE_BUDGET.bringUp],
  ] as const) {
    if (!result.ok) unread(name);
    else if (result.value.missing) files.push({ path: name, text: "Not written yet.", tokens: 8, revision: null, complete: true });
    else if (!result.value.text.trim()) files.push({ path: name, text: "(empty)", tokens: 1, revision: result.value.revision, complete: true });
    else files.push(fitFile(name, result.value.text, budget, result.value.revision));
  }
  if (goal.ok && goal.value) files.push(fitFile(goal.value.path, goal.value.text, CORE_BUDGET.goal, goal.value.revision));
  else if (!goal.ok) unread("goals/");
  if (actions.ok) {
    const text = actions.value.text;
    files.push({ path: "action_items.md", text, tokens: countCareerTokens(text), revision: null, complete: true });
  } else unread("action_items.md");
  if (profile.ok) files.push(fitFile("profile.md", profile.value.text, CORE_BUDGET.profile, null));
  else unread("profile.md");

  const indexes: string[] = [];
  const unavailable = (folder: string) => indexes.push(`${folder} could not be read for this input.`);
  if (goal.ok && !goal.value) indexes.push("goals/ · no goal yet");
  if (goal.ok && goal.value?.goal.matchingId) {
    const folder = goal.value.path.replace(/GOAL\.md$/, "");
    const counts = goal.value.search;
    // Each search scores against the brief as it stands then; a brief changed after the latest search means the options so far were judged by an earlier one.
    const difference = counts?.lastBrief != null && rows.ok ? briefDifference(counts.lastBrief, rows.value.filter(row => row.collection === "brief")) : null;
    const moved = difference?.changes.length
      ? `; their search brief has changed since that search (${plural(difference.changes.length, "change")}), so these were scored against an earlier one`
      : "";
    indexes.push(counts
      ? counts.evaluated
        ? `${folder} · its search: ${formatCount(counts.evaluated)} options evaluated, ${formatCount(counts.recommended)} recommended to them, ${formatCount(counts.notYet)} not yet${counts.lastSearch ? `; last searched ${counts.lastSearch}` : ""}${moved} (search.md, candidates.md)`
        : `${folder} · its search has evaluated nothing yet${moved}`
      : `${folder} · its search's counts could not be read for this input${moved} (search.md, candidates.md)`);
  }
  if (goal.ok && goal.value && !goal.value.others.length) indexes.push("goals/ · no other goals");
  if (goal.ok && goal.value?.others.length) {
    const others = goal.value.others;
    indexes.push([`goals/ · ${plural(others.length + 1, "goal")}; the others, most recently edited first:`,
      ...others.slice(0, CORE_INDEX_SIZE).map(item => goalIndexLine(item, scope.timeZone))].join("\n"));
  }
  if (matchings.ok) {
    const goalMatchings = new Set(goal.ok && goal.value ? [goal.value.goal, ...goal.value.others].flatMap(item => item.matchingId ? [item.matchingId] : []) : []);
    const searches = matchings.value.filter(matching => !goalMatchings.has(matching.id) && !matching.archivedAt);
    if (searches.length)
      indexes.push([`searches/ · ${plural(searches.length, "active search", "active searches")} no goal points at${searches.length > CORE_INDEX_SIZE ? `, ${CORE_INDEX_SIZE} most recently updated` : ""}:`,
        ...searches.slice(0, CORE_INDEX_SIZE).map(matching => `- ${searchFolder(matching)} · ${formatDay(matching.updatedAt, scope.timeZone)} · ${matching.title}`)].join("\n"));
  } else unavailable("searches/");
  if (notes.ok) {
    // Earlier records only (the journal now tells what was done), so an account without any shows no line.
    if (notes.value.length) indexes.push([`notes/ · ${plural(notes.value.length, "earlier work note")}, read-only${notes.value.length > CORE_INDEX_SIZE ? `; ${CORE_INDEX_SIZE} most recently edited` : ""}:`,
      ...notes.value.slice(0, CORE_INDEX_SIZE).map(note => `- ${notePath(note)} · ${formatDay(note.updatedAt, scope.timeZone)} · ${note.title}`)].join("\n"));
  } else unavailable("notes/");
  if (journal.ok) {
    // Written by the nightly review, so a day shows up from the next morning (harness 4.6).
    indexes.push(journal.value.length ? [`journal/ · ${plural(journal.value.length, "entry", "entries")} written by the nightly review${journal.value.length > CORE_INDEX_SIZE ? `, the ${CORE_INDEX_SIZE} latest` : ""}:`,
      ...journal.value.slice(0, CORE_INDEX_SIZE).map(journalIndexLine)].join("\n") : "journal/ · no entries yet");
  } else unavailable("journal/");
  if (companies.ok) {
    const entries = newestFirst([...companies.value.values()].map(record => ({
      record,
      updatedAt: newestFirst([...record.rows.map(row => ({ updatedAt: row.updatedAt })), ...record.notes.map(note => ({ updatedAt: note.updatedAt }))])[0]?.updatedAt ?? null,
    })));
    indexes.push(!entries.length ? "companies/ · no company files yet" : [`companies/ · ${plural(entries.length, "company", "companies")} with Memory or notes${entries.length > CORE_INDEX_SIZE ? `, ${CORE_INDEX_SIZE} most recently changed` : ""}:`,
        ...entries.slice(0, CORE_INDEX_SIZE).map(({ record, updatedAt }) => [`- ${companyFilePath(record)}`, updatedAt ? formatDay(updatedAt, scope.timeZone) : "", record.name, plural(record.rows.length, "memory row"), record.notes.length ? plural(record.notes.length, "note") : ""].filter(Boolean).join(" · "))].join("\n"));
  } else unavailable("companies/");
  if (documents.ok) {
    const shown = documents.value.slice(0, 20);
    indexes.push(documents.value.length
      ? [`documents/ · ${plural(documents.value.length, "document")}, primary resume first:`, ...shown.map(documentIndexLine), documents.value.length > shown.length ? `- ${documents.value.length - shown.length} more in documents/` : ""].filter(Boolean).join("\n")
      : "documents/ · no documents saved");
  } else unavailable("documents/");
  if (records.ok) indexes.push(records.value.join("\n"));
  else unavailable("records/");
  const saved: string[] = [];
  if (schedules.ok) saved.push(schedules.value.length ? [`schedules/ · ${plural(schedules.value.length, "saved run")}:`, ...schedules.value.slice(0, 12)].join("\n") : "schedules/ · no saved runs");
  else saved.push("schedules/ could not be read for this input.");
  if (follows.ok) saved.push(follows.value);
  if (appointments.ok) saved.push(appointments.value.length ? ["appointments.md · within the next 72 hours:", ...appointments.value].join("\n") : "appointments.md · nothing within the next 72 hours");
  else saved.push("appointments.md could not be read for this input.");
  if (!forms.ok) saved.push("forms/ could not be read for this input.");
  else if (forms.value.length) saved.push([`forms/ · ${plural(forms.value.length, "unanswered form")} in this conversation:`, ...forms.value].join("\n"));
  indexes.push(saved.join("\n"));
  const connections = await connectionsRead;
  if (connections) {
    if (!connections.ok) indexes.push("MATCHING.md, categories/, requests/, asks/, open/ and rooms/ could not be read for this input.");
    else {
      const { matching } = connections.value;
      // Other people's side reads this file, so what belongs in it is said where Harper meets it empty.
      if (matching.missing) files.push({ path: "MATCHING.md", text: MATCHING_UNWRITTEN, tokens: 60, revision: null, complete: true });
      else if (!matching.text.trim()) files.push({ path: "MATCHING.md", text: "(empty)", tokens: 1, revision: matching.revision, complete: true });
      else files.push(fitFile("MATCHING.md", matching.text, CORE_BUDGET.preferences, matching.revision));
      indexes.push(...connections.value.indexes);
    }
  }
  return { files, indexes };
}

/** MATCHING.md before anything is written in it (src/lib/connections; the file's contract is in skills/asks). */
const MATCHING_UNWRITTEN = "Not written yet. Other people's side reads this file to see whether a request of theirs would be welcome: it holds which kinds of requests from other people this person would be glad of (a paid hour of advice, side work, a talk, someone to mentor, an introduction) and which they would not, said or inferred, with dates. Their job search, their pay, what they think of their employer, and which requests were brought to them and how they answered are not written here.";

export function renderWorkspaceCore(core: WorkspaceCoreSnapshot): string {
  return [
    ...core.files.map(file => `### ${file.path}${file.revision ? ` · revision ${file.revision}` : ""}\n${file.text.trimEnd()}`),
    ...core.indexes.filter(Boolean),
  ].join("\n\n");
}
