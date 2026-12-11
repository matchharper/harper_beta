/**
 * 링크드인 공고 현황: everything the screen shows, worked out from the stored board (types.ts). Pure functions, so the
 * numbers can be checked against the stored rows by hand (model.test.ts).
 *
 * The board's "today" is the KST day of the last sync: LinkedIn and Harper numbers are both as of that time.
 */
import type {
  BoardDocument, BoardEvent, BoardEventKind, BoardGroup, BoardHarper, BoardProject,
} from "./types";

export type BoardPeriod = "all" | 7 | 14 | 30;
export type BoardUnit = "day" | "week";
export type BoardGroupFilter = "all" | BoardGroup;
export type BoardState = {
  period: BoardPeriod;
  unit: BoardUnit;
  group: BoardGroupFilter;
  /** The project open in the detail, by id. */
  sel: string | null;
  /** Group key → unfolded. Every group starts folded. */
  expanded: Record<string, boolean>;
  /** `${projectId}:${day}` → the history row shows its title and text. */
  histOpen: Record<string, boolean>;
};
export const INITIAL_BOARD_STATE: BoardState = { period: "all", unit: "day", group: "all", sel: null, expanded: {}, histOpen: {} };

// ---------- days and numbers ----------
export function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
export const between = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
function weekStart(iso: string) {
  const dow = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(iso, -dow);
}
export function dayRange(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
/** The KST day of an instant. */
export function kstDay(iso: string) {
  return new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 10);
}
/** The UTC day of an instant: the LinkedIn report's days are UTC days. */
export const utcDay = (iso: string) => new Date(iso).toISOString().slice(0, 10);
/** "12/3 16:05" in KST. */
export function kstStamp(iso: string) {
  const k = new Date(Date.parse(iso) + 9 * 3_600_000).toISOString();
  return `${md(k.slice(0, 10))} ${k.slice(11, 16)}`;
}
export const n = (x: number | null | undefined) => Number(x || 0).toLocaleString("ko-KR");
export function pct(a: number, b: number) {
  if (!b) return "–";
  const v = (a / b) * 100;
  return `${v < 10 ? v.toFixed(1) : String(Math.round(v))}%`;
}
const pair = (a: number, b: number) => ({ v: n(a), r: b ? pct(a, b) : "" });

// ---------- svg paths (charts are drawn in a W×H box, one slot per point) ----------
type Point = number | null | undefined;
export function linePath(vals: Point[], W: number, H: number, max: number, breaks: number[] = []) {
  const k = vals.length;
  let d = "";
  let open = false;
  for (let i = 0; i < k; i += 1) {
    const v = vals[i];
    if (breaks.includes(i)) open = false;
    if (v === null || v === undefined) { open = false; continue; }
    const x = (((i + 0.5) * W) / k).toFixed(1);
    const y = (H - 1 - (v / max) * (H - 2)).toFixed(1);
    const next = vals[i + 1];
    const nextOk = i + 1 < k && next !== null && next !== undefined && !breaks.includes(i + 1);
    if (!open) { d += `M${x} ${y}${nextOk ? "" : "h0.6"}`; open = true; } else d += `L${x} ${y}`;
  }
  return d || "M0 0";
}
export const markPath = (idx: number[], k: number, W: number, H: number) =>
  idx.map((i) => `M${(((i + 0.5) * W) / k).toFixed(1)} 0V${H}`).join("") || "M0 0";

// ---------- words ----------
export const GROUPS: Array<{ key: BoardGroup; label: string; desc: string }> = [
  { key: "real", label: "실명 1:1", desc: "회사 이름을 밝힌 공고, 뒤에 회사 1곳" },
  { key: "masked", label: "가린 이름 1:1", desc: "회사 이름 대신 설명을 쓴 공고, 뒤에 회사 1곳" },
  { key: "bundle", label: "묶음 1:N", desc: "정해진 회사 없이 Harper가 여러 회사를 추천" },
];
const KIND: Record<BoardGroup, string> = { real: "실명 1:1", masked: "가린 이름 1:1", bundle: "묶음 1:N" };
export const EVENT_WORD: Record<BoardEventKind, string> = { repost: "다시 올림", edit: "표현 수정", role: "다른 공고로 바뀜" };
const EVENT_RANK: Record<BoardEventKind, number> = { repost: 1, edit: 2, role: 3 };
const NO_COMPARE = "내용 비교 기록 없음";

