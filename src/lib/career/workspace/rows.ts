/**
 * Files made of rows (USER.md, companies/, home.md, appointments.md). A row starts with a marker
 * such as `[m12 · 2026-11-20]`; indented lines continue it. An edit is applied to the rendered text
 * and the result is read back into rows: a missing marker deletes its row, a changed row is
 * updated, an unmarked line adds a row. Every change then goes through the row's own executor.
 */
import { contentRevision } from "./paths";
import { displayLines } from "./readContract";

export type RowSection = { key: string; heading: string };

export type RowItem = {
  id: string;
  /** Text after the marker; further lines are written indented. */
  text: string;
  section: string;
  /** Facts inside the marker after the id (date, source), shown only. */
  meta?: string;
};

export type RowFileModel = {
  preamble: string[];
  sections: Array<RowSection & { rows: RowItem[]; /** A `> ` line under the heading that describes the section; not a row. */ note?: string }>;
};

export function rowMarker(row: Pick<RowItem, "id" | "meta">) {
  return `[${row.id}${row.meta ? ` · ${row.meta}` : ""}]`;
}

export function renderRowFile(model: RowFileModel) {
  const lines: string[] = [];
  let shown = 0;
  // Line numbers follow the read renderer, where a very long line folds into several.
  const push = (...items: string[]) => {
    for (const item of items) {
      lines.push(item);
      shown += Math.max(1, displayLines(item).length);
    }
  };
  push(...model.preamble);
  const rows: Array<{ id: string; startLine: number; endLine: number }> = [];
  for (const section of model.sections) {
    if (lines.length) push("");
    push(section.heading);
    if (section.note) push(`> ${section.note}`);
    for (const row of section.rows) {
      const [first = "", ...rest] = row.text.split("\n");
      const startLine = shown + 1;
      push(`${rowMarker(row)}${first ? ` ${first}` : ""}`, ...rest.map(line => `  ${line}`));
      rows.push({ id: row.id, startLine, endLine: shown });
    }
  }
  return { text: `${lines.join("\n")}\n`, rows };
}

export class RowEditError extends Error {}

/** Applies exact-match edits in order. `old: ""` appends; `new: ""` removes the match. */
export function applyTextEdits(text: string, edits: ReadonlyArray<{ old: string; new: string }>, path: string) {
  if (!edits.length) throw new RowEditError("edits is empty; give at least one {old, new}.");
  let current = text;
  edits.forEach((edit, index) => {
    const label = edits.length > 1 ? `Edit ${index + 1}` : "The edit";
    const oldText = typeof edit?.old === "string" ? edit.old : null;
    const newText = typeof edit?.new === "string" ? edit.new : null;
    if (oldText === null || newText === null) throw new RowEditError(`${label} needs both old and new as text.`);
    if (oldText === "") {
      if (!newText) throw new RowEditError(`${label} appends nothing: old and new are both empty.`);
      current = !current ? newText : current.endsWith("\n") ? `${current}${newText}` : `${current}\n${newText}`;
      if (!current.endsWith("\n")) current += "\n";
      return;
    }
    let count = 0;
    for (let at = current.indexOf(oldText); at >= 0; at = current.indexOf(oldText, at + oldText.length)) count++;
    if (count !== 1)
      throw new RowEditError(`${label}: old appears ${count} times in ${path}; it must appear exactly once.${count === 0 ? " Nothing was changed." : " Nothing was changed; include more of the surrounding text."}`);
    current = current.replace(oldText, () => newText);
  });
  return current;
}

export type ParsedRow = { id: string | null; section: string; text: string; line: number };

/**
 * Reads edited text back into rows. Lines before the first heading and the headings themselves
 * belong to the file; changing them is refused.
 */
