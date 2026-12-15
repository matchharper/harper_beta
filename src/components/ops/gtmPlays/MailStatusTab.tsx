import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { cx } from "@/components/ops/theme";
import { addDays, kstDay, type AgentPeriodInput } from "@/lib/gtmPlays/agent/period";
import type { BackfillStep } from "@/lib/gtmPlays/mailStatus/backfill.server";
import {
  FIRST_MAIL_METRICS, FIRST_MAIL_TIP, RECIPIENT_CHOICES, firstMailCell, firstMailTotal, stillCounting,
  type FirstMailMetric, type FirstMailsView, type RecipientChoice,
} from "@/lib/gtmPlays/mailStatus/firstMails";
import { pct, type MailChart, type MatrixCell, type MailStatusView, type StatusTone } from "@/lib/gtmPlays/mailStatus/model";
import { gtmCall } from "./api";
import { Button, ErrorNotice, Hint, TextInput } from "./ui";

/**
 * /ops GTM 플레이 · 메일 현황 (탭 7): the period (최근 7일 · 최근 30일 · 기간 선택), 기준 점검 (each sending domain and
 * GTM mailbox against the limits that stop it) and 날짜별 추이 (per-day Gmail spam rate and bounce rate per domain,
 * with the same numbers as a table) and 첫 메일 반응 (Ashley's first mails of the last 14 days per mailbox and day, by
 * where they went). The server builds the view (lib/gtmPlays/mailStatus/model.ts, firstMails.ts); this draws it.
 */

const tabular = "tabular-nums";
const muted = "text-neutral-muted";
const card = "rounded-lg bg-bg-default p-4 shadow-sm";
/** One color per sending domain, in the view's order (Resend domains first). */
const SERIES_COLORS = ["var(--color-action)", "var(--color-info)", "var(--color-positive)", "var(--color-link)"];
const seriesColor = (index: number) => SERIES_COLORS[index % SERIES_COLORS.length];

type Choice = 7 | 30 | "custom";
type PeriodState = { choice: Choice; from: string; to: string };

function initialPeriod(): PeriodState {
  const today = kstDay();
  return { choice: 7, from: addDays(today, -6), to: today };
}
const periodInput = (state: PeriodState): AgentPeriodInput =>
  state.choice === "custom" ? { from: state.from, to: state.to } : { days: state.choice };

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

function PeriodControl({ value, onChange }: { value: PeriodState; onChange: (value: PeriodState) => void }) {
  const today = kstDay();
  const pick = (choice: Choice) => {
    if (choice === "custom") { onChange({ ...value, choice }); return; }
    onChange({ choice, from: addDays(today, -(choice - 1)), to: today });
  };
  return (
    <div className="flex flex-col items-end gap-2">
      <Toggle<Choice> label="기간" value={value.choice} onChange={pick} options={[[7, "최근 7일"], [30, "최근 30일"], ["custom", "기간 선택"]]} />
      {value.choice === "custom" ? (
        <span className={cx("flex items-center gap-1 text-[12px]", muted)}>
          <span className="w-36">
            <TextInput type="date" aria-label="시작일" value={value.from} max={value.to}
              onChange={(event) => { if (event.target.value) onChange({ ...value, from: event.target.value }); }} />
          </span>
          ~
          <span className="w-36">
            <TextInput type="date" aria-label="종료일" value={value.to} min={value.from} max={today}
              onChange={(event) => { if (event.target.value) onChange({ ...value, to: event.target.value }); }} />
          </span>
        </span>
      ) : null}
    </div>
  );
}

const STATUS_CLASS: Record<StatusTone, string> = {
  pass: "bg-positive-faded text-positive",
  over: "bg-critical-faded text-critical",
  unknown: "bg-bg-weak text-neutral-muted",
};

