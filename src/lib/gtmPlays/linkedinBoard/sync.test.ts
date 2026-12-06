import assert from "node:assert/strict";
import test from "node:test";
import { skippedReportDays, withSkippedDays } from "./model";
import { applyClosedRead, closeProject, foldRead, mergeProject, nameFromTitle, normalizeSlug, pageGroup } from "./sync";
import type { BoardProject } from "./types";

const facts = { roleId: "r", company: "A", shownAs: "A", anonymous: false, ab: false };
const first = mergeProject(null, {
  id: "1", project: "A - SWE", title: "SWE at A", body: "Build agents.", slug: "a-swe", posted: "2026-11-01",
  expires: "2026-12-01", listViews: 100, days: { "2026-11-01": [100, 5] },
}, "2026-11-01T12:00:00.000Z", facts);

test("the first read keeps the posting's text and its cumulative views", () => {
  assert.deepEqual(first.periods, [["2026-11-01", null]]);
  assert.deepEqual(first.content["2026-11-01"], { title: "SWE at A", body: "Build agents.", slug: "a-swe" });
  // The list's cumulative views, with the report's count of that UTC day as read in the same sync.
  assert.deepEqual(first.obs, [["2026-11-01T12:00:00.000Z", "2026-11-01", 100, 100]]);
  assert.deepEqual(first.events, []);
});

test("a new posting is a repost, an edit or another job, by what it shows", () => {
  const read = (title: string, body: string, slug: string) => mergeProject(first, {
    id: "1", project: "A - SWE", title, body, slug, posted: "2026-11-10", listViews: 3,
  }, "2026-11-10T12:00:00.000Z", facts);
  const same = read("SWE at A", "Build  agents.", "a-swe");
  assert.deepEqual(same.events, [{ d: "2026-11-10", kind: "repost", note: "내용 같음" }]);
  assert.deepEqual(same.periods, [["2026-11-01", "2026-11-10"], ["2026-11-10", null]]);
  assert.equal(read("Senior SWE at A", "Build agents.", "a-swe").events[0].kind, "edit");
  assert.equal(read("SWE at A", "Build agents and evals.", "a-swe").events[0].note, "본문 바뀜");
  assert.equal(read("PM at A", "Own the roadmap.", "a-pm").events[0].kind, "role");
});

test("an edit while the posting is open is dated the day it was seen, after the last read of its text", () => {
  const edited = mergeProject(first, {
    id: "1", project: "A - SWE", title: "SWE, Seoul at A", body: "Build agents.", posted: "2026-11-01",
  }, "2026-11-05T01:00:00.000Z", facts);
  // The text was last read on 11/1 (KST), so over a weekend without updates the edit is known only to that range.
  assert.deepEqual(edited.events, [{ d: "2026-11-05", kind: "edit", note: "게시 중 편집 (11/1–11/5 사이) · 직함: SWE at A → SWE, Seoul at A" }]);
  assert.equal(edited.content["2026-11-05"].title, "SWE, Seoul at A");
  assert.equal(edited.content["2026-11-01"].title, "SWE at A");
  assert.equal(edited.postReadAt, "2026-11-05T01:00:00.000Z");
  // Read again the same day: no range, and no second edit for the same text.
  const again = mergeProject(edited, {
    id: "1", project: "A - SWE", title: "SWE, Seoul at A", body: "Build agents.", posted: "2026-11-01",
  }, "2026-11-05T11:00:00.000Z", facts);
  assert.equal(again.events.length, 1);
});

