/**
 * 링크드인 공고 현황: how one read of the Recruiter screens (a sync) is folded into the stored board. Pure, so the
 * rules can be tested (sync.test.ts); store.server.ts reads the rows, calls these, and writes the rows back.
 *
 * A sync never loses history: report days already stored stay unless the new read has a value for them, earlier
 * postings and their text stay, and a project missing from a complete read is closed, not removed.
 */
import { kstDay, md, skippedReportDays, utcDay, withSkippedDays } from "./model";
import type {
  BoardContent, BoardEvent, BoardGroup, BoardMiss, BoardProject, LiReportDay,
} from "./types";

export type SyncProjectInput = {
  id: string;
  project: string;
  title: string;
  /** The job description as LinkedIn shows it. */
  body?: string | null;
  slug?: string | null;
  posted: string;
  expires?: string | null;
  listViews?: number | null;
  /** The project's jobs as the report's "Job data in view" lists them: [posted, closed or null]. */
  periods?: Array<[string, string | null]>;
  /** Report values by day; null = the report skipped the day. */
  days?: Record<string, LiReportDay>;
  /** One-time backfill: earlier cumulative views, events and posting text. */
  obs?: Array<[string, string, number]>;
  events?: BoardEvent[];
  content?: Record<string, BoardContent>;
  liFrom?: string | null;
};

export type SyncInput = {
  observedAt: string;
  /** The read listed every open project: projects not in it (or not in openIds) are closed. */
  complete: boolean;
  /** Every open project id of the read, when its projects are sent in several calls. */
  openIds?: string[];
  slots?: { used: number; total: number } | null;
  /** The open projects this read could not read (the button sends it with its last call); saved for the screen. */
  missed?: BoardMiss[];
  projects: SyncProjectInput[];
  /**
   * Reports of known projects the read did not list as open. A report whose jobs are all closed closes its project on
   * the day LinkedIn closed it (not the day of the read) and keeps its last days; it also corrects a project already
   * closed on a read's day.
   */
  closedReads?: ClosedRead[];
};

/** A report read of a project that is not in the open list: its days and its jobs as "Job data in view" lists them. */
export type ClosedRead = { id: string; days: Record<string, LiReportDay>; periods: Array<[string, string | null]> };

/** What Harper knows about a page: its role (none for 묶음), the company behind it, and the name its posting shows. */
export type PageFacts = { roleId: string | null; company: string | null; shownAs: string | null; anonymous: boolean | null; ab: boolean };

/** The company name a LinkedIn title shows: "SWE at a $5B AI Company, Seoul" → "$5B AI Company". */
export function nameFromTitle(title: string): string | null {
  const at = title.indexOf(" at ");
  if (at < 0) return null;
  const name = title.slice(at + 4).split(/\s[—–-]\s|:\s|,\s|\s\(/)[0].replace(/^(a|an|the)\s+/i, "").trim();
  return name || null;
}

const normalizeText = (value: string | null | undefined) => String(value ?? "")
  .normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
const sameText = (a: string | null | undefined, b: string | null | undefined) => normalizeText(a) === normalizeText(b);
/**
 * `next` is only the start of `kept`: a read cut off before the text finished drawing, or the end of the text really
 * deleted. mergeProject holds such a read back and lets the next read decide.
 */
function isCutOf(kept: string, next: string) {
  const k = normalizeText(kept);
  const n = normalizeText(next);
  return k.length > n.length && k.startsWith(n);
}
/** A posting's text changed from `kept` to `next` (a read that is only its start is decided apart: isCutOf). */
function bodiesDiffer(kept: string, next: string) {
  return normalizeText(kept) !== normalizeText(next) && !isCutOf(kept, next);
}
/** The body to keep for the same text: the new read, unless it is only the start of the one kept. */
function fullerBody(kept: string | undefined, next: string | null | undefined) {
  if (!next) return undefined;
  return kept && isCutOf(kept, next) ? kept : next;
}

function mergeEvents(current: BoardEvent[], incoming: BoardEvent[] = []) {
  const out = current.slice();
  for (const e of incoming) if (!out.some((x) => x.d === e.d && x.kind === e.kind)) out.push(e);
  return out.sort((a, b) => a.d.localeCompare(b.d));
}
function mergeContent(current: Record<string, BoardContent>, incoming: Record<string, BoardContent> = {}) {
  const out = { ...current };
  for (const [d, c] of Object.entries(incoming)) {
    const prev = out[d] ?? {};
    out[d] = { ...prev, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined && v !== "")) };
  }
  return out;
}

