import assert from "node:assert/strict";
import test from "node:test";
import {
  LINE_WRAP_CHARS,
  READ_CAP_TOKENS,
  displayLines,
  fileTokens,
  locateMatches,
  pagedText,
  pageEntries,
  renderListing,
  windowFile,
} from "./readContract";
import { applyTextEdits, diffRows, parseRowText, renderRowFile, RowEditError } from "./rows";
import { normalizePath, parseRecordName, slugify, uuidPrefixRange, zonedIso } from "./paths";
import { ledgerKey } from "./paths";

const lines = (count: number, width = 60) => Array.from({ length: count }, (_, index) => `line ${index + 1} ${"x".repeat(width)}`).join("\n");

test("a file within the cap comes back whole, numbered, without a range line", () => {
  const window = windowFile({ text: "first\nsecond\nthird\n", capTokens: READ_CAP_TOKENS.chat });
  assert.equal(window.header, null);
  assert.equal(window.text, "1\tfirst\n2\tsecond\n3\tthird");
  assert.equal(window.totalLines, 3);
  assert.equal(window.nextOffset, null);
});

test("a file over the cap returns its first window and one factual range line", () => {
  const text = lines(3000);
  const window = windowFile({ text, capTokens: READ_CAP_TOKENS.background });
  assert.ok(window.endLine < 3000);
  assert.ok(window.shownTokens <= READ_CAP_TOKENS.background);
  assert.match(window.header!, /^lines 1–[\d,]+ of 3,000 · [\d,]+ of [\d,]+ tokens · next offset [\d,]+$/);
  assert.equal(window.nextOffset, window.endLine + 1);
  assert.doesNotMatch(window.header!, /read|more|continue/i);
  const next = windowFile({ text, capTokens: READ_CAP_TOKENS.background, offset: window.nextOffset! });
  assert.equal(next.startLine, window.endLine + 1);
  assert.ok(next.text.startsWith(`${String(window.endLine + 1).padStart(4)}\t`));
  // The chat cap shows more of the same file than the background cap.
  assert.ok(windowFile({ text, capTokens: READ_CAP_TOKENS.chat }).endLine > window.endLine);
});

test("the last window ends the range line without a next offset", () => {
  const text = lines(3000);
  const window = windowFile({ text, capTokens: READ_CAP_TOKENS.chat, offset: 2990 });
  assert.equal(window.endLine, 3000);
  assert.equal(window.nextOffset, null);
  assert.match(window.header!, /^lines 2,990–3,000 of 3,000 · [\d,]+ of [\d,]+ tokens$/);
});

test("limit caps lines and an offset past the end is refused with the line count", () => {
  const text = lines(20);
  const window = windowFile({ text, capTokens: READ_CAP_TOKENS.chat, offset: 5, limit: 3 });
  assert.equal(window.startLine, 5);
  assert.equal(window.endLine, 7);
  assert.match(window.header!, /next offset 8/);
  assert.throws(() => windowFile({ text, capTokens: 1000, offset: 21 }), /past the end; the file has 20 lines/);
});

test("a very long line is folded into numbered lines so it still pages", () => {
  const paragraph = Array.from({ length: 3000 }, (_, index) => `word${index}`).join(" ");
  const shown = displayLines(paragraph);
  assert.ok(shown.length > 1);
  assert.ok(shown.every(line => line.length <= LINE_WRAP_CHARS));
  assert.equal(shown.join(""), paragraph);
  const window = windowFile({ text: paragraph, capTokens: 1_000 });
  assert.ok(window.endLine < shown.length);
  assert.match(window.header!, /of [\d,]+ · /);
});