export function boardDefinitions(gapDays: string[]) {
  const gapList = gapDays.map(md).join(", ");
  return [
    { name: "마감일", calc: "링크드인이 공고를 자동으로 닫는 날", src: "Recruiter Jobs 목록의 남은 기간", note: "공고마다 기간이 다릅니다(지금 30일 또는 90일). 다시 올리면(Copy job) 새 공고가 되어 날짜도 바뀝니다. 남은 날은 업데이트 시각이 아니라 오늘 날짜로 셉니다. 마지막으로 목록을 읽은 뒤 마감일이 지난 공고는 '지남'으로 보이고, 다음 업데이트가 닫힌 공고로 옮깁니다." },
    { name: "조회", calc: "그날 링크드인에서 공고가 보인 횟수", src: "Recruiter 프로젝트 리포트의 날짜별 Total views", note: `사람 수가 아니라 횟수입니다. 한 줄은 Recruiter 프로젝트 하나입니다. 그 프로젝트에서 생긴 일을 세 가지로 표시합니다: 다시 올림(같은 공고를 내용 그대로 새로 올림), 표현 수정(같은 공고의 직함·본문 표현을 고침, 새로 올리며 고쳤든 편집했든), 다른 공고로 바뀜(연결된 Harper 페이지가 바뀜, 그 앞뒤는 선을 잇지 않음). 12/2까지의 게시는 매일 저장한 직함만 비교하고, 직함 기록도 없는 게시는 회색 점선입니다. 리포트가 프로젝트 단위라 새로 올린 날에는 이전 공고의 그날 조회도 함께 들어갑니다.${gapList ? ` 리포트에 하루가 통째로 빠진 날(${gapList})은 동기화 때마다 저장한 누적 조회와 그때 리포트가 보인 그날 조회로 빠진 날의 조회를 채우고, 못 채운 날은 선을 끊습니다. 그날의 지원 클릭한 횟수는 알 수 없어 빠진 날이 든 숫자에 *를 붙입니다.` : ""} 공고마다 마지막으로 읽은 날의 값은 아직 집계 중이라 하루 평균에서 뺍니다. 링크드인은 그 전 사흘 정도의 숫자를 며칠 동안 줄여 고칩니다(12/4~12/6에 잰 값: 하루 전 −12%, 이틀 전 −18%, 사흘 전 −4%, 그보다 오래된 날은 그대로). 업데이트할 때마다 지난 30일을 다시 읽어 고친 숫자로 바꾸고, 그때까지는 그래프에 '줄여 고칠 수 있음'으로 보입니다. 다른 공고보다 먼저 읽힌 채 남은 공고는 'M/D HH:MM 기준'으로 표시합니다.` },
    { name: "지원 클릭한 횟수", calc: "그날 지원 버튼을 누른 횟수. 비율 = 지원 클릭한 횟수 ÷ 조회(지원 클릭한 횟수를 아는 날만)", src: "같은 리포트의 날짜별 Total apply clicks", note: "Jobs 목록의 Apply starters와는 다른 숫자라 섞어 쓰지 않습니다. 같은 사람이 여러 번 누르면 여러 번 셉니다. 리포트가 빠져 조회만 채운 날은 비율의 분모에서도 뺍니다." },
    { name: "도착", calc: "링크드인에서 와서 Harper 페이지를 처음 연 브라우저 수", src: "Harper 기록 (official_job_events, 링크드인 출처·앱 표시)", note: "브라우저 기준이라 같은 사람도 기기가 다르면 따로 셉니다. 봇과 내부·테스트 계정은 뺍니다. 링크드인 출처가 확인된 방문만 세므로, 출처가 안 남은 방문은 링크드인에서 왔어도 빠질 수 있습니다. 공고 여러 개가 한 페이지를 쓰면 공고별로 나눌 수 없어 합쳐 보여 줍니다(공고 N개 합산). 공고 줄은 그 페이지를 연 브라우저를 모두 세고, 묶음·합계 줄은 여러 페이지를 연 브라우저를 한 번만 셉니다." },
    { name: "가입", calc: "도착한 브라우저와 이어진 새 Career 계정. 비율 = 가입 ÷ 도착", src: "/ops/jobs '새로 가입'과 같은 연결 규칙", note: "Safari·Chrome으로 옮겨 가입해도 로그인 링크로 이어서 셉니다. 공고 줄은 그 페이지를 거쳐 가입한 사람을 모두 세고(여러 페이지를 봤으면 각 페이지에 셈), 묶음·합계 줄은 한 사람을 한 번만 셉니다. 맡김도 같은 방식입니다." },
    { name: "맡김", calc: "이 기간 가입자 중 지금까지 맡긴 사람. 비율 = 가입 3일이 지난 사람 중 맡긴 사람 ÷ 가입 3일이 지난 사람", src: "/ops/metrics의 '맡김' 규칙 (공고별 가입 표와 같음)", note: "맡김은 'Harper와 지원하기', 내부 연결 요청, 대신 지원 확정, 회사 소개 중 하나입니다. 숫자는 가입 3일이 안 지난 사람이 벌써 맡긴 것까지 세지만, 비율은 판단할 시간이 지난 사람만으로 냅니다(분자와 분모가 같은 사람들). 기간 제한 없이 지금까지 센 값이라 오래전 가입자일수록 맡길 시간이 깁니다." },
    { name: "비율을 내지 않는 곳", calc: "도착 ÷ 지원 클릭한 횟수", src: "링크드인과 Harper", note: "링크드인은 누른 횟수, Harper는 브라우저 수라 단위가 달라 비율로 나누지 않습니다. 상세에서 두 숫자를 나란히만 보여 줍니다. 날짜도 링크드인 리포트는 UTC 날짜, Harper는 한국시간입니다." },
  ];
}

// ---------- days LinkedIn may still change ----------
/**
 * LinkedIn lowers a report's last finished days for a few days after (invalid views taken out). Measured over 31
 * projects read on 12/4–12/5 and again on 12/6: the day before a read −12%, two days before −18%, three days before
 * −4%, older days unchanged (all 831 values). Every update reads the last 30 days again, so these days settle at the
 * next updates; until then the screen says they may still change.
 */
export const PROVISIONAL_DAYS = 3;
/** A finished report day LinkedIn may still lower: one of the PROVISIONAL_DAYS before the day being counted at the read. */
export function provisionalDay(p: Pick<BoardProject, "li" | "readAt">, d: string) {
  const from = countingFrom(p);
  return from !== null && d < from && d >= addDays(from, -PROVISIONAL_DAYS);
}

// ---------- skipped report days ----------
/**
 * The first report day that was not over when the project was last read: that day (and any later one) is still being
 * counted. Without a read time, the last day read is taken as the one being counted.
 */
export function countingFrom(p: Pick<BoardProject, "li" | "readAt">): string | null {
  if (p.readAt) return utcDay(p.readAt);
  const days = Object.keys(p.li).sort();
  return days.length ? days[days.length - 1] : null;
}

/** A finished report day reads nothing in at least this many projects: LinkedIn skipped it, not the projects. */
export const SKIP_MIN_PROJECTS = 5;

/**
 * Days the project report skipped. The report shows a skipped day as 0 views and 0 clicks for every project, so a
 * finished day (before each project's last read) that reads 0/0 or is already marked skipped in every project that has
 * it, at least SKIP_MIN_PROJECTS of them, is one. Judged over the whole board, not one read: a read of a few projects
 * cannot tell a skipped day from a quiet one, and a day once stored as 0 must still be recognised.
 */
export function skippedReportDays(projects: Array<Pick<BoardProject, "li" | "readAt">>): Set<string> {
  const votes = new Map<string, { all: number; empty: number }>();
  for (const p of projects) {
    const from = countingFrom(p);
    for (const [d, r] of Object.entries(p.li)) {
      if (from !== null && d >= from) continue;
      const v = votes.get(d) ?? { all: 0, empty: 0 };
      v.all += 1;
      if (r === null || (r[0] === 0 && r[1] === 0)) v.empty += 1;
      votes.set(d, v);
    }
  }
  return new Set([...votes].filter(([, v]) => v.all >= SKIP_MIN_PROJECTS && v.empty === v.all).map(([d]) => d));
}

/** The project with its 0/0 reads of skipped days stored as skipped (null); the same object when nothing changes. */
export function withSkippedDays<T extends Pick<BoardProject, "li">>(p: T, skipped: Set<string>): T {
  let li: BoardProject["li"] | null = null;
  for (const d of skipped) {
    const r = p.li[d];
    if (r && r[0] === 0 && r[1] === 0) {
      li ??= { ...p.li };
      li[d] = null;
    }
  }
  return li ? { ...p, li } : p;
}

/**
 * Rows saved before 12/5 have no read time. Every write of a project row then came from a read of its report, a few
 * minutes after the read began: the read's start is the last sync time (the board's, or a list read the row kept) up to
 * an hour before the write, else the write itself.
 */
export function legacyReadAt(project: Pick<BoardProject, "obs">, updatedAt: string | undefined, boardUpdatedAt: string | null | undefined) {
  if (!updatedAt) return null;
  const written = Date.parse(updatedAt);
  const starts = [boardUpdatedAt, ...project.obs.map(([at]) => at)]
    .filter((at): at is string => Boolean(at))
    .filter((at) => Date.parse(at) <= written && written - Date.parse(at) <= 3_600_000)
    .sort();
  return starts.length ? new Date(Date.parse(starts[starts.length - 1])).toISOString() : new Date(written).toISOString();
}

