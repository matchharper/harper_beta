/**
 * The read and context contract (research_notes/harper-agent-redesign/README.md "읽기와 맥락 계약").
 * One renderer for read, search and the row files, so a line number means the same everywhere.
 * Results carry facts only: the range shown, the whole size and the next position. They never
 * advise reading more.
 */
import { countCareerTokens } from "@/lib/career/modelInputFit";
import type { HarperRunKind } from "@/lib/career/harper/types";
import type { WorkspaceListing } from "./types";

/** One read: chat (Terra) 25,000 tokens, background (Haiku, priced up past 100K input) 10,000. */
export const READ_CAP_TOKENS: Record<HarperRunKind, number> = { chat: 25_000, background: 10_000 };
export const LIST_PAGE = 50;
export const SEARCH_DEFAULT = 10;
export const SEARCH_MAX = 50;
export const EXCERPT_CHARS = 500;
/** A longer line is shown as several numbered lines, so one long paragraph still pages (Gemini CLI, Claude Code). */
export const LINE_WRAP_CHARS = 2_000;

export const formatCount = (value: number) => value.toLocaleString("en-US");

/** "1 note", "3 notes". */
export const plural = (count: number, noun: string, nouns = `${noun}s`) => `${formatCount(count)} ${count === 1 ? noun : nouns}`;

/** The text as numbered lines: newline-separated, long lines folded near a space. */
export function displayLines(text: string): string[] {
  const source = text.replace(/\r\n?/g, "\n");
  if (!source) return [];
  const lines: string[] = [];
  for (const line of source.split("\n")) {
    if (line.length <= LINE_WRAP_CHARS) {
      lines.push(line);
      continue;
    }
    let rest = line;
    while (rest.length > LINE_WRAP_CHARS) {
      const space = rest.lastIndexOf(" ", LINE_WRAP_CHARS);
      let cut = space > LINE_WRAP_CHARS / 2 ? space + 1 : LINE_WRAP_CHARS;
      // Never split a surrogate pair.
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1] ?? "")) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    lines.push(rest);
  }
  // A trailing newline ends the last line; it does not open an empty one.
  if (source.endsWith("\n") && lines.at(-1) === "") lines.pop();
  return lines;
}

export function numberedLine(number: number, line: string, width: number) {
  return `${String(number).padStart(width)}\t${line}`;
}

export type FileWindow = {
  /** Numbered lines of the window. */
  text: string;
  /** The factual range line, or null when the whole file is shown. */
  header: string | null;
  startLine: number;
  endLine: number;
  totalLines: number;
  shownTokens: number;
  totalTokens: number;
  nextOffset: number | null;
};

export class ReadRangeError extends Error {}

/** Page ranges of a paged document: `[page N]` marker lines that `pagedText` writes. */
export function pageStarts(lines: readonly string[]) {
  const starts: number[] = [];
  lines.forEach((line, index) => {
    if (/^\[page \d+\]$/.test(line)) starts.push(index + 1);
  });
  return starts;
}

/** A document extracted with form feeds between pages, as numbered `[page N]` sections. */
export function pagedText(text: string) {
  const pages = text.replace(/\r\n?/g, "\n").split("\f");
  if (pages.length < 2) return { text, pages: undefined as number | undefined };
  return {
    text: pages.map((page, index) => `[page ${index + 1}]\n${page.replace(/^\n+|\n+$/g, "")}`).join("\n"),
    pages: pages.length,
  };
}

function parsePages(spec: string, total: number): [number, number] {
  const match = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(spec);
  if (!match) throw new ReadRangeError(`pages "${spec}" is not a page or a range such as 3-5.`);
  const first = Number(match[1]);
  const last = match[2] ? Number(match[2]) : first;
  if (first < 1 || last < first || first > total)
    throw new ReadRangeError(`pages ${spec} is outside this document's ${total} pages.`);
  return [first, Math.min(last, total)];
}

/**
 * The window of a file one read returns. Within the cap the whole file comes back; past it the
 * read starts at `offset` and stops before the line that would cross the cap.
 */