function Cell({ cell }: { cell: MatrixCell }) {
  if (cell.kind === "na") return <div className={cx("text-[15px] font-semibold", muted)}>n/a</div>;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={cx("text-[16px] font-bold", tabular, cell.over ? "text-critical" : cell.muted ? muted : "text-neutral-primary")}>{cell.value}</span>
        {cell.status ? <span className={cx("whitespace-nowrap rounded-full px-1.5 text-[11px]", STATUS_CLASS[cell.status.tone])}>{cell.status.text}</span> : null}
      </div>
      <div className={cx("mt-0.5 text-[11.5px]", muted, tabular)}>{cell.measure}</div>
      {cell.limit ? <div className="mt-0.5 text-[11.5px] text-neutral-primary">{cell.limit}</div> : null}
    </div>
  );
}

function Matrix({ view }: { view: MailStatusView }) {
  const grid = "grid grid-cols-[minmax(200px,1.3fr)_repeat(4,minmax(150px,1fr))] items-start";
  return (
    <section aria-label="기준 점검" className={card}>
      <div className="text-[15px] font-bold">기준 점검</div>
      {view.notes.map((note) => <p key={note} className={cx("mt-1 text-[12px]", muted)}>{note}</p>)}
      <div className="mt-2.5 overflow-x-auto">
        <div className={cx(grid, "border-b border-neutral-1000-a10 text-[12.5px] font-medium", muted)}>
          <div className="p-2.5">보내는 곳</div>
          {view.heads.map((head) => (
            <div key={head.label} className="flex items-center p-2.5">{head.label}<Hint label={head.label} text={head.tip} /></div>
          ))}
        </div>
        {view.rows.map((row) => (
          <div key={row.key} className={cx(grid, "border-b border-neutral-1000-a05")}>
            <div className={cx("p-2.5", row.child && "pl-7")}>
              <div className="text-[13.5px] font-semibold">{row.label}</div>
              <div className={cx("text-[12px]", muted)}>{row.sub}</div>
            </div>
            {row.cells.map((cell, index) => <div key={index} className="p-2.5"><Cell cell={cell} /></div>)}
          </div>
        ))}
      </div>
      <div className={cx("mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px]", muted)}>
        <b className="font-semibold text-neutral-primary">기준을 넘으면</b>
        <span>Google: Gmail에서 스팸함으로 감</span>
        <span>Resend: 계정 발송 정지</span>
        <span>하퍼: 그 메일함 발송이 자동으로 멈춤</span>
      </div>
    </section>
  );
}

// ---- 날짜별 추이 chart: one axis (a rate), a line per domain, the limits as dashed lines.

const VW = 560;
const VH = 232;
const PL = 46;
const PR = 14;
const PT = 14;
const PB = 28;
const PW = VW - PL - PR;
const PH = VH - PT - PB;
/** Axis tops and steps, in %: the smallest that holds the highest value and every limit line. */
const SCALES: Array<[number, number]> = [[0.5, 0.1], [1, 0.2], [1.2, 0.3], [1.5, 0.3], [2, 0.5], [3, 0.5], [4, 1], [5, 1], [6, 1], [8, 2], [10, 2]];

type Box = [number, number, number, number];
const overlaps = (a: Box, b: Box) => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
/** Text width in viewBox units at 11px: Hangul about a full em, the rest about half. */
const textWidth = (text: string) => Array.from(text).reduce((width, ch) => width + (ch.charCodeAt(0) > 0x1100 ? 11 : 6.2), 0);

