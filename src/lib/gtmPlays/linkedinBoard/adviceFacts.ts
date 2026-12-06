/**
 * 링크드인 공고 현황 · TL;DR: the facts a TL;DR is written from, as text for the model (advice.server.ts), and the check
 * of what it wrote. Every total is the screen's own ('처음부터' view: buildBoard, detailOf); the daily averages and the
 * effect of posting again are worked out here from the same stored days, over finished days only. So a number the
 * TL;DR cites is one the board shows or one these facts state. Pure, so it is tested (adviceFacts.test.ts).
 */
import {
  addDays, between, buildBoard, dayRange, detailOf, EVENT_WORD, INITIAL_BOARD_STATE, liAt, md, prepareBoard, provisionalDay,
  PROVISIONAL_DAYS,
  type BoardContext, type Prepared,
} from "./model";
import type { BoardAdvice, BoardAdviceItem, BoardDocument } from "./types";

/** The basis line saved with a TL;DR (the screen shows when it was written and from which update). */
export const ADVICE_BASIS = "처음부터(화면의 '처음부터'와 같은 숫자) · 하루 평균과 다시 올린 효과는 집계가 끝난 날만";

/** Days before and after a posting compared to see what posting again did. */
const EFFECT_DAYS = 3;
/** Buckets of the daily views before posting again (the earlier TL;DRs' cut points). */
const EFFECT_BUCKETS: Array<[label: string, from: number, to: number]> = [
  ["30 미만", 0, 30],
  ["30~49", 30, 50],
  ["50 이상", 50, Number.POSITIVE_INFINITY],
];

const avg = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const round = (x: number) => Math.round(x).toLocaleString("ko-KR");
function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** A finished report day: before the day still being counted when the project was last read. */
function finished(p: Prepared, d: string) {
  return p.partialDay === null ? Object.prototype.hasOwnProperty.call(p.li, d) : d < p.partialDay;
}
/** Views of a finished day, read or filled from cumulative views; null when unknown (not read, skipped and unfilled). */
function viewsOn(p: Prepared, d: string): number | null {
  if (!finished(p, d)) return null;
  const at = liAt(p, d);
  return at && at.kind !== "gap" ? at.v : null;
}
/** The average daily views over these days, only when every one of them is known. */
function averageOver(p: Prepared, days: string[]): number | null {
  const values = days.map((d) => viewsOn(p, d));
  return values.every((v): v is number => v !== null) ? avg(values) : null;
}
/** The last finished report day of a project. */
function lastFinished(p: Prepared): string | null {
  if (p.partialDay) return addDays(p.partialDay, -1);
  const days = Object.keys(p.li).sort();
  return days.length ? days[days.length - 1] : null;
}

/** `settled`: none of the 6 days is one LinkedIn may still lower (provisionalDay), so the comparison will not change. */
export type RepostEffect = { id: string; day: string; kind: "repost" | "edit"; before: number; after: number; settled: boolean };

/**
 * What posting again did, for every posting that replaced an open one (a move to another job, which changes the Harper
 * page, and a posting after days with nothing open are not counted): the average daily views of the 3 days before
 * against the 3 days from the new posting, when all 6 are finished and known. On the posting day the report also counts
 * the earlier job's views of that day.
 */
export function repostEffects(ctx: BoardContext): { done: RepostEffect[]; waiting: Array<{ id: string; day: string; ready: string }> } {
  const done: RepostEffect[] = [];
  const waiting: Array<{ id: string; day: string; ready: string }> = [];
  for (const p of ctx.projects) {
    p.periods.forEach(([day], i) => {
      if (i === 0) return;
      const kinds = p.ev.filter((e) => e.d === day).map((e) => e.kind);
      if (kinds.includes("role")) return;
      const kind = kinds.includes("edit") ? "edit" : "repost";
      // The posting it replaced was open on each of the 3 days before.
      const [prevStart, prevEnd] = p.periods[i - 1];
      if (prevStart > addDays(day, -EFFECT_DAYS) || (prevEnd !== null && prevEnd < addDays(day, -1))) return;
      const after = dayRange(day, addDays(day, EFFECT_DAYS - 1));
      if (!after.every((d) => finished(p, d))) {
        if (p.status === "open" && day === p.posted) waiting.push({ id: p.id, day, ready: addDays(day, EFFECT_DAYS) });
        return;
      }
      const before = dayRange(addDays(day, -EFFECT_DAYS), addDays(day, -1));
      const b = averageOver(p, before);
      const a = averageOver(p, after);
      const settled = ![...before, ...after].some((d) => provisionalDay(p, d));
      if (b !== null && a !== null) done.push({ id: p.id, day, kind, before: b, after: a, settled });
    });
  }
  return { done, waiting };
}