export function windowFile(args: {
  text: string;
  capTokens: number;
  offset?: number;
  limit?: number;
  pages?: string;
  /** A file that can't be edited and comes back whole needs no line numbers: nothing continues from or edits a line. */
  plainWhenWhole?: boolean;
}): FileWindow {
  const lines = displayLines(args.text);
  const total = lines.length;
  const width = String(Math.max(total, 1)).length;
  const numbered = lines.map((line, index) => numberedLine(index + 1, line, width));
  const totalTokens = total ? countCareerTokens(numbered.join("\n")) : 0;
  let start = 1;
  let rangeEnd = total;
  let pageNote = "";
  if (args.pages) {
    const starts = pageStarts(lines);
    if (!starts.length) throw new ReadRangeError("This file has no pages; read it by line offset.");
    const [first, last] = parsePages(args.pages, starts.length);
    start = starts[first - 1];
    rangeEnd = last < starts.length ? starts[last] - 1 : total;
    pageNote = first === last ? ` · page ${first} of ${starts.length}` : ` · pages ${first}–${last} of ${starts.length}`;
  }
  if (args.offset !== undefined && args.offset !== null) {
    const offset = Math.floor(Number(args.offset));
    if (!Number.isFinite(offset) || offset < 1) throw new ReadRangeError("offset is a line number from 1.");
    if (total && offset > total) throw new ReadRangeError(`offset ${offset} is past the end; the file has ${formatCount(total)} lines.`);
    start = Math.max(start, offset);
  }
  if (args.limit !== undefined && args.limit !== null) {
    const limit = Math.floor(Number(args.limit));
    if (!Number.isFinite(limit) || limit < 1) throw new ReadRangeError("limit is a positive number of lines.");
    rangeEnd = Math.min(rangeEnd, start + limit - 1);
  }
  if (!total) {
    return { text: "", header: null, startLine: 0, endLine: 0, totalLines: 0, shownTokens: 0, totalTokens: 0, nextOffset: null };
  }
  const whole = start === 1 && rangeEnd === total && totalTokens <= args.capTokens;
  let end = start - 1;
  let shownTokens = 0;
  if (whole) {
    end = total;
    shownTokens = totalTokens;
  } else {
    for (let line = start; line <= rangeEnd; line++) {
      const cost = countCareerTokens(`${numbered[line - 1]}\n`);
      // At least one line always comes back; one folded line is far below either cap.
      if (end >= start && shownTokens + cost > args.capTokens) break;
      shownTokens += cost;
      end = line;
    }
  }
  const nextOffset = end < total ? end + 1 : null;
  if (whole && args.plainWhenWhole) {
    return { text: args.text.replace(/\r\n/g, "\n").trimEnd(), header: null, startLine: 1, endLine: total, totalLines: total,
      shownTokens: totalTokens, totalTokens, nextOffset: null };
  }
  const header = start === 1 && end === total
    ? null
    : `lines ${formatCount(start)}–${formatCount(end)} of ${formatCount(total)}${pageNote} · ${formatCount(shownTokens)} of ${formatCount(totalTokens)} tokens${nextOffset ? ` · next offset ${formatCount(nextOffset)}` : ""}`;
  return {
    text: numbered.slice(start - 1, end).join("\n"),
    header,
    startLine: start,
    endLine: end,
    totalLines: total,
    shownTokens,
    totalTokens,
    nextOffset,
  };
}

/** Tokens of a file as a read would count them. */
export function fileTokens(text: string) {
  const lines = displayLines(text);
  if (!lines.length) return 0;
  const width = String(lines.length).length;
  return countCareerTokens(lines.map((line, index) => numberedLine(index + 1, line, width)).join("\n"));
}

/** Entries of one page of a listing that holds everything in memory. */
export function pageEntries<T>(all: readonly T[], cursor?: string | null, size = LIST_PAGE) {
  const offset = Math.max(0, Number.parseInt(cursor ?? "0", 10) || 0);
  const entries = all.slice(offset, offset + size);
  const next = offset + entries.length;
  return { entries, total: all.length, nextCursor: next < all.length ? String(next) : null };
}

/** Newest first; entries without a time keep their order after the dated ones. */
export function newestFirst<T extends { updatedAt: string | null }>(entries: readonly T[]) {
  return entries
    .map((entry, index) => ({ entry, index, time: entry.updatedAt ? Date.parse(entry.updatedAt) : NaN }))
    .sort((a, b) => {
      const at = Number.isFinite(a.time), bt = Number.isFinite(b.time);
      if (at && bt && a.time !== b.time) return b.time - a.time;
      if (at !== bt) return at ? -1 : 1;
      return a.index - b.index;
    })
    .map(item => item.entry);
}

export function renderListingLine(entry: WorkspaceListing, formatTime: (value: string) => string) {
  const parts = [entry.path];
  if (entry.kind === "folder") parts.push(entry.count !== undefined ? `folder · ${formatCount(entry.count)} ${entry.count === 1 ? "entry" : "entries"}` : "folder");
  // A file computed from records when read (search.md, candidates.md) has no size until then.
  else if (entry.tokens >= 0) parts.push(`${formatCount(entry.tokens)} tokens`);
  if (entry.pages) parts.push(`${entry.pages} pages`);
  if (entry.updatedAt) parts.push(formatTime(entry.updatedAt));
  if (entry.description) parts.push(entry.description.replace(/\s+/g, " ").trim());
  return `${entry.depth === 2 ? "  " : ""}${parts.join(" · ")}`;
}