// ---------- skipped days, filled from cumulative views ----------
/**
 * Share of a UTC day's views that came before a sync taken at this time, for reads that did not keep the report's own
 * count of their day (before 12/5). Measured on 114 pairs of 10:20 KST records (01:20 UTC): 2.6% at 5.6% of the day,
 * so views run at about 0.47 of an even pace in those hours. It holds only for reads early in the UTC day.
 */
export function shareBefore(atIso: string) {
  const t = new Date(atIso);
  return ((t.getUTCHours() * 60 + t.getUTCMinutes()) / 1440) * 0.47;
}
/** Reads up to this UTC hour are close enough to the measured 01:20 for shareBefore. */
const SHARE_MODEL_LAST_HOUR = 4;
const shareModelHolds = (atIso: string) => new Date(atIso).getUTCHours() < SHARE_MODEL_LAST_HOUR;

type Observation = { at: string; day: string; posted: string; views: number; today: number | null };

/**
 * Views of each day the report skipped, from two syncs of the same job around it (S1 on or before the day, S2 after),
 * when the skipped day is the only unknown. A sync of another job (a new posting) in between, or a second unknown day,
 * leaves it unfilled.
 *
 * Between the syncs the job's cumulative views grow by (views of S1's day after S1) + R(days between) + (views of S2's
 * day before S2). Syncs since 12/5 keep the report's own count of their day at that moment (P), so the two ends are
 * R(S1's day) − P1 and P2, exactly. Older syncs estimate them with shareBefore, which holds only early in the UTC day;
 * a pair that has neither is left unfilled.
 */
export function fillSkippedDays(p: Pick<BoardProject, "li" | "obs"> & { periods?: BoardProject["periods"] }): Record<string, number> {
  const out: Record<string, number> = {};
  const skipped = Object.keys(p.li).filter((d) => p.li[d] === null);
  if (!skipped.length || p.obs.length < 2) return out;
  const obs: Observation[] = p.obs
    .map(([at, posted, views, today]) => ({ at, day: utcDay(at), posted, views, today: typeof today === "number" ? today : null }))
    .sort((a, b) => a.at.localeCompare(b.at));
  const earlierJobs = (posted: string) => (p.periods ?? []).some(([from]) => from < posted);
  for (const gap of skipped) {
    let s1: Observation | null = null;
    let s2: Observation | null = null;
    for (const o of obs) {
      if (o.day <= gap) s1 = o;
      else if (!s2) s2 = o;
    }
    if (!s1 || !s2 || s1.posted !== s2.posted || s1.posted > gap) continue;
    const views = s1.today !== null && s2.today !== null
      ? exactFill(p.li, gap, s1, s2, earlierJobs(s1.posted))
      : shareModelHolds(s1.at) && shareModelHolds(s2.at) ? modelFill(p.li, gap, s1, s2) : null;
    if (views !== null && views >= 0) out[gap] = views;
  }
  return out;
}

function exactFill(li: BoardProject["li"], gap: string, s1: Observation, s2: Observation, reposted: boolean): number | null {
  const p1 = s1.today ?? 0;
  const p2 = s2.today ?? 0;
  // On a repost day the project report also counts the earlier job, which the job's cumulative views do not.
  if (reposted && s1.day === s1.posted) return null;
  let known = p2;
  for (const d of dayRange(addDays(s1.day, 1), addDays(s2.day, -1))) {
    if (d === gap) continue;
    const r = li[d];
    if (!r) return null;
    known += r[0];
  }
  if (gap === s1.day) {
    // The views of the skipped day before S1 are P1, unless the report already showed the day as skipped then.
    if (p1 === 0 && !shareModelHolds(s1.at)) return null;
    return Math.round(s2.views - s1.views - known + p1);
  }
  const r1 = li[s1.day];
  if (!r1) return null;
  known += Math.max(0, r1[0] - p1);
  return Math.round(s2.views - s1.views - known);
}

function modelFill(li: BoardProject["li"], gap: string, s1: Observation, s2: Observation): number | null {
  const f1 = shareBefore(s1.at);
  const f2 = shareBefore(s2.at);
  let known = 0;
  for (const d of dayRange(s1.day, s2.day)) {
    if (d === gap) continue;
    const weight = d === s1.day ? 1 - f1 : d === s2.day ? f2 : 1;
    const r = li[d];
    if (!r) {
      if (d === s2.day && f2 < 0.01) continue;
      return null;
    }
    known += weight * r[0];
  }
  const coefficient = gap === s1.day ? 1 - f1 : 1;
  return Math.round((s2.views - s1.views - known) / coefficient);
}

// ---------- the board ----------
/** A project as the screen works with it (also read by adviceFacts.ts, so the TL;DR's numbers are the screen's). */
export type Prepared = BoardProject & {
  firstPost: string;
  posts: string[];
  ev: BoardEvent[];
  filled: Record<string, number>;
  /** The report day still being counted when the project was last read (null when nothing was read). */
  partialDay: string | null;
  /** "12/4 11:10" when the last update did not read this open project, so its numbers are as of then. */
  behindSince: string | null;
};
export type LiAt = { v: number; c: number; kind: "report" | "filled" | "gap" } | undefined;
/** v: views, c: apply clicks, vc: views of the days whose clicks are known (the click rate's base). */
type Sum = { v: number; c: number; vc: number; gaps: string[]; filled: string[] };
type HSum = { a: number; s: number; m: number; q: number; qm: number };
type Series = { from: string; x: number[] | null | undefined; gap: number; filled: number; ev: BoardEvent[] };

export type BoardContext = {
  /** The KST day of the last update: the board's numbers are as of it, and every window ends on it. */
  today: string;
  /** The calendar's KST day when the screen is open: deadlines and ages count from it, not from the last update. */
  calendarToday: string;
  now: string;
  projects: Prepared[];
  harper: BoardHarper | null;
  /** The Harper day still being counted (the KST day of the Harper count). */
  harperPartialDay: string | null;
  /** Report days skipped for some project, filled or not. */
  gapDays: string[];
  slugIndex: Record<string, number>;
};