function effectSummary(effects: RepostEffect[]) {
  return EFFECT_BUCKETS.map(([label, from, to]) => {
    const list = effects.filter((e) => e.before >= from && e.before < to);
    if (!list.length) return `- 다시 올리기 전 하루 ${label}: 기록 없음`;
    const up = list.filter((e) => e.after > e.before).length;
    const ratios = list.filter((e) => e.before > 0).map((e) => e.after / e.before);
    const ratio = ratios.length ? ` · 배수 중간값 ${median(ratios).toFixed(1)}배` : "";
    return `- 다시 올리기 전 하루 ${label}: ${list.length}번 중 늘어남 ${up}번, 줄거나 같음 ${list.length - up}번${ratio}`;
  });
}

/** The posting's text now (the last read of it). */
function currentBody(p: Prepared) {
  const keys = Object.keys(p.content).filter((d) => d >= p.posted && p.content[d]?.body).sort();
  return keys.length ? p.content[keys[keys.length - 1]].body ?? null : null;
}
const bodyKey = (body: string) => body.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
/** Headings of the posting's text whose next paragraph says what the job is ("Job Title", then its value). */
const BODY_FIELDS = /^(job title|level|seniority|experience|salary|compensation|location|language)s?:?$/i;
const BODY_INLINE = /^(job title|level|salary|compensation|location|language)\s*[:：]\s*(.+)$/i;
/** "Job Title: …; Location: …" from the text's heading paragraphs, or its first words when it has none. */
export function bodyFields(body: string) {
  const blocks = body.split(/\n\s*\n+/).map(oneLine).filter(Boolean);
  const fields: string[] = [];
  blocks.forEach((block, i) => {
    const inline = block.match(BODY_INLINE);
    if (inline) fields.push(`${inline[1]}: ${clip(inline[2], 160)}`);
    else if (BODY_FIELDS.test(block) && blocks[i + 1]) fields.push(`${block.replace(/:$/, "")}: ${clip(blocks[i + 1], 160)}`);
  });
  return fields.length ? fields.join("; ") : `앞부분 "${clip(oneLine(body), 200)}"`;
}

type RowFacts = {
  views: string; clicks: string; clickRate: string; gapTitle: string;
  arrivals: string; signups: { v: string; r: string }; deleg: { v: string; r: string }; pageShared: number;
};

