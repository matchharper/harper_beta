import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { cx, opsTheme } from "@/components/ops/theme";
import {
  buildBoard, groupKeyOf, INITIAL_BOARD_STATE, md, prepareBoard,
  type BoardBlock, type BoardGroupView, type BoardPeriod, type BoardRow, type BoardState, type BoardUnit,
  type DetailView, type DueView, type HistoryView, type SparkView,
} from "@/lib/gtmPlays/linkedinBoard/model";
import type { BoardDocument, BoardEventKind } from "@/lib/gtmPlays/linkedinBoard/types";
import { gtmCall, useGtmAction } from "./api";
import { LinkedinBoardUpdate } from "./LinkedinBoardUpdate";
import { ErrorNotice } from "./ui";

/** Chart colors: the same marks in the legend, the row trend and the detail charts. */
const INK = "var(--color-neutral-primary)";
const MARK: Record<BoardEventKind, { stroke: string; dash?: string; width: number }> = {
  repost: { stroke: "var(--color-neutral-400)", dash: "2 2", width: 1 },
  edit: { stroke: "var(--color-info)", dash: "2 2", width: 1.25 },
  role: { stroke: INK, width: 1.25 },
};
const tabular = "tabular-nums";
const card = "rounded-lg bg-bg-default p-4 shadow-sm";
const muted = "text-neutral-muted";

