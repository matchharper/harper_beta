/**
 * 링크드인 공고 현황 · 업데이트 하기: anyone on the team presses it, in a Chrome that has the Recruiter account signed
 * in and the extension (tools/linkedin-board-updater) installed. The extension reads the Recruiter screens with the same
 * reading the scheduled sync uses (docs/scheduled/linkedin-jobs-board-sync-ko.md), and the page turns those reads into
 * sync calls. Pure, so the rules are tested (manualUpdate.test.ts).
 *
 * With the whole Jobs list read, the button is a full sync: every open project's list numbers (posted day, deadline,
 * cumulative views, slots), report and posting text (every update reads every post, so an edit of the text alone is
 * seen at the next update), and `complete: true` so a project no longer listed moves to 닫힌 공고. A press and an
 * automatic run read the same; a press also has the page write a new TL;DR from the saved numbers (advice.server.ts).
 *
 * Without it (an older extension, or a list that did not come back whole), it refreshes only the report numbers of the
 * projects the board already has open, as before: a posting newer than the one the board knows keeps its numbers fresh
 * and is left for a full read.
 *
 * Either way, a project whose report shows every job closed is sent as a closed read, so it is closed on the day LinkedIn
 * closed it, with its last days, not on the day of the press (sync.ts applyClosedRead). The extension reads the report of
 * every project the board has open, listed or not, for this.
 */
import { addDays, kstDay, PROVISIONAL_DAYS } from "./model";
import type { ClosedRead, SyncInput, SyncProjectInput } from "./sync";
import type { BoardDocument, BoardMiss, BoardProject, LiReportDay } from "./types";

/** What the extension read from one project's report. */
export type ReportRead = {
  id: string;
  days: Record<string, LiReportDay>;
  periods: Array<[string, string | null]>;
};

/** A project the extension could not read, and why (in the screen's words). */
export type ReportMiss = { id: string; reason: string };

/** One row of the Recruiter Jobs list (Open, newest first). */
export type ListRow = {
  id: string;
  project: string;
  title: string;
  posted: string | null;
  /** "Expiring in N days". */
  expDays: number | null;
  listViews: number | null;
};
export type ListRead = { rows: ListRow[]; slots: { used: number; total: number } | null; total: number };

/** What a job post page showed. */
export type PostRead = { id: string; title: string | null; body: string | null; slug: string | null };

export type ManualUpdatePlan = {
  /** The sync calls to send, in order (all with the same `observedAt`; the last one is `complete` in a full sync). */
  calls: SyncInput[];
  /** True when the whole Jobs list was read: new postings, closed projects, slots and deadlines are synced too. */
  full: boolean;
  /** Why a list that was read is not used for a full sync (shown to the presser). */
  listNote: string | null;
  /** Projects whose numbers the calls update. */
  updated: number;
  /** New projects (full sync). */
  added: string[];
  /** Projects the full sync closes (no longer listed). */
  closing: string[];
  /** Projects whose report shows no open job, left open because closing them all at once looked wrong (report-only plan). */
  looksClosed: string[];
  /** Projects posted again since the board's posting: numbers updated, the new posting left for a full read (report-only plan). */
  reposted: string[];
  /** Projects not updated, by name. */
  missed: Array<{ name: string; reason: string }>;
  /** Listed projects whose posting text could not be read (numbers updated; the text kept is the last one read). */
  postMissed: Array<{ name: string; reason: string }>;
};

/** Projects per sync call (the scheduled sync's own size). */
export const SYNC_CHUNK = 8;

