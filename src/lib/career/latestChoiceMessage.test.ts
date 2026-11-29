import test from "node:test";
import assert from "node:assert/strict";
import type { CareerMessage } from "@/components/career/types";
import { choiceRepliesByMessageId, latestChoiceMessageIndex } from "./latestChoiceMessage";
import { extractCareerChoiceButtons } from "./choiceButtons";
const user = { id: 1, role: "user", content: "Switch roles" } as CareerMessage;
const answer = {
  id: 2,
  role: "assistant",
  content: "Shall we wrap up?",
} as CareerMessage;
test("latest answer choices stay available after simulation state and cards", () => {
  for (const key of [
    "simulationSession",
    "simulationAction",
    "simulation",
    "applicationStartOffer",
    "browserSession",
    "careerForm",
  ]) {
    const extra = {
      id: 3,
      role: "assistant",
      content: "",
      [key]: {},
    } as CareerMessage;
    assert.equal(latestChoiceMessageIndex([user, answer, extra]), 1);
    assert.equal(latestChoiceMessageIndex([user, answer, extra, user]), -1);
  }
  assert.equal(
    latestChoiceMessageIndex([user, answer, { ...answer, id: 4 }]),
    2
  );
  assert.equal(latestChoiceMessageIndex([]), -1);
});

test("a reply answers choices whose markers were written with Markdown escapes (#148)", () => {
  const offer = {
    id: 5,
    role: "assistant",
    content: String.raw`Which works?

\[\[CAREER\_CHOICE\_BUTTONS]]
{"choices":\["Yes","Not now"]}
\[\[/CAREER\_CHOICE\_BUTTONS]]`,
  } as CareerMessage;
  const reply = { id: 6, role: "user", content: "Yes" } as CareerMessage;
  // Chat shows the same buttons as for the plain block.
  assert.deepEqual(
    extractCareerChoiceButtons(offer.content),
    extractCareerChoiceButtons('Which works?\n\n[[CAREER_CHOICE_BUTTONS]]\n{"choices":["Yes","Not now"]}\n[[/CAREER_CHOICE_BUTTONS]]')
  );
  assert.equal(choiceRepliesByMessageId([user, offer, reply]).get("5"), "Yes");
  assert.equal(choiceRepliesByMessageId([user, answer, reply]).size, 0);
});