function chartGeometry(chart: MailChart, dayCount: number) {
  const xAt = (k: number) => PL + ((k + 0.5) * PW) / dayCount;
  let top = 0;
  let topDay = -1;
  for (const series of chart.series) {
    for (let k = 0; k < series.values.length; k++) {
      const v = series.values[k];
      if (v !== null && v > top) { top = v; topDay = k; }
    }
  }
  const need = Math.max(top * 105, ...chart.lines.map((line) => line.value * 112));
  const [max, step] = SCALES.find(([m]) => m >= need) ?? SCALES[SCALES.length - 1];
  const yAt = (v: number) => PT + PH - ((v * 100) / max) * PH;
  const ticks: number[] = [];
  for (let t = 0; t <= max + 1e-9; t += step) ticks.push(Number(t.toFixed(2)));
  const xStep = dayCount <= 10 ? 1 : Math.ceil(dayCount / 8);
  const paths = chart.series.map((series) => {
    let d = "";
    let joined = false;
    series.values.forEach((v, k) => {
      if (v === null) { joined = false; return; }
      d += `${joined ? "L" : "M"}${xAt(k).toFixed(1)} ${yAt(v).toFixed(1)}`;
      joined = true;
    });
    // Dots: every point on short ranges; otherwise a point with no neighbour, the last point and the highest one.
    let last = -1;
    let high = -1;
    series.values.forEach((v, k) => { if (v === null) return; last = k; if (high < 0 || v > (series.values[high] ?? 0)) high = k; });
    const dots = series.values.flatMap((v, k) => {
      if (v === null) return [];
      const alone = (k === 0 || series.values[k - 1] === null) && (k === dayCount - 1 || series.values[k + 1] === null);
      return dayCount <= 10 || alone || k === last || k === high ? [{ x: xAt(k), y: yAt(v) }] : [];
    });
    return { d, dots };
  });
  // Limit labels go where no data line or other label crosses them: right or left, above or below the line.
  const segments: Array<[[number, number], [number, number]]> = [];
  chart.series.forEach((series) => series.values.forEach((v, k) => {
    if (v === null) return;
    const next = k + 1 < dayCount ? series.values[k + 1] : null;
    const p: [number, number] = [xAt(k), yAt(v)];
    segments.push([p, next === null ? p : [xAt(k + 1), yAt(next)]]);
  }));
  const taken: Box[] = [];
  const topLabel = topDay >= 0 ? { x: xAt(topDay), y: yAt(top), text: pct(top) } : null;
  if (topLabel) {
    const w = topLabel.text.length * 7;
    taken.push([topLabel.x - w / 2 - 30, topLabel.y - 24, topLabel.x + w / 2 + 30, topLabel.y - 4]);
  }
  const hits = (b: Box) => taken.some((t) => overlaps(t, b)) || segments.some(([p, q]) => {
    for (let u = 0; u <= 1.0001; u += 0.02) {
      const x = p[0] + (q[0] - p[0]) * u;
      const y = p[1] + (q[1] - p[1]) * u;
      if (x >= b[0] - 3 && x <= b[2] + 3 && y >= b[1] - 3 && y <= b[3] + 3) return true;
    }
    return false;
  });
  const lines = chart.lines.map((line) => {
    const y = yAt(line.value);
    const w = textWidth(line.label);
    const spots = ([["end", VW - PR - 2, -5], ["start", PL + 4, -5], ["end", VW - PR - 2, 13], ["start", PL + 4, 13]] as const)
      .map(([anchor, x, dy]) => {
        const x0 = anchor === "end" ? x - w : x;
        return { anchor, x, dy, box: [x0, y + dy - 10, x0 + w, y + dy + 2] as Box };
      })
      .filter((spot) => spot.box[1] >= PT - 4 && spot.box[3] <= PT + PH);
    const spot = spots.find((candidate) => !hits(candidate.box)) ?? spots[0] ?? null;
    if (spot) taken.push(spot.box);
    return { y, label: line.label, spot };
  });
  const topAnchor: "start" | "end" | "middle" = topLabel ? (topLabel.x < PL + 30 ? "start" : topLabel.x > VW - PR - 30 ? "end" : "middle") : "middle";
  return { xAt, yAt, ticks, xStep, paths, lines, topLabel, topAnchor };
}