/** A whole-list read that would close more than this share of the open projects is not trusted to close any. */
const MAX_CLOSE_SHARE = 0.5;
const MAX_CLOSE_ALWAYS_OK = 3;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isPeriod = (value: unknown): value is [string, string | null] => Array.isArray(value)
  && typeof value[0] === "string" && DAY.test(value[0]) && (value[1] === null || (typeof value[1] === "string" && DAY.test(value[1])));
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/** The extension's reads, keeping only well-formed values (one bad value would make the server refuse the whole call). */
export function readsFromExtension(value: unknown): ReportRead[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ReportRead[] => {
    if (!item || typeof item !== "object") return [];
    const { id, days, periods } = item as Record<string, unknown>;
    if (typeof id !== "string" || !id) return [];
    const kept: Record<string, LiReportDay> = {};
    for (const [day, row] of Object.entries(days && typeof days === "object" ? days : {})) {
      if (!DAY.test(day)) continue;
      if (row === null) kept[day] = null;
      else if (Array.isArray(row) && row.length === 2 && isCount(row[0]) && isCount(row[1])) kept[day] = [row[0], row[1]];
    }
    const spans = Array.isArray(periods) ? periods.filter(isPeriod).map(([start, end]) => [start, end] as [string, string | null]) : [];
    return [{ id, days: kept, periods: spans }];
  });
}

export function missesFromExtension(value: unknown): ReportMiss[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ReportMiss[] => {
    if (!item || typeof item !== "object") return [];
    const { id, reason } = item as Record<string, unknown>;
    return typeof id === "string" ? [{ id, reason: typeof reason === "string" ? reason : "읽지 못했어요" }] : [];
  });
}

/** The Jobs list the extension read, or null (an older extension does not read it). Malformed rows are dropped. */
export function listFromExtension(value: unknown): ListRead | null {
  if (!value || typeof value !== "object") return null;
  const { rows, slots, total } = value as Record<string, unknown>;
  if (!Array.isArray(rows) || !isCount(total)) return null;
  const kept = rows.flatMap((row): ListRow[] => {
    if (!row || typeof row !== "object") return [];
    const r = row as Record<string, unknown>;
    const id = text(r.id);
    if (!id || !/^\d{1,20}$/.test(id)) return [];
    return [{
      id,
      project: text(r.project) ?? "",
      title: text(r.title) ?? "",
      posted: typeof r.posted === "string" && DAY.test(r.posted) ? r.posted : null,
      expDays: isCount(r.expDays) ? r.expDays : null,
      listViews: isCount(r.listViews) ? r.listViews : null,
    }];
  });
  const s = slots as Record<string, unknown> | null | undefined;
  return {
    rows: kept,
    slots: s && isCount(s.used) && isCount(s.total) ? { used: s.used, total: s.total } : null,
    total,
  };
}

export function postsFromExtension(value: unknown): PostRead[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): PostRead[] => {
    if (!item || typeof item !== "object") return [];
    const r = item as Record<string, unknown>;
    const id = text(r.id);
    return id ? [{ id, title: text(r.title), body: text(r.body), slug: text(r.slug) }] : [];
  });
}

/** How long a close from the list alone keeps being checked against its report. */
const CHECK_CLOSE_DAYS = 14;

/** A project closed without its report confirming the day, recently enough that its report still tells the closing day. */
function closeToCheck(project: BoardProject, today: string) {
  return project.status === "closed" && project.closeChecked !== true && Boolean(project.closedOn)
    && project.closedOn! >= addDays(today, -CHECK_CLOSE_DAYS);
}

/**
 * LinkedIn lowers a report's last few finished days for a few days after (model.ts PROVISIONAL_DAYS): a project closed
 * this recently is read again, so its last days settle like an open project's.
 */
const SETTLE_DAYS = PROVISIONAL_DAYS + 1;
function stillSettling(project: BoardProject, today: string) {
  return project.status === "closed" && Boolean(project.closedOn) && project.closedOn! >= addDays(today, -SETTLE_DAYS);
}
/** A closed project whose report is still worth reading: its closing day to check, or its last days to settle. */
const readAfterClose = (project: BoardProject, today: string) => closeToCheck(project, today) || stillSettling(project, today);

/**
 * The projects the extension should read, newest posting first, with what the board knows of each, so the extension
 * can tell what changed: every open project, the recent closes whose day is not checked yet, and those closed in the
 * last few days (LinkedIn still lowers their last days).
 */
