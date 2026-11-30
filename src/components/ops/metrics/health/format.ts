import type { OpsTalentMetricInterval } from "@/lib/ops/talentMetrics";
import type { OpsMetricAnnotation, TalentHealthBucket } from "@/lib/ops/talentHealth";

/** Colors from the handoff's design rules: one green, a lighter green, gray for comparison, and status colors. */
export const HEALTH_COLORS = {
  accent: "#1D9E75",
  accentSoft: "#9FE1CB",
  bad: "#C0392B",
  comparison: "#B5B2AC",
  grid: "#EFEDE9",
  label: "#A3A3A3",
  memo: "#5F5E5A",
  memoLine: "#DAD6CF",
  warn: "#D97706",
  warnBar: "#E8A33A",
} as const;

export const UNIT_WORDS: Record<
  OpsTalentMetricInterval,
  { compare: string; last: string; name: string }
> = {
  day: { compare: "전일", last: "어제", name: "일" },
  month: { compare: "전월", last: "지난달", name: "월" },
  week: { compare: "전주", last: "지난주", name: "주" },
};

export function bucketLabel(bucketStart: string, interval: OpsTalentMetricInterval) {
  const [, month, day] = bucketStart.split("-");
  if (interval === "month") return `${Number(month)}월`;
  return `${month}/${day}`;
}

export function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return value.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
}

/** A rate (0–1) as a percent with one decimal. */
export function formatRate(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return `${(value * 100).toFixed(1)}%`;
}

export function formatSeconds(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  if (value < 60) return `${Math.round(value)}초`;
  const minutes = Math.floor(value / 60);
  const seconds = Math.round(value % 60);
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? `${hours}시간 ${minutes % 60}분` : `${hours}시간`;
  }
  return seconds ? `${minutes}분 ${seconds}초` : `${minutes}분`;
}

export type ValueFormat = "count" | "rate" | "seconds" | "decimal";

export function formatValue(value: number | null | undefined, format: ValueFormat) {
  if (format === "rate") return formatRate(value);
  if (format === "seconds") return formatSeconds(value);
  if (format === "decimal") {
    return value === null || value === undefined || !Number.isFinite(value) ? "" : value.toFixed(1);
  }
  return formatCount(value);
}

/** The change from the previous value: %p between rates, seconds between times, % between counts. */
export function formatDelta(
  current: number | null | undefined,
  previous: number | null | undefined,
  format: ValueFormat
) {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous)
  ) {
    return "";
  }
  const delta = current - previous;
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
  if (format === "rate") return `${sign}${Math.abs(delta * 100).toFixed(1)}%p`;
  if (format === "seconds") return `${sign}${formatSeconds(Math.abs(delta))}`;
  if (format === "decimal") return `${sign}${Math.abs(delta).toFixed(1)}`;
  return `${sign}${Math.abs(delta).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}`;
}

export function ratio(hits: number, base: number) {
  return base > 0 ? hits / base : null;
}

export function connections(bucket: TalentHealthBucket) {
  return bucket.externalConnections + bucket.internalConnections;
}

/** Index of the last finished bucket with a value, and the finished one before it with a value. */
export function lastFinished(values: Array<number | null>, partial: boolean[]) {
  let last = -1;
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (!partial[index] && values[index] !== null) {
      last = index;
      break;
    }
  }
  let previous = -1;
  for (let index = last - 1; index >= 0; index -= 1) {
    if (!partial[index] && values[index] !== null) {
      previous = index;
      break;
    }
  }
  return { last, previous };
}

/** Status of a value against its goal (handoff): r = value ÷ goal, or goal ÷ value when lower is better. */
export function goalStatus(r: number | null): "good" | "warn" | "bad" | null {
  if (r === null || !Number.isFinite(r)) return null;
  if (r >= 0.9) return "good";
  if (r >= 0.5) return "warn";
  return "bad";
}

export function statusColor(status: ReturnType<typeof goalStatus>, bar = false) {
  if (status === "good") return HEALTH_COLORS.accent;
  if (status === "warn") return bar ? HEALTH_COLORS.warnBar : HEALTH_COLORS.warn;
  if (status === "bad") return HEALTH_COLORS.bad;
  return undefined;
}

/** Which bucket each memo falls in: the bucket whose start is the last one on or before its date. */
export function annotationsByBucket(
  annotations: OpsMetricAnnotation[],
  bucketStarts: string[],
  periodEnd: string,
  scope: string
) {
  const grouped = new Map<number, OpsMetricAnnotation[]>();
  for (const annotation of annotations) {
    if (annotation.scope !== "all" && annotation.scope !== scope) continue;
    const index = bucketIndex(annotation.occurredOn, bucketStarts, periodEnd);
    if (index < 0) continue;
    grouped.set(index, [...(grouped.get(index) ?? []), annotation]);
  }
  return grouped;
}

export function bucketIndex(date: string, bucketStarts: string[], periodEnd: string) {
  if (!bucketStarts.length || date < bucketStarts[0] || date > periodEnd) return -1;
  for (let index = bucketStarts.length - 1; index >= 0; index -= 1) {
    if (date >= bucketStarts[index]) return index;
  }
  return -1;
}