test("a read that is only the start of the text waits for the next read: cut off, or the end deleted", () => {
  const full = "Build agents.\n\nWork with customers in Seoul. Equity and top-of-market pay.";
  const read = mergeProject(null, { id: "1", project: "A - SWE", title: "SWE at A", body: full, posted: "2026-11-01" },
    "2026-11-02T01:00:00.000Z", facts);
  const short = "Build agents. Work with";
  const cut = mergeProject(read, { id: "1", project: "A - SWE", title: "SWE at A", body: short, posted: "2026-11-01" },
    "2026-11-03T01:00:00.000Z", facts);
  assert.deepEqual(cut.events, []);
  assert.equal(cut.content["2026-11-01"].body, full);
  // Held back for the next read, which decides; the text is not taken as read.
  assert.deepEqual(cut.cutRead, { at: "2026-11-03T01:00:00.000Z", body: short });
  assert.equal(cut.postReadAt, read.postReadAt);
  // The full text again: it was a read before the page finished drawing.
  const full2 = mergeProject(cut, { id: "1", project: "A - SWE", title: "SWE at A", body: full, posted: "2026-11-01" },
    "2026-11-03T11:00:00.000Z", facts);
  assert.deepEqual([full2.events, full2.cutRead, full2.content["2026-11-01"].body], [[], null, full]);
  // A read without the text (the post did not read) keeps waiting.
  const noText = mergeProject(cut, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01" },
    "2026-11-03T11:00:00.000Z", facts);
  assert.deepEqual(noText.cutRead, cut.cutRead);
  // The same shorter text again, over a day without updates: the end was deleted, after the last full read (11/2) and
  // by the read that first saw it (11/3).
  const deleted = mergeProject(noText, { id: "1", project: "A - SWE", title: "SWE at A", body: short, posted: "2026-11-01" },
    "2026-11-05T01:00:00.000Z", facts);
  assert.deepEqual(deleted.events, [{ d: "2026-11-03", kind: "edit", note: "게시 중 편집 (11/2–11/3 사이) · 본문 뒷부분 지움" }]);
  assert.equal(deleted.content["2026-11-03"].body, short);
  assert.equal(deleted.content["2026-11-01"].body, full);
  assert.equal(deleted.cutRead, null);
  assert.equal(deleted.postReadAt, "2026-11-05T01:00:00.000Z");
  // Spacing and invisible characters are the same text.
  const spaced = mergeProject(read, { id: "1", project: "A - SWE", title: "SWE at A", body: ` ${full.replace(/ /g, "  ")}\u200b`, posted: "2026-11-01" },
    "2026-11-03T01:00:00.000Z", facts);
  assert.deepEqual(spaced.events, []);
  // A real change of the text is an edit.
  const changed = mergeProject(read, { id: "1", project: "A - SWE", title: "SWE at A", body: full.replace("Seoul", "Busan"), posted: "2026-11-01" },
    "2026-11-03T01:00:00.000Z", facts);
  assert.deepEqual(changed.events, [{ d: "2026-11-03", kind: "edit", note: "게시 중 편집 (11/2–11/3 사이) · 본문 바뀜" }]);
  assert.equal(changed.content["2026-11-03"].body, full.replace("Seoul", "Busan"));
  // So is a sentence added at the end.
  const added = mergeProject(read, { id: "1", project: "A - SWE", title: "SWE at A", body: `${full} Visa support.`, posted: "2026-11-01" },
    "2026-11-03T01:00:00.000Z", facts);
  assert.equal(added.events[0]?.note, "게시 중 편집 (11/2–11/3 사이) · 본문 바뀜");
});

test("a skipped day never hides a value read before; a complete read closes what it no longer lists", () => {
  const again = mergeProject(first, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", days: { "2026-11-01": null } },
    "2026-11-02T00:00:00.000Z", facts);
  assert.deepEqual(again.li["2026-11-01"], [100, 5]);
  const closed = closeProject(again, "2026-11-20T03:00:00.000Z");
  assert.equal(closed.status, "closed");
  assert.equal(closed.closedOn, "2026-11-20");
  assert.deepEqual(closed.periods, [["2026-11-01", "2026-11-20"]]);
});

test("a page with a role is real when LinkedIn shows the company's own name", () => {
  assert.equal(pageGroup({ roleId: null, shownAs: "Startups", company: null, anonymous: null }), "bundle");
  assert.equal(pageGroup({ roleId: "r", shownAs: "Acme", company: "Acme AI", anonymous: false }), "real");
  assert.equal(pageGroup({ roleId: "r", shownAs: "Fast-Growing AI Company", company: "Acme", anonymous: false }), "masked");
  // The role is set anonymous but the posting shows the company's own name.
  assert.equal(pageGroup({ roleId: "r", shownAs: "Acme", company: "Acme", anonymous: true }), "real");
});

test("a finished day that reads 0/0 or skipped in every project that has it, five or more, is a skipped day", () => {
  const p = (views: number, li: BoardProject["li"] = {}): Pick<BoardProject, "li" | "readAt"> => ({
    readAt: "2026-11-05T01:00:00.000Z",
    li: { "2026-11-02": [views, 1], "2026-11-03": [0, 0], "2026-11-05": [0, 0], ...li },
  });
  // 11/3 reads nothing everywhere (one project already stored it as skipped); 11/5 is still being counted.
  const board = [p(5), p(0), p(7), p(2, { "2026-11-03": null }), p(9)];
  assert.deepEqual([...skippedReportDays(board)], ["2026-11-03"]);
  // A quiet day for some projects is not skipped while another project counted views that day.
  assert.deepEqual([...skippedReportDays([...board, p(3, { "2026-11-03": [4, 0] })])], []);
  // Four projects cannot tell a skipped day from a quiet one.
  assert.deepEqual([...skippedReportDays(board.slice(0, 4))], []);
  // A project read on 11/3 itself was still counting 11/3: it does not vote.
  assert.deepEqual([...skippedReportDays([...board.slice(0, 4), { ...p(1), readAt: "2026-11-03T02:00:00.000Z" }])], []);
  const settled = withSkippedDays(board[0], new Set(["2026-11-03"]));
  assert.equal(settled.li["2026-11-03"], null);
  assert.deepEqual(settled.li["2026-11-02"], [5, 1]);
  assert.equal(withSkippedDays(board[0], new Set(["2026-11-04"])), board[0]);
});