export function projectsToRead(doc: BoardDocument, now = new Date()): Array<{ id: string; name: string; posted: string; title: string }> {
  const today = kstDay(now.toISOString());
  return doc.projects
    .filter((project) => project.status === "open" || readAfterClose(project, today))
    .sort((a, b) => b.posted.localeCompare(a.posted))
    .map((project) => ({ id: project.id, name: project.project, posted: project.posted, title: project.title }));
}

/** A report of a project that is not listed open, sent to close it on LinkedIn's day (or correct its day). */
const closedReadOf = (read: ReportRead): ClosedRead => ({ id: read.id, days: read.days, periods: read.periods });

/** A post is worth reading for a project the board does not know, a new posting, or a changed title. */
export function needsPost(known: { posted: string; title: string } | undefined, row: Pick<ListRow, "posted" | "title">) {
  return !known || known.posted !== row.posted || (Boolean(row.title) && known.title !== row.title);
}

function chunked(projects: SyncProjectInput[], base: Omit<SyncInput, "projects" | "complete">, last: Partial<SyncInput>): SyncInput[] {
  const calls: SyncInput[] = [];
  for (let i = 0; i < projects.length; i += SYNC_CHUNK) {
    calls.push({ ...base, complete: false, projects: projects.slice(i, i + SYNC_CHUNK) });
  }
  if (!calls.length) calls.push({ ...base, complete: false, projects: [] });
  Object.assign(calls[calls.length - 1], last);
  return calls;
}