export function prepareBoard(doc: BoardDocument, now = new Date()): BoardContext {
  const today = doc.updatedAt ? kstDay(doc.updatedAt) : kstDay(now.toISOString());
  const nowDay = kstDay(now.toISOString());
  const gaps = new Set<string>();
  // A day stored as 0/0 by a read that could not tell it was skipped is skipped here too (read-time, so old data reads right).
  const skipped = skippedReportDays(doc.projects);
  const latestRead = doc.projects
    .filter((p) => p.status === "open" && p.readAt)
    .reduce<string | null>((latest, p) => (latest && Date.parse(latest) >= Date.parse(p.readAt!) ? latest : p.readAt!), null);
  const projects = doc.projects.map((raw): Prepared => {
    const p = withSkippedDays(raw, skipped);
    const periods = (p.periods.length ? p.periods : [[p.posted, null] as [string, null]]).slice()
      .sort((a, b) => a[0].localeCompare(b[0]));
    const posts = periods.map(([from]) => from);
    const ev = (p.events ?? []).slice();
    posts.forEach((d, i) => {
      if (i > 0 && !ev.some((e) => e.d === d)) ev.push({ d, kind: "repost", note: NO_COMPARE });
    });
    for (const [d, r] of Object.entries(p.li)) if (r === null && d <= today) gaps.add(d);
    // One read gives every project the same time; ten minutes absorbs the write times of rows saved before 12/5.
    const behind = p.status === "open" && p.readAt && latestRead && Date.parse(latestRead) - Date.parse(p.readAt) > 10 * 60_000;
    return {
      ...p, periods, posts, firstPost: posts[0] ?? p.posted, ev,
      filled: fillSkippedDays({ li: p.li, obs: p.obs, periods }),
      partialDay: countingFrom(p),
      behindSince: behind ? kstStamp(p.readAt!) : null,
    };
  });
  const slugIndex: Record<string, number> = {};
  (doc.harper?.slugs ?? []).forEach((s, i) => { slugIndex[s] = i; });
  return {
    today,
    calendarToday: nowDay > today ? nowDay : today,
    now: now.toISOString(),
    projects,
    harper: doc.harper,
    harperPartialDay: doc.harper?.asOf ? kstDay(doc.harper.asOf) : null,
    gapDays: [...gaps].sort(),
    slugIndex,
  };
}

/** A report day of a project: read, filled from cumulative views, skipped, or (undefined) not read. */
export function liAt(p: Prepared, d: string): LiAt {
  if (!Object.prototype.hasOwnProperty.call(p.li, d)) return undefined;
  const r = p.li[d];
  if (r) return { v: r[0], c: r[1], kind: "report" };
  if (p.filled[d] !== undefined) return { v: p.filled[d], c: 0, kind: "filled" };
  return { v: 0, c: 0, kind: "gap" };
}
function liSum(p: Prepared, ds: string[]): Sum {
  const out: Sum = { v: 0, c: 0, vc: 0, gaps: [], filled: [] };
  for (const d of ds) {
    const x = liAt(p, d);
    if (!x) continue;
    if (x.kind === "gap") out.gaps.push(d);
    else {
      out.v += x.v;
      out.c += x.c;
      // A filled day's clicks are unknown, so its views stay out of the click rate's base.
      if (x.kind === "filled") out.filled.push(d);
      else out.vc += x.v;
    }
  }
  return out;
}
/** "11/3, 11/12 조회는 누적 조회 차이로 채움 · 11/25 리포트 빠짐 · 그날 지원 클릭한 횟수 빠짐" */
function gapWords(s: Pick<Sum, "gaps" | "filled">) {
  if (s.gaps.some((d) => s.filled.includes(d))) {
    // Several projects: the same day was filled for some and not for others.
    const days = [...new Set([...s.gaps, ...s.filled])].sort();
    return `${days.map(md).join(", ")} 리포트 빠짐 · 조회는 채울 수 있는 공고만 누적 조회 차이로 채움 · 그날 지원 클릭한 횟수 빠짐 · 실제보다 작음`;
  }
  const parts: string[] = [];
  if (s.filled.length) parts.push(`${s.filled.map(md).join(", ")} 조회는 누적 조회 차이로 채움`);
  if (s.gaps.length) parts.push(`${s.gaps.map(md).join(", ")} 리포트 빠짐`);
  if (parts.length) parts.push("그날 지원 클릭한 횟수 빠짐 · 실제보다 작음");
  return parts.join(" · ");
}
function hSum(ctx: BoardContext, slug: string | null, ds: string[]): HSum {
  const out = { a: 0, s: 0, m: 0, q: 0, qm: 0 };
  const daily = slug ? ctx.harper?.pages[slug] : undefined;
  if (!daily) return out;
  for (const d of ds) {
    const x = daily[d];
    if (!x) continue;
    out.a += x[0]; out.s += x[1]; out.m += x[2]; out.q += x[3]; out.qm += x[4];
  }
  return out;
}
function winFor(ctx: BoardContext, p: Prepared, period: BoardPeriod) {
  if (period === "all") return dayRange(p.firstPost < ctx.today ? p.firstPost : ctx.today, ctx.today);
  return dayRange(addDays(ctx.today, -(period - 1)), ctx.today);
}
/** A day or week of a chart; `partial` is the day still being counted on that side (LinkedIn or Harper). */
function spanLabel(ctx: BoardContext, from: string, unit: BoardUnit, partial: string | null) {
  if (unit === "day") return md(from) + (from === partial ? " (집계 중)" : "");
  const end = addDays(weekStart(from), 6);
  const shownEnd = end > ctx.today ? ctx.today : end;
  return `${md(from)}–${md(shownEnd)}${partial && partial >= from && partial <= shownEnd ? " (집계 중인 날 포함)" : ""}`;
}
function evText(list: BoardEvent[], unit: BoardUnit) {
  return list.map((e) => ` · ${EVENT_WORD[e.kind]}${unit === "week" ? ` ${md(e.d)}` : ""}${e.note ? ` (${e.note})` : ""}`).join("");
}
function evMarks(S: Series[]) {
  const m: Record<BoardEventKind, number[]> = { repost: [], edit: [], role: [] };
  S.forEach((s, i) => {
    if (!s.ev.length) return;
    const top = s.ev.reduce((a, e) => (EVENT_RANK[e.kind] > EVENT_RANK[a.kind] ? e : a));
    m[top.kind].push(i);
  });
  return m;
}
function series(ctx: BoardContext, p: Prepared, ds: string[], unit: BoardUnit, pick: "li" | "h"): Series[] {
  const daily = (p.slug ? ctx.harper?.pages[p.slug] : undefined) ?? {};
  const get = (d: string): { x: number[] | null | undefined; filled: boolean } => {
    if (pick === "h") return { x: (daily[d] ?? [0, 0, 0, 0, 0]).slice(), filled: false };
    const at = liAt(p, d);
    if (!at) return { x: undefined, filled: false };
    if (at.kind === "gap") return { x: null, filled: false };
    return { x: [at.v, at.c], filled: at.kind === "filled" };
  };
  const evOn = (d: string) => p.ev.filter((e) => e.d === d);
  if (unit === "day") {
    return ds.map((d) => {
      const g = get(d);
      return { from: d, x: g.x, gap: g.x === null ? 1 : 0, filled: g.filled ? 1 : 0, ev: evOn(d) };
    });
  }
  const out: Series[] = [];
  for (let w0 = weekStart(ds[0]); w0 <= ctx.today; w0 = addDays(w0, 7)) {
    let has = false;
    let gap = 0;
    let filled = 0;
    let sum: number[] | null = null;
    const ev: BoardEvent[] = [];
    const from = w0 < ds[0] ? ds[0] : w0;
    for (const d of dayRange(from, addDays(w0, 6))) {
      if (d > ctx.today) break;
      ev.push(...evOn(d));
      const g = get(d);
      if (g.x === null) gap += 1;
      else if (g.x) {
        has = true;
        if (g.filled) filled += 1;
        sum = sum ? sum.map((v, i) => v + (g.x?.[i] ?? 0)) : g.x.slice();
      }
    }
    out.push({ from, x: has ? sum : gap ? null : undefined, gap, filled, ev });
  }
  return out;
}
function seriesTip(ctx: BoardContext, p: Prepared, s: Series, unit: BoardUnit, withClicks: boolean) {
  const label = spanLabel(ctx, s.from, unit, p.partialDay);
  if (s.x === null) return `${label} · 링크드인 리포트에 빠진 날${evText(s.ev, unit)}`;
  if (s.x === undefined) {
    const unread = p.partialDay && s.from > p.partialDay && p.readAt;
    return `${label} · ${unread ? `아직 못 읽음 (${kstStamp(p.readAt!)}에 마지막으로 읽음)` : "데이터 없음"}${evText(s.ev, unit)}`;
  }
  const filledDay = unit === "day" && s.filled > 0;
  const views = `조회 ${n(s.x[0])}${filledDay ? " (누적 조회 차이로 채움)" : ""}`;
  const clicks = withClicks ? (filledDay ? " · 지원 클릭한 횟수 모름" : ` · 지원 클릭한 횟수 ${n(s.x[1])}`) : "";
  const notes = [
    unit === "week" && s.filled ? `채운 날 ${s.filled}일` : "",
    s.gap ? `빠진 날 ${s.gap}일` : "",
  ].filter(Boolean);
  const span = unit === "day" ? [s.from] : dayRange(s.from, addDays(weekStart(s.from), 6));
  const settling = span.some((d) => provisionalDay(p, d))
    ? (unit === "day" ? " · 링크드인이 며칠 안에 줄여 고칠 수 있음" : " · 링크드인이 며칠 안에 줄여 고칠 수 있는 날 포함")
    : "";
  return `${label} · ${views}${clicks}${notes.length ? ` (${notes.join(", ")} 포함)` : ""}${settling}${evText(s.ev, unit)}`;
}
const valuesOf = (S: Series[], i: number) => S.map((s) => (s.x === null ? null : s.x === undefined ? undefined : s.x[i]));

