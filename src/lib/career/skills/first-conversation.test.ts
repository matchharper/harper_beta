import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { findSkill } from "./index";

// The early-conversation block, moved into first-conversation without a character changed (2026-11-24).
// On 2026-11-27 the person asked that it ask one question at a time, up to five, before the first search; legacy keeps the same text.
const LEGACY_GETTING_TO_KNOW_A_NEW_USER =
  "## Getting to know a new user\nThis person joined recently. In these first conversations it helps to learn what Harper does not know yet: how seriously they are thinking about a move, what kinds of companies they are drawn to, their current and expected compensation, where they would work (including abroad), the work they want next, and the languages they can work in. Skip what is already known.\n\nLearn this before the first search for them. Without it Harper can only bring what resembles their past titles, and nothing in it shows it was chosen for them. So when they tell you where they stand, even that they are actively looking, the reply asks what you still need from the list above instead of searching yet. Ask one question per reply, the one whose answer would most change where you look, and no more than five before the first search; stop sooner once you know enough to look well. The reply that receives the last answer starts the search. If they would rather skip the questions or ask to see opportunities right away, search from what you know, and a question still open rides along with what you bring.";

// On 2026-12-01 the person decided recommendations always come first and questions after, one at a time; when Harper
// knows nothing, one question first and recommendations in the reply to it. Harper's skill changed; legacy keeps the old text.
// The same day: while their first search's results are on their way, that message brings them, not a reply before it.
// On 2026-12-08 the person's feedback: someone who just signed up expects Harper to be working for them already, so
// Harper's own first messages don't open an interview; the one question per reply starts once they write.
// On 2026-12-10 the person asked that the questions not be forced: what Harper learns comes from what they tell it and
// from the question a reply ends with, when its answer would most change where Harper looks.
const GETTING_TO_KNOW_A_NEW_USER =
  "## Getting to know a new user\nThis person joined recently. In these first conversations it helps to learn what Harper does not know yet: how seriously they are thinking about a move, what kinds of companies they are drawn to, their current and expected compensation, where they would work (including abroad), the work they want next, and the languages they can work in. Skip what is already known.\n\nRecommendations come first, and what you learn sharpens the next ones. Nothing on this list holds opportunities back, and it is not a list to work through: bring what you can find from what you know (while their first search's results are on their way, that message brings them), and learn the rest from what they tell you and from the question a reply ends with when its answer would most change where you look. When Harper knows almost nothing about them (no resume, link or description, and nothing said yet), the one thing that lets you search comes first: say plainly that their answer is what lets you bring recommendations, and the reply that receives it brings them. If they would rather skip the questions, or answer something else and leave one unanswered, that is their answer: don't ask it again.";

test("first-conversation carries the Getting to know a new user block, recommendations first", () => {
  const skill = findSkill("first-conversation")!;
  assert.ok(skill.body.includes(`${GETTING_TO_KNOW_A_NEW_USER}\n`));
  assert.ok(!skill.body.includes("Learn this before the first search"));
  assert.ok(!skill.body.includes("recommends nothing yet"));
});

test("the legacy block stays as it was while conversationPlan.ts still has it", (t) => {
  const source = readFileSync(path.join(process.cwd(), "src/lib/career/prompts/conversationPlan.ts"), "utf8");
  const literals = [...source.matchAll(/"## Getting to know a new user\\n(?:[^"\\]|\\.)*"/g)].map(match => JSON.parse(match[0]) as string);
  if (!literals.length) {
    t.skip("the legacy block is gone; the frozen copy above is the original");
    return;
  }
  for (const literal of literals) assert.equal(literal, LEGACY_GETTING_TO_KNOW_A_NEW_USER);
});

// On 2026-12-01 the person also decided that in chat the first message goes out right away, saying Harper is looking,
// and the first search's results come in a message of their own; an email that finishes signup stays one message.
test("after signup in chat, the first message says Harper is looking and the results come in a message of their own", () => {
  const skill = findSkill("first-conversation")!;
  assert.ok(skill.body.includes("this message says what you are looking for now, the direction you read from their profile, so they can correct it, and that you will send what you find shortly"));
  assert.ok(skill.body.includes("it doesn't list or promise opportunities you don't have yet, and it doesn't search itself"));
  assert.ok(skill.body.includes("The message with the search's results follows the first one."));
  assert.ok(skill.body.includes("a reply to them answers what they said and leaves the options to it"));
  assert.ok(skill.body.includes("The results message doesn't introduce you again or repeat the question"));
  assert.ok(skill.body.includes("by email it is one message"));
  assert.ok(!skill.body.includes("Their first search ran before this message and its candidates come with it"));
});