export function parseRowText(text: string, layout: { preamble: string[]; sections: RowSection[]; idPattern: RegExp; fields?: readonly string[] }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const headings = new Map(layout.sections.map(section => [section.heading.trim(), section.key]));
  const seenHeadings = new Map<string, number>();
  const preamble: string[] = [];
  const rows: ParsedRow[] = [];
  let section: string | null = null;
  let current: ParsedRow | null = null;
  lines.forEach((raw, index) => {
    const line = raw.replace(/\s+$/, "");
    const heading = headings.get(line.trim());
    if (heading) {
      seenHeadings.set(heading, (seenHeadings.get(heading) ?? 0) + 1);
      section = heading;
      current = null;
      return;
    }
    if (section === null) {
      preamble.push(line);
      return;
    }
    if (!line.trim()) {
      return;
    }
    // A quoted line under a heading describes the section; it is not a row.
    if (/^>/.test(line.trim()) && !/^\s/.test(raw)) return;
    const marker = /^\[([^\]\s·]+)(?:\s*·[^\]]*)?\](?:\s(.*))?$/.exec(line);
    if (marker && layout.idPattern.test(marker[1])) {
      current = { id: marker[1], section, text: (marker[2] ?? "").trim(), line: index + 1 };
      rows.push(current);
      return;
    }
    if ((/^\s/.test(raw) || isFieldLine(line, layout.fields)) && current) {
      const row: ParsedRow = current;
      row.text = row.text ? `${row.text}\n${line.trim()}` : line.trim();
      return;
    }
    current = { id: null, section, text: line.trim().replace(/^[-*]\s+/, ""), line: index + 1 };
    rows.push(current);
  });
  const expected = layout.preamble.map(line => line.trim()).filter(Boolean).join("\n");
  const actual = preamble.map(line => line.trim()).filter(Boolean).join("\n");
  const problems: string[] = [];
  if (expected !== actual) problems.push("the lines above the first section heading are part of the file and stay as they are");
  for (const item of layout.sections) {
    const count = seenHeadings.get(item.key) ?? 0;
    if (count !== 1) problems.push(`the heading "${item.heading}" must appear once (it appears ${count} times)`);
  }
  return { rows, problems };
}

export type RowChanges<Old extends RowItem> = {
  deleted: Old[];
  updated: Array<{ old: Old; text: string; section: string }>;
  added: Array<{ text: string; section: string; line: number }>;
};

/** What an edited row file changes, by comparing parsed rows with the rows the file was rendered from. */
export function diffRows<Old extends RowItem>(oldRows: readonly Old[], parsed: readonly ParsedRow[], path: string): RowChanges<Old> {
  const byId = new Map(oldRows.map(row => [row.id, row]));
  const seen = new Set<string>();
  const changes: RowChanges<Old> = { deleted: [], updated: [], added: [] };
  for (const row of parsed) {
    if (row.id === null) {
      if (row.text.trim()) changes.added.push({ text: row.text.trim(), section: row.section, line: row.line });
      continue;
    }
    const old = byId.get(row.id);
    // A marker the file never had (one made up for a new line) adds the line as a new row.
    if (!old) {
      if (row.text.trim()) changes.added.push({ text: row.text.trim(), section: row.section, line: row.line });
      continue;
    }
    if (seen.has(row.id)) throw new RowEditError(`Row ${row.id} appears more than once in the edited ${path}.`);
    seen.add(row.id);
    const text = row.text.trim();
    if (!text) {
      changes.deleted.push(old);
      continue;
    }
    if (text !== old.text.trim() || row.section !== old.section) changes.updated.push({ old, text, section: row.section });
  }
  for (const row of oldRows) if (!seen.has(row.id)) changes.deleted.push(row);
  return changes;
}

/** A `key: value` line naming one of the file's fields belongs to the row above it, indented or not. */
const isFieldLine = (line: string, fields?: readonly string[]) =>
  Boolean(fields?.includes(/^([a-z][a-z ]*?):/i.exec(line.trim())?.[1].toLowerCase() ?? ""));

/** `key: value` fields of a row's continuation lines; other lines stay as free text. */
export function rowFields(text: string, names: readonly string[]) {
  const [first = "", ...rest] = text.split("\n");
  const fields: Record<string, string> = {};
  const free: string[] = [];
  const known = new Set(names);
  for (const line of rest) {
    const match = /^([a-z][a-z ]*?):\s*(.*)$/i.exec(line.trim());
    const name = match?.[1].toLowerCase();
    if (match && name && known.has(name)) fields[name] = fields[name] ? `${fields[name]}\n${match[2]}` : match[2];
    else if (line.trim()) free.push(line.trim());
  }
  return { title: first.trim(), fields, free };
}

