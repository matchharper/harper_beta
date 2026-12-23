/**
 * The skills registry (docs/harper-redesign/implementation-plan-ko.md B3).
 * One folder per kind of work in the Agent Skills format (https://agentskills.io):
 * `<name>/SKILL.md` with `name` and `description` frontmatter, and longer material in
 * `<name>/references/`. Files are imported as text, so Next bundles them and tsx tests read
 * them from disk; a new reference file needs an import and an entry in SOURCES below.
 */
import "@/lib/llm/registerMarkdownText";
import { createHash } from "node:crypto";
import { CAREER_DEV_SKILL } from "../devSkill";
import { DEFAULT_CAREER_RECOMMENDATION_PACE, type CareerRecommendationPace, type CareerRecommendationSnapshotPace } from "../recommendationPace";
import THOROUGH_OPPORTUNITY_SEARCH from "../prompts/snapshots/2026-11-30/skills/opportunity-search/SKILL.md";
import THOROUGH_RECOMMENDATION_WRITING from "../prompts/snapshots/2026-11-30/skills/recommendation-writing/SKILL.md";
import BALANCED_OPPORTUNITY_SEARCH from "../prompts/snapshots/2026-12-01/skills/opportunity-search/SKILL.md";
import BALANCED_RECOMMENDATION_WRITING from "../prompts/snapshots/2026-12-01/skills/recommendation-writing/SKILL.md";
import TARGET_COMPANY_STRATEGY from "./target-company-strategy/SKILL.md";
import APPLICATION from "./application/SKILL.md";
import CAREER_COACHING from "./career-coaching/SKILL.md";
import CAREER_COACHING_TOPICS from "./career-coaching/references/topics.md";
import COMPANY_RESEARCH from "./company-research/SKILL.md";
import COMPANY_WRITEUP from "./company-research/references/company-writeup.md";
import FIRST_CONVERSATION from "./first-conversation/SKILL.md";
import FOLLOW_THROUGH from "./follow-through/SKILL.md";
import ACTION_ITEMS from "./action-items/SKILL.md";
import INBOX_REVIEW from "./inbox-review/SKILL.md";
import INTERVIEW from "./interview/SKILL.md";
import OFFER_DECISION from "./offer-decision/SKILL.md";
import OPPORTUNITY_ACCESS from "./opportunity-access/SKILL.md";
import PRACTITIONER_INSIGHTS from "./opportunity-access/references/practitioner-insights.md";
import OPPORTUNITY_SEARCH from "./opportunity-search/SKILL.md";
import OUTREACH from "./outreach/SKILL.md";
import PROACTIVE_CONTACT from "./proactive-contact/SKILL.md";
import MEMORY_REVIEW from "./memory-review/SKILL.md";
import RECOMMENDATION_WRITING from "./recommendation-writing/SKILL.md";
import WHAT_PEOPLE_MOVE_FOR from "./recommendation-writing/references/what-people-move-for.md";
import RESUME from "./resume/SKILL.md";
import STRONG_RESUME from "./resume/references/strong-resume.md";
import PEOPLE_REQUEST from "./people-request/SKILL.md";
import PEOPLE_SEARCH from "./people-search/SKILL.md";
import HIRING from "./hiring/SKILL.md";
import TEAM_AI_PROMPT from "./hiring/references/team-ai-prompt.md";
import HIRING_PEOPLE from "./hiring-people/SKILL.md";
import ASKS from "./asks/SKILL.md";
import ROOMS from "./rooms/SKILL.md";
import CATEGORIES from "./categories/SKILL.md";
import OUTSIDE_PEOPLE from "./outside-people/SKILL.md";
import { connectionsVariant } from "./connectionsVariant";

/** Index order. */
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
  "action-items",
  "proactive-contact",
  "memory-review",
] as const;

/**
 * Skills only a person with connections on has (src/lib/connections): listed after the ordinary ones in their
 * index, and absent from everyone else's index, workspace listing, search and read.
 */