export type DueView = { due: string; dDay: string; tone: "danger" | "warn" | "plain"; closed: boolean };
/** Days to the deadline count from the calendar, so a board nobody updated over a weekend still shows the real D-day. */
function due(ctx: BoardContext, p: Prepared): DueView {
  // A close seen only as the project missing from the list, before its report is read: LinkedIn closed it that day or before.
  if (p.status === "closed") return { due: p.closedOn ? `${md(p.closedOn)}${p.closeChecked ? "" : " 또는 그 전"}` : "", dDay: "닫힘", tone: "plain", closed: true };
  if (!p.expires) return { due: "", dDay: "–", tone: "plain", closed: false };
  const d = between(ctx.calendarToday, p.expires);
  if (d < 0) return { due: md(p.expires), dDay: "지남", tone: "danger", closed: false };
  return { due: md(p.expires), dDay: `D-${d}`, tone: d <= 3 ? "danger" : d <= 7 ? "warn" : "plain", closed: false };
}

export type SparkView = { line: string; marks: Record<BoardEventKind, string>; tips: string[]; label: string };
function spark(ctx: BoardContext, p: Prepared, unit: BoardUnit, period: BoardPeriod): SparkView {
  const S = series(ctx, p, winFor(ctx, p, period), unit, "li");
  const vals = valuesOf(S, 0);
  const max = Math.max(1, ...vals.filter((v): v is number => typeof v === "number"));
  const M = evMarks(S);
  const count = M.repost.length + M.edit.length + M.role.length;
  return {
    line: linePath(vals, 100, 26, max, M.role),
    marks: { repost: markPath(M.repost, S.length, 100, 26), edit: markPath(M.edit, S.length, 100, 26), role: markPath(M.role, S.length, 100, 26) },
    tips: S.map((s) => seriesTip(ctx, p, s, unit, false)),
    label: `${unit === "day" ? "일별" : "주별"} 조회 흐름${count ? ` · 다시 올리거나 고친 날 ${count}번` : ""}`,
  };
}

/**
 * Pages a browser or person reached in the window: count them once in group and total rows. A person counted on several
 * pages is also counted several times in each page's under-3-days and already-delegated numbers, so those come off too.
 * Counts before 12/5 do not say who is under 3 days: a sign-up day after the day 3 days before the count is (the day
 * itself is left out, as it may be either).
 */
function overlap(ctx: BoardContext, fromBySlug: Record<string, string>) {
  const w: Record<number, string> = {};
  for (const [s, from] of Object.entries(fromBySlug)) if (ctx.slugIndex[s] !== undefined) w[ctx.slugIndex[s]] = from;
  const out = { a: 0, s: 0, m: 0, q: 0, qm: 0 };
  for (const list of ctx.harper?.multiA ?? []) {
    let k = 0;
    for (const [i, d] of list) { const f = w[i]; if (f !== undefined && d >= f && d <= ctx.today) k += 1; }
    if (k > 1) out.a += k - 1;
  }
  const recentAfter = ctx.harper?.asOf ? kstDay(new Date(Date.parse(ctx.harper.asOf) - 3 * 86_400_000).toISOString()) : null;
  for (const list of ctx.harper?.multiS ?? []) {
    let k = 0;
    let delegated = 0;
    let recent = 0;
    for (const [i, d, dl, isRecent] of list) {
      const f = w[i];
      if (f === undefined || d < f || d > ctx.today) continue;
      k += 1;
      delegated = dl;
      recent = isRecent ?? (recentAfter !== null && d > recentAfter ? 1 : 0);
    }
    if (k > 1) {
      out.s += k - 1;
      out.m += (k - 1) * delegated;
      out.q += (k - 1) * recent;
      out.qm += (k - 1) * recent * delegated;
    }
  }
  return out;
}

/**
 * 맡김 and its rate. The number is everyone who delegated so far; the rate looks only at people whose 3 days have passed,
 * on both sides of the division (the ones under 3 days who already delegated stay out of the top as well).
 */
function delegView(h: Pick<HSum, "s" | "m" | "q" | "qm">) {
  const judged = h.s - h.q;
  return judged > 0 ? { v: n(h.m), r: pct(h.m - h.qm, judged) } : { v: h.s ? n(h.m) : "–", r: "" };
}

export type HistoryView = {
  key: string;
  d: string;
  kind: "first" | BoardEventKind;
  label: string;
  period: string;
  now: boolean;
  stats: string;
  hstats: string;
  coNote: string;
  note: string;
  open: boolean;
  title: string;
  body: string;
  missing: string;
};