test("a read of nothing never hides a count, but a skipped day can replace a 0/0, and 0/0 can come back", () => {
  const stored = mergeProject(first, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", days: { "2026-11-02": [0, 0], "2026-11-03": [8, 1] } },
    "2026-11-04T00:30:00.000Z", facts);
  const skipped = mergeProject(stored, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", days: { "2026-11-02": null, "2026-11-03": null } },
    "2026-11-05T00:30:00.000Z", facts);
  assert.equal(skipped.li["2026-11-02"], null);
  assert.deepEqual(skipped.li["2026-11-03"], [8, 1]);
  // Whether a 0/0 read of a skipped day is skipped is decided over the whole board after the merge.
  const again = mergeProject(skipped, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", days: { "2026-11-02": [0, 0] } },
    "2026-11-06T00:30:00.000Z", facts);
  assert.deepEqual(again.li["2026-11-02"], [0, 0]);
});

test("a read that brought the report sets the read time; the list's views keep the report's count of that day", () => {
  assert.equal(first.readAt, "2026-11-01T12:00:00.000Z");
  const read = mergeProject(first, {
    id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", listViews: 140, days: { "2026-11-02": [40, 2] },
  }, "2026-11-02T11:47:00.000Z", facts);
  assert.equal(read.readAt, "2026-11-02T11:47:00.000Z");
  assert.deepEqual(read.obs[1], ["2026-11-02T11:47:00.000Z", "2026-11-01", 140, 40]);
  // A list-only row (its report not read) keeps the old read time, and its views carry no count of the day.
  const listOnly = mergeProject(read, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", listViews: 150 },
    "2026-11-03T11:47:00.000Z", facts);
  assert.equal(listOnly.readAt, "2026-11-02T11:47:00.000Z");
  assert.deepEqual(listOnly.obs[2], ["2026-11-03T11:47:00.000Z", "2026-11-01", 150]);
});

test("an apply link's slug loses its query, hash and slashes", () => {
  assert.equal(normalizeSlug("a-pm?utm_source=linkedin&utm_content=1"), "a-pm");
  assert.equal(normalizeSlug("/a-pm/#top"), "a-pm");
  assert.equal(normalizeSlug("?x"), null);
  assert.equal(normalizeSlug(null), null);
  assert.equal(mergeProject(first, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-01", slug: "a-swe?utm_source=li" },
    "2026-11-02T00:00:00.000Z", facts).slug, "a-swe");
});

test("the name a posting shows comes from its LinkedIn title", () => {
  assert.equal(nameFromTitle("Site CTO, Thailand (7+ yrs): Build the Team at a $5B Enterprise AI Company"), "$5B Enterprise AI Company");
  assert.equal(nameFromTitle("Software Engineer, AI Agents at Acme (Seed-Backed), San Francisco"), "Acme");
  assert.equal(nameFromTitle("Product Designer, Seoul (4+ yrs) at acme — the agent that does things"), "acme");
  assert.equal(nameFromTitle("Frontend Engineer, Seoul"), null);
  const masked = mergeProject(null, { id: "9", project: "B", title: "PM, Seoul at a $5B AI Company", posted: "2026-11-01" },
    "2026-11-01T00:00:00.000Z", { roleId: "r", company: "Acme", shownAs: "Acme", anonymous: false, ab: false });
  assert.equal(masked.group, "masked");
  assert.equal(masked.shownAs, "$5B AI Company");
});

