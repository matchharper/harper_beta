/**
 * Files made of rows (USER.md, companies/, home.md, appointments.md). A row starts with a marker
 * such as `[m12 · 2026-11-20]`; indented lines continue it. An edit is applied to the rendered text
 * and the result is read back into rows: a missing marker deletes its row, a changed row is
 * updated, an unmarked line adds a row. Every change then goes through the row's own executor.
 */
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
export function parseRowText(text: string, layout: { preamble: string[]; sections: RowSection[]; idPattern: RegExp }) {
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
    if (/^\s/.test(raw) && current) {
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
    if (!old) throw new RowEditError(`${path} has no row ${row.id}. A marker names a row already in the file; a new row is a line without one.`);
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