/** The facts, as text for the model. `now` is the calendar now (deadlines and ages count from it, as on the screen). */
export function adviceFacts(doc: BoardDocument, now = new Date()): { text: string; projectIds: string[]; asOf: string | null } {
  const ctx = prepareBoard(doc, now);
  const view = buildBoard(ctx, { ...INITIAL_BOARD_STATE, period: "all" }, doc);
  const rows = new Map<string, RowFacts>();
  for (const group of view.groups) {
    for (const block of group.blocks) {
      for (const row of block.rows) {
        rows.set(row.id, {
          views: row.views, clicks: row.clicks, clickRate: row.clickRate, gapTitle: row.gapTitle,
          arrivals: block.arrivals, signups: block.signups, deleg: block.deleg, pageShared: block.rows.length,
        });
      }
    }
  }
  const effects = repostEffects(ctx);
  const open = ctx.projects.filter((p) => p.status === "open");
  const closed = ctx.projects.filter((p) => p.status === "closed");
  const bodies = new Map<string, string[]>();
  for (const p of open) {
    const body = currentBody(p);
    if (body) bodies.set(bodyKey(body), [...(bodies.get(bodyKey(body)) ?? []), p.id]);
  }
  const name = (id: string) => ctx.projects.find((p) => p.id === id)?.project ?? id;
  const { sum } = view;

  const lines: string[] = [];
  lines.push("# 기준");
  lines.push(`- 마지막 업데이트: ${view.lastUpdate ?? "–"} (한국시간). 링크드인 숫자와 Harper 숫자 모두 이 시각까지다. 오늘(달력)은 ${md(ctx.calendarToday)}.`);
  if (view.freshness.behind) lines.push(`- ${view.freshness.behind.text}: ${view.freshness.behind.title.replace(/\n/g, "; ")}`);
  if (view.freshness.list) lines.push(`- ${view.freshness.list}`);
  lines.push("- 링크드인 리포트의 날짜는 UTC 날짜, Harper 숫자의 날짜는 한국 날짜다. 날짜는 M/D로 쓴다.");
  lines.push("- '처음부터'는 공고마다 첫 게시일부터 지금까지다(아직 집계 중인 마지막 날 포함). 화면의 '처음부터' 보기와 같은 숫자다.");
  lines.push("- '하루 평균'과 '다시 올린 효과'는 집계가 끝난 날만으로 냈다.");
  lines.push(`- 링크드인은 집계가 끝난 마지막 ${PROVISIONAL_DAYS}일 정도의 숫자를 며칠 동안 줄여 고친다(12/4~12/6에 잰 값: 하루 전 −12%, 이틀 전 −18%, 사흘 전 −4%, 그보다 오래된 날은 그대로). 그런 날은 '확정 전'으로 적었다. 확정 전 숫자는 실제보다 조금 클 수 있다.`);
  lines.push("- 조회 = 공고가 보인 횟수(사람 수 아님). 지원 클릭한 횟수 = 지원 버튼을 누른 횟수. 지원 클릭률 = 지원 클릭한 횟수 ÷ 조회(리포트가 빠져 조회만 채운 날은 뺌).");
  lines.push("- 도착 = 링크드인에서 와서 Harper 페이지를 처음 연 브라우저 수. 가입 = 도착한 브라우저와 이어진 새 계정(비율은 도착 대비). 맡김 = 가입자 중 Harper에 지원을 맡긴 사람(숫자는 지금까지 맡긴 사람 전부, 비율은 가입 3일이 지난 사람 중).");
  lines.push("- 도착은 Harper 페이지 단위다. 공고 여러 개가 한 페이지를 쓰면 공고별로 나눌 수 없어 합친 숫자다. 링크드인 지원 클릭한 횟수(누른 횟수)와 Harper 도착(브라우저 수)은 단위가 달라 나누지 않는다.");
  if (ctx.gapDays.length) lines.push(`- 링크드인 리포트가 하루를 통째로 빠뜨린 날: ${ctx.gapDays.map(md).join(", ")}. 그날 조회는 누적 조회 차이로 채울 수 있으면 채웠고, 그날 지원 클릭한 횟수는 모른다. 숫자 옆 *는 그런 날이 들어 있다는 뜻.`);
  if (doc.slots) lines.push(`- 링크드인 칸(job slot): ${doc.slots.used}/${doc.slots.total} 사용.`);

  lines.push("", "# 전체 (처음부터)");
  lines.push(`- 공고 ${sum.postings}개(열림 ${sum.open}, 닫힘 ${sum.closed}), Harper 페이지 ${sum.nPages}개.`);
  lines.push(`- 조회 ${sum.views} · 지원 클릭한 횟수 ${sum.clicks} · 지원 클릭률 ${sum.clickRate} | 도착 ${sum.arrivals} · 가입 ${sum.signups} (도착 중 ${sum.signupRate}) · 맡김 ${sum.deleg} (가입 3일 지난 사람 중 ${sum.delegRate})`);
  for (const g of view.groups) {
    lines.push(`- ${g.label} (공고 ${g.nPostings}개): 조회 ${g.views} · 지원 클릭한 횟수 ${g.clicks} · 지원 클릭률 ${g.clickRate} | 도착 ${g.arrivals} · 가입 ${g.signups.v}${g.signups.r ? ` (${g.signups.r})` : ""} · 맡김 ${g.deleg.v}${g.deleg.r ? ` (${g.deleg.r})` : ""}`);
  }

  lines.push("", `# 다시 올린 효과 (모든 공고, 다시 올리기 전 ${EFFECT_DAYS}일 하루 평균 → 다시 올린 날부터 ${EFFECT_DAYS}일 하루 평균, 숫자가 확정된 경우만)`);
  lines.push(...effectSummary(effects.done.filter((e) => e.settled)));
  if (effects.waiting.length) {
    lines.push(`- 다시 올린 지 ${EFFECT_DAYS}일이 안 차서 아직 볼 수 없음: ${effects.waiting.map((w) => `${name(w.id)} (${md(w.day)}에 올림, ${md(w.ready)}부터 볼 수 있음)`).join(", ")}`);
  }

  lines.push("", "# 열린 공고");
  for (const p of open) lines.push("", ...projectFacts(ctx, p, rows.get(p.id), effects.done, bodies));

  if (closed.length) {
    lines.push("", "# 닫힌 공고 (참고용: 지금 손볼 대상이 아님)");
    for (const p of closed) {
      const r = rows.get(p.id);
      const d = detailOf(ctx, p.id);
      lines.push(`- ${p.project} [id ${p.id}] · 닫힘 ${d?.due.due ?? "–"} · 게시 ${p.posts.length}번 · 처음부터 조회 ${r?.views ?? "–"} · 지원 클릭한 횟수 ${r?.clicks ?? "–"} · 지원 클릭률 ${r?.clickRate ?? "–"} | 도착 ${r?.arrivals ?? "–"} · 가입 ${r?.signups.v ?? "–"}${r?.signups.r ? ` (${r.signups.r})` : ""} · 맡김 ${r?.deleg.v ?? "–"}${r?.deleg.r ? ` (${r.deleg.r})` : ""}${r && r.pageShared > 1 ? ` (닫힌 공고 ${r.pageShared}개가 같이 쓴 페이지: Harper 숫자는 합친 것)` : ""}`);
    }
  }
  return { text: lines.join("\n"), projectIds: ctx.projects.map((p) => p.id), asOf: doc.updatedAt };
}