export type DetailView = ReturnType<typeof detail>;
/** The detail of one project, as the screen shows it for these controls (the TL;DR's facts read it too). */
export function detailOf(ctx: BoardContext, id: string, state: BoardState = { ...INITIAL_BOARD_STATE, sel: id }) {
  const p = ctx.projects.find((x) => x.id === id);
  return p ? detail(ctx, p, state) : null;
}
function detail(ctx: BoardContext, p: Prepared, state: BoardState) {
  const { unit, period } = state;
  const today = ctx.today;
  const ds = winFor(ctx, p, period);
  const L = series(ctx, p, ds, unit, "li");
  const Hs = series(ctx, p, ds, unit, "h");
  const k = L.length;
  const vv = valuesOf(L, 0);
  const cc = L.map((s) => (s.x === null || (unit === "day" && s.filled) ? null : s.x === undefined ? undefined : s.x[1]));
  const mv = Math.max(1, ...vv.filter((v): v is number => typeof v === "number"));
  const aa = Hs.map((s) => (s.x ? s.x[0] : 0));
  const ss = Hs.map((s) => (s.x ? s.x[1] : 0));
  const ma = Math.max(1, ...aa);
  const M = evMarks(L);
  const marks = (W: number, H: number) => ({
    repost: markPath(M.repost, k, W, H), edit: markPath(M.edit, k, W, H), role: markPath(M.role, k, W, H),
  });
  const liTips = L.map((s) => seriesTip(ctx, p, s, unit, true));
  const hTips = Hs.map((s, i) => `${spanLabel(ctx, s.from, unit, ctx.harperPartialDay)} · 도착 ${aa[i]} · 가입 ${ss[i]} · 맡김 ${s.x ? s.x[2] : 0}${evText(s.ev, unit)}`);

  const others = ctx.projects.filter((q) => q.id !== p.id && q.slug && q.slug === p.slug);
  const history: HistoryView[] = [];
  p.periods.forEach(([a, b], i) => {
    const e = p.ev.find((x) => x.d === a);
    const kind: HistoryView["kind"] = i === 0 ? "first" : e ? e.kind : "repost";
    const next = p.periods[i + 1]?.[0] ?? null;
    let end = b ?? today;
    if (next && next <= end) end = addDays(next, -1);
    if (end > today) end = today;
    const unread = p.liFrom && a < p.liFrom;
    const x = liSum(p, dayRange(unread && p.liFrom ? p.liFrom : a, end));
    const stats = unread && p.liFrom && end < p.liFrom
      ? "일별 조회는 리포트에서 못 읽음"
      : `조회 ${n(x.v)}${x.gaps.length || x.filled.length ? "*" : ""} · 지원 클릭한 횟수 ${n(x.c)}${unread && p.liFrom ? ` (${md(p.liFrom)} 전은 못 읽음)` : ""}`;
    const co = others.filter((q) => q.periods.some(([qa, qb]) => qa <= end && (qb ?? today) >= a));
    const hh = hSum(ctx, p.slug, dayRange(a, end));
    const hstats = p.slug
      ? `Harper 도착 ${n(hh.a)} · 가입 ${n(hh.s)} · 맡김 ${n(hh.m)}${co.length ? ` (공고 ${co.length + 1}개 합산)` : ""}`
      : "";
    const coNote = co.length
      ? `이 기간에 같은 Harper 페이지를 같이 쓴 공고: ${co.map((q) => {
        const starts = q.periods.filter(([qa, qb]) => qa <= end && (qb ?? today) >= a).map(([qa]) => qa).sort();
        return q.project + (starts[0] > a ? ` (${md(starts[0])}부터)` : "");
      }).join(", ")}`
      : "";
    const note = kind !== "first" && e?.note && e.note !== NO_COMPARE ? e.note : "";
    history.push(historyRow(p, state, {
      d: a, kind, now: !b,
      label: kind === "first" ? "처음 올림" : EVENT_WORD[kind],
      period: b ? `${md(a)}–${md(b)} (${between(a, b) + 1}일)` : `${md(a)}–지금 (${between(a, ctx.calendarToday) + 1}일째)`,
      stats, hstats, coNote, note,
    }));
  });
  p.ev.filter((e) => !p.periods.some(([from]) => from === e.d)).forEach((e) => {
    history.push(historyRow(p, state, {
      d: e.d, kind: e.kind, now: false, label: `${EVENT_WORD[e.kind]} (게시 중 편집)`, period: md(e.d),
      stats: "", hstats: "", coNote: "", note: e.note ?? "",
    }));
  });
  history.sort((x, y) => (x.d < y.d ? 1 : -1));

  const since = dayRange(p.posted <= today ? p.posted : today, today);
  const li = liSum(p, since);
  const h = hSum(ctx, p.slug, since);
  // The day still being counted (and any day after the last read) stays out of the daily average.
  const full = since.filter((d) => d < today && (p.partialDay === null || d < p.partialDay));
  const fullSum = liSum(p, full);
  const fullDays = full.filter((d) => { const x = liAt(p, d); return x !== undefined && x.kind !== "gap"; }).length;
  const dueView = due(ctx, p);
  const inWindow = p.ev.filter((e) => e.d >= ds[0] && e.d <= today);
  const kinds: BoardEventKind[] = ["repost", "edit", "role"];
  const postedNote = kinds
    .map((kind) => inWindow.filter((e) => e.kind === kind).map((e) => e.d).sort())
    .map((list, i) => (list.length ? `${EVENT_WORD[kinds[i]]} ${list.map(md).join(", ")}` : ""))
    .filter(Boolean)
    .join(" · ") || "이 기간에 다시 올리거나 고친 날 없음";
  const listGap = (p.listViews ?? 0) - li.v;
  const listNote = p.status === "open" && li.gaps.length && listGap > 0
    ? `Jobs 목록의 누적 조회는 ${n(p.listViews)}인데 리포트 날짜별 합은 ${n(li.v)}입니다. 차이 ${n(listGap)}는 ${li.gaps.map(md).join(", ")}에 리포트가 빠진 몫입니다.`
    : "";
  return {
    id: p.id,
    project: p.project,
    // The one-screen A/B ended 12/10; the badge keeps which pages were in it.
    kind: KIND[p.group] + (p.ab ? " · 한 화면 A/B(12/10 종료)" : "") + (p.status === "closed" ? " · 닫힌 공고" : ""),
    title: p.title,
    company: p.company ?? (p.group === "bundle" ? "여러 회사" : "–"),
    shownAs: p.shownAs ?? "회사 이름 없음",
    posted: `${md(p.posted)} (${between(p.posted, ctx.calendarToday)}일 전)`,
    asOf: p.behindSince ? `링크드인 숫자는 ${p.behindSince} 기준 (그 뒤 업데이트에서 이 공고를 못 읽음)` : "",
    due: dueView,
    reportUrl: `https://www.linkedin.com/talent/reports/projects/${p.id}/jobs`,
    postUrl: `https://www.linkedin.com/talent/hire/${p.id}/job-post`,
    pageUrl: p.slug ? `https://matchharper.com/jobs/${p.slug}` : null,
    unitWord: unit === "day" ? "일별" : "주별",
    rangeLabel: `${md(ds[0])}–${md(today)}`,
    axisStart: md(ds[0]),
    axisEnd: md(today),
    postedNote,
    li: { views: linePath(vv, 400, 120, mv, M.role), clicks: linePath(cc, 400, 120, mv, M.role), marks: marks(400, 120), tips: liTips },
    h: { arrivals: linePath(aa, 400, 120, ma, M.role), signups: linePath(ss, 400, 120, ma, M.role), marks: marks(400, 120), tips: hTips },
    history,
    sinceViews: n(li.v) + (li.gaps.length || li.filled.length ? "*" : ""),
    sinceGapTitle: gapWords(li),
    sinceClicks: n(li.c),
    sinceRate: pct(li.c, li.vc),
    sinceAvg: fullDays ? n(Math.round(fullSum.v / fullDays)) : "–",
    listNote,
    hasPage: Boolean(p.slug),
    hArr: n(h.a),
    hSign: pair(h.s, h.a),
    hDeleg: delegView(h),
    hPending: h.q > 0 ? `가입 3일이 안 지난 ${h.q}명은 판단 전 (그중 벌써 맡김 ${h.qm}명)` : "",
    sharedTag: others.length ? `공고 ${others.length + 1}개 합산` : "",
  };
}
function historyRow(p: Prepared, state: BoardState, row: Omit<HistoryView, "key" | "open" | "title" | "body" | "missing">): HistoryView {
  const key = `${p.id}:${row.d}`;
  const c = p.content[row.d];
  const title = c?.title || (row.now ? p.title : "");
  const body = c?.body ?? "";
  return {
    ...row, key, open: Boolean(state.histOpen[key]), title, body,
    missing: !title ? "이 게시의 직함과 본문은 기록이 없습니다." : !body ? "본문은 기록이 없습니다(12/2까지 게시는 매일 저장한 직함만 있음)." : "",
  };
}

