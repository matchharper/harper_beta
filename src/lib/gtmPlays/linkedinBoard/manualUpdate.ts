/**
 * 링크드인 공고 현황 · 업데이트 하기: anyone on the team presses it, in a Chrome that has the Recruiter account signed
 * in and the extension (tools/linkedin-board-updater) installed. The extension reads each open project's report with
 * the same reading the scheduled sync uses (docs/scheduled/linkedin-jobs-board-sync-ko.md 2단계), and the page turns
 * those reads into sync calls. Pure, so the rules are tested (manualUpdate.test.ts).
 *
 * The button refreshes the report numbers of the projects the board already has open. It does not read the Jobs list
 * or the job posts, so it never closes a project nor records a new posting: a project whose report shows no open job,
 * or a posting newer than the one the board knows, keeps its numbers fresh and is left for the scheduled sync, which
 * reads everything. The TL;DR is not rewritten either.
 */
import type { SyncInput, SyncProjectInput } from "./sync";
import type { BoardDocument, LiReportDay } from "./types";

/** What the extension read from one project's report. */
export type ReportRead = {
  id: string;
  days: Record<string, LiReportDay>;
  periods: Array<[string, string | null]>;
};

/** A project the extension could not read, and why (in the screen's words). */
export type ReportMiss = { id: string; reason: string };

export type ManualUpdatePlan = {
  /** The sync calls to send, in order (all with the same `observedAt`, never `complete`). */
  calls: SyncInput[];
  /** Projects whose numbers the calls update. */
  updated: number;
  /** Projects whose report shows no open job: the scheduled sync closes them. */
  looksClosed: string[];
  /** Projects posted again since the board's posting: numbers updated, the new posting left for the scheduled sync. */
  reposted: string[];
  /** Projects not updated, by name. */
  missed: Array<{ name: string; reason: string }>;
};

/** Projects per sync call (the scheduled sync's own size). */
export const SYNC_CHUNK = 8;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isPeriod = (value: unknown): value is [string, string | null] => Array.isArray(value)
  && typeof value[0] === "string" && DAY.test(value[0]) && (value[1] === null || (typeof value[1] === "string" && DAY.test(value[1])));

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

/** The open projects the extension should read, newest posting first. */
export function projectsToRead(doc: BoardDocument): Array<{ id: string; name: string }> {
  return doc.projects
    .filter((project) => project.status === "open")
    .sort((a, b) => b.posted.localeCompare(a.posted))
    .map((project) => ({ id: project.id, name: project.project }));
}

export function planManualSync(doc: BoardDocument, reads: ReportRead[], misses: ReportMiss[], observedAt: string): ManualUpdatePlan {
  const byId = new Map(doc.projects.map((project) => [project.id, project] as const));
  const nameOf = (id: string) => byId.get(id)?.project ?? id;
  const projects: SyncProjectInput[] = [];
  const looksClosed: string[] = [];
  const reposted: string[] = [];
  const missed = misses.map((miss) => ({ name: nameOf(miss.id), reason: miss.reason }));
  for (const read of reads) {
    const stored = byId.get(read.id);
    if (!stored || stored.status !== "open") continue;
    const { periods, days } = read;
    if (!periods.length || !Object.keys(days).length) {
      missed.push({ name: stored.project, reason: "리포트에서 숫자를 읽지 못했어요" });
      continue;
    }
    const open = periods.filter(([, end]) => end === null).map(([start]) => start).sort();
    if (!open.length) {
      looksClosed.push(stored.project);
      continue;
    }
    // The stored title and posting go back unchanged, so the server records no edit or repost from this read.
    const input: SyncProjectInput = { id: stored.id, project: stored.project, title: stored.title, posted: stored.posted, days };
    if (open[open.length - 1] === stored.posted) input.periods = periods;
    else reposted.push(stored.project);
    projects.push(input);
  }
  const calls: SyncInput[] = [];
  for (let i = 0; i < projects.length; i += SYNC_CHUNK) {
    calls.push({ observedAt, complete: false, projects: projects.slice(i, i + SYNC_CHUNK) });
  }
  return { calls, updated: projects.length, looksClosed, reposted, missed };
}
