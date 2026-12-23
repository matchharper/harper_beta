/**
 * The nightly memory review (redesign README 6.6; Muse dreaming, dots reflection, OpenClaw's daily cleanup).
 *
 * The run itself is an ordinary Harper background run (trigger career_memory_review, migration
 * 20261125150000) with the memory-review skill. Code keeps its boundaries: tools other than reading and
 * changing Harper's files are refused (harper/tools/registry.ts), its final text never reaches the person
 * (chatTurn.ts), and the files as they were before the run are kept on the run so any change can be undone.
 *
 * The run also writes the day's journal (harness 4.6), so it starts from the day as the records hold it:
 * the whole conversation in original words, what Harper's other runs concluded, what it recommended and
 * searched, and the journal entries it wrote before (reviewDayRecord).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { dayBounds, readConversationMessages, transcriptEntry } from "@/lib/career/conversationDays";
import { JOURNAL_TIME_ZONE, journalPath, readJournalEntries } from "@/lib/career/workspace/adapters/journal";
import { noteText } from "@/lib/career/workspace/adapters/notes";
import { conclusionDelivery } from "./conclusions";
import { formatTime } from "@/lib/career/workspace/paths";
import { readableFeedbackReason } from "@/lib/career/feedbackReason";
import { readEmployerCards } from "@/lib/career/harper/roleBundle";
import { PERIODIC_RUN_KEY, PERIODIC_RUN_START_DAYS, formatCareerSchedules, readCareerSchedule, readOwnCadence } from "@/lib/career/schedules/server";

type Row = Record<string, any>;

/**
 * How much of the day's conversation the run starts with. A larger day continues in
 * records/conversation/<day>.md, which the run reads like any file; the bound keeps one input
 * inside the background read budget rather than deciding what the day was about.
 */
export const REVIEW_TRANSCRIPT_CHARS = 60_000;

const time = (value: unknown) => formatTime(String(value ?? ""), JOURNAL_TIME_ZONE).slice(11);

async function conversationSection(admin: TalentAdminClient, userId: string, day: string, bounds: { start: string; end: string }) {
  const messages = await readConversationMessages(admin, { userId, ...bounds });
  if (!messages.length) return `## The conversation on ${day}\nNo messages between Harper and the person that day.`;
  const lines: string[] = [];
  let used = 0, shown = 0;
  for (const message of messages) {
    const entry = transcriptEntry(message, JOURNAL_TIME_ZONE);
    if (shown && used + entry.length > REVIEW_TRANSCRIPT_CHARS) break;
    lines.push(entry);
    used += entry.length + 1;
    shown++;
  }
  const rest = messages.length - shown;
  return [
    `## The conversation on ${day} (${JOURNAL_TIME_ZONE}), ${messages.length} message${messages.length === 1 ? "" : "s"} in original words, oldest first`,
    ...lines,
    rest ? `${rest} later message${rest === 1 ? " is" : "s are"} in records/conversation/${day}.md after message:${messages[shown - 1].id}.` : "",
  ].filter(Boolean).join("\n");
}

async function runsSection(admin: TalentAdminClient, userId: string, day: string, bounds: { start: string; end: string }) {
  // Conclusions are kept on the run row (record_career_run_conclusion_v1); a run concludes after it starts.
  const since = new Date(Date.parse(bounds.start) - 86_400_000).toISOString();
  const { data, error } = await (admin as any).from("opportunity_discovery_run").select("id,trigger,coverage,created_at")
    .eq("talent_id", userId).gte("created_at", since).lt("created_at", bounds.end).limit(100);
  if (error) return "What Harper's other runs concluded that day could not be read.";
  const concluded = ((data ?? []) as Row[]).filter(row => row.trigger !== "career_memory_review").flatMap(row => {
    const conclusion = row.coverage?.conclusion;
    const at = Date.parse(String(conclusion?.at ?? ""));
    const text = String(conclusion?.text ?? "").trim();
    return text && at >= Date.parse(bounds.start) && at < Date.parse(bounds.end) ? [{ at: conclusion.at, trigger: String(row.trigger), text, delivered: conclusion.delivered }] : [];
  }).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (!concluded.length) return "";
  return [`## Harper's runs without the person that day, with their final text`,
    ...concluded.map(run => `### ${time(run.at)} · ${run.trigger}\n${conclusionDelivery(run.delivered)}\n${run.text}`)].join("\n");
}