export const CONNECTION_SKILL_NAMES = ["people-request", "hiring", "hiring-people", "asks", "rooms", "categories"] as const;

/**
 * Never exposed through the ordinary index, workspace listing, search or read. `outside-people` is read only by the
 * run that writes with someone who is not a member (harper/guestTurn.ts). `people-search` comes only with a run
 * without the person who asked (harper/input.ts): how Harper looks for people is not something a reply to them
 * should have at hand, because what a reply has at hand it says.
 */
export const HIDDEN_SKILL_NAMES = [CAREER_DEV_SKILL, "outside-people", "people-search"] as const;
const ALL_SKILL_NAMES = [...SKILL_NAMES, ...CONNECTION_SKILL_NAMES, ...HIDDEN_SKILL_NAMES] as const;
export type SkillName = (typeof ALL_SKILL_NAMES)[number];

export type Skill = {
  name: SkillName;
  description: string;
  /** SKILL.md without its frontmatter. */
  body: string;
  /** Path inside the skill folder (`references/topics.md`) → text. */
  references: Record<string, string>;
  /** Content hash of SKILL.md and its references. */
  version: string;
};

const SOURCES: Record<SkillName, { markdown: string; references?: Record<string, string> }> = {
  "target-company-strategy": { markdown: TARGET_COMPANY_STRATEGY },
  "first-conversation": { markdown: FIRST_CONVERSATION },
  "opportunity-search": { markdown: OPPORTUNITY_SEARCH },
  "recommendation-writing": {
    markdown: RECOMMENDATION_WRITING,
    references: { "references/what-people-move-for.md": WHAT_PEOPLE_MOVE_FOR },
  },
  "company-research": {
    markdown: COMPANY_RESEARCH,
    references: { "references/company-writeup.md": COMPANY_WRITEUP },
  },
  "opportunity-access": {
    markdown: OPPORTUNITY_ACCESS,
    references: { "references/practitioner-insights.md": PRACTITIONER_INSIGHTS },
  },
  application: { markdown: APPLICATION },
  resume: {
    markdown: RESUME,
    references: { "references/strong-resume.md": STRONG_RESUME },
  },
  outreach: { markdown: OUTREACH },
  interview: { markdown: INTERVIEW },
  "offer-decision": { markdown: OFFER_DECISION },
  "career-coaching": {
    markdown: CAREER_COACHING,
    references: { "references/topics.md": CAREER_COACHING_TOPICS },
  },
  "inbox-review": { markdown: INBOX_REVIEW },
  "follow-through": { markdown: FOLLOW_THROUGH },
  "action-items": { markdown: ACTION_ITEMS },
  "proactive-contact": { markdown: PROACTIVE_CONTACT },
  "memory-review": { markdown: MEMORY_REVIEW },
  "people-request": { markdown: PEOPLE_REQUEST },
  hiring: { markdown: HIRING, references: { "references/team-ai-prompt.md": TEAM_AI_PROMPT } },
  "hiring-people": { markdown: HIRING_PEOPLE },
  asks: { markdown: ASKS },
  rooms: { markdown: ROOMS },
  categories: { markdown: CATEGORIES },
  "outside-people": { markdown: OUTSIDE_PEOPLE },
  "people-search": { markdown: PEOPLE_SEARCH },
};

/**
 * The balanced and thorough recommendation paces (dev controls) read the text of the skills on recommending as it
 * stood on 2026-12-01 and 2026-11-30 (prompts/snapshots/<date>/skills); every other skill is the same in every pace.
 */
const SNAPSHOT_MARKDOWN: Record<CareerRecommendationSnapshotPace, Partial<Record<SkillName, string>>> = {
  balanced: {
    "opportunity-search": BALANCED_OPPORTUNITY_SEARCH,
    "recommendation-writing": BALANCED_RECOMMENDATION_WRITING,
  },
  thorough: {
    "opportunity-search": THOROUGH_OPPORTUNITY_SEARCH,
    "recommendation-writing": THOROUGH_RECOMMENDATION_WRITING,
  },
};

