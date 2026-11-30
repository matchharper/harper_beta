import { useRef, useState, type ReactNode } from "react";
import {
  OPS_METRIC_ANNOTATION_KINDS,
  OPS_METRIC_ANNOTATION_SOURCES,
  type OpsMetricAnnotation,
} from "@/lib/ops/talentHealth";
import {
  formatDelta,
  formatSeconds,
  formatValue,
  HEALTH_COLORS,
  type ValueFormat,
} from "@/components/ops/metrics/health/format";

export type ChartSeries = {
  color: string;
  /** Hide the value label at the last point (a comparison line). */
  quiet?: boolean;
  name: string;
  values: Array<number | null>;
  /** Higher is worse (reply time, deletions): its rise is drawn red in the tooltip. */
  worseUp?: boolean;
};

type ChartFrameProps = {
  annotations: Map<number, OpsMetricAnnotation[]>;
  compareWord: string;
  /** More lines for the tooltip at a bucket. */
  extraTooltip?: (index: number) => ReactNode;
  format: ValueFormat;
  labels: string[];
  onAddAnnotation: (index: number) => void;
  onOpenAnnotations: () => void;
  partial: boolean[];
};

const WIDTH = 620;
const HEIGHT = 176;
const PAD = { bottom: 22, left: 44, right: 14, top: 26 };

function niceStep(raw: number) {
  const power = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const q = raw / power;
  return (q <= 1 ? 1 : q <= 2 ? 2 : q <= 5 ? 5 : 10) * power;
}

function axis(max: number, format: ValueFormat) {
  const raw = Math.max(max, format === "rate" ? 0.05 : 1);
  // Times tick in whole minutes once they pass three minutes.
  const step =
    format === "seconds" && raw > 180 ? 60 * niceStep(raw / 180) : niceStep(raw / 3);
  const top = Math.ceil((raw * 1.15) / step) * step;
  const ticks: number[] = [];
  for (let tick = 0; tick <= top + 1e-9; tick += step) ticks.push(tick);
  return { ticks, top };
}

function tickLabel(value: number, format: ValueFormat) {
  if (format === "rate") return `${Math.round(value * 100)}%`;
  if (format === "seconds") return value >= 60 ? `${Math.round(value / 60)}분` : `${value}초`;
  return value.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
}

function memoLines(list: OpsMetricAnnotation[]) {
  return list.map((annotation) => (
    <div className="mt-1.5 first:mt-0" key={annotation.id}>
      <span className="font-semibold">{annotation.occurredOn.slice(5).replace("-", "/")}</span>{" "}
      <span className="text-white/60">
        {OPS_METRIC_ANNOTATION_KINDS[annotation.kind] ?? annotation.kind},{" "}
        {annotation.source === "manual"
          ? annotation.createdByEmail?.split("@")[0] ?? "직접"
          : `자동, ${OPS_METRIC_ANNOTATION_SOURCES[annotation.source] ?? annotation.source}`}
      </span>
      {annotation.status === "needs_review" ? <span className="ml-1 text-[#F2C27A]">확인 필요</span> : null}
      <div>{annotation.title}</div>
      {annotation.note ? <div className="text-white/60">{annotation.note}</div> : null}
    </div>
  ));
}

type Hover = { index: number; kind: "bucket" | "memo"; width: number; x: number; y: number };

/**
 * The shared chart canvas: grid, x labels, memo marks, and a hover area per bucket. Hovering shows the values and the
 * change from the previous bucket; clicking adds a memo on that bucket's date.
 */