test("a read of one project cannot turn a skipped day back into 0, and repairs the rows that hold it as 0", () => {
  const stored = (id: string, day: [number, number] | null): BoardProject => ({
    ...mergeProject(null, { id, project: `P${id}`, title: `T${id}`, posted: "2026-11-01", days: { "2026-11-24": [9, 1], "2026-11-25": day, "2026-11-26": [7, 0] } },
      "2026-11-27T00:30:00.000Z", null),
  });
  // Four projects hold 11/25 as skipped, one (an older chunked read) as 0/0, one is closed and listed no more.
  const board = [stored("1", null), stored("2", null), stored("3", null), stored("4", null), stored("5", [0, 0]), { ...stored("6", [3, 0]), status: "closed" as const }];
  const fold = foldRead(board, [{ id: "1", project: "P1", title: "T1", posted: "2026-11-01", days: { "2026-11-25": [0, 0], "2026-11-28": [4, 1] } }],
    { observedAt: "2026-11-29T00:30:00.000Z", complete: false }, () => null);
  assert.deepEqual(fold.skipped, []); // the closed project counted views that day, so it is not a skipped day…
  const open = board.filter((p) => p.status === "open");
  const fold2 = foldRead(open, [{ id: "1", project: "P1", title: "T1", posted: "2026-11-01", days: { "2026-11-25": [0, 0], "2026-11-28": [4, 1] } }],
    { observedAt: "2026-11-29T00:30:00.000Z", complete: false }, () => null);
  assert.deepEqual(fold2.skipped, ["2026-11-25"]); // …among these five it is.
  const byId = new Map(fold2.rows.map((p) => [p.id, p]));
  assert.deepEqual([...byId.keys()].sort(), ["1", "5"]);
  assert.equal(byId.get("1")!.li["2026-11-25"], null);
  assert.equal(byId.get("1")!.readAt, "2026-11-29T00:30:00.000Z");
  assert.equal(byId.get("5")!.li["2026-11-25"], null);
  assert.equal(byId.get("5")!.readAt, "2026-11-27T00:30:00.000Z");
  // A whole-list read closes the open projects it does not list, and only those.
  const closing = foldRead(board, [], { observedAt: "2026-11-29T00:30:00.000Z", complete: true, openIds: ["1", "2", "3", "4"] }, () => null);
  assert.deepEqual(closing.closed, ["P5"]);
});

test("a report with every job closed sets the day LinkedIn closed it, its last days and keeps older postings", () => {
  const twoPostings = mergeProject(first, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-11-20" }, "2026-11-20T01:00:00.000Z", facts);
  assert.deepEqual(twoPostings.periods, [["2026-11-01", "2026-11-20"], ["2026-11-20", null]]);
  const listClosed = closeProject(twoPostings, "2026-12-06T02:00:00.000Z");
  assert.deepEqual([listClosed.closedOn, listClosed.closeChecked], ["2026-12-06", undefined]);
  const at = "2026-12-06T03:00:00.000Z";
  const checked = applyClosedRead(listClosed, { id: "1", days: { "2026-12-04": [40, 3], "2026-12-05": [0, 0] }, periods: [["2026-11-20", "2026-12-04"]] }, at);
  assert.deepEqual([checked.status, checked.closedOn, checked.closeChecked, checked.readAt], ["closed", "2026-12-04", true, at]);
  assert.deepEqual(checked.periods, [["2026-11-01", "2026-11-20"], ["2026-11-20", "2026-12-04"]]);
  assert.deepEqual(checked.li["2026-12-04"], [40, 3]);
  // A report that still shows an open job only adds its days: the list decides whether the project is open.
  const stillOpen = applyClosedRead(twoPostings, { id: "1", days: { "2026-11-21": [5, 0] }, periods: [["2026-11-20", null]] }, at);
  assert.deepEqual([stillOpen.status, stillOpen.closedOn, stillOpen.li["2026-11-21"]], ["open", null, [5, 0]]);
  // Read open again, a checked close loses its mark.
  const reopened = mergeProject(checked, { id: "1", project: "A - SWE", title: "SWE at A", posted: "2026-12-06" }, at, facts);
  assert.deepEqual([reopened.status, "closeChecked" in reopened], ["open", false]);
});

test("closed reads close on LinkedIn's day in any call, never a project the list shows open", () => {
  const p = (id: string) => mergeProject(null, { id, project: `P${id}`, title: `T${id}`, posted: "2026-11-01", days: { "2026-11-01": [3, 0] } }, "2026-11-01T03:00:00.000Z", null);
  const board = [p("1"), p("2"), p("3")];
  const ended = (id: string) => ({ id, days: { "2026-12-02": [1, 0] as [number, number] }, periods: [["2026-11-01", "2026-12-02"]] as Array<[string, string | null]> });
  // Not complete: a report with every job closed still closes its project (the report says so).
  const part = foldRead(board, [], { observedAt: "2026-12-06T03:00:00.000Z", complete: false, closedReads: [ended("2")] }, () => null);
  assert.deepEqual(part.closed, ["P2"]);
  assert.equal(part.board.find((x) => x.id === "2")!.closedOn, "2026-12-02");
  // Complete: the list closes 3 (on this day, marked) and its report moves the day; 1 is listed, so its report is ignored.
  const whole = foldRead(board, [], { observedAt: "2026-12-06T03:00:00.000Z", complete: true, openIds: ["1", "2"], closedReads: [ended("1"), ended("3")] }, () => null);
  assert.deepEqual(whole.closed, ["P3"]);
  const byId = new Map(whole.board.map((x) => [x.id, x]));
  assert.deepEqual([byId.get("1")!.status, byId.get("3")!.closedOn, byId.get("3")!.closeChecked], ["open", "2026-12-02", true]);
});