test("a document with form feeds reads by page", () => {
  const paged = pagedText("intro page\fsecond page body\fthird page");
  assert.equal(paged.pages, 3);
  const window = windowFile({ text: paged.text, capTokens: 1000, pages: "2" });
  assert.match(window.text, /\[page 2\]/);
  assert.doesNotMatch(window.text, /\[page 3\]|intro/);
  assert.match(window.header!, /page 2 of 3/);
  assert.throws(() => windowFile({ text: paged.text, capTokens: 1000, pages: "5" }), /outside this document's 3 pages/);
  assert.equal(pagedText("no breaks").pages, undefined);
});

test("listings page at 50 with the total and the next cursor", () => {
  const entries = Array.from({ length: 120 }, (_, index) => ({ path: `notes/n${index}.md`, kind: "file" as const, tokens: 10, updatedAt: null, description: `note ${index}` }));
  const first = pageEntries(entries);
  assert.equal(first.entries.length, 50);
  assert.equal(first.nextCursor, "50");
  const text = renderListing({ folder: "notes/", page: first, formatTime: value => value });
  assert.match(text.split("\n")[0], /^notes\/ · 120 entries · 1–50 shown, newest first · next cursor 50$/);
  const last = pageEntries(entries, "100");
  assert.equal(last.entries.length, 20);
  assert.equal(last.nextCursor, null);
});

test("search locations use the read line numbers", () => {
  const text = "# Title\nnothing here\n결제 시스템을 4년 맡았다\nother\n결제 팀 리드";
  const ranges = locateMatches(text, "결제");
  assert.deepEqual(ranges.map(range => [range.startLine, range.endLine]).sort(), [[3, 3], [5, 5]]);
  assert.ok(ranges.every(range => range.excerpt.includes("결제")));
});

test("edits match exactly once, append with empty old and delete with empty new", () => {
  assert.equal(applyTextEdits("a\nb\n", [{ old: "b", new: "c" }], "f"), "a\nc\n");
  assert.equal(applyTextEdits("a\n", [{ old: "", new: "b" }], "f"), "a\nb\n");
  assert.equal(applyTextEdits("a\nb\n", [{ old: "b\n", new: "" }], "f"), "a\n");
  assert.throws(() => applyTextEdits("a\na\n", [{ old: "a", new: "b" }], "f"), (error: unknown) =>
    error instanceof RowEditError && /appears 2 times in f/.test(error.message));
  assert.throws(() => applyTextEdits("a\n", [{ old: "zzz", new: "b" }], "f"), /appears 0 times/);
  // All or nothing: the second edit fails, so the first is not applied either.
  assert.throws(() => applyTextEdits("a\nb\n", [{ old: "a", new: "x" }, { old: "q", new: "y" }], "f"), /Edit 2/);
});

test("row files read back: removed markers delete, changed text updates, plain lines add", () => {
  const model = {
    preamble: ["# USER.md"],
    sections: [
      { key: "brief", heading: "## Brief", note: "Conditions.", rows: [{ id: "b1", text: "Role: PM", section: "brief", meta: "2026-11-20" }] },
      { key: "memory1", heading: "## Memory · continuity", rows: [
        { id: "m2", text: "Likes tea", section: "memory1" },
        { id: "m3", text: "First line\nsecond line", section: "memory1" },
      ] },
    ],
  };
  const rendered = renderRowFile(model);
  assert.match(rendered.text, /\[m3\] First line\n  second line/);
  assert.deepEqual(rendered.rows.find(row => row.id === "m3"), { id: "m3", startLine: 9, endLine: 10 });
  const edited = applyTextEdits(rendered.text, [
    { old: "[m2] Likes tea\n", new: "" },
    { old: "Role: PM", new: "Role: Product lead" },
    { old: "", new: "Moved to Seoul in 2025" },
  ], "USER.md");
  const parsed = parseRowText(edited, { preamble: model.preamble, sections: model.sections, idPattern: /^[bm]\d+$/ });
  assert.deepEqual(parsed.problems, []);
  const diff = diffRows(model.sections.flatMap(section => section.rows), parsed.rows, "USER.md");
  assert.deepEqual(diff.deleted.map(row => row.id), ["m2"]);
  assert.deepEqual(diff.updated.map(change => [change.old.id, change.text]), [["b1", "Role: Product lead"]]);
  assert.deepEqual(diff.added.map(row => [row.text, row.section]), [["Moved to Seoul in 2025", "memory1"]]);
  const emptied = parseRowText(rendered.text.replace("[m2] Likes tea", "[m2 · 2026-11-20]"), { preamble: model.preamble, sections: model.sections, idPattern: /^[bm]\d+$/ });
  assert.deepEqual(diffRows(model.sections.flatMap(section => section.rows), emptied.rows, "USER.md").deleted.map(row => row.id), ["m2"]);
  const broken = parseRowText(rendered.text.replace("## Brief\n", ""), { preamble: model.preamble, sections: model.sections, idPattern: /^[bm]\d+$/ });
  assert.match(broken.problems.join(";"), /## Brief/);
  // A marker the file never had adds its line as a new row.
  assert.deepEqual(diffRows(model.sections.flatMap(section => section.rows), [{ id: "m9", section: "memory1", text: "x", line: 1 }], "USER.md").added,
    [{ text: "x", section: "memory1", line: 1 }]);
});

test("paths: revisions, slugs, record names and ledger keys", () => {
  assert.deepEqual(normalizePath("/HARPER.md@7"), { path: "HARPER.md", folder: false, revision: "7" });
  assert.deepEqual(normalizePath("goals/"), { path: "goals/", folder: true, revision: null });
  assert.deepEqual(normalizePath(""), { path: "", folder: true, revision: null });
  assert.throws(() => normalizePath("../etc"), /leaves the workspace/);
  assert.equal(slugify("LLM 백엔드 이직!"), "llm-백엔드-이직");
  assert.deepEqual(parseRecordName("llm-백엔드--3f2a9c1b.md"), { slug: "llm-백엔드", id: "3f2a9c1b" });
  assert.deepEqual(parseRecordName("new-goal"), { slug: "new-goal", id: null });
  assert.deepEqual(uuidPrefixRange("3f2a9c1b"), ["3f2a9c1b-0000-0000-0000-000000000000", "3f2a9c1b-ffff-ffff-ffff-ffffffffffff"]);
  assert.equal(ledgerKey("goals/old-title--3f2a9c1b/GOAL.md"), ledgerKey("goals/new-title--3f2a9c1b/GOAL.md"));
  assert.equal(ledgerKey("goals/g--11111111/notes/x--abcd1234.md"), ledgerKey("notes/y--abcd1234.md"));
  assert.equal(zonedIso("2026-11-26 14:00", "Asia/Seoul"), "2026-11-26T14:00:00+09:00");
  assert.equal(zonedIso("2026-07-01 09:30", "America/New_York"), "2026-07-01T09:30:00-04:00");
  assert.ok(fileTokens("hello world") > 0);
});