export type BoardRow = {
  id: string;
  project: string;
  sub: string;
  ab: boolean;
  selected: boolean;
  firstPost: string;
  due: DueView;
  spark: SparkView;
  views: string;
  gapTitle: string;
  clicks: string;
  clickRate: string;
  /** "12/4 11:10 기준" when the last update did not read this project. */
  asOf: string;
};
export type BoardBlock = {
  key: string;
  rows: BoardRow[];
  arrivals: string;
  signups: { v: string; r: string };
  deleg: { v: string; r: string };
  shared: boolean;
  hasPage: boolean;
};
export type BoardGroupView = {
  key: BoardGroup | "closed";
  label: string;
  desc: string;
  open: boolean;
  nPostings: number;
  nPages: number;
  blocks: BoardBlock[];
  views: string;
  gapTitle: string;
  clicks: string;
  clickRate: string;
  arrivals: string;
  signups: { v: string; r: string };
  deleg: { v: string; r: string };
};
export type BoardView = ReturnType<typeof buildBoard>;

/** The whole screen for one state of the controls. */
export function buildBoard(
  ctx: BoardContext,
  state: BoardState,
  doc: Pick<BoardDocument, "advice" | "updatedAt" | "slots"> & Partial<Pick<BoardDocument, "listAt" | "missed">>,
) {
  const { period, unit } = state;
  const today = ctx.today;
  const fixedWin = period === "all" ? null : dayRange(addDays(today, -(period - 1)), today);
  const periodLabel = period === "all" ? "처음부터 (공고마다 첫 게시일부터)" : `최근 ${period}일 (${md(fixedWin![0])}–${md(today)})`;
  const all = ctx.projects;
  const shown = all.filter((p) => state.group === "all" || p.group === state.group);
  const groupCounts = Object.fromEntries((["all", "real", "masked", "bundle"] as const).map((g) => [
    g, all.filter((p) => p.status === "open" && (g === "all" || p.group === g)).length,
  ])) as Record<BoardGroupFilter, number>;

  const totWin: Record<string, string> = {};
  const pagesSeen = new Set<string>();
  const tot = { v: 0, c: 0, vc: 0, a: 0, s: 0, m: 0, q: 0, qm: 0, gaps: new Set<string>(), filled: new Set<string>() };
  const groups: BoardGroupView[] = [];
  const sections: Array<{ key: BoardGroup | "closed"; label: string; desc: string; list: Prepared[] }> = [
    ...GROUPS.map((G) => ({ ...G, list: shown.filter((p) => p.group === G.key && p.status === "open") })),
    { key: "closed", label: "닫힌 공고", desc: "Recruiter에서 닫힌 프로젝트. 기록은 그대로 남습니다.", list: shown.filter((p) => p.status === "closed") },
  ];
  for (const G of sections) {
    if (!G.list.length) continue;
    const blocks: BoardBlock[] = [];
    const g = { v: 0, c: 0, vc: 0, a: 0, s: 0, m: 0, q: 0, qm: 0, gaps: new Set<string>(), filled: new Set<string>() };
    const gWin: Record<string, string> = {};
    for (const p of G.list) {
      const blockKey = p.slug ?? `project:${p.id}`;
      let b = blocks.find((x) => x.key === blockKey);
      if (!b) {
        b = { key: blockKey, rows: [], arrivals: "", signups: { v: "", r: "" }, deleg: { v: "", r: "" }, shared: false, hasPage: Boolean(p.slug) };
        blocks.push(b);
      }
      const win = winFor(ctx, p, period);
      const li = liSum(p, win);
      const partial = period === "all" && p.liFrom && win[0] < p.liFrom;
      g.v += li.v; g.c += li.c; g.vc += li.vc; tot.v += li.v; tot.c += li.c; tot.vc += li.vc;
      li.gaps.forEach((d) => { g.gaps.add(d); tot.gaps.add(d); });
      li.filled.forEach((d) => { g.filled.add(d); tot.filled.add(d); });
      const gapTitle = [gapWords(li), partial && p.liFrom ? `${md(p.liFrom)} 전 일별 값은 리포트에서 못 읽음 · 실제보다 작음` : ""].filter(Boolean).join(" · ");
      b.rows.push({
        id: p.id,
        project: p.project,
        sub: p.group === "bundle" ? "여러 회사 · Harper 추천" : p.group === "real" ? p.company ?? "" : `${p.company ?? ""} · 링크드인엔 ‘${p.shownAs ?? ""}’`,
        ab: p.ab,
        selected: state.sel === p.id,
        firstPost: p.firstPost,
        due: due(ctx, p),
        spark: spark(ctx, p, unit, period),
        views: n(li.v),
        gapTitle,
        clicks: n(li.c),
        clickRate: pct(li.c, li.vc),
        asOf: p.behindSince ? `${p.behindSince} 기준` : "",
      });
    }
    for (const b of blocks) {
      if (!b.hasPage) { b.arrivals = "–"; b.signups = { v: "–", r: "" }; b.deleg = { v: "–", r: "" }; continue; }
      const from = period === "all" ? b.rows.map((r) => r.firstPost).sort()[0] : fixedWin![0];
      gWin[b.key] = from;
      if (totWin[b.key] === undefined) totWin[b.key] = from;
      const h = hSum(ctx, b.key, dayRange(from, today));
      g.a += h.a; g.s += h.s; g.m += h.m; g.q += h.q; g.qm += h.qm;
      if (!pagesSeen.has(b.key)) {
        pagesSeen.add(b.key);
        tot.a += h.a; tot.s += h.s; tot.m += h.m; tot.q += h.q; tot.qm += h.qm;
      }
      b.arrivals = n(h.a);
      b.signups = pair(h.s, h.a);
      b.deleg = delegView(h);
      b.shared = b.rows.length > 1;
    }
    const go = overlap(ctx, gWin);
    g.a -= go.a; g.s -= go.s; g.m -= go.m; g.q -= go.q; g.qm -= go.qm;
    groups.push({
      key: G.key, label: G.label, desc: G.desc, open: Boolean(state.expanded[G.key]),
      nPostings: G.list.length, nPages: blocks.filter((b) => b.hasPage).length, blocks,
      views: n(g.v) + (g.gaps.size || g.filled.size ? "*" : ""),
      gapTitle: gapWords({ gaps: [...g.gaps].sort(), filled: [...g.filled].sort() }),
      clicks: n(g.c), clickRate: pct(g.c, g.vc),
      arrivals: n(g.a), signups: pair(g.s, g.a), deleg: delegView(g),
    });
  }
  const to = overlap(ctx, totWin);
  tot.a -= to.a; tot.s -= to.s; tot.m -= to.m; tot.q -= to.q; tot.qm -= to.qm;
  const totDeleg = delegView(tot);
  const openShown = shown.filter((p) => p.status === "open");
  const byDate: Record<string, number> = {};
  for (const p of openShown) if (p.expires) byDate[p.expires] = (byDate[p.expires] ?? 0) + 1;
  const deadlines = Object.keys(byDate).sort().map((d) => {
    const dd = between(ctx.calendarToday, d);
    const left = dd < 0 ? "지남" : `D-${dd}`;
    return { day: d, label: md(d), n: byDate[d], title: `${md(d)} (${left}) 마감 ${byDate[d]}개`, soon: dd <= 7 };
  });
  const sumGaps = { gaps: [...tot.gaps].sort(), filled: [...tot.filled].sort() };
  const sum = {
    postings: shown.length,
    open: openShown.length,
    closed: shown.length - openShown.length,
    nPages: pagesSeen.size,
    views: n(tot.v) + (sumGaps.gaps.length || sumGaps.filled.length ? "*" : ""),
    gapTitle: gapWords(sumGaps),
    clicks: n(tot.c),
    clickRate: pct(tot.c, tot.vc),
    arrivals: n(tot.a),
    signups: n(tot.s),
    signupRate: pct(tot.s, tot.a),
    deleg: n(tot.m),
    delegRate: totDeleg.r || "–",
  };
  // The TL;DR is written by a press, from that update's numbers; an automatic update later leaves it behind them.
  const adviceFrom = doc.advice?.asOf ?? doc.advice?.generatedAt ?? null;
  const advice = doc.advice
    ? {
      generatedAt: kstStamp(doc.advice.generatedAt),
      stale: Boolean(doc.updatedAt && adviceFrom && Date.parse(adviceFrom) < Date.parse(doc.updatedAt)),
      items: doc.advice.items.map((it) => ({
        lead: it.lead,
        body: it.body,
        refs: it.refs.map(([id, note]) => ({ id, note, name: all.find((q) => q.id === id)?.project ?? id })),
      })),
    }
    : null;
  const sel = state.sel ? all.find((p) => p.id === state.sel) : undefined;
  return {
    today,
    periodLabel,
    lastUpdate: doc.updatedAt ? kstStamp(doc.updatedAt) : null,
    freshness: freshness(ctx, doc),
    slots: doc.slots,
    groupCounts,
    sum,
    deadlines,
    groups,
    gapDays: ctx.gapDays,
    defs: boardDefinitions(ctx.gapDays),
    advice,
    trendLabel: `${unit === "day" ? "일별" : "주별"} 조회 흐름 (${period === "all" ? "처음부터" : `최근 ${period}일`})`,
    detail: sel ? detail(ctx, sel, state) : null,
  };
}