function projectFacts(ctx: BoardContext, p: Prepared, r: RowFacts | undefined, effects: RepostEffect[], bodies: Map<string, string[]>) {
  const d = detailOf(ctx, p.id);
  const out: string[] = [`## ${p.project} [id ${p.id}]`];
  if (!d) return out;
  out.push(`- ${d.kind} · 회사 ${d.company} · 링크드인에 보이는 회사 이름: ${d.shownAs}`);
  out.push(`- 지금 직함: ${p.title}`);
  out.push(`- 지금 게시: ${md(p.posted)}부터 (${between(p.posted, ctx.calendarToday) + 1}일째) · 마감 ${d.due.due || "–"} (${d.due.dDay})`);
  if (d.asOf) out.push(`- ${d.asOf}`);
  out.push(`- Harper 페이지: ${p.slug ?? "없음"}${r && r.pageShared > 1 ? ` (열린 공고 ${r.pageShared}개가 같이 씀: Harper 숫자는 합친 것)` : ""}`);
  if (r) {
    out.push(`- 처음부터 (첫 게시 ${md(p.firstPost)}): 조회 ${r.views}${r.gapTitle ? "*" : ""} · 지원 클릭한 횟수 ${r.clicks} · 지원 클릭률 ${r.clickRate} | 도착 ${r.arrivals} · 가입 ${r.signups.v}${r.signups.r ? ` (${r.signups.r})` : ""} · 맡김 ${r.deleg.v}${r.deleg.r ? ` (${r.deleg.r})` : ""}${r.gapTitle ? ` · *${r.gapTitle}` : ""}`);
  }
  if (d.hPending) out.push(`- ${d.hPending} (지금 게시 기간)`);

  const last = lastFinished(p);
  const daily: string[] = [];
  let settledLine = "";
  const first = dayRange(p.posted, addDays(p.posted, EFFECT_DAYS - 1));
  const firstAvg = averageOver(p, first);
  if (firstAvg !== null) daily.push(`지금 게시 첫 ${EFFECT_DAYS}일 하루 ${round(firstAvg)}`);
  else if (!first.every((day) => finished(p, day))) daily.push(`지금 게시가 아직 ${EFFECT_DAYS}일이 안 참`);
  if (last) {
    const recent = dayRange(addDays(last, -(EFFECT_DAYS - 1)), last);
    const recentAvg = recent[0] >= p.posted ? averageOver(p, recent) : null;
    const provisional = recent.some((day) => provisionalDay(p, day));
    if (recentAvg !== null) daily.push(`최근 ${EFFECT_DAYS}일(${md(recent[0])}–${md(last)}${provisional ? ", 확정 전" : ""}) 하루 ${round(recentAvg)}`);
    if (provisional) {
      // The last 3 days LinkedIn will not change any more.
      const settledEnd = addDays(recent[0], -1);
      const settled = dayRange(addDays(settledEnd, -(EFFECT_DAYS - 1)), settledEnd);
      const settledAvg = settled[0] >= p.posted ? averageOver(p, settled) : null;
      if (settledAvg !== null) settledLine = `그 전 확정된 ${EFFECT_DAYS}일(${md(settled[0])}–${md(settledEnd)}) 하루 ${round(settledAvg)}`;
    }
    const week = dayRange(addDays(last, -6), last).map((day) => {
      const v = viewsOn(p, day);
      const at = liAt(p, day);
      const mark = at?.kind === "filled" ? "(채움)" : provisionalDay(p, day) ? "(확정 전)" : "";
      return `${md(day)} ${v === null ? (at?.kind === "gap" ? "빠짐" : "–") : `${v.toLocaleString("ko-KR")}${mark}`}`;
    });
    out.push(`- 하루 조회 (집계가 끝난 날): ${daily.join(" → ") || "–"}${settledLine ? ` · ${settledLine}` : ""}`);
    out.push(`- 최근 7일 일별 조회: ${week.join(", ")}`);
  }

  out.push("- 게시 기록 (최근 순):");
  for (const h of d.history) {
    const effect = effects.find((e) => e.id === p.id && e.day === h.d && h.kind !== "first" && !h.label.includes("게시 중 편집"));
    const parts = [
      `  - ${h.label} ${h.period}`,
      h.stats ? `: ${h.stats}` : "",
      h.hstats ? ` / ${h.hstats}` : "",
      effect ? ` / 다시 올리기 전 하루 ${round(effect.before)} → 뒤 ${EFFECT_DAYS}일 하루 ${round(effect.after)}${effect.settled ? "" : " (확정 전)"}` : "",
      h.note ? ` (${h.note})` : "",
      h.coNote ? ` (${h.coNote})` : "",
    ];
    out.push(parts.join(""));
  }

  const body = currentBody(p);
  if (body) {
    const same = (bodies.get(bodyKey(body)) ?? []).filter((id) => id !== p.id);
    out.push(`- 지금 본문(${body.length.toLocaleString("ko-KR")}자) 속 항목: ${bodyFields(body)}`);
    if (same.length) out.push(`- 본문이 글자까지 같은 열린 공고: ${same.map((id) => `${ctx.projects.find((q) => q.id === id)?.project ?? id} [id ${id}]`).join(", ")}`);
  } else {
    out.push("- 지금 본문: 기록 없음");
  }
  const kinds = p.ev.filter((e) => e.d >= p.posted).map((e) => `${md(e.d)} ${EVENT_WORD[e.kind]}`);
  if (kinds.length) out.push(`- 지금 게시에서 생긴 일: ${kinds.join(", ")}`);
  return out;
}

