import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { AUX_SKILLS, EXTRA_SKILLS, SCENARIO_SKILLS, SKILL_NAMES, isSkillName, skillsForEvent } from "./index";

type Redesign = {
  components: Record<string, unknown>;
  scenarios: Record<string, { skills?: string[] }>;
  extras: Record<string, { skill?: string }>;
  aux: Record<string, { skill?: string }>;
};
const redesign = JSON.parse(
  readFileSync(path.join(process.cwd(), "src/lib/ops/careerLlmMap/redesign.json"), "utf8"),
) as Redesign;
const withSkill = <T>(table: Record<string, T>, pick: (row: T) => unknown) =>
  Object.fromEntries(Object.entries(table).filter(([, row]) => pick(row) !== undefined).map(([key, row]) => [key, pick(row)]));
const none = { firstContact: false, earlyConversation: false };

test("the preload table equals the skill columns of redesign.json", () => {
  assert.deepEqual(SCENARIO_SKILLS, withSkill(redesign.scenarios, row => row.skills));
  assert.deepEqual(EXTRA_SKILLS, withSkill(redesign.extras, row => row.skill));
  assert.deepEqual(AUX_SKILLS, withSkill(redesign.aux, row => row.skill));
  const designed = Object.keys(redesign.components).filter(key => key.startsWith("r:s:")).map(key => key.slice(4));
  assert.deepEqual(designed, [...SKILL_NAMES]);
  for (const name of [...Object.values(SCENARIO_SKILLS).flat(), ...Object.values(EXTRA_SKILLS), ...Object.values(AUX_SKILLS)])
    assert.ok(isSkillName(name), name);
});

test("the event's scenario, its extras and folded calls bring their skills", () => {
  assert.deepEqual(skillsForEvent({ kind: "periodic_run", scenario: "checkin" }, none), ["opportunity-search", "recommendation-writing", "proactive-contact"]);
  assert.deepEqual(skillsForEvent({ kind: "opportunity_feedback", scenario: "feedback_external" }, none), ["recommendation-writing"]);
  assert.deepEqual(skillsForEvent({ kind: "opportunity_feedback", scenario: "feedback_empty" }, none), ["opportunity-search"]);
  assert.deepEqual(skillsForEvent({ kind: "return", scenario: "return" }, none), ["first-conversation", "action-items"]);
  // A return with steps waiting on them also brings how to move them.
  assert.deepEqual(skillsForEvent({ kind: "return", scenario: "return" }, { ...none, extras: ["return_waiting"] }),
    ["first-conversation", "follow-through", "action-items"]);
  assert.deepEqual(skillsForEvent({ kind: "memory_review", scenario: "memory_review" }, none), ["action-items", "memory-review"]);
  assert.deepEqual(skillsForEvent({ kind: "application_event", scenario: "meeting_select" }, none), ["follow-through"]);
  assert.deepEqual(skillsForEvent({ kind: "user_message", scenario: "chat" }, { ...none, extras: ["coaching", "mock_plan"] }),
    ["interview", "career-coaching"]);
  assert.deepEqual(skillsForEvent({ kind: "user_message", scenario: "chat" }, none), []);
  assert.deepEqual(skillsForEvent({ kind: "user_message", scenario: "constructor" }, { ...none, extras: ["__proto__"] }), []);
});

test("first-conversation comes with the first contact, the early conversation and an unfinished signup", () => {
  const chat = { kind: "user_message", scenario: "chat" } as const;
  for (const context of [
    { ...none, firstContact: true },
    { ...none, earlyConversation: true },
    { ...none, signupUnfinished: true },
  ]) assert.deepEqual(skillsForEvent(chat, context), ["first-conversation"]);
  assert.deepEqual(
    skillsForEvent({ kind: "periodic_run", scenario: "checkin" }, { ...none, firstContact: true }),
    ["first-conversation", "opportunity-search", "recommendation-writing", "proactive-contact"],
  );
  // The message with their first search's results brings recommendations, and so does the first message after signup
  // when a saved search already holds options (Shaun 12/01): how to write them comes with both.
  for (const scenario of ["kickoff", "first_recommendations"] as const)
    assert.deepEqual(
      skillsForEvent({ kind: "first_contact", scenario }, { firstContact: true, earlyConversation: true, extras: ["onboarding_card"] }),
      ["first-conversation", "recommendation-writing"],
    );
  // A waiting introduction (daily check, 3 and 7 days) brings how to keep work moving through waits.
  assert.deepEqual(skillsForEvent({ kind: "daily_review", scenario: "introduction_waiting" }, none), ["follow-through"]);
});

test("a periodic run shown a stalled step brings that work's skills (redesign README 6.10)", () => {
  const none = { firstContact: false, earlyConversation: false };
  assert.deepEqual(skillsForEvent({ kind: "periodic_run", scenario: "checkin" }, { ...none, extras: ["stall_interested", "stall_interested_route", "stall_no_reply"] }),
    ["opportunity-search", "recommendation-writing", "opportunity-access", "application", "follow-through", "proactive-contact"].filter((name, index, all) => all.indexOf(name) === index)
      .sort((a, b) => SKILL_NAMES.indexOf(a as never) - SKILL_NAMES.indexOf(b as never)));
});
