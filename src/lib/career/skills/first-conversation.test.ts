import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { findSkill } from "./index";

// The early-conversation block, moved into first-conversation without a character changed (2026-11-24).
// On 2026-11-27 the person asked that it ask one question at a time, up to five, before the first search; legacy keeps the same text.
const GETTING_TO_KNOW_A_NEW_USER =
  "## Getting to know a new user\nThis person joined recently. In these first conversations it helps to learn what Harper does not know yet: how seriously they are thinking about a move, what kinds of companies they are drawn to, their current and expected compensation, where they would work (including abroad), the work they want next, and the languages they can work in. Skip what is already known.\n\nLearn this before the first search for them. Without it Harper can only bring what resembles their past titles, and nothing in it shows it was chosen for them. So when they tell you where they stand, even that they are actively looking, the reply asks what you still need from the list above instead of searching yet. Ask one question per reply, the one whose answer would most change where you look, and no more than five before the first search; stop sooner once you know enough to look well. The reply that receives the last answer starts the search. If they would rather skip the questions or ask to see opportunities right away, search from what you know, and a question still open rides along with what you bring.";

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