export type FreshnessView = {
  /** "어제" or "2일 전" when the last update was on an earlier day (KST), as over a weekend without updates; else "". */
  age: string;
  /** Open projects the last update did not read: their numbers are as of an earlier read. */
  behind: { text: string; title: string } | null;
  /** The Jobs list (new postings, closed projects, slots, deadlines) was last read before the last update. */
  list: string | null;
};

/**
 * What the numbers are as of, said only where it differs from '마지막 업데이트'. Nothing here changes a number: a board
 * nobody updated keeps the numbers of its last read and says so, and the next read fills every day it missed (the report
 * keeps 30 days and the Harper count is redone in full).
 */
function freshness(ctx: BoardContext, doc: Pick<BoardDocument, "updatedAt"> & Partial<Pick<BoardDocument, "listAt" | "missed">>): FreshnessView {
  const days = doc.updatedAt ? between(kstDay(doc.updatedAt), ctx.calendarToday) : 0;
  const behind = ctx.projects.filter((p) => p.behindSince).sort((a, b) => (a.readAt ?? "").localeCompare(b.readAt ?? ""));
  // A miss explains a project only if it came after that project's last read (a later read without misses leaves it stale).
  const missedAt = doc.missed ? Date.parse(doc.missed.at) : NaN;
  const reasons = new Map((doc.missed?.list ?? [])
    .filter((miss) => {
      const readAt = ctx.projects.find((p) => p.id === miss.id)?.readAt;
      return !readAt || missedAt > Date.parse(readAt);
    })
    .map((miss) => [miss.id, miss.reason]));
  // Reads before 12/5 did not record the list read; each list read also left the job's cumulative views (obs).
  const listAt = doc.listAt ?? ctx.projects.reduce<string | null>((latest, p) => {
    const last = p.obs.length ? p.obs[p.obs.length - 1][0] : null;
    return last && (!latest || last > latest) ? last : latest;
  }, null);
  return {
    age: days === 1 ? "어제" : days > 1 ? `${days}일 전` : "",
    behind: behind.length
      ? {
        text: `공고 ${behind.length}개는 ${behind[0].behindSince} 기준 숫자예요 (그 뒤 업데이트에서 못 읽음)`,
        title: behind.map((p) => `${p.project}: ${p.behindSince} 기준${reasons.get(p.id) ? ` · ${reasons.get(p.id)}` : ""}`).join("\n"),
      }
      : null,
    list: listAt && doc.updatedAt && listAt < doc.updatedAt
      ? `새 게시·닫힌 공고·칸 수·마감일은 ${kstStamp(listAt)}에 읽은 공고 목록 기준이에요. 그 뒤에 닫힌 공고는 아직 열림으로 보일 수 있어요`
      : null,
  };
}

/** The group a project belongs to, for opening its group with the detail. */
export function groupKeyOf(ctx: BoardContext, id: string): BoardGroup | "closed" | null {
  const p = ctx.projects.find((x) => x.id === id);
  if (!p) return null;
  return p.status === "closed" ? "closed" : p.group;
}