/** The text that changed between two postings, for the history row. */
function changeNote(prev: BoardContent, next: BoardContent) {
  const parts: string[] = [];
  if (prev.title && next.title && !sameText(prev.title, next.title)) parts.push(`직함: ${prev.title} → ${next.title}`);
  if (prev.body && next.body && bodiesDiffer(prev.body, next.body)) parts.push("본문 바뀜");
  return parts.join(" · ");
}

/** A Harper page slug as read from an apply link: no query, hash or slashes (`a-pm?utm_source=linkedin` → `a-pm`). */
export function normalizeSlug(slug: string | null): string | null {
  if (slug === null) return null;
  const clean = slug.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "").trim();
  return clean || null;
}

export function mergeProject(existing: BoardProject | null, input: SyncProjectInput, observedAt: string, facts: PageFacts | null): BoardProject {
  const seenDay = kstDay(observedAt);
  const base: BoardProject = existing ?? {
    id: input.id, project: input.project, status: "open", closedOn: null, slug: null, group: "bundle", company: null,
    shownAs: null, ab: false, title: input.title, posted: input.posted, expires: null, listViews: null, periods: [],
    li: {}, obs: [], events: [], content: {}, liFrom: null,
  };
  const slug = input.slug === undefined ? base.slug : normalizeSlug(input.slug);
  const li = { ...base.li };
  for (const [d, r] of Object.entries(input.days ?? {})) {
    // A skipped day never hides a count read before; a read of nothing (0/0) can be replaced. Whether a 0/0 day was
    // skipped is decided over the whole board after the merge (skippedReportDays), not by this one read.
    const kept = li[d];
    if (r === null && kept && (kept[0] > 0 || kept[1] > 0)) continue;
    li[d] = r;
  }

  let periods = base.periods.slice();
  if (input.periods?.length) {
    periods = input.periods.map(([a, b]) => [a, b] as [string, string | null]);
  }
  if (!periods.some(([a]) => a === input.posted)) {
    periods = periods.map(([a, b]) => [a, b ?? input.posted] as [string, string | null]);
    periods.push([input.posted, null]);
  }
  periods.sort((x, y) => x[0].localeCompare(y[0]));

  const obs = base.obs.slice();
  for (const o of input.obs ?? []) if (!obs.some(([at]) => at === o[0])) obs.push(o);
  if (typeof input.listViews === "number" && !obs.some(([at]) => at === observedAt)) {
    // The report's count of this UTC day as read in the same sync: with it, a skipped day between two syncs is exact.
    const today = input.days?.[utcDay(observedAt)];
    obs.push(today ? [observedAt, input.posted, input.listViews, today[0]] : [observedAt, input.posted, input.listViews]);
  }
  obs.sort((a, b) => a[0].localeCompare(b[0]));

  let events = mergeEvents(base.events, input.events);
  let content = mergeContent(base.content, input.content);

  // What the current posting shows now, compared with what was kept.
  const now: BoardContent = { title: input.title, ...(input.body ? { body: input.body } : {}), slug };
  const kept = content[input.posted];
  const isFirstPosting = periods[0]?.[0] === input.posted;
  // A read of the text that is only the start of the text kept, waiting for the next read (see below).
  let cutRead: BoardProject["cutRead"] = input.body ? null : base.cutRead ?? null;
  // The text read now is taken as the posting's text (so a later edit is dated after this read).
  let textTaken = Boolean(input.body);
  if (!kept?.title) {
    if (!isFirstPosting && !events.some((e) => e.d === input.posted)) {
      const prevStart = [...periods].reverse().find(([a]) => a < input.posted)?.[0];
      const prev = prevStart ? content[prevStart] : undefined;
      const prevSlug = prev?.slug ?? base.slug;
      if (prevSlug && slug && prevSlug !== slug) {
        events = mergeEvents(events, [{ d: input.posted, kind: "role", note: "연결된 Harper 페이지가 바뀜" }]);
      } else if (prev?.title) {
        const note = changeNote(prev, now);
        events = mergeEvents(events, [note
          ? { d: input.posted, kind: "edit", note }
          : { d: input.posted, kind: "repost", note: prev.body && now.body ? "내용 같음" : "직함 같음" }]);
      }
    }
    content = mergeContent(content, { [input.posted]: now });
  } else {
    const latestEdit = Object.keys(content).filter((d) => d > input.posted).sort().pop();
    const shown = latestEdit ? { ...kept, ...content[latestEdit] } : kept;
    // A read that is only the start of the text kept is held back: one such read may be a page read before it finished
    // drawing. The same shorter text read again by the next read means the end was deleted, dated from the first one.
    const cut = Boolean(input.body && shown.body && isCutOf(shown.body, input.body));
    const cutConfirmed = cut && Boolean(base.cutRead && sameText(base.cutRead.body, input.body));
    const compared: BoardContent = cut && !cutConfirmed ? { ...now, body: undefined } : now;
    const note = [changeNote(shown, compared), cutConfirmed ? "본문 뒷부분 지움" : ""].filter(Boolean).join(" · ");
    const editDay = cutConfirmed ? kstDay(base.cutRead!.at) : seenDay;
    if (note && editDay !== input.posted) {
      // LinkedIn does not say when a posting was edited: it was after the last read of its text and by this one.
      const lastRead = base.postReadAt ? kstDay(base.postReadAt) : null;
      const span = lastRead && lastRead < editDay ? ` (${md(lastRead)}–${md(editDay)} 사이)` : "";
      const body = note.includes("본문") ? input.body ?? undefined : fullerBody(shown.body, input.body);
      events = mergeEvents(events, [{ d: editDay, kind: "edit", note: `게시 중 편집${span} · ${note}` }]);
      content = mergeContent(content, { [editDay]: { ...now, ...(body ? { body } : { body: undefined }) } });
    } else {
      // The first read of the text, or the same text: keep what was missing (a body for a title-only record), and the
      // fuller of two reads of the same text.
      const key = latestEdit ?? input.posted;
      const body = cutConfirmed ? input.body ?? undefined : fullerBody(content[key]?.body, input.body);
      content = mergeContent(content, { [key]: { body, slug } });
    }
    if (cut && !cutConfirmed) {
      cutRead = { at: observedAt, body: input.body! };
      textTaken = false;
    }
  }

  const shownAs = nameFromTitle(input.title);
  return {
    ...withoutCloseMark(base),
    project: input.project,
    status: "open",
    closedOn: null,
    slug,
    group: facts ? pageGroup({ roleId: facts.roleId, shownAs: shownAs ?? facts.shownAs, company: facts.company, anonymous: facts.anonymous }) : base.group,
    company: facts ? (facts.roleId ? facts.company : null) : base.company,
    shownAs: shownAs ?? facts?.shownAs ?? base.shownAs,
    ab: facts?.ab ?? base.ab,
    title: input.title,
    posted: input.posted,
    expires: input.expires === undefined ? base.expires : input.expires,
    listViews: input.listViews === undefined ? base.listViews : input.listViews,
    periods,
    li,
    obs,
    events,
    content,
    liFrom: input.liFrom === undefined ? base.liFrom : input.liFrom,
    // Only a read that brought the report moves the read time: a list-only row (its report not read) keeps the old one.
    readAt: input.days && Object.keys(input.days).length ? observedAt : base.readAt ?? null,
    // A read that brought the posting's text: an edit seen later happened after this.
    postReadAt: textTaken ? observedAt : base.postReadAt ?? null,
    cutRead,
  };
}

