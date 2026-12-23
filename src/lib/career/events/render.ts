/**
 * Renders the `event` block: what woke Harper, the facts that came with it, references, and the time
 * (docs/harper-redesign/implementation-plan-ko.md B4). An event is a fact, never the person's words or consent.
 */
import { formatLlmElapsed } from "@/lib/llm/promptDateTime";
import { normalizeCareerPromptTimeZone } from "@/lib/career/prompts/promptUtils";
import type { HarperEvent } from "@/lib/career/harper/types";

const INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * `YYYY-MM-DD HH:mm` in the given time zone (the person's, or Asia/Seoul when unknown), the same shape as
 * `formatLlmDateTime`. Builders and `renderEvent` take the same zone, so every time in one event reads alike.
 * Date-only values stay as they are; anything unreadable is an empty string.
 */
export function formatEventTime(value: unknown, timeZone?: string | null): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (!(value instanceof Date) && !INSTANT.test(text)) return "";
  const date = value instanceof Date ? value : new Date(text);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: normalizeCareerPromptTimeZone(timeZone),
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

/** The time with its weekday. Given the date alone, a model put "this Saturday" on the Sunday after it (2026-12-22). */
function formatNow(now: Date, zone: string) {
  return `${new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long" }).format(now)} ${formatEventTime(now, zone)} (${zone})`;
}

/** A time with how long ago it was, so the model does not work out the gap itself: `2026-11-20 14:03 (4 days ago)`. */
export function formatEventTimeAgo(value: unknown, now: Date, timeZone?: string | null): string {
  const time = formatEventTime(value, timeZone);
  if (!time) return "";
  const elapsed = formatLlmElapsed(value instanceof Date ? value : String(value ?? ""), now);
  return elapsed ? `${time} (${elapsed})` : time;
}

function bullet(text: string) {
  const [first = "", ...rest] = text.trim().split("\n");
  return [`- ${first}`, ...rest.map(line => (line.trim() ? `  ${line}` : ""))].join("\n");
}

/**
 * `What woke you:` one line, `Facts:` lines, `References:`, and `Now:` as the last line.
 * Multi-line facts (quoted source text, transcripts) are indented under their bullet.
 */
export function renderEvent(event: HarperEvent, now: Date, timeZone: string): string {
  const zone = normalizeCareerPromptTimeZone(timeZone);
  const observed = event.observedAt ? formatEventTime(event.observedAt, zone) : "";
  const facts = [
    ...(observed ? [`When: ${observed}`] : []),
    ...event.facts.map(fact => fact.trim()).filter(Boolean),
    // A background run's channel rules already say its reply isn't delivered; there, this line would read as "say nothing".
    ...(event.replyExpected || event.channel === "background" ? [] : ["No reply is required."]),
  ];
  const refs = [...new Set((event.refs ?? []).map(ref => ref.trim()).filter(Boolean))];
  return [
    `What woke you: ${event.summary.replace(/\s+/g, " ").trim()}`,
    ...(facts.length ? ["Facts:", ...facts.map(bullet)] : []),
    ...(refs.length ? ["References:", ...refs.map(bullet)] : []),
    `Now: ${formatNow(now, zone)}`,
  ].join("\n");
}