function ChartFrame({
  annotations,
  children,
  compareWord,
  extraTooltip,
  format,
  labels,
  max,
  onAddAnnotation,
  onOpenAnnotations,
  partial,
  series,
  xOf,
  yAxisGoal,
}: ChartFrameProps & {
  children: (y: (value: number) => number) => ReactNode;
  max: number;
  series: ChartSeries[];
  xOf: (index: number) => number;
  yAxisGoal?: number | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const { ticks, top } = axis(Math.max(max, yAxisGoal ?? 0), format);
  const y = (value: number) => HEIGHT - PAD.bottom - (value / top) * (HEIGHT - PAD.top - PAD.bottom);
  const count = labels.length;
  const every = Math.ceil(count / 8);
  const slot = (WIDTH - PAD.left - PAD.right) / Math.max(count, 1);

  const track = (event: React.MouseEvent, index: number, kind: Hover["kind"]) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setHover({ index, kind, width: box.width, x: event.clientX - box.left, y: event.clientY - box.top });
  };

  const tooltip = (() => {
    if (!hover) return null;
    if (hover.kind === "memo") return memoLines(annotations.get(hover.index) ?? []);
    const index = hover.index;
    const memos = annotations.get(index) ?? [];
    return (
      <>
        <div className="font-semibold">
          {labels[index]}
          {partial[index] ? " (진행 중)" : ""}
        </div>
        {series.map((item) => {
          const value = item.values[index];
          const previous = index > 0 && !partial[index] ? item.values[index - 1] : null;
          const delta = formatDelta(value, previous, format);
          const change = value !== null && previous !== null && previous !== undefined ? value - previous : 0;
          const worse = item.worseUp ? change > 0 : change < 0;
          return (
            <div key={item.name}>
              {item.name} {formatValue(value, format) || "없음"}
              {delta ? (
                <>
                  {" "}
                  <span className="text-white/60">{compareWord} 대비</span>{" "}
                  <span
                    className={
                      change === 0 ? "text-white/60" : worse ? "text-[#F09595]" : "text-[#5DCAA5]"
                    }
                  >
                    {delta}
                  </span>
                </>
              ) : null}
            </div>
          );
        })}
        {extraTooltip?.(index)}
        {memos.length ? (
          <div>
            <span className="text-white/60">메모</span>{" "}
            {memos.map((annotation) => annotation.title).join(", ")}
          </div>
        ) : null}
        <div className="text-white/60">누르면 이 날짜에 메모 추가</div>
      </>
    );
  })();

  return (
    <div className="relative" onMouseLeave={() => setHover(null)} ref={ref}>
      <svg className="block w-full" role="img" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line stroke={HEALTH_COLORS.grid} x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} />
            <text fill={HEALTH_COLORS.label} fontSize="10" textAnchor="end" x={PAD.left - 6} y={y(tick) + 4}>
              {tickLabel(tick, format)}
            </text>
          </g>
        ))}
        {yAxisGoal !== undefined && yAxisGoal !== null ? (
          <g>
            <line
              stroke="#8A8780"
              strokeDasharray="4 3"
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(yAxisGoal)}
              y2={y(yAxisGoal)}
            />
            <text fill="#8A8780" fontSize="10" textAnchor="end" x={WIDTH - PAD.right} y={y(yAxisGoal) - 4}>
              목표 {tickLabel(yAxisGoal, format)}
            </text>
          </g>
        ) : null}
        {Array.from(annotations.keys()).map((index) => (
          <line
            key={`memo-line-${index}`}
            stroke={HEALTH_COLORS.memoLine}
            strokeDasharray="2 3"
            x1={xOf(index)}
            x2={xOf(index)}
            y1={PAD.top - 2}
            y2={HEIGHT - PAD.bottom}
          />
        ))}
        {children(y)}
        {labels.map((label, index) =>
          index % every === 0 || index === count - 1 ? (
            <text
              fill={HEALTH_COLORS.label}
              fontSize="10"
              key={`label-${index}`}
              textAnchor="middle"
              x={xOf(index)}
              y={HEIGHT - 5}
            >
              {label}
            </text>
          ) : null
        )}
        {labels.map((_, index) => (
          <rect
            className="cursor-pointer"
            fill="transparent"
            height={HEIGHT - PAD.top - PAD.bottom}
            key={`hit-${index}`}
            onClick={() => onAddAnnotation(index)}
            onMouseMove={(event) => track(event, index, "bucket")}
            width={slot}
            x={xOf(index) - slot / 2}
            y={PAD.top}
          />
        ))}
        {Array.from(annotations.entries()).map(([index, list]) => {
          const review = list.some((annotation) => annotation.status === "needs_review");
          return (
            <g
              className="cursor-pointer"
              key={`memo-${index}`}
              onClick={onOpenAnnotations}
              onMouseMove={(event) => track(event, index, "memo")}
            >
              <circle
                cx={xOf(index)}
                cy={PAD.top - 10}
                fill={review ? "#fff" : HEALTH_COLORS.memo}
                r="7"
                stroke={HEALTH_COLORS.memo}
                strokeWidth="1.5"
              />
              <text
                fill={review ? HEALTH_COLORS.memo : "#fff"}
                fontSize="9"
                textAnchor="middle"
                x={xOf(index)}
                y={PAD.top - 7}
              >
                {list.length}
              </text>
            </g>
          );
        })}
      </svg>
      {hover && tooltip ? (
        <div
          className="pointer-events-none absolute z-20 max-w-[280px] rounded-md bg-[#1A1A1A] px-2.5 py-2 text-xs leading-5 text-white shadow-lg"
          style={{
            left: Math.min(hover.x + 12, hover.width - 200),
            top: hover.y + 14,
          }}
        >
          {tooltip}
        </div>
      ) : null}
    </div>
  );
}