export function renderListing(args: {
  folder: string;
  page: { entries: WorkspaceListing[]; total: number; nextCursor: string | null };
  cursor?: string | null;
  formatTime: (value: string) => string;
  /** Facts about the folder, above its entries. */
  header?: string;
  /** false for a folder listed in a fixed order (the root). */
  newestFirst?: boolean;
}) {
  const offset = Math.max(0, Number.parseInt(args.cursor ?? "0", 10) || 0);
  const { entries, total, nextCursor } = args.page;
  const name = args.folder || "/";
  const order = args.newestFirst === false ? "" : ", newest first";
  const head = !total
    ? `${name} · empty`
    : entries.length < total
      ? `${name} · ${formatCount(total)} entries · ${formatCount(offset + 1)}–${formatCount(offset + entries.length)} shown${order}${nextCursor ? ` · next cursor ${nextCursor}` : ""}`
      : `${name} · ${plural(total, "entry", "entries")}${order}`;
  return [head, args.header ?? "", ...entries.map(entry => renderListingLine(entry, args.formatTime))].filter(Boolean).join("\n");
}

/** The excerpt of a hit: the matched lines, cut around the first match. */
export function excerptOf(lines: readonly string[], terms: readonly string[]) {
  const joined = lines.join(" ").replace(/\s+/g, " ").trim();
  if (joined.length <= EXCERPT_CHARS) return joined;
  const lower = joined.toLowerCase();
  const first = terms.map(term => lower.indexOf(term)).filter(index => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, Math.min(first - Math.floor(EXCERPT_CHARS / 4), joined.length - EXCERPT_CHARS));
  const text = joined.slice(start, start + EXCERPT_CHARS);
  return `${start > 0 ? "…" : ""}${text}${start + EXCERPT_CHARS < joined.length ? "…" : ""}`;
}

/** A PostgREST `or` filter matching any query word in any column (ilike), or "" when no word is usable. */
export function ilikeAny(columns: readonly string[], query: string) {
  const words = queryTerms(query).words.map(word => word.replace(/[%_,()\\*"]/g, " ").trim()).filter(Boolean);
  return words.flatMap(word => columns.map(column => `${column}.ilike.%${word}%`)).join(",");
}

/** Search terms: lowercased words, with the whole phrase first when it has several words. */
export function queryTerms(query: string) {
  const phrase = query.toLowerCase().replace(/\s+/g, " ").trim();
  const words = [...new Set(phrase.split(" ").filter(word => word.length > 0))];
  return { phrase, words };
}

/**
 * Where the terms appear in a rendered file, as line ranges of the same renderer `read` uses.
 * Adjacent matched lines join one range; each range scores by the words it holds.
 */
export function locateMatches(text: string, query: string, options: { maxRanges?: number } = {}) {
  const { phrase, words } = queryTerms(query);
  if (!words.length) return [];
  const lines = displayLines(text);
  const matched = lines.map(line => {
    const lower = line.toLowerCase();
    const hits = words.filter(word => lower.includes(word)).length;
    return hits ? hits / words.length + (words.length > 1 && lower.includes(phrase) ? 1 : 0) : 0;
  });
  const ranges: Array<{ startLine: number; endLine: number; score: number; excerpt: string }> = [];
  for (let index = 0; index < lines.length; index++) {
    if (!matched[index]) continue;
    let end = index;
    // Matches one line apart (a title and its first paragraph) are one place.
    while (end + 1 < lines.length && (matched[end + 1] || (end + 2 < lines.length && !lines[end + 1].trim() && matched[end + 2]))) end += matched[end + 1] ? 1 : 2;
    const slice = lines.slice(index, end + 1);
    ranges.push({
      startLine: index + 1,
      endLine: end + 1,
      score: Math.max(...matched.slice(index, end + 1)),
      excerpt: excerptOf(slice, [phrase, ...words]),
    });
    index = end;
  }
  // Words may sit on different lines of one short file; the file still matches as a whole.
  const all = lines.join("\n").toLowerCase();
  const fileWords = words.filter(word => all.includes(word)).length;
  if (!ranges.length && fileWords === words.length && lines.length) {
    ranges.push({ startLine: 1, endLine: Math.min(lines.length, 3), score: 1, excerpt: excerptOf(lines.slice(0, 3), words) });
  }
  return ranges.sort((a, b) => b.score - a.score).slice(0, options.maxRanges ?? 3);
}