function TrendChart({ chart, dayLabels, dayNames }: { chart: MailChart; dayLabels: string[]; dayNames: string[] }) {
  const n = dayLabels.length;
  const g = chartGeometry(chart, n);
  return (
    <div>
      <div className="text-[13.5px] font-semibold">{chart.title} <span className={cx("text-[12px] font-normal", muted)}>{chart.unit}</span></div>
      <div className="relative mt-1.5">
        <svg viewBox={`0 0 ${VW} ${VH}`} className="block h-auto w-full overflow-visible" role="img"
          aria-label={`${chart.title} 날짜별 선 그래프 (${chart.series.map((s) => s.name).join(", ")})`}>
          {g.ticks.map((t) => (
            <g key={t}>
              <line x1={PL} x2={VW - PR} y1={g.yAt(t / 100)} y2={g.yAt(t / 100)} strokeWidth={1}
                className={t === 0 ? "stroke-neutral-400" : "stroke-neutral-1000-a05"} />
              <text x={PL - 6} y={g.yAt(t / 100)} dy="0.32em" textAnchor="end" className="fill-neutral-muted text-[11px]">{t}%</text>
            </g>
          ))}
          {dayLabels.map((label, k) => ((n - 1 - k) % g.xStep === 0 ? (
            <text key={label} x={g.xAt(k)} y={VH - 8} textAnchor="middle" className="fill-neutral-muted text-[11px]">{label}</text>
          ) : null))}
          {g.lines.map((line) => (
            <g key={line.label}>
              <line x1={PL} x2={VW - PR} y1={line.y} y2={line.y} strokeWidth={1.2} strokeDasharray="5 3" className="stroke-neutral-muted" />
              {line.spot ? (
                <text x={line.spot.x} y={line.y} dy={line.spot.dy} textAnchor={line.spot.anchor} className="fill-neutral-muted text-[11px]">{line.label}</text>
              ) : null}
            </g>
          ))}
          {g.paths.map((path, s) => (
            <g key={chart.series[s].key}>
              {path.d ? <path d={path.d} fill="none" stroke={seriesColor(s)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : null}
              {path.dots.map((dot, i) => <circle key={i} cx={dot.x} cy={dot.y} r={4} fill={seriesColor(s)} strokeWidth={2} className="stroke-bg-default" />)}
            </g>
          ))}
          {g.topLabel ? (
            <text x={g.topLabel.x} y={g.topLabel.y} dy={-9} textAnchor={g.topAnchor} className="fill-neutral-primary text-[11.5px] font-semibold">{g.topLabel.text}</text>
          ) : null}
        </svg>
        {/* One hover/focus slot per day over the plot: a hairline and every domain's value that day. */}
        <div className="absolute flex" style={{ left: `${(PL / VW) * 100}%`, width: `${(PW / VW) * 100}%`, top: `${(PT / VH) * 100}%`, height: `${(PH / VH) * 100}%` }}>
          {chart.tips.map((rows, k) => (
            <div key={k} tabIndex={0} aria-label={`${dayNames[k]}: ${rows.map((row) => `${row.series} ${row.value}`).join(", ")}`}
              className="group/day relative h-full min-w-0 flex-1 outline-none">
              <span className="pointer-events-none absolute inset-y-0 left-1/2 hidden border-l border-neutral-muted group-hover/day:block group-focus/day:block" />
              <span className={cx(
                "pointer-events-none absolute top-1 z-20 hidden whitespace-nowrap rounded bg-surface-inverse px-2.5 py-1.5 text-[11.5px] text-neutral-00 group-hover/day:block group-focus/day:block",
                k < n / 2 ? "left-[calc(50%+8px)]" : "right-[calc(50%+8px)]", tabular,
              )}>
                <b className="block font-semibold">{dayNames[k]}</b>
                {rows.map((row, s) => (
                  <span key={row.series} className="mt-1 block">
                    <i className="mr-1.5 inline-block h-0.5 w-3 align-middle" style={{ background: seriesColor(s) }} />
                    <b className="font-semibold">{row.value}</b>{" "}
                    <span className="opacity-70">{row.series}{row.detail ? ` · ${row.detail}` : ""}</span>
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Trends({ view }: { view: MailStatusView }) {
  const [showTable, setShowTable] = useState(false);
  const names = view.charts[0]?.series.map((series) => series.name) ?? [];
  const tableGrid = { gridTemplateColumns: `110px repeat(${view.table.heads.length}, minmax(140px, 1fr))` };
  return (
    <section aria-label="날짜별 추이" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[15px] font-bold">날짜별 추이</div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
          {names.map((name, s) => (
            <span key={name}><i className="mr-1.5 inline-block h-0.5 w-4 rounded-sm align-middle" style={{ background: seriesColor(s) }} />{name}</span>
          ))}
          <button type="button" onClick={() => setShowTable((open) => !open)} aria-expanded={showTable}
            className="text-[12.5px] text-link underline underline-offset-2">{showTable ? "표 닫기" : "표로 보기"}</button>
        </div>
      </div>
      <div className="mt-2.5 grid gap-6 md:grid-cols-2">
        {view.charts.map((chart) => <TrendChart key={chart.key} chart={chart} dayLabels={view.dayLabels} dayNames={view.dayNames} />)}
      </div>
      {showTable ? (
        <div className="mt-3 overflow-x-auto">
          <div className={cx("grid border-b border-neutral-1000-a10 text-[12.5px] font-medium", muted)} style={tableGrid}>
            <div className="px-2.5 py-2">날짜</div>
            {view.table.heads.map((head) => <div key={head} className="px-2.5 py-2 text-right">{head}</div>)}
          </div>
          {view.table.rows.map((row) => (
            <div key={row.day} className={cx("grid border-b border-neutral-1000-a05 text-[13px]", tabular)} style={tableGrid}>
              <div className="px-2.5 py-1.5">{row.day}</div>
              {row.cells.map((cell, i) => (
                <div key={i} className={cx("px-2.5 py-1.5 text-right", cell.over ? "bg-critical-faded font-bold text-critical" : cell.muted ? muted : "")}>{cell.text}</div>
              ))}
            </div>
          ))}
          <p className={cx("mt-1.5 text-[12px]", muted)}>
            <span className="rounded bg-critical-faded px-1 font-bold text-critical">빨강</span> 기준을 넘은 날 · Gmail: 하루 0.3% · 반송: Resend로 보낸 도메인 4%, Gmail API 도메인 3% (그래프의 기준 선과 같은 값)
          </p>
        </div>
      ) : null}
    </section>
  );
}

/** 첫 메일 반응: one metric and one recipient kind at a time, rows the domains and mailboxes, columns the 14 days. */
function FirstMails({ view }: { view: FirstMailsView }) {
  const [metric, setMetric] = useState<FirstMailMetric>("visited");
  const [kind, setKind] = useState<RecipientChoice>("all");
  const grid = { gridTemplateColumns: `minmax(190px,1.4fr) repeat(${view.days.length}, minmax(62px,1fr)) minmax(80px,1fr)` };
  return (
    <section aria-label="첫 메일 반응" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center text-[15px] font-bold">
          첫 메일 반응 <span className={cx("ml-1.5 text-[12px] font-normal", muted)}>최근 14일 · 보낸 날(한국 시간)</span>
          <Hint label="첫 메일 반응" text={FIRST_MAIL_TIP} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Toggle<FirstMailMetric> label="지표" value={metric} onChange={setMetric} options={FIRST_MAIL_METRICS} />
          <Toggle<RecipientChoice> label="받는 곳" value={kind} onChange={setKind} options={RECIPIENT_CHOICES} />
        </div>
      </div>
      <div className="mt-2.5 overflow-x-auto">
        <div className={cx("grid border-b border-neutral-1000-a10 text-[12.5px] font-medium", muted)} style={grid}>
          <div className="p-2">보내는 곳</div>
          {view.dayLabels.map((label) => <div key={label} className="p-2 text-right">{label}</div>)}
          <div className="p-2 text-right">합계</div>
        </div>
        {view.rows.map((row) => {
          const counts = row.counts[kind];
          const sum = firstMailTotal(counts, view.days, view.today, metric);
          return (
            <div key={row.key} className={cx("grid border-b border-neutral-1000-a05", tabular)} style={grid}>
              <div className={cx("p-2", row.child && "pl-6")}>
                <div className="text-[13px] font-semibold">{row.label}</div>
                {row.sub ? <div className={cx("text-[11.5px]", muted)}>{row.sub}</div> : null}
              </div>
              {counts.map((day, i) => {
                const c = firstMailCell(day, metric, stillCounting(metric, view.days[i], view.today));
                return (
                  <div key={view.days[i]} className="p-2 text-right">
                    <div className={cx("text-[13px] font-semibold", c.muted ? muted : "text-neutral-primary")}>{c.text}</div>
                    {c.sub ? <div className={cx("text-[11px]", muted)}>{c.sub}</div> : null}
                    {row.seeds[i] ? (
                      <div className={cx("text-[11px]", row.seeds[i]?.alert ? "font-semibold text-critical" : muted)}>{row.seeds[i]?.text}</div>
                    ) : null}
                  </div>
                );
              })}
              <div className="p-2 text-right">
                <div className={cx("text-[13px] font-bold", sum.muted ? muted : "text-neutral-primary")}>{sum.text}</div>
                {sum.sub ? <div className={cx("text-[11px]", muted)}>{sum.sub}</div> : null}
              </div>
            </div>
          );
        })}
      </div>
      <p className={cx("mt-1.5 text-[12px]", muted)}>
        셈 중: 보낸 뒤 24시간(페이지 방문)·48시간(답장)이 아직 안 끝난 날이에요. 합계에서는 빼요. 시드 5/6: 그날 시드 점검에서
        개인 Gmail 시드 6개 중 5개가 받은편지함에 들어왔다는 뜻이에요. &quot;시험&quot;은 시드에만 바꿔 보낸 점검(실제 메일은 그대로),
        ①은 12/15 전의 꾸민 모양으로 보낸 점검이에요. 스팸함이 2개 이상이면 빨갛게 보여요.
      </p>
    </section>
  );
}

/** 지난 30일 채우기: the server turns on the webhook's email.sent, then fills page by page until Resend's 30 days end. */
function Backfill({ onDone }: { onDone: () => void }) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setRunning(true); setError(null); setProgress("시작하는 중…");
    let cursor: string | null = null;
    let total = 0;
    try {
      for (;;) {
        const step: BackfillStep = await gtmCall<BackfillStep>("mail.backfill", { cursor });
        total += step.emails;
        if (step.webhook === "missing" || step.webhook === "failed") setError(`Resend 웹후크: ${step.webhookNote ?? "확인하지 못했어요"}`);
        setProgress(`${total.toLocaleString("en-US")}통 읽음${step.oldest ? ` · ${step.oldest.slice(5, 10).replace("-", "/")}까지` : ""}`);
        if (step.done || !step.cursor) break;
        cursor = step.cursor;
      }
      setProgress(`${total.toLocaleString("en-US")}통을 채웠어요`);
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "채우지 못했어요.");
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className={cx(card, "flex flex-wrap items-center gap-3 text-[13px]")}>
      <span>Resend 메일 기록이 30일 치가 안 돼요. Resend가 보관한 지난 30일 메일로 채울 수 있어요.</span>
      <Button onClick={() => { void run(); }} loading={running}>지난 30일 채우기</Button>
      {progress ? <span className={cx(muted, tabular)}>{progress}</span> : null}
      <ErrorNotice message={error} />
    </div>
  );
}

export default function MailStatusTab({ writes }: { writes: boolean }) {
  const [period, setPeriod] = useState<PeriodState>(initialPeriod);
  const input = periodInput(period);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["gtm-plays", "mail.status", input],
    queryFn: () => gtmCall<MailStatusView>("mail.status", input),
    placeholderData: keepPreviousData,
  });
  const view = query.data;
  return (
    <div className="flex flex-col gap-4 text-[13px] leading-[1.45]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[17px] font-bold">메일 현황</div>
          <div className={cx("text-[13px]", muted)}>하퍼가 보내는 모든 메일의 반송·스팸 신고·수신거부를 봅니다.</div>
        </div>
        <PeriodControl value={period} onChange={setPeriod} />
      </div>
      <ErrorNotice message={query.error instanceof Error ? query.error.message : null} />
      {!view ? <p className={cx("text-sm", muted)}>{query.isFetching ? "불러오는 중…" : null}</p> : (
        <div className={cx("flex flex-col gap-4 transition-opacity", query.isFetching && query.isPlaceholderData && "opacity-60")}>
          {view.backfillOffered && writes ? (
            <Backfill onDone={() => { void queryClient.invalidateQueries({ queryKey: ["gtm-plays", "mail.status"] }); }} />
          ) : null}
          <Matrix view={view} />
          <Trends view={view} />
          <FirstMails view={view.firstMails} />
        </div>
      )}
    </div>
  );
}