function lineX(count: number) {
  return (index: number) =>
    PAD.left + (count <= 1 ? 0 : (index * (WIDTH - PAD.left - PAD.right)) / (count - 1));
}

export function HealthLineChart({
  goal,
  series,
  ...frame
}: ChartFrameProps & { goal?: number | null; series: ChartSeries[] }) {
  const count = frame.labels.length;
  const x = lineX(count);
  const values = series.flatMap((item) => item.values).filter((value): value is number => value !== null);
  return (
    <ChartFrame {...frame} max={Math.max(0, ...values)} series={series} xOf={x} yAxisGoal={goal}>
      {(y) =>
        series.map((item) => {
          let last = -1;
          for (let index = count - 1; index >= 0; index -= 1) {
            if (item.values[index] !== null && !frame.partial[index]) {
              last = index;
              break;
            }
          }
          return (
            <g key={item.name}>
              {item.values.map((value, index) => {
                const previous = item.values[index - 1];
                if (index === 0 || value === null || previous === null || previous === undefined) return null;
                return (
                  <line
                    key={`segment-${index}`}
                    stroke={item.color}
                    strokeDasharray={frame.partial[index] ? "4 3" : undefined}
                    strokeWidth="2"
                    x1={x(index - 1)}
                    x2={x(index)}
                    y1={y(previous)}
                    y2={y(value)}
                  />
                );
              })}
              {item.values.map((value, index) =>
                value === null ? null : (
                  <circle
                    cx={x(index)}
                    cy={y(value)}
                    fill={frame.partial[index] ? "#fff" : item.color}
                    key={`point-${index}`}
                    r={frame.partial[index] ? 2.5 : 2.2}
                    stroke={item.color}
                    strokeWidth="1.2"
                  />
                )
              )}
              {last >= 0 && !item.quiet ? (
                <text
                  fill={item.color}
                  fontSize="11"
                  fontWeight="600"
                  textAnchor={last > count - 3 ? "end" : "middle"}
                  x={x(last)}
                  y={y(item.values[last] as number) - 9}
                >
                  {formatValue(item.values[last], frame.format)}
                </text>
              ) : null}
            </g>
          );
        })
      }
    </ChartFrame>
  );
}

/** Two stacked series (외부 below, 내부 above), with the total over each bar. */
export function HealthStackedBars({
  lower,
  upper,
  ...frame
}: ChartFrameProps & { lower: ChartSeries; upper: ChartSeries }) {
  const count = frame.labels.length;
  const slot = (WIDTH - PAD.left - PAD.right) / Math.max(count, 1);
  const x = (index: number) => PAD.left + index * slot + slot / 2;
  const totals = lower.values.map((value, index) =>
    value === null && upper.values[index] === null ? null : (value ?? 0) + (upper.values[index] ?? 0)
  );
  const total: ChartSeries = { color: HEALTH_COLORS.accent, name: "연결", values: totals };
  return (
    <ChartFrame
      {...frame}
      max={Math.max(0, ...totals.filter((value): value is number => value !== null))}
      series={[total, lower, upper]}
      xOf={x}
    >
      {(y) =>
        totals.map((sum, index) => {
          if (sum === null) return null;
          const width = slot * 0.55;
          const left = x(index) - width / 2;
          const low = lower.values[index] ?? 0;
          const dashed = frame.partial[index];
          return (
            <g key={`bar-${index}`}>
              <rect
                fill={dashed ? "none" : lower.color}
                height={y(0) - y(low)}
                stroke={dashed ? lower.color : undefined}
                strokeDasharray={dashed ? "3 2" : undefined}
                width={width}
                x={left}
                y={y(low)}
              />
              <rect
                fill={dashed ? "none" : upper.color}
                height={y(low) - y(sum)}
                stroke={dashed ? upper.color : undefined}
                strokeDasharray={dashed ? "3 2" : undefined}
                width={width}
                x={left}
                y={y(sum)}
              />
              {sum && (count <= 18 || index % 2 === 0) ? (
                <text fill="#1A1A1A" fontSize="10" textAnchor="middle" x={x(index)} y={y(sum) - 4}>
                  {sum.toLocaleString("ko-KR")}
                </text>
              ) : null}
            </g>
          );
        })
      }
    </ChartFrame>
  );
}

export function replyTooltip(average: number | null, slowRate: number | null) {
  return (
    <div className="text-white/60">
      평균 {formatSeconds(average) || "없음"}, 3분 넘거나 없음{" "}
      {slowRate === null ? "없음" : `${(slowRate * 100).toFixed(1)}%`}
    </div>
  );
}