/**
 * A whole text written to a row file, turned into the file's own layout so it goes through the same edit.
 * Titles, the file's own header lines and section notes are not rows; a known heading starts its section,
 * and lines before any heading go to `defaultSection`. A marked line names a row already in the file; an
 * unmarked line that repeats a row's text is that row. Without `replace` the written rows join the file
 * (a marked one changes its row); with it, the written rows are the whole file.
 */
export function writtenRowText(model: RowFileModel, items: readonly RowItem[], content: string, options: {
  idPattern: RegExp;
  fields?: readonly string[];
  replace: boolean;
  defaultSection?: string;
}) {
  const headingName = (line: string) => line.replace(/^\s*#+\s*/, "").trim().toLowerCase();
  const sectionOf = new Map(model.sections.map(section => [headingName(section.heading), section.key]));
  const header = new Set(model.preamble.map(line => line.trim()).filter(Boolean));
  type Written = { id: string | null; section: string; lines: string[] };
  const written: Written[] = [];
  let section = options.defaultSection ?? model.sections[0]?.key ?? "";
  let current: Written | null = null;
  for (const raw of content.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) continue;
    if (/^\s*#/.test(line)) {
      section = sectionOf.get(headingName(line)) ?? section;
      current = null;
      continue;
    }
    if (header.has(line.trim()) || /^>/.test(line)) continue;
    if ((/^\s/.test(raw) || isFieldLine(line, options.fields)) && current) {
      current.lines.push(line.trim());
      continue;
    }
    const marker = /^\[([^\]\s·]+)(?:\s*·[^\]]*)?\](?:\s(.*))?$/.exec(line.trim());
    // A marker names an existing row; one that names no row is a new row, as an edit takes it.
    current = marker && options.idPattern.test(marker[1]) && items.some(item => item.id === marker[1])
      ? { id: marker[1], section, lines: [(marker[2] ?? "").trim()] }
      : { id: null, section, lines: [(marker && options.idPattern.test(marker[1]) ? marker[2] ?? "" : line).trim().replace(/^[-*]\s+/, "")] };
    written.push(current);
  }
  const textOf = (entry: Written) => entry.lines.join("\n").trim();
  const named = new Set(written.flatMap(entry => entry.id ? [entry.id] : []));
  for (const entry of written) {
    if (entry.id) continue;
    const same = items.find(item => !named.has(item.id) && item.text.trim() === textOf(entry));
    if (!same) continue;
    entry.id = same.id;
    entry.section = same.section;
    named.add(same.id);
  }
  const rows = options.replace ? written : [
    ...items.map(item => written.find(entry => entry.id === item.id) ?? { id: item.id, section: item.section, lines: item.text.split("\n") }),
    ...written.filter(entry => !entry.id),
  ];
  const lines = [...model.preamble];
  for (const part of model.sections) {
    if (lines.length) lines.push("");
    lines.push(part.heading);
    if (part.note) lines.push(`> ${part.note}`);
    for (const entry of rows.filter(row => row.section === part.key)) {
      const [first = "", ...rest] = textOf(entry).split("\n");
      if (!entry.id && !first) continue;
      lines.push(entry.id ? `[${entry.id}]${first ? ` ${first}` : ""}` : first, ...rest.map(next => `  ${next}`));
    }
  }
  return `${lines.join("\n")}\n`;
}

/** A write of a row file as the one edit that turns the file as it is into the written text. */
export function rowWriteEdits(model: RowFileModel, items: readonly RowItem[], content: string, revision: string | null, path: string, options: {
  idPattern: RegExp;
  fields?: readonly string[];
  defaultSection?: string;
}) {
  const current = renderRowFile(model).text;
  if (revision !== null && contentRevision(current) !== revision)
    throw new RowEditError(`Nothing was saved: ${path} is at revision ${contentRevision(current)} now, not ${revision}.`);
  return [{ old: current, new: writtenRowText(model, items, content, { ...options, replace: revision !== null }) }];
}