/**
 * One read folded into the board: each read project merged, the projects a whole-list read no longer lists closed, then
 * the days the report skipped judged over the whole board. Returns the rows to write (every project read or closed, and
 * any other whose skipped days changed), so a read of a few projects can neither mark a quiet day skipped nor leave a
 * skipped day as 0.
 */
export function foldRead(
  current: BoardProject[],
  items: SyncProjectInput[],
  input: Pick<SyncInput, "observedAt" | "complete" | "openIds" | "closedReads">,
  factsOf: (slug: string) => PageFacts | null,
) {
  const byId = new Map(current.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const touched = new Map<string, BoardProject>();
  for (const item of items) {
    seen.add(item.id);
    const existing = byId.get(item.id) ?? null;
    const slug = item.slug === undefined ? existing?.slug ?? null : normalizeSlug(item.slug);
    touched.set(item.id, mergeProject(existing, item, input.observedAt, slug ? factsOf(slug) : null));
  }
  const closed: string[] = [];
  if (input.complete) {
    const open = new Set([...seen, ...(input.openIds ?? [])]);
    for (const p of current) {
      if (open.has(p.id) || p.status !== "open") continue;
      touched.set(p.id, closeProject(p, input.observedAt));
      closed.push(p.project);
    }
  }
  const listed = new Set(input.openIds ?? []);
  for (const read of input.closedReads ?? []) {
    // A project the list shows open (in this call or another of the same read) is the list's to decide.
    if (seen.has(read.id) || listed.has(read.id)) continue;
    const p = touched.get(read.id) ?? byId.get(read.id);
    if (!p) continue;
    const next = applyClosedRead(p, read, input.observedAt);
    if (p.status === "open" && next.status === "closed") closed.push(p.project);
    touched.set(read.id, next);
  }
  const board = new Map(byId);
  for (const p of touched.values()) board.set(p.id, p);
  const skipped = skippedReportDays([...board.values()]);
  for (const p of board.values()) {
    const settled = withSkippedDays(p, skipped);
    if (settled !== p || touched.has(p.id)) touched.set(p.id, settled);
    board.set(p.id, settled);
  }
  return { rows: [...touched.values()], board: [...board.values()], seen, closed, skipped: [...skipped].sort() };
}

/** A project an earlier sync saw open and a complete read no longer lists: closed on that day, history kept. */
/** Until its report is read (applyClosedRead), the day LinkedIn closed it is only known to be on or before this one. */
export function closeProject(project: BoardProject, observedAt: string): BoardProject {
  if (project.status === "closed") return project;
  const day = kstDay(observedAt);
  return {
    ...project,
    status: "closed",
    closedOn: day,
    periods: project.periods.map(([a, b]) => [a, b ?? day] as [string, string | null]),
  };
}

function withoutCloseMark(project: BoardProject): BoardProject {
  if (!("closeChecked" in project)) return project;
  const copy = { ...project };
  delete copy.closeChecked;
  return copy;
}

/**
 * A report read of a project LinkedIn no longer lists as open. Only a report whose jobs are all closed decides the close:
 * the project is closed on its last job's closing day, with the report's jobs and days. A report that still shows an open
 * job only adds its days (the list decides whether that project is open).
 */
export function applyClosedRead(project: BoardProject, read: ClosedRead, observedAt: string): BoardProject {
  const li = { ...project.li };
  for (const [d, r] of Object.entries(read.days)) {
    const kept = li[d];
    if (r === null && kept && (kept[0] > 0 || kept[1] > 0)) continue;
    li[d] = r;
  }
  const readTime = Object.keys(read.days).length ? { readAt: observedAt } : {};
  const ended = read.periods.length > 0 && read.periods.every(([, end]) => end !== null);
  if (!ended) return { ...project, li, ...readTime };
  const periods = read.periods.map(([a, b]) => [a, b] as [string, string | null]).sort((x, y) => x[0].localeCompare(y[0]));
  // Postings the report's date range no longer shows stay as they were.
  const older = project.periods.filter(([a]) => a < periods[0][0]).map(([a, b]) => [a, b ?? periods[0][0]] as [string, string | null]);
  const closedOn = periods.map(([, end]) => end as string).sort().pop()!;
  return { ...project, li, ...readTime, status: "closed", closedOn, closeChecked: true, periods: [...older, ...periods] };
}

/** Which group a page belongs to, from its posting and the company behind it. */
export function pageGroup(args: { roleId: string | null; shownAs: string | null; company: string | null; anonymous: boolean | null }): BoardGroup {
  if (!args.roleId) return "bundle";
  // What LinkedIn shows decides it: a posting that shows the company's own name is real even if the role is set anonymous.
  const squash = (value: string | null) => String(value ?? "").toLowerCase().replace(/[^a-z0-9가-힣]/g, "").replace(/ai$/, "");
  const shown = squash(args.shownAs);
  const company = squash(args.company);
  if (!shown || !company) return args.anonymous === false && shown ? "real" : "masked";
  return shown.includes(company) || company.includes(shown) ? "real" : "masked";
}