async function recommendationsSection(admin: TalentAdminClient, userId: string, day: string, bounds: { start: string; end: string }) {
  const { data, error } = await (admin as any).from("talent_opportunity_recommendation")
    .select("id,created_at,company_roles(name,company_workspace(company_name))")
    .eq("talent_id", userId).gte("created_at", bounds.start).lt("created_at", bounds.end).order("created_at", { ascending: true }).limit(50);
  if (error) return "What Harper recommended that day could not be read.";
  const rows = (data ?? []) as Row[];
  if (!rows.length) return "";
  return [`## Recommendations Harper made that day (each is a file in records/recommendations/)`, ...rows.map(row => {
    const role = row.company_roles;
    const label = [role?.name, role?.company_workspace?.company_name].filter(Boolean).join(" at ") || "an opportunity";
    return `- ${time(row.created_at)} · ${label} · recommendation ${row.id}`;
  })].join("\n");
}

async function searchesSection(admin: TalentAdminClient, userId: string, bounds: { start: string; end: string }) {
  const { data, error } = await (admin as any).from("talent_external_operations").select("id,created_at,status,request,result")
    .eq("user_id", userId).eq("kind", "resource_search").gte("created_at", bounds.start).lt("created_at", bounds.end)
    .order("created_at", { ascending: true }).limit(100);
  if (error) return "Harper's searches that day could not be read.";
  const rows = (data ?? []) as Row[];
  if (!rows.length) return "";
  return [`## Harper's search receipts that day (records/activity/)`, ...rows.map(row => {
    const request = row.request ?? {};
    const reason = request.purpose ?? request.scope?.purpose ?? request.scope?.note;
    return `- ${time(row.created_at)} · ${request.source ?? "search"} · ${row.status} · returned ${row.result?.count ?? "unknown"}${reason ? ` · ${String(reason).replace(/\s+/g, " ").trim()}` : ""}`;
  })].join("\n");
}

