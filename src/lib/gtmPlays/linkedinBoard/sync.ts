/**
 * 링크드인 공고 현황: how one read of the Recruiter screens (a sync) is folded into the stored board. Pure, so the
 * rules can be tested (sync.test.ts); store.server.ts reads the rows, calls these, and writes the rows back.
 *
 * A sync never loses history: report days already stored stay unless the new read has a value for them, earlier
 * postings and their text stay, and a project missing from a complete read is closed, not removed.
 */
import { kstDay } from "./model";
import type {
  BoardContent, BoardEvent, BoardGroup, BoardProject, LiReportDay,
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
  projects: SyncProjectInput[];
};

/** What Harper knows about a page: its role (none for 묶음), the company behind it, and the name its posting shows. */
export type PageFacts = { roleId: string | null; company: string | null; shownAs: string | null; anonymous: boolean | null; ab: boolean };

/** The company name a LinkedIn title shows: "SWE at a $5B AI Company, Seoul" → "$5B AI Company". */
export function nameFromTitle(title: string): string | null {
  const at = title.indexOf(" at ");
  if (at < 0) return null;
  const name = title.slice(at + 4).split(/\s[—–-]\s|:\s|,\s|\s\(/)[0].replace(/^(a|an|the)\s+/i, "").trim();
  return name || null;
}

const normalizeText = (value: string | null | undefined) => String(value ?? "").replace(/\s+/g, " ").trim();
const sameText = (a: string | null | undefined, b: string | null | undefined) => normalizeText(a) === normalizeText(b);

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
  if (prev.body && next.body && !sameText(prev.body, next.body)) parts.push("본문 바뀜");
  return parts.join(" · ");
}

export function mergeProject(existing: BoardProject | null, input: SyncProjectInput, observedAt: string, facts: PageFacts | null): BoardProject {
  const seenDay = kstDay(observedAt);
  const base: BoardProject = existing ?? {
    id: input.id, project: input.project, status: "open", closedOn: null, slug: null, group: "bundle", company: null,
    shownAs: null, ab: false, title: input.title, posted: input.posted, expires: null, listViews: null, periods: [],
    li: {}, obs: [], events: [], content: {}, liFrom: null,
  };
  const slug = input.slug === undefined ? base.slug : input.slug;
  const li = { ...base.li };
  for (const [d, r] of Object.entries(input.days ?? {})) {
    // A skipped day never hides a value read before.
    if (r === null && li[d]) continue;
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
  if (typeof input.listViews === "number" && !obs.some(([at]) => at === observedAt)) obs.push([observedAt, input.posted, input.listViews]);
  obs.sort((a, b) => a[0].localeCompare(b[0]));

  let events = mergeEvents(base.events, input.events);
  let content = mergeContent(base.content, input.content);

  // What the current posting shows now, compared with what was kept.
  const now: BoardContent = { title: input.title, ...(input.body ? { body: input.body } : {}), slug };
  const kept = content[input.posted];
  const isFirstPosting = periods[0]?.[0] === input.posted;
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
    const note = changeNote(shown, now);
    if (note && seenDay !== input.posted) {
      events = mergeEvents(events, [{ d: seenDay, kind: "edit", note: `게시 중 편집 · ${note}` }]);
      content = mergeContent(content, { [seenDay]: now });
    } else {
      // The first read of the text, or the same text: keep what was missing (a body for a title-only record).
      content = mergeContent(content, { [latestEdit ?? input.posted]: { body: input.body ?? undefined, slug } });
    }
  }

  const shownAs = nameFromTitle(input.title);
  return {
    ...base,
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
  };
}

/**
 * The project report shows a day it skipped as 0 for every project. A finished day that reads 0 views and 0 clicks in
 * every project of a read (at least 5 of them) is stored as skipped (null), so it is filled or shown as missing, not as 0.
 */
export function markSkippedReportDays(projects: SyncProjectInput[], today: string): SyncProjectInput[] {
  const counts = new Map<string, { all: number; zero: number }>();
  for (const p of projects) {
    for (const [d, r] of Object.entries(p.days ?? {})) {
      if (d >= today) continue;
      const c = counts.get(d) ?? { all: 0, zero: 0 };
      c.all += 1;
      if (r === null || (r[0] === 0 && r[1] === 0)) c.zero += 1;
      counts.set(d, c);
    }
  }
  const skipped = new Set([...counts].filter(([, c]) => c.all >= 5 && c.zero === c.all).map(([d]) => d));
  if (!skipped.size) return projects;
  return projects.map((p) => (p.days
    ? { ...p, days: Object.fromEntries(Object.entries(p.days).map(([d, r]) => [d, skipped.has(d) ? null : r])) }
    : p));
}

/** A project an earlier sync saw open and a complete read no longer lists: closed on that day, history kept. */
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