function sourceOf(name: SkillName, pace: CareerRecommendationPace, connections = false) {
  const source = SOURCES[name];
  const snapshot = pace === "fast" ? undefined : SNAPSHOT_MARKDOWN[pace][name];
  const markdown = snapshot ?? source.markdown;
  // A person with connections on meets a Harper that also brings paid work and people and finds people for them,
  // so their first conversation and what the default run is for are written differently (connectionsVariant.ts).
  return { ...source, markdown: connections ? connectionsVariant(name, markdown) : markdown };
}

export function isSkillName(value: string): value is SkillName {
  return (ALL_SKILL_NAMES as readonly string[]).includes(value);
}

/** Where `read` finds a skill in the workspace. Paths inside a body are relative to its folder. */
export function skillPath(name: SkillName) {
  return `skills/${name}/SKILL.md`;
}

const QUOTED_DOUBLE = /^"(?:[^"\\]|\\.)*"$/;
const QUOTED_SINGLE = /^'(?:[^']|'')*'$/;
const BLOCK_SCALAR = /^([|>])[+-]?$/;

/** One YAML scalar: plain, quoted, or a `|`/`>` block. A nested map or list (e.g. `metadata`) reads as "". */
function yamlScalar(raw: string, continuation: string[], key: string): string {
  const block = BLOCK_SCALAR.exec(raw);
  if (block) {
    const indent = Math.min(...continuation.filter(line => line.trim()).map(line => line.length - line.trimStart().length));
    const lines = continuation.map(line => line.slice(indent).trimEnd()).join("\n");
    return (block[1] === "|" ? lines : lines.replace(/([^\n])\n(?=[^\n])/g, "$1 ")).trim();
  }
  const first = continuation.find(line => line.trim()) ?? "";
  if (!raw && /^\s+(?:-\s|[\w"'-]+:(?:\s|$))/.test(first)) return "";
  const folded = [raw, ...continuation.map(line => line.trim())].filter(Boolean).join(" ");
  if (folded.startsWith('"')) {
    if (!QUOTED_DOUBLE.test(folded)) throw new Error(`frontmatter "${key}": unterminated double-quoted value`);
    return JSON.parse(folded) as string;
  }
  if (folded.startsWith("'")) {
    if (!QUOTED_SINGLE.test(folded)) throw new Error(`frontmatter "${key}": unterminated single-quoted value`);
    return folded.slice(1, -1).replace(/''/g, "'");
  }
  return folded.replace(/\s+#.*$/, "");
}

/** Top-level `key: value` pairs of a frontmatter block; indented lines belong to the key above. */
function parseFrontmatter(yaml: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const lines = yaml.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || line.startsWith("#")) continue;
    const entry = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(line);
    if (!entry) throw new Error(`frontmatter line ${index + 1} is not "key: value": ${line}`);
    const key = entry[1];
    if (Object.hasOwn(fields, key)) throw new Error(`frontmatter key "${key}" appears twice`);
    const continuation: string[] = [];
    while (index + 1 < lines.length && (/^\s/.test(lines[index + 1]) || !lines[index + 1].trim())) continuation.push(lines[++index]);
    while (continuation.length && !continuation[continuation.length - 1].trim()) continuation.pop();
    fields[key] = yamlScalar((entry[2] ?? "").trim(), continuation, key);
  }
  return fields;
}

export function parseSkillMarkdown(markdown: string): Pick<Skill, "name" | "description" | "body"> {
  const text = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!frontmatter) throw new Error("SKILL.md must open with YAML frontmatter between --- lines.");
  const fields = parseFrontmatter(frontmatter[1]);
  const name = (fields.name ?? "").trim();
  if (!isSkillName(name)) throw new Error(`SKILL.md frontmatter names an unknown skill: "${name}"`);
  const description = (fields.description ?? "").trim();
  if (!description) throw new Error(`skills/${name}/SKILL.md has no description.`);
  return { name, description, body: text.slice(frontmatter[0].length).trim() };
}

function contentVersion(markdown: string, references: Record<string, string>) {
  const hash = createHash("sha256").update(markdown);
  for (const path of Object.keys(references).sort()) hash.update(`\0${path}\0${references[path]}`);
  return hash.digest("hex").slice(0, 12);
}

const loaded = new Map<string, ReadonlyMap<SkillName, Skill>>();

function registry(pace: CareerRecommendationPace = DEFAULT_CAREER_RECOMMENDATION_PACE, connections = false): ReadonlyMap<SkillName, Skill> {
  const key = `${pace}|${connections}`;
  const cached = loaded.get(key);
  if (cached) return cached;
  const skills = new Map<SkillName, Skill>();
  for (const folder of ALL_SKILL_NAMES) {
    const { markdown, references = {} } = sourceOf(folder, pace, connections);
    const parsed = parseSkillMarkdown(markdown);
    if (parsed.name !== folder) throw new Error(`skills/${folder}/SKILL.md names itself "${parsed.name}".`);
    skills.set(folder, Object.freeze({
      ...parsed,
      references: Object.freeze({ ...references }),
      version: contentVersion(markdown, references),
    }));
  }
  loaded.set(key, skills);
  return skills;
}

/** The skills a person can list and read: the ordinary ones, and with `connections` the connection skills after them. */
function visibleNames(connections: boolean): readonly SkillName[] {
  return connections ? [...SKILL_NAMES, ...CONNECTION_SKILL_NAMES] : SKILL_NAMES;
}

export function listSkills(pace?: CareerRecommendationPace, connections = false): Skill[] {
  return visibleNames(connections).map(name => registry(pace, connections).get(name)!);
}

export function findSkill(name: string, pace?: CareerRecommendationPace, connections = false): Skill | undefined {
  return (visibleNames(connections) as readonly string[]).includes(name) ? registry(pace, connections).get(name as SkillName) : undefined;
}

/** Every skill file as the workspace shows it: `skills/<name>/SKILL.md` and its references. */
export function listSkillFiles(pace: CareerRecommendationPace = DEFAULT_CAREER_RECOMMENDATION_PACE, connections = false): Array<{ path: string; text: string }> {
  return listSkills(pace, connections).flatMap(skill => [
    { path: skillPath(skill.name), text: sourceOf(skill.name, pace, connections).markdown },
    ...Object.keys(skill.references).sort().map(path => ({ path: `skills/${skill.name}/${path}`, text: skill.references[path] })),
  ]);
}

/** A skill file by workspace path, or undefined when no such file exists. */
export function readSkillFile(path: string, pace?: CareerRecommendationPace, connections = false): string | undefined {
  const normalized = path.trim().replace(/^\.?\/+/, "");
  return listSkillFiles(pace, connections).find(file => file.path === normalized)?.text;
}

/** Always in the base input and identical on every call: one line per skill, name and when to use it. */
export function renderSkillsIndex(pace?: CareerRecommendationPace, connections = false): string {
  return [
    "## Skills index",
    "A skill's body is at skills/<name>/SKILL.md; paths inside a body are relative to its folder.",
    ...listSkills(pace, connections).map(skill => `- ${skill.name} — ${skill.description}`),
  ].join("\n");
}

/** Bodies of the given skills in index order, each marked with its name and path. */
export function renderSkillBodies(names: readonly SkillName[], pace?: CareerRecommendationPace, connections = false): string {
  const wanted = new Set(names);
  return [...registry(pace, connections).values()]
    .filter(skill => wanted.has(skill.name))
    .map(skill => `<skill name="${skill.name}" path="${skillPath(skill.name)}">\n${skill.body}\n</skill>`)
    .join("\n\n");
}