declare global {
  interface Window {
    /**
     * For the scheduled sync (docs/scheduled/linkedin-jobs-board-sync-ko.md): it reads the Recruiter screens in another
     * tab, then calls these on this page, which sends them with the signed-in Ops session.
     */
    harperLinkedinJobBoard?: {
      view: () => Promise<BoardDocument>;
      sync: (payload: Record<string, unknown>) => Promise<unknown>;
      advice: (payload: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

function Chevron({ open }: { open: boolean }) {
  return <ChevronDown aria-hidden className={cx("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} />;
}

function Toggle<T extends string | number>({ label, options, value, onChange }: {
  label: string; options: Array<[T, string]>; value: T; onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {options.map(([key, text]) => (
        <button
          key={String(key)}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cx("h-8 rounded-md px-3 text-[13px]", value === key ? "bg-surface-inverse text-neutral-00" : "bg-bg-weak text-neutral-primary hover:bg-neutral-1000-a10")}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Invisible slots over a chart, one per point: hovering one shows its line and its numbers. */
function HoverCells({ tips }: { tips: string[] }) {
  return (
    <div className="absolute inset-0 flex">
      {tips.map((tip, i) => (
        <div key={i} className="group/hc relative h-full min-w-0 flex-1">
          <span className="pointer-events-none absolute inset-y-0 left-1/2 hidden border-l border-neutral-1000-a10 group-hover/hc:block" />
          <span className={cx("pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 z-20 hidden -translate-x-1/2 whitespace-nowrap rounded bg-surface-inverse px-2 py-0.5 text-[11px] text-neutral-00 group-hover/hc:block", tabular)}>
            {tip}
          </span>
        </div>
      ))}
    </div>
  );
}

function Marks({ marks }: { marks: Record<BoardEventKind, string> }) {
  return (
    <>
      {(Object.keys(MARK) as BoardEventKind[]).map((kind) => (
        <path key={kind} d={marks[kind]} stroke={MARK[kind].stroke} strokeWidth={MARK[kind].width} strokeDasharray={MARK[kind].dash} fill="none" vectorEffect="non-scaling-stroke" />
      ))}
    </>
  );
}

function Spark({ spark }: { spark: SparkView }) {
  return (
    <div className="relative h-[26px] w-[132px]">
      <svg width="132" height="26" viewBox="0 0 100 26" preserveAspectRatio="none" role="img" aria-label={spark.label} className="block overflow-visible">
        <Marks marks={spark.marks} />
        <path d={spark.line} stroke={INK} strokeWidth="1.5" fill="none" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <HoverCells tips={spark.tips} />
    </div>
  );
}

function LegendMark({ kind }: { kind: BoardEventKind }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="mr-1 inline-block align-[-1px]">
      <path d="M5 0V10" stroke={MARK[kind].stroke} strokeWidth={MARK[kind].width} strokeDasharray={MARK[kind].dash} />
    </svg>
  );
}

function Due({ due }: { due: DueView }) {
  return (
    <span
      title={due.closed ? `${due.due} 닫힘` : due.due ? `${due.due} 마감` : undefined}
      className={cx(due.tone === "danger" ? "font-semibold text-critical" : due.tone === "warn" ? "font-semibold text-info" : due.closed ? muted : "")}
    >
      {due.dDay}
    </span>
  );
}

function Stat({ value, rate }: { value: string; rate?: string }) {
  return (
    <>
      <div>{value}</div>
      {rate !== undefined ? <div className={cx("text-[11px]", muted)}>{rate}</div> : null}
    </>
  );
}

/** Column widths shared by the header, the total, group and project rows. */
const COL = {
  name: "min-w-[300px] flex-[1_1_300px]",
  due: "w-[84px]",
  trend: "w-[150px]",
  views: "w-[84px] text-right",
  clicks: "w-[110px] text-right",
  gap: "w-[28px]",
  arrivals: "w-[96px] text-right",
  signups: "w-[110px] text-right",
  deleg: "w-[120px] text-right",
};

function SummaryCells({ views, gapTitle, clicks, clickRate, arrivals, signups, deleg }: {
  views: string; gapTitle: string; clicks: string; clickRate: string; arrivals: string;
  signups: { v: string; r: string }; deleg: { v: string; r: string };
}) {
  return (
    <>
      <div className={COL.due} />
      <div className={COL.trend} />
      <div className={cx(COL.views, "font-semibold", tabular)} title={gapTitle || undefined}>{views}</div>
      <div className={cx(COL.clicks, tabular)}><div className="font-semibold">{clicks}</div><div className={cx("text-[11px]", muted)}>{clickRate}</div></div>
      <div className={COL.gap} />
      <div className={cx(COL.arrivals, "font-semibold", tabular)}>{arrivals}</div>
      <div className={cx(COL.signups, tabular)}><div className="font-semibold">{signups.v}</div><div className={cx("text-[11px]", muted)}>{signups.r}</div></div>
      <div className={cx(COL.deleg, tabular)}><div className="font-semibold">{deleg.v}</div><div className={cx("text-[11px]", muted)}>{deleg.r}</div></div>
    </>
  );
}

function ProjectRow({ row, onPick }: { row: BoardRow; onPick: () => void }) {
  return (
    <div className={cx("flex min-h-[54px] items-center py-2 pl-4 hover:bg-bg-weak", row.selected && "bg-bg-weak")}>
      <div className={cx(COL.name, "pr-3")}>
        <button type="button" onClick={onPick} aria-label={`${row.project} 상세 보기`} aria-expanded={row.selected} className="group/name block w-full text-left">
          <span className="text-[13px] font-semibold group-hover/name:underline group-hover/name:underline-offset-[3px]">{row.project}</span>
          <span className={cx("mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px]", muted)}>
            <span className="truncate">{row.sub}</span>
            {row.ab ? <span className="flex-none rounded bg-action-faded px-1.5 text-[11px] text-action">한 화면 A/B · 12/10 종료</span> : null}
          </span>
        </button>
      </div>
      <div className={cx(COL.due, "text-[13px]", tabular)}><Due due={row.due} /></div>
      <div className={cx(COL.trend, "flex items-center")}><Spark spark={row.spark} /></div>
      <div className={cx(COL.views, tabular)}>
        <div>{row.views}{row.gapTitle ? <span title={row.gapTitle} className={muted}>*</span> : null}</div>
        {row.asOf ? <div title="마지막 업데이트에서 이 공고는 읽지 못해 그 전에 읽은 숫자예요" className="text-[11px] text-info">{row.asOf}</div> : null}
      </div>
      <div className={cx(COL.clicks, tabular)}><Stat value={row.clicks} rate={row.clickRate} /></div>
    </div>
  );
}

function Block({ block, onPick }: { block: BoardBlock; onPick: (id: string) => void }) {
  return (
    <div className="flex items-stretch border-b border-neutral-1000-a05">
      <div className="min-w-0 flex-auto">
        {block.rows.map((row) => <ProjectRow key={row.id} row={row} onPick={() => onPick(row.id)} />)}
      </div>
      <div className={cx(COL.gap, "flex-none")} />
      <div className={cx("flex w-[342px] flex-none items-center pr-4", block.shared && "bg-info-faded")}>
        <div className={cx(COL.arrivals, tabular)}>
          <div>{block.arrivals}</div>
          {block.shared ? <div title={`이 Harper 페이지를 공고 ${block.rows.length}개가 같이 씀 · 숫자는 합산`} className="text-[11px] text-info">공고 {block.rows.length}개 합산</div> : null}
        </div>
        <div className={cx(COL.signups, tabular)}><Stat value={block.signups.v} rate={block.signups.r} /></div>
        <div className={cx(COL.deleg, tabular)}><Stat value={block.deleg.v} rate={block.deleg.r} /></div>
      </div>
    </div>
  );
}

function GroupRows({ group, onToggle, onPick }: { group: BoardGroupView; onToggle: () => void; onPick: (id: string) => void }) {
  return (
    <>
      <div className="flex items-center border-b border-neutral-1000-a05 bg-bg-weak/60 px-4 py-2">
        <div className={COL.name}>
          <button type="button" onClick={onToggle} aria-expanded={group.open} title={group.desc} className="flex items-center gap-1.5 text-left text-[13px]">
            <Chevron open={group.open} />
            <b className="font-semibold">{group.label}</b>
            <span className={cx("text-[12px]", muted)}>공고 {group.nPostings}개 · Harper 페이지 {group.nPages}개</span>
          </button>
        </div>
        <SummaryCells {...group} />
      </div>
      {group.open ? group.blocks.map((block) => <Block key={block.key} block={block} onPick={onPick} />) : null}
    </>
  );
}

function Chart({ title, tag, range, lines, marks, tips, legend, axis }: {
  title: string; tag?: string; range: string; lines: Array<{ d: string; stroke: string; width: number }>;
  marks: Record<BoardEventKind, string>; tips: string[]; legend: Array<[string, string]>; axis: [string, string];
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[13px] font-semibold">{title}{tag ? <span className="text-[11px] font-normal text-info" title="같은 Harper 페이지를 쓰는 공고들의 숫자를 합친 값입니다. 시점마다 같이 쓴 공고는 공고 히스토리에 있습니다."> · {tag}</span> : null}</div>
        <div className={cx("text-[11px]", muted)}>{range}</div>
      </div>
      <div className="relative mt-2 h-[120px] border-b border-neutral-1000-a10">
        <svg width="100%" height="120" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden className="block overflow-visible">
          <Marks marks={marks} />
          {lines.map((line, i) => (
            <path key={i} d={line.d} stroke={line.stroke} strokeWidth={line.width} fill="none" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <HoverCells tips={tips} />
      </div>
      <div className={cx("mt-1 flex justify-between text-[11px]", muted, tabular)}><span>{axis[0]}</span><span>{axis[1]}</span></div>
      <div className={cx("mt-1.5 flex flex-wrap gap-3 text-[11px]", muted)}>
        {legend.map(([color, label]) => (
          <span key={label}><span className="mr-1 inline-block h-0.5 w-3 align-[3px]" style={{ background: color }} />{label}</span>
        ))}
      </div>
    </div>
  );
}

function Tile({ label, value, sub, title }: { label: string; value: string; sub?: string; title?: string }) {
  return (
    <div className="rounded-md bg-bg-weak px-2.5 py-2" title={title}>
      <div className={cx("text-[11px]", muted)}>{label}</div>
      <div className={cx("text-[15px] font-semibold", tabular)}>{value}{sub ? <span className={cx("ml-1 text-[12px] font-normal", muted)}>{sub}</span> : null}</div>
    </div>
  );
}

function HistoryRow({ h, onToggle }: { h: HistoryView; onToggle: () => void }) {
  const mark = h.kind === "first" ? null : MARK[h.kind];
  return (
    <div className="flex gap-2 border-b border-neutral-1000-a05 py-1.5 text-[12px] leading-[1.45]">
      <div className="flex w-3 flex-none justify-center pt-px">
        <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden>
          {mark ? <path d="M5 0V16" stroke={mark.stroke} strokeWidth="1.5" strokeDasharray={mark.dash} /> : <circle cx="5" cy="8" r="3" fill="var(--color-neutral-muted)" />}
        </svg>
      </div>
      <div className="min-w-0 flex-1">
        <div><span className="font-semibold">{h.label}</span><span className={tabular}> · {h.period}</span>{h.now ? <span className="text-info"> · 지금 공고</span> : null}</div>
        {h.stats ? <div className={tabular}>링크드인 {h.stats}</div> : null}
        {h.hstats ? <div className={tabular}>{h.hstats}</div> : null}
        {h.coNote ? <div className="text-info">{h.coNote}</div> : null}
        {h.note ? <div className={muted}>{h.note}</div> : null}
        <button type="button" onClick={onToggle} aria-expanded={h.open} className="mt-0.5 text-[11px] underline underline-offset-2">
          {h.open ? "내용 접기" : "내용 보기"}
        </button>
        {h.open ? (
          <div className="mt-1 flex flex-col gap-1.5 rounded-md bg-bg-weak px-2.5 py-2">
            {h.title ? <div><div className={cx("text-[11px]", muted)}>직함 (링크드인에 보인 제목)</div><div>{h.title}</div></div> : null}
            {h.body ? <div><div className={cx("text-[11px]", muted)}>본문</div><div className="max-h-60 overflow-auto whitespace-pre-wrap">{h.body}</div></div> : null}
            {h.missing ? <div className={cx("text-[11px]", muted)}>{h.missing}</div> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Detail({ d, onClose, onToggleHistory }: { d: DetailView; onClose: () => void; onToggleHistory: (key: string) => void }) {
  return (
    <section id="linkedin-board-detail" className={cx(card, "flex scroll-mt-4 flex-col gap-4 px-5 shadow-md")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">{d.project}</div>
          <div className={cx("mt-0.5 text-[12px]", muted)}>{d.kind}</div>
          {d.asOf ? <div className="mt-0.5 text-[12px] text-info">{d.asOf}</div> : null}
        </div>
        <button type="button" onClick={onClose} aria-label="상세 닫기" className="flex h-[30px] w-[30px] flex-none items-center justify-center rounded-md bg-bg-weak"><X className="h-3 w-3" aria-hidden /></button>
      </div>
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="rounded-md bg-bg-weak px-2.5 py-2 text-[12px] leading-normal">{d.title}</div>
          <div className={cx("grid grid-cols-2 gap-x-3 gap-y-2 text-[12px]", tabular)}>
            <div><span className={muted}>회사</span><div className="font-medium">{d.company}</div></div>
            <div><span className={muted}>링크드인에 보이는 이름</span><div className="font-medium">{d.shownAs}</div></div>
            <div><span className={muted}>가장 최근 게시일</span><div className="font-medium">{d.posted}</div></div>
            <div>
              <span className={muted}>{d.due.closed ? "닫은 날" : "마감일"}</span>
              <div className="font-medium">{d.due.due}{d.due.closed ? "" : <> · <Due due={d.due} /></>}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 text-[12px]">
            <a className={opsTheme.link} href={d.postUrl} target="_blank" rel="noopener noreferrer">링크드인 공고 열기</a>
            <a className={opsTheme.link} href={d.reportUrl} target="_blank" rel="noopener noreferrer">링크드인 리포트 열기</a>
            {d.pageUrl ? <a className={opsTheme.link} href={d.pageUrl} target="_blank" rel="noopener noreferrer">Harper 페이지 열기</a> : null}
          </div>
        </div>
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-[13px] font-semibold">공고 히스토리</div>
            <div className={cx("text-[11px]", muted, tabular)}>{d.history.length}건 · 최근 것부터</div>
          </div>
          <div className="mt-1 flex flex-col">
            {d.history.map((h) => <HistoryRow key={h.key} h={h} onToggle={() => onToggleHistory(h.key)} />)}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-10 border-t border-neutral-1000-a10 pt-3.5 lg:grid-cols-2">
        <div className="min-w-0">
          <Chart
            title={`${d.unitWord} 조회와 지원 클릭한 횟수`}
            range={d.rangeLabel}
            lines={[{ d: d.li.clicks, stroke: "var(--color-action)", width: 1.5 }, { d: d.li.views, stroke: INK, width: 1.75 }]}
            marks={d.li.marks}
            tips={d.li.tips}
            legend={[[INK, "조회"], ["var(--color-action)", "지원 클릭한 횟수"]]}
            axis={[d.axisStart, d.axisEnd]}
          />
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            <Tile label="게시 후 조회" value={d.sinceViews} title={d.sinceGapTitle || undefined} />
            <Tile label="게시 후 지원 클릭한 횟수" value={d.sinceClicks} sub={d.sinceRate} />
            <Tile label="게시 후 하루 평균 조회" value={d.sinceAvg} />
          </div>
          {d.listNote ? <div className="mt-2 rounded-md bg-info-faded px-2.5 py-1.5 text-[12px] text-info">{d.listNote}</div> : null}
        </div>
        <div className="min-w-0">
          {d.hasPage ? (
            <>
              <Chart
                title={`${d.unitWord} 도착과 가입`}
                tag={d.sharedTag || undefined}
                range={d.rangeLabel}
                lines={[{ d: d.h.arrivals, stroke: "var(--color-neutral-400)", width: 1.5 }, { d: d.h.signups, stroke: "var(--color-info)", width: 1.75 }]}
                marks={d.h.marks}
                tips={d.h.tips}
                legend={[["var(--color-neutral-400)", "도착"], ["var(--color-info)", "가입"]]}
                axis={[d.axisStart, d.axisEnd]}
              />
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                <Tile label="게시 후 도착" value={d.hArr} />
                <Tile label="게시 후 가입" value={d.hSign.v} sub={d.hSign.r} />
                <Tile label="맡김 (지금까지)" value={d.hDeleg.v} sub={d.hDeleg.r} />
              </div>
              {d.hPending ? <div className={cx("mt-1.5 text-[12px]", muted)}>{d.hPending}</div> : null}
            </>
          ) : <div className={cx("text-[12px]", muted)}>이 공고의 지원 링크가 Harper 페이지로 가지 않아요.</div>}
        </div>
      </div>
    </section>
  );
}

function FunnelBox({ label, value }: { label: string; value: string }) {
  return (
    <div className={cx("min-w-0 flex-1 rounded-md bg-bg-weak px-3 py-2.5", tabular)}>
      <div className={cx("whitespace-nowrap text-[12px]", muted)}>{label}</div>
      <div className="text-[22px] font-semibold leading-tight">{value}</div>
    </div>
  );
}
function FunnelArrow({ rate, title }: { rate: string; title: string }) {
  return (
    <div title={title} className={cx("flex w-[72px] flex-none flex-col items-center gap-0.5", tabular)}>
      <span className="text-[13px] font-semibold">{rate}</span>
      <svg width="56" height="10" viewBox="0 0 56 10" aria-hidden><path d="M2 5h48M44 1l6 4-6 4" stroke={INK} strokeWidth="1.5" fill="none" /></svg>
    </div>
  );
}

export default function LinkedinBoardTab({ writes }: { writes: boolean }) {
  const load = useGtmAction<BoardDocument>();
  const { run } = load;
  const [state, setState] = useState<BoardState>(INITIAL_BOARD_STATE);
  const [adviceOpen, setAdviceOpen] = useState(false);
  const [defsOpen, setDefsOpen] = useState(false);
  const refresh = useCallback(() => { void run("linkedinBoard.view"); }, [run]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    window.harperLinkedinJobBoard = {
      view: () => gtmCall<BoardDocument>("linkedinBoard.view"),
      sync: async (payload) => { const result = await gtmCall("linkedinBoard.sync", payload); refresh(); return result; },
      advice: async (payload) => { const result = await gtmCall("linkedinBoard.advice", payload); refresh(); return result; },
    };
    return () => { delete window.harperLinkedinJobBoard; };
  }, [refresh]);

  const doc = load.result;
  const ctx = useMemo(() => (doc ? prepareBoard(doc) : null), [doc]);
  const view = useMemo(() => (ctx && doc ? buildBoard(ctx, state, doc) : null), [ctx, doc, state]);
  const patch = (next: Partial<BoardState>) => setState((current) => ({ ...current, ...next }));
  const openProject = (id: string) => {
    if (!ctx) return;
    if (state.sel === id) { patch({ sel: null }); return; }
    const group = groupKeyOf(ctx, id);
    setState((current) => ({ ...current, sel: id, expanded: group ? { ...current.expanded, [group]: true } : current.expanded }));
    window.setTimeout(() => document.getElementById("linkedin-board-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  if (!view || !doc) {
    return <div className="px-1">{load.loading ? <p className={cx("text-sm", muted)}>불러오는 중…</p> : null}<ErrorNotice message={load.error} /></div>;
  }
  if (!doc.projects.length) {
    return <p className={cx("px-1 text-sm", muted)}>아직 Recruiter에서 읽어 온 공고가 없어요.</p>;
  }
  const { sum } = view;
  return (
    <div className="flex flex-col gap-3.5 text-[13px] leading-[1.45]">
      <ErrorNotice message={load.error} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex flex-col gap-0.5 pt-1.5">
            <span className={cx("text-[12px]", muted, tabular)} title="링크드인 수치와 Harper 수치를 한 번에 업데이트한 시각. 업데이트 하기와 자동 업데이트가 같은 숫자를 모두 읽고, TL;DR은 업데이트 하기를 누를 때 그 숫자로 새로 씁니다.">
              마지막 업데이트 {view.lastUpdate ?? "–"}{view.freshness.age ? ` · ${view.freshness.age}` : ""}
            </span>
            {view.freshness.behind ? <span className={cx("text-[12px] text-info", tabular)} title={view.freshness.behind.title}>{view.freshness.behind.text}</span> : null}
            {view.freshness.list ? <span className={cx("text-[12px] text-info", tabular)}>{view.freshness.list}</span> : null}
          </div>
          <LinkedinBoardUpdate doc={doc} writes={writes} onSaved={refresh} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Toggle<BoardPeriod> label="기간" value={state.period} onChange={(period) => patch({ period })}
            options={[[7, "최근 7일"], [14, "최근 14일"], [30, "최근 30일"], ["all", "처음부터"]]} />
          <Toggle<BoardUnit> label="흐름 단위" value={state.unit} onChange={(unit) => patch({ unit })} options={[["day", "일별"], ["week", "주별"]]} />
        </div>
      </div>

      {view.advice ? (
        <div className={card}>
          <button type="button" onClick={() => setAdviceOpen((open) => !open)} aria-expanded={adviceOpen} className="flex flex-wrap items-center gap-2 text-left">
            <Chevron open={adviceOpen} />
            <span className="rounded bg-surface-inverse px-1.5 py-px text-[11px] font-semibold text-neutral-00">TL;DR</span>
            <span className="text-[13px] font-semibold">지금 해 볼 것</span>
            <span className={cx("text-[11px]", view.advice.stale ? "text-info" : muted, tabular)}>
              {view.advice.generatedAt}에 씀{view.advice.stale ? " · 그 뒤 업데이트된 숫자는 반영 전이에요 (업데이트 하기를 누르면 다시 써요)" : ""}
            </span>
          </button>
          {adviceOpen ? (
            <ul className={cx("mt-2 list-disc pl-[18px] text-[12px] leading-relaxed", muted)}>
              {view.advice.items.map((item) => (
                <li key={item.lead} className="mt-1.5">
                  <div className="text-[13px] font-semibold text-neutral-primary">{item.lead}</div>
                  <div>{item.body}</div>
                  <ul className="mt-0.5 list-[circle] pl-[18px]">
                    {item.refs.map((ref) => (
                      <li key={`${ref.id}-${ref.note}`}>
                        <button type="button" onClick={() => openProject(ref.id)} title="이 공고 상세 열기" className="text-left">
                          <span className="font-medium text-neutral-primary underline underline-offset-2">{ref.name}</span>{" "}
                          <span className={tabular}>({ref.note})</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <ul className={cx("list-disc rounded-md bg-bg-weak py-2 pl-7 pr-3 text-[12px] leading-[1.7]", muted)}>
        <li><b className="font-semibold text-neutral-primary">조회 숫자 옆 *</b> = 고른 기간에 링크드인 리포트에 하루가 통째로 빠진 날이 들어 있음. 그날 조회는 누적 조회의 차이로 채울 수 있으면 채웠고, 지원 클릭한 횟수는 빠져 실제보다 작음. 지원 클릭률은 그날을 빼고 냄 (마우스를 올리면 날짜가 보임)</li>
        <li>
          <b className="font-semibold text-neutral-primary">조회 흐름</b>
          <ul className="list-[circle] pl-[18px]">
            <li><LegendMark kind="repost" />회색 점선 = 다시 올림: 같은 공고를 내용 그대로 새로 올림 (내용을 비교할 기록이 없는 게시도 회색 점선)</li>
            <li><LegendMark kind="edit" />주황 점선 = 표현 수정: 같은 공고의 직함·본문 표현을 고침 (12/2까지의 게시는 직함만 비교)</li>
            <li><LegendMark kind="role" />검정 실선 = 다른 공고로 바뀜: 연결된 Harper 페이지가 바뀜 (앞뒤 선을 잇지 않음)</li>
            {view.gapDays.length ? <li>링크드인 리포트에 빠진 날({view.gapDays.map(md).join(", ")})은 누적 조회의 차이로 조회를 채우고, 채우지 못한 날은 선을 끊음</li> : null}
          </ul>
        </li>
      </ul>

      <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-[minmax(220px,1fr)_minmax(0,3.4fr)]">
        <div className={card}>
          <div className={cx("text-[12px]", muted)}>열린 공고 · 칸</div>
          <div className={cx("mt-1 text-[22px] font-semibold", tabular)}>
            {view.groupCounts[state.group]}{view.slots ? <span className={cx("text-[13px] font-normal", muted)}> / {view.slots.total}칸</span> : null}
          </div>
          {view.deadlines.length ? <>
            <div className={cx("mt-2 text-[12px]", muted)}>마감일별 공고 수</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {view.deadlines.map((d) => (
                <span key={d.day} title={d.title} className={cx("rounded px-1.5 py-0.5 text-[12px]", tabular, d.soon ? "bg-info-faded text-info" : "bg-bg-weak")}>
                  {d.label} <b className="font-semibold">{d.n}</b>
                </span>
              ))}
            </div>
          </> : null}
        </div>
        <div className={cx(card, "overflow-x-auto")}>
          <div className="text-[13px] font-semibold">공고에서 맡김까지 · {view.periodLabel}</div>
          <div className="mt-2.5 flex min-w-[780px] items-stretch">
            <div className="flex min-w-0 flex-[2_1_0] flex-col gap-1.5">
              <div className="border-b-2 border-neutral-primary pb-1 text-[11px] font-semibold">링크드인</div>
              <div className="flex flex-1 items-center">
                <FunnelBox label="조회" value={sum.views} />
                <FunnelArrow rate={sum.clickRate} title="지원 클릭한 횟수 ÷ 조회" />
                <FunnelBox label="지원 클릭한 횟수" value={sum.clicks} />
              </div>
            </div>
            <div className="w-[92px] flex-none" title="지원 클릭한 횟수는 누른 횟수, 도착은 브라우저 수라서 나눠도 넘어온 비율이 되지 않음" />
            <div className="flex min-w-0 flex-[3_1_0] flex-col gap-1.5">
              <div className="border-b-2 border-info pb-1 text-[11px] font-semibold text-info">Harper 페이지</div>
              <div className="flex flex-1 items-center">
                <FunnelBox label="도착" value={sum.arrivals} />
                <FunnelArrow rate={sum.signupRate} title="가입 ÷ 도착" />
                <FunnelBox label="가입" value={sum.signups} />
                <FunnelArrow rate={sum.delegRate} title="가입 3일이 지난 사람 중 맡긴 사람 ÷ 가입 3일이 지난 사람" />
                <FunnelBox label="맡김 (지금까지)" value={sum.deleg} />
              </div>
            </div>
          </div>
          <div className={cx("mt-2.5 min-w-[780px] border-t border-neutral-1000-a10 pt-2 text-[12px] leading-normal", muted)}>
            <b className="font-semibold text-neutral-primary">맡김 (지금까지)</b> = 이 기간에 가입한 사람 중 지금까지 다음 중 하나라도 한 사람: ① 공고에서 &apos;Harper와 지원하기&apos;를 누름 ② Harper 내부 공고에 연결 요청을 보냄 ③ 대신 지원이 확정됨 ④ Harper가 회사에 소개를 보냄. 숫자는 가입 3일이 안 지난 사람이 벌써 맡긴 것까지 세고, %는 가입 3일이 지난 사람만으로 냅니다(그중 맡긴 사람 ÷ 그 사람들). 맡김을 세는 기준은 /ops/metrics와 같습니다.
          </div>
        </div>
      </div>

      <Toggle<BoardState["group"]> label="공고 종류" value={state.group} onChange={(group) => patch({ group })}
        options={[["all", `전체 ${view.groupCounts.all}`], ["real", `실명 1:1 ${view.groupCounts.real}`], ["masked", `가린 이름 1:1 ${view.groupCounts.masked}`], ["bundle", `묶음 1:N ${view.groupCounts.bundle}`]]} />

      <div className="flex flex-col gap-3.5">
        <div className={cx(card, "overflow-x-auto p-0")}>
          <div className="min-w-[1040px]">
            <div className="flex items-end px-4 pt-3 text-[12px] font-semibold">
              <div className={COL.name} />
              <div className={COL.due} />
              <div className="w-[344px] border-b-2 border-neutral-primary pb-1 text-center">링크드인</div>
              <div className={COL.gap} />
              <div title="공고 여러 개가 Harper 페이지 하나를 같이 쓰면 그 공고들을 합친 숫자" className="w-[326px] border-b-2 border-info pb-1 text-center text-info">Harper 페이지</div>
            </div>
            <div className={cx("flex items-start border-b border-neutral-1000-a10 px-4 pb-2.5 pt-2 text-[12px] leading-snug", muted)}>
              <div className={COL.name}>공고</div>
              <div className={COL.due} title="링크드인이 공고를 자동으로 닫는 날까지 남은 날">마감까지</div>
              <div className={COL.trend} title="같은 줄의 날짜별 조회. 높이는 줄마다 그 줄의 최고값 기준. 선 위에 마우스를 올리면 날짜와 조회 수가 보입니다.">{view.trendLabel}</div>
              <div className={COL.views}>조회</div>
              <div className={COL.clicks}>지원 클릭한 횟수<div className="text-[11px]">조회 중 %</div></div>
              <div className={COL.gap} />
              <div className={COL.arrivals}>도착</div>
              <div className={COL.signups}>가입<div className="text-[11px]">도착 중 %</div></div>
              <div className={COL.deleg}>맡김<div className="text-[11px]">가입 중 %</div></div>
            </div>
            <div className="flex items-center border-b border-neutral-1000-a10 bg-bg-weak px-4 py-2.5">
              <div className={cx(COL.name, "text-[13px]")}>
                <b className="font-semibold">합계</b>
                <span className={cx("ml-2 text-[12px]", muted)}>공고 {sum.postings}개{sum.closed ? ` (닫힌 공고 ${sum.closed}개 포함)` : ""} · Harper 페이지 {sum.nPages}개</span>
              </div>
              <SummaryCells views={sum.views} gapTitle={sum.gapTitle} clicks={sum.clicks} clickRate={sum.clickRate} arrivals={sum.arrivals}
                signups={{ v: sum.signups, r: sum.signupRate }} deleg={{ v: sum.deleg, r: sum.delegRate }} />
            </div>
            {view.groups.map((group) => (
              <GroupRows
                key={group.key}
                group={group}
                onToggle={() => patch({ expanded: { ...state.expanded, [group.key]: !state.expanded[group.key] } })}
                onPick={openProject}
              />
            ))}
          </div>
        </div>
        {view.detail ? (
          <Detail
            d={view.detail}
            onClose={() => patch({ sel: null })}
            onToggleHistory={(key) => patch({ histOpen: { ...state.histOpen, [key]: !state.histOpen[key] } })}
          />
        ) : null}
      </div>

      <div className={cx(card, "overflow-x-auto")}>
        <button type="button" onClick={() => setDefsOpen((open) => !open)} aria-expanded={defsOpen} className="flex items-center gap-1.5 text-left text-[13px] font-semibold">
          <Chevron open={defsOpen} />지표 정의와 한계
        </button>
        {defsOpen ? (
          <div className="mt-2 min-w-[860px] text-[12px]">
            <div className={cx("grid grid-cols-[110px_270px_220px_minmax(0,1fr)] gap-x-3.5 border-b border-neutral-1000-a10 py-1.5", muted)}>
              <div>지표</div><div>계산</div><div>어디서</div><div>알아 둘 것</div>
            </div>
            {view.defs.map((d) => (
              <div key={d.name} className="grid grid-cols-[110px_270px_220px_minmax(0,1fr)] gap-x-3.5 border-b border-neutral-1000-a05 py-2 leading-normal">
                <div className="font-semibold">{d.name}</div><div>{d.calc}</div><div className={muted}>{d.src}</div><div className={muted}>{d.note}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
