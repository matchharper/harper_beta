import assert from "node:assert/strict";
import test from "node:test";
import { CAREER_DEV_SKILL, careerDevSkillsForMessages, resolveCareerDevSkill } from "./devSkill";

test("only an explicit authorized chat request selects the developer skill", () => {
  assert.equal(resolveCareerDevSkill(CAREER_DEV_SKILL, true, "chat"), CAREER_DEV_SKILL);
  for (const value of [undefined, null, true, "resume", `skills/${CAREER_DEV_SKILL}/SKILL.md`]) {
    assert.equal(resolveCareerDevSkill(value, true, "chat"), undefined);
  }
  assert.equal(resolveCareerDevSkill(CAREER_DEV_SKILL, false, "chat"), undefined);
  assert.equal(resolveCareerDevSkill(CAREER_DEV_SKILL, true, "voice"), undefined);
});

test("only the admitted user input carries invocation, including a batch received during a reply", () => {
  const selected = { role: "user", payload: { careerDevSkill: CAREER_DEV_SKILL } };
  assert.deepEqual(careerDevSkillsForMessages([selected, selected]), [CAREER_DEV_SKILL]);
  assert.deepEqual(careerDevSkillsForMessages([{ role: "user", payload: {} }, selected]), [CAREER_DEV_SKILL]);
  assert.deepEqual(careerDevSkillsForMessages([{ ...selected, role: "assistant" }]), []);
  assert.deepEqual(careerDevSkillsForMessages([{ role: "user", payload: { content: CAREER_DEV_SKILL } }]), []);
  assert.deepEqual(careerDevSkillsForMessages([{ role: "user" }]), []);
});