async function journalSection(admin: TalentAdminClient, userId: string, day: string) {
  const entries = await readJournalEntries({ admin, userId }, { bodies: true });
  const already = entries.filter(entry => entry.day === day).reverse();
  const earlierDay = entries.find(entry => entry.day < day)?.day;
  const earlier = earlierDay ? entries.filter(entry => entry.day === earlierDay).reverse() : [];
  const render = (list: typeof entries) => list.map(entry => `### ${journalPath(entry)} (revision ${entry.revision})\n${noteText(entry).trim()}`);
  return [
    earlier.length ? `## Your journal of the latest earlier day, ${earlierDay}, in full\n${render(earlier).join("\n\n")}` : "## Your journal has no earlier entries.",
    already.length ? `## Entries already written for ${day}\n${render(already).join("\n\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** When the review day begins; the run's conversation history stops there, since the day itself comes in full. */
export function reviewDayStart(day: string): string | null {
  return dayBounds(day, JOURNAL_TIME_ZONE)?.start ?? null;
}

/**
 * Harper's default run, when it comes at another interval than the one they set themselves (or, never having set one,
 * the one it started at). Harper may have changed it while they were away (proactive-contact); a day they came back is
 * when that decision meets them again. The schedule's last change says who changed it and in which run.
 */
async function defaultRunSection(admin: TalentAdminClient, userId: string) {
  const { data, error } = await (admin as any).from("talent_agent_schedules").select("id,interval_days,status")
    .eq("talent_id", userId).eq("schedule_key", PERIODIC_RUN_KEY).limit(1);
  const row = (data ?? [])[0] as Row | undefined;
  if (error || !row || row.status !== "active" || row.interval_days == null) return "";
  const own = await readOwnCadence(admin, userId, row.id);
  // A new run starts at 3 days, 6 for someone searching passively (ensure_career_check_in).
  const setting = own === null ? (await (admin as any).from("talent_setting").select("status").eq("user_id", userId).maybeSingle()).data : null;
  const start = PERIODIC_RUN_START_DAYS * (setting?.status === "passive" ? 2 : 1);
  const usual = own ?? start;
  if (Number(row.interval_days) === usual) return "";
  const schedule = await readCareerSchedule({ admin, userId, scheduleId: row.id });
  return [
    "## Harper's default run",
    formatCareerSchedules([schedule]),
    own === null
      ? `They never set its cadence themselves; it started at every ${start} days.`
      : `The cadence they last set themselves is every ${own} days.`,
  ].join("\n");
}

/**
 * What crossed between this person and other people that day, for someone with connections on: the asks that reached
 * them and what was answered, and what happened on their own requests. It is the day's evidence for MATCHING.md.
 */
async function connectionsSection(admin: TalentAdminClient, userId: string, bounds: { start: string; end: string }) {
  const { connectionStore, connectionsOn } = await import("@/lib/connections/store");
  if (!(await connectionsOn(admin, userId))) return "";
  const [{ asksFor, outsideName, requestsAt, personRef }, { TURN_DOWNS }] = await Promise.all([import("@/lib/connections/requests"), import("@/lib/connections/types")]);
  const store = await connectionStore(admin);
  const that = (at: string) => at >= bounds.start && at < bounds.end;
  const lines: string[] = [];
  for (const { request, pair } of await asksFor(store, userId)) {
    for (const line of pair.lines.filter(item => that(item.at))) {
      const file = `asks/${outsideName(request)}.md`;
      if (line.kind === "asked") lines.push(`- ${time(line.at)} · ${file} reached them.`);
      else if (line.kind === "raised") lines.push(`- ${time(line.at)} · They raised a hand on ${file}.`);
      else if (line.kind === "answered") lines.push(`- ${time(line.at)} · ${file}: ${pair.answeredBy === "harper" ? "you answered not now for them without bringing it" : `they answered ${line.value === "yes" ? "yes" : "not now"}`}${line.reason ? `, because ${TURN_DOWNS[line.reason]}` : ""}.`);
      else if (line.kind === "decided") lines.push(`- ${time(line.at)} · ${file}: the asking side decided ${line.value === "meet" ? "to meet them" : "not to go ahead"}.`);
    }
  }
  for (const { request, pairs } of await requestsAt(store, { kind: "person", id: userId })) {
    for (const pair of pairs) for (const line of pair.lines.filter(item => that(item.at))) {
      const folder = `requests/${request.slug}/`;
      if (line.kind === "answered" && line.value === "yes") lines.push(`- ${time(line.at)} · ${folder}: ${personRef(pair.personId)} said yes.`);
      else if (line.kind === "decided") lines.push(`- ${time(line.at)} · ${folder}: they decided ${line.value === "meet" ? "to meet" : "not to go ahead with"} ${personRef(pair.personId)}.`);
    }
  }
  return lines.length ? ["## Requests between people that day", ...lines.sort()].join("\n") : "";
}

/** What happened on the review day, from the records, for the review run's starting input. */
export async function reviewDayRecord(admin: TalentAdminClient, userId: string, day: string): Promise<string> {
  const bounds = dayBounds(day, JOURNAL_TIME_ZONE);
  if (!bounds) return "";
  const sections = await Promise.all([
    conversationSection(admin, userId, day, bounds).catch(() => `The conversation on ${day} could not be read; records/conversation/${day}.md may still open.`),
    runsSection(admin, userId, day, bounds),
    recommendationsSection(admin, userId, day, bounds),
    searchesSection(admin, userId, bounds),
    journalSection(admin, userId, day).catch(() => "Your journal could not be read for this input."),
    defaultRunSection(admin, userId).catch(() => ""),
    connectionsSection(admin, userId, bounds).catch(() => ""),
  ]);
  return sections.filter(section => section.trim()).join("\n\n");
}

/** USER.md rows (talent_contexts) and Harper's notes and self files (talent_notes) as they are now. */
export async function snapshotMemory(admin: TalentAdminClient, userId: string) {
  const db = admin as any;
  const [contexts, notes] = await Promise.all([
    db.from("talent_contexts").select("*").eq("talent_id", userId).is("deleted_at", null),
    db.from("talent_notes").select("*").eq("talent_id", userId),
  ]);
  if (contexts.error) throw new Error(contexts.error.message);
  if (notes.error) throw new Error(notes.error.message);
  return { takenAt: new Date().toISOString(), talentContexts: contexts.data ?? [], talentNotes: notes.data ?? [] };
}

/** Keeps the snapshot on the run (coverage.memoryReview.before), merged with what other writers keep there. */
export async function keepMemorySnapshot(admin: TalentAdminClient, runId: string, snapshot: Row) {
  const db = admin as any;
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await db.from("opportunity_discovery_run").select("coverage").eq("id", runId).maybeSingle();
    if (read.error) throw new Error(read.error.message);
    if (!read.data) return;
    const coverage: Row | null = read.data.coverage ?? null;
    if (coverage?.memoryReview?.before) return;
    const next = { ...(coverage ?? {}), memoryReview: { before: snapshot } };
    let update = db.from("opportunity_discovery_run").update({ coverage: next }).eq("id", runId);
    update = coverage === null ? update.is("coverage", null) : update.contains("coverage", coverage).containedBy("coverage", coverage);
    const written = await update.select("id");
    if (written.error) throw new Error(written.error.message);
    if (written.data?.length) return;
  }
  throw new Error("Memory review snapshot could not be kept");
}

export type MemoryRestoreAction =
  | { table: "talent_contexts" | "talent_notes"; op: "restore"; id: string; label: string; row: Row; revision: number }
  | { table: "talent_contexts" | "talent_notes"; op: "remove"; id: string; label: string }
  | { table: "talent_contexts" | "talent_notes"; op: "keep"; id: string; label: string; reason: string };

const rowLabel = (table: string, row: Row) => table === "talent_contexts"
  ? `${row.collection === "brief" ? "b" : "m"}${row.ref ?? "?"} ${String(row.content ?? "").slice(0, 60)}`
  : `${row.kind} ${String(row.title ?? "").slice(0, 60)}`;
const changedAt = (row: Row) => Math.max(Date.parse(String(row.updated_at ?? "")) || 0, Date.parse(String(row.created_at ?? "")) || 0);

/**
 * What undoing a memory review changes, from the copy kept before it ran and the rows now. A row the run changed
 * (changed between the copy and the run's end) goes back to the copy; a row it added goes away; a row changed after
 * the run is left as it is and reported, since that change was someone else's (README 6.6: reversible review).
 */
export function planMemoryRestore(args: { before: { talentContexts: Row[]; talentNotes: Row[] }; current: { talentContexts: Row[]; talentNotes: Row[] }; start: number; end: number }): MemoryRestoreAction[] {
  const actions: MemoryRestoreAction[] = [];
  const within = (row: Row) => { const at = changedAt(row); return at >= args.start && at <= args.end; };
  for (const table of ["talent_contexts", "talent_notes"] as const) {
    const key = table === "talent_contexts" ? "talentContexts" : "talentNotes";
    const before = new Map(args.before[key].map(row => [String(row.id), row]));
    const seen = new Set<string>();
    for (const row of args.current[key]) {
      const id = String(row.id), previous = before.get(id);
      seen.add(id);
      if (previous && String(previous.updated_at) === String(row.updated_at) && (previous.deleted_at ?? null) === (row.deleted_at ?? null)) continue;
      if (!previous && table === "talent_contexts" && row.deleted_at && !within(row)) continue;
      if (!within(row)) {
        if (previous || Date.parse(String(row.created_at ?? "")) > args.end || changedAt(row) > args.end)
          actions.push({ table, op: "keep", id, label: rowLabel(table, row), reason: "changed after the review" });
        continue;
      }
      actions.push(previous
        ? { table, op: "restore", id, label: rowLabel(table, previous), row: previous, revision: Number(row.revision ?? 0) + 1 }
        : { table, op: "remove", id, label: rowLabel(table, row) });
    }
    for (const [id, previous] of before) if (!seen.has(id))
      actions.push({ table, op: "restore", id, label: rowLabel(table, previous), row: previous, revision: Number(previous.revision ?? 0) + 1 });
  }
  return actions;
}

/**
 * Undo one memory review run: plan it (dry run), or apply it. Reads the copy the run kept (coverage.memoryReview.before).
 * scripts/undoMemoryReview.ts calls this.
 */
export async function restoreMemoryReview(admin: TalentAdminClient, runId: string, options: { apply?: boolean } = {}) {
  const db = admin as any;
  const { data: run, error } = await db.from("opportunity_discovery_run").select("id,talent_id,trigger,coverage,updated_at").eq("id", runId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!run || run.trigger !== "career_memory_review") throw new Error(`${runId} is not a memory review run.`);
  const before = run.coverage?.memoryReview?.before;
  if (!before?.takenAt) throw new Error(`${runId} kept no copy of the files from before it ran.`);
  const userId = String(run.talent_id);
  const [contexts, notes] = await Promise.all([
    db.from("talent_contexts").select("*").eq("talent_id", userId),
    db.from("talent_notes").select("*").eq("talent_id", userId),
  ]);
  if (contexts.error) throw new Error(contexts.error.message);
  if (notes.error) throw new Error(notes.error.message);
  const start = Date.parse(before.takenAt);
  // A run's own last write comes before its conclusion; a minute covers the conclusion landing just after it.
  const end = (Date.parse(String(run.coverage?.conclusion?.at ?? run.updated_at)) || Date.now()) + 60_000;
  const actions = planMemoryRestore({ before, current: { talentContexts: contexts.data ?? [], talentNotes: notes.data ?? [] }, start, end });
  if (options.apply) for (const action of actions) {
    if (action.op === "keep") continue;
    const query = db.from(action.table);
    const result = action.op === "remove"
      ? action.table === "talent_contexts"
        ? await query.update({ deleted_at: new Date().toISOString() }).eq("id", action.id).eq("talent_id", userId)
        : await query.delete().eq("id", action.id).eq("talent_id", userId)
      : (await db.from(action.table).select("id").eq("id", action.id).maybeSingle()).data
        ? await query.update({ ...action.row, revision: action.revision, updated_at: new Date().toISOString() }).eq("id", action.id).eq("talent_id", userId)
        : await query.insert({ ...action.row, revision: action.revision });
    if (result.error) throw new Error(`${action.table} ${action.id}: ${result.error.message}`);
  }
  return { runId, userId, applied: Boolean(options.apply), actions };
}

/** The reactions the person left on the review day, as facts for the run. */
export async function reviewDayReactions(admin: TalentAdminClient, userId: string, day: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const start = new Date(`${day}T00:00:00+09:00`).toISOString();
  const end = new Date(Date.parse(start) + 86_400_000).toISOString();
  const { data, error } = await (admin as any).from("talent_opportunity_recommendation")
    .select("id,role_id,feedback,feedback_reason,feedback_at,saved_stage,company_roles(name,company_workspace(company_name))")
    .eq("talent_id", userId).gte("feedback_at", start).lt("feedback_at", end).order("feedback_at", { ascending: true }).limit(30);
  if (error) return "Their reactions that day could not be read.";
  const rows: Row[] = data ?? [];
  if (!rows.length) return "";
  const lines = rows.map(row => {
    const role = row.company_roles;
    const label = [role?.name, role?.company_workspace?.company_name].filter(Boolean).join(" at ") || `recommendation ${row.id}`;
    const reason = readableFeedbackReason(row.feedback_reason).replace(/\s+/g, " ");
    return `- ${formatLlmDateTime(row.feedback_at)}: ${label} — ${row.feedback}${reason ? ` ("${reason}")` : ""}${row.saved_stage ? `; stage ${row.saved_stage}` : ""}.`;
  });
  // What they reacted to, as the companies stood that day: their words judge these facts.
  const cards = await readEmployerCards(admin, userId, rows.flatMap(row => row.role_id ? [String(row.role_id)] : [])).catch(() => "");
  return [`## Their reactions on ${day} (times: Asia/Seoul)`, ...lines, cards ? `\n## The companies they reacted to, as their cards show them now\n${cards}` : ""]
    .filter(Boolean).join("\n");
}
