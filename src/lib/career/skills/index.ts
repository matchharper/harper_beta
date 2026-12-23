/**
 * Skills: one folder per kind of work (docs/harper-redesign/implementation-plan-ko.md B3).
 * The index is always in the base input; a body goes in from the start when the runtime knows
 * the kind of work (preload.ts), and otherwise Harper reads it at skills/<name>/SKILL.md.
 */
export {
  SKILL_NAMES,
  CONNECTION_SKILL_NAMES,
  HIDDEN_SKILL_NAMES,
  findSkill,
  isSkillName,
  listSkillFiles,
  listSkills,
  parseSkillMarkdown,
  readSkillFile,
  renderSkillBodies,
  renderSkillsIndex,
  skillPath,
  type Skill,
  type SkillName,
} from "./registry";
export {
  AUX_SKILLS,
  EXTRA_SKILLS,
  SCENARIO_SKILLS,
  skillsForEvent,
  type SkillPreloadContext,
} from "./preload";