export function planManualSync(
  doc: BoardDocument,
  reads: ReportRead[],
  misses: ReportMiss[],
  observedAt: string,
  list: ListRead | null = null,
  posts: PostRead[] = [],
  postMisses: ReportMiss[] = [],
): ManualUpdatePlan {
  const byId = new Map(doc.projects.map((project) => [project.id, project] as const));
  const today = kstDay(observedAt);
  const readById = new Map(reads.filter((read) => read.periods.length && Object.keys(read.days).length).map((read) => [read.id, read]));
  const listName = new Map((list?.rows ?? []).map((row) => [row.id, row.project]));
  const nameOf = (id: string) => byId.get(id)?.project ?? listName.get(id) ?? id;
  const missed: Array<{ name: string; reason: string }> = misses.map((miss) => ({ name: nameOf(miss.id), reason: miss.reason }));
  const missedIds = new Map<string, string>(misses.map((miss) => [miss.id, miss.reason]));
  for (const read of reads) {
    if (!readById.has(read.id) && !missedIds.has(read.id)) {
      missed.push({ name: nameOf(read.id), reason: "리포트에서 숫자를 읽지 못했어요" });
      missedIds.set(read.id, "리포트에서 숫자를 읽지 못했어요");
    }
  }

  const whole = list && list.total > 0 && list.rows.length === list.total && list.rows.every((row) => row.posted);
  const openStored = doc.projects.filter((project) => project.status === "open");
  const listed = new Set((list?.rows ?? []).map((row) => row.id));
  const closing = whole ? openStored.filter((project) => !listed.has(project.id)) : [];
  const tooMany = closing.length > Math.max(MAX_CLOSE_ALWAYS_OK, openStored.length * MAX_CLOSE_SHARE);
  let listNote: string | null = null;
  if (list && !whole) listNote = `공고 목록을 다 읽지 못했어요(${list.rows.length}/${list.total}). 새 게시·닫힌 공고·칸 수는 이번에 반영하지 않았어요.`;
  else if (whole && tooMany) listNote = `공고 목록에 없는 공고가 ${closing.length}개라 닫지 않았어요. 목록 화면이 평소와 다른지 확인해 주세요.`;

  if (whole && !tooMany) {
    const postById = new Map(posts.map((post) => [post.id, post]));
    const day = kstDay(observedAt);
    const projects: SyncProjectInput[] = [];
    const added: string[] = [];
    const missList: BoardMiss[] = [];
    for (const row of list.rows) {
      const stored: BoardProject | undefined = byId.get(row.id);
      const read = readById.get(row.id);
      const post = postById.get(row.id);
      const samePosting = stored && stored.posted === row.posted;
      const input: SyncProjectInput = {
        id: row.id,
        project: row.project || stored?.project || row.id,
        // The stored title for a posting whose post was not read: the list's wording would record an edit that was not made.
        title: post?.title || (samePosting ? stored.title : row.title || stored?.title || row.id),
        posted: row.posted!,
        ...(row.expDays !== null ? { expires: addDays(day, row.expDays) } : {}),
        ...(row.listViews !== null ? { listViews: row.listViews } : {}),
        ...(post?.body ? { body: post.body } : {}),
        ...(post?.slug ? { slug: post.slug } : {}),
        ...(read ? { days: read.days, periods: read.periods } : {}),
      };
      if (!stored) added.push(input.project);
      if (!read) {
        const reason = missedIds.get(row.id) ?? "리포트를 읽지 못했어요";
        if (!missedIds.has(row.id)) missed.push({ name: input.project, reason });
        missList.push({ id: row.id, name: input.project, reason: `${reason} (목록 숫자만 업데이트)` });
      }
      projects.push(input);
    }
    // A closing project whose report was read closes on LinkedIn's closing day; one without, on this read's day (and is
    // checked again next time). An earlier close from the list alone gets its day from its report the same way.
    const closedReads: ClosedRead[] = [
      ...closing,
      ...doc.projects.filter((project) => readAfterClose(project, today) && !listed.has(project.id)),
    ].flatMap((project) => {
      const read = readById.get(project.id);
      return read ? [closedReadOf(read)] : [];
    });
    return {
      calls: chunked(
        projects,
        { observedAt, openIds: list.rows.map((row) => row.id), slots: list.slots },
        { complete: true, missed: missList, ...(closedReads.length ? { closedReads } : {}) },
      ),
      full: true,
      listNote,
      updated: projects.filter((project) => project.days).length,
      added,
      closing: closing.map((project) => project.project),
      looksClosed: [],
      reposted: [],
      missed,
      postMissed: postMisses.filter((miss) => listed.has(miss.id) && !postById.has(miss.id))
        .map((miss) => ({ name: nameOf(miss.id), reason: miss.reason })),
    };
  }

  // Report numbers only, for the projects the board already has open.
  const projects: SyncProjectInput[] = [];
  const ended: Array<{ read: ReportRead; project: BoardProject }> = [];
  const reposted: string[] = [];
  const checks: ClosedRead[] = [];
  for (const read of readById.values()) {
    const stored = byId.get(read.id);
    if (!stored) continue;
    const { periods, days } = read;
    const open = periods.filter(([, end]) => end === null).map(([start]) => start).sort();
    if (stored.status !== "open") {
      if (readAfterClose(stored, today) && !open.length) checks.push(closedReadOf(read));
      continue;
    }
    if (!open.length) {
      ended.push({ read, project: stored });
      continue;
    }
    // The stored title and posting go back unchanged, so the server records no edit or repost from this read.
    const input: SyncProjectInput = { id: stored.id, project: stored.project, title: stored.title, posted: stored.posted, days };
    if (open[open.length - 1] === stored.posted) input.periods = periods;
    else reposted.push(stored.project);
    projects.push(input);
  }
  // Reports that show every job closed close their projects, unless so many at once that the reading looks wrong.
  const closeByReport = ended.length <= Math.max(MAX_CLOSE_ALWAYS_OK, openStored.length * MAX_CLOSE_SHARE);
  const closedReads: ClosedRead[] = [...(closeByReport ? ended.map(({ read }) => closedReadOf(read)) : []), ...checks];
  const missList: BoardMiss[] = [...missedIds].map(([id, reason]) => ({ id, name: nameOf(id), reason }));
  return {
    calls: projects.length || closedReads.length
      ? chunked(projects, { observedAt }, { missed: missList, ...(closedReads.length ? { closedReads } : {}) })
      : [],
    full: false,
    listNote,
    updated: projects.length,
    added: [],
    closing: closeByReport ? ended.map(({ project }) => project.project) : [],
    looksClosed: closeByReport ? [] : ended.map(({ project }) => project.project),
    reposted,
    missed,
    postMissed: [],
  };
}
