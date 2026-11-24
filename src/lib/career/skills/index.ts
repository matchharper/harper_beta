/**
 * Skills: one folder per kind of work (docs/harper-redesign/implementation-plan-ko.md B3).
 * P0 stub. Package P1 implements the registry and preload table; SKILL.md bodies live in each folder.
 */
import type { HarperEvent } from "@/lib/career/harper/types";

export const SKILL_NAMES = [
  "first-conversation",
  "opportunity-search",
  "recommendation-writing",
  "company-research",
  "opportunity-access",
  "application",
  "resume",
  "outreach",
  "interview",
  "offer-decision",
  "career-coaching",
  "inbox-review",
  "follow-through",
  "proactive-contact",
] as const;

export type SkillName = (typeof SKILL_NAMES)[number];

export type Skill = {
  name: SkillName;
  description: string;
  body: string;
  references: Record<string, string>;
  version: string;
};

function notImplemented(name: string): never {
  throw new Error(`${name} is not implemented yet (skills package P1).`);
}

export function isSkillName(value: string): value is SkillName {
  return (SKILL_NAMES as readonly string[]).includes(value);
}

export function parseSkillMarkdown(_markdown: string): Pick<Skill, "name" | "description" | "body"> {
  return notImplemented("parseSkillMarkdown");
}

export function listSkills(): Skill[] {
  return notImplemented("listSkills");
}

export function findSkill(_name: string): Skill | undefined {
  return notImplemented("findSkill");
}

/** Always in the base input: one line per skill, name and when to use it. */
export function renderSkillsIndex(): string {
  return notImplemented("renderSkillsIndex");
}

export function renderSkillBodies(_names: readonly SkillName[]): string {
  return notImplemented("renderSkillBodies");
}

/** Skills put in the input from the start because the runtime knows the kind of work. */
export function skillsForEvent(
  _event: Pick<HarperEvent, "kind" | "scenario">,
  _context: { firstContact: boolean; earlyConversation: boolean; extras?: readonly string[] },
): SkillName[] {
  return notImplemented("skillsForEvent");
}
