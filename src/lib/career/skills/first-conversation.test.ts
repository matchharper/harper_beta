import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { findSkill } from "./index";

// The early-conversation block of src/lib/career/prompts/conversationPlan.ts as of 2026-11-24.
// The person asked that it move into first-conversation without a single character changed.
const GETTING_TO_KNOW_A_NEW_USER =
  "## Getting to know a new user\nThis person joined recently. In these first conversations it helps to learn what Harper does not know yet: how seriously they are thinking about a move, what kinds of companies they are drawn to, their current and expected compensation, where they would work, the work they want next, and the languages they can work in. Skip what is already known, and ask where it fits the conversation rather than holding up what they came for.";

test("first-conversation carries the Getting to know a new user block verbatim", () => {
  const skill = findSkill("first-conversation")!;
  assert.ok(skill.body.includes(`${GETTING_TO_KNOW_A_NEW_USER}\n`));
});

test("the frozen block equals the legacy one while conversationPlan.ts still has it", (t) => {
  const source = readFileSync(path.join(process.cwd(), "src/lib/career/prompts/conversationPlan.ts"), "utf8");
  const literals = [...source.matchAll(/"## Getting to know a new user\\n(?:[^"\\]|\\.)*"/g)].map(match => JSON.parse(match[0]) as string);
  if (!literals.length) {
    t.skip("the legacy block is gone; the frozen copy above is the original");
    return;
  }
  for (const literal of literals) assert.equal(literal, GETTING_TO_KNOW_A_NEW_USER);
});