/** What the model wrote, as the model's JSON gives it. */
export type ModelAdvice = { items?: Array<{ lead?: unknown; body?: unknown; refs?: Array<{ id?: unknown; note?: unknown }> }> };

/**
 * The TL;DR to save: items with a heading, refs only to projects on the board (an unknown id is dropped, not guessed),
 * one item per heading. Throws when nothing is left, so a failed write keeps the TL;DR there was.
 */
export function adviceFromModel(raw: ModelAdvice, projectIds: string[], generatedAt: string, asOf: string | null): BoardAdvice {
  const known = new Set(projectIds);
  const items: BoardAdviceItem[] = [];
  for (const item of raw.items ?? []) {
    const lead = typeof item.lead === "string" ? oneLine(item.lead) : "";
    const body = typeof item.body === "string" ? item.body.trim() : "";
    if (!lead || items.some((x) => x.lead === lead)) continue;
    const refs: Array<[string, string]> = [];
    for (const ref of item.refs ?? []) {
      const id = typeof ref.id === "string" ? ref.id.trim().replace(/^id\s*/i, "") : "";
      const note = typeof ref.note === "string" ? oneLine(ref.note) : "";
      if (known.has(id) && !refs.some(([x, y]) => x === id && y === note)) refs.push([id, note]);
    }
    items.push({ lead, body, refs });
  }
  if (!items.length) throw new Error("TL;DR에 쓸 항목이 없어요.");
  return { generatedAt, ...(asOf ? { asOf } : {}), basis: ADVICE_BASIS, items };
}
