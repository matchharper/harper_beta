import assert from "node:assert/strict";
import test from "node:test";
import { formatCompanyFill } from "./searchOutput";

test("a search says which companies near the top were brought up to date and which are still being gathered", () => {
  const numbers = new Map([["a", 3], ["b", 7], ["c", 20]]);
  const numberOf = (id: string) => numbers.get(id);
  assert.equal(formatCompanyFill(undefined, numberOf), "");
  assert.equal(formatCompanyFill({ ready: ["a", "b"], pending: ["c"], failed: [], deferred: ["d"], judgedAgain: 2 }, numberOf), [
    "Company overview and hiring signals brought up to date before ranking: [3] [7].",
    "Still being gathered, so judged with what was on record (a later search uses what is found): [20].",
    "Not gathered within this search's time, so judged with what was on record: 1 company.",
  ].join("\n"));
  // Without option numbers (no matching), a count.
  assert.equal(formatCompanyFill({ ready: [], pending: ["x", "y"] }, () => undefined),
    "Still being gathered, so judged with what was on record (a later search uses what is found): 2 companies.");
  assert.equal(formatCompanyFill({ error: "provider down" }, numberOf), "Company information near the top could not be updated: provider down");
});

test("each employer's overview and pension join its first option; the option lines keep their facts", async () => {
  const { withEmployerCards } = await import("./searchOutput");
  const card = (overview: string, pension = "") => ({ companyWorkspaceId: "", name: "", overview, sources: [] as string[], description: "", facts: "", pension,
    personal: "", site: "", topics: [] });
  const lines = withEmployerCards([
    "[1] Acme · Backend Engineer · 82 · new\n  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)\n  This person and the company: Memory [4]",
    "[2] Acme · Platform Engineer · 75\n  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)",
    "[3] Robo · company · 70\n  Warehouse robotics · open roles 2",
    "[4] Unknown · Data Engineer · 60",
  ], ["acme", "acme", "robo", undefined], new Map([
    ["acme", card("Acme builds payment APIs.", "National Pension (Korea): 132 enrolled employees as of 2026-10")],
    ["robo", card("")],
  ]));
  assert.equal(lines[0], [
    "[1] Acme · Backend Engineer · 82 · new", "  Acme builds payment APIs.", "  National Pension (Korea): 132 enrolled employees as of 2026-10",
    "  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)", "  This person and the company: Memory [4]",
  ].join("\n"));
  // The same employer's later option stays one compact entry; nothing to add leaves a line as it was.
  assert.equal(lines[1], "[2] Acme · Platform Engineer · 75\n  Seoul · team 120 (12 months +30/−10; as of 2026-11-01)");
  assert.equal(lines[2], "[3] Robo · company · 70\n  Warehouse robotics · open roles 2");
  assert.equal(lines[3], "[4] Unknown · Data Engineer · 60");
});
