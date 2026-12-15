import { movedItems } from "@/lib/resumes/movedItems";
import type { ResumeContent, ResumeEntry } from "@/lib/resumes/schema";

/**
 * What differs between two revisions of a resume, named by the blocks the outline draws. `ResumeOutline` marks each
 * block with the same key, so the page can light up what Harper just changed. Pure: no DOM, no React.
 */

const ENTRY_FIELDS = ["title", "organization", "period", "location", "description", "url"] as const;
export type ResumeEntryField = (typeof ENTRY_FIELDS)[number];

export const resumeBlockKey = {
  name: "basics/name",
  contact: "basics/contact",
  /** A section's heading. */
  section: (sectionKey: string) => `section/${sectionKey}`,
  /** A whole entry: new, moved, or something was taken out of it. */
  entry: (entryKey: string) => `entry/${entryKey}`,
  field: (entryKey: string, field: ResumeEntryField) => `entry/${entryKey}/${field}`,
  bullet: (entryKey: string, index: number) => `entry/${entryKey}/bullets/${index}`,
  skill: (skillKey: string) => `skill/${skillKey}`,
};

export const RESUME_SKILLS_SECTION = "skills";

export type ResumeEntryGroup = {
  /** Stable across revisions: the built-in section's name, or the added section's id. */
  key: string;
  title: string;
  /** Education and experience lead with the organization, as the PDF does. */
  organizationFirst: boolean;
  placement: "main" | "additional";
  entries: Array<{ key: string; entry: ResumeEntry }>;
};

/** An entry keeps its id across revisions; one saved without an id is known by its place. */
const entryKey = (entry: { id?: string }, sectionKey: string, index: number) =>
  entry.id ?? `${sectionKey}#${index}`;

/** The sections that hold entries, in the order the resume shows them (skills sit between main and additional). */
export function resumeEntryGroups(content: ResumeContent): ResumeEntryGroup[] {
  const ko = content.language === "ko";
  const group = (
    key: string,
    title: string,
    entries: ResumeEntry[],
    placement: ResumeEntryGroup["placement"],
    organizationFirst = false
  ): ResumeEntryGroup => ({
    key,
    title,
    organizationFirst,
    placement,
    entries: entries.map((entry, index) => ({ key: entryKey(entry, key, index), entry })),
  });
  return [
    group("education", ko ? "학력" : "Education", content.education ?? [], "main", true),
    group("experience", ko ? "경력" : "Experience", content.experience ?? [], "main", true),
    group("projects", ko ? "프로젝트" : "Projects", content.projects ?? [], "main"),
    group("extracurricular", ko ? "대외활동" : "Activities", content.extracurricular ?? [], "main"),
    ...(content.additional_sections ?? []).map((section, index) =>
      group(`additional/${section.id ?? `#${index}`}`, section.title, section.entries, "additional")
    ),
  ].filter((item) => item.entries.length > 0);
}

export function resumeSkillGroups(content: ResumeContent) {
  return (content.skills ?? []).map((skill, index) => ({
    key: entryKey(skill, RESUME_SKILLS_SECTION, index),
    skill,
  }));
}

export const resumeSkillsTitle = (content: ResumeContent) => (content.language === "ko" ? "기술" : "Skills");

/** By text, not by place: a line added on top must not mark every line below it. */
function compareTexts(before: readonly string[], after: readonly string[]) {
  const pool = new Map<string, number>();
  for (const text of before) pool.set(text, (pool.get(text) ?? 0) + 1);
  const written: number[] = [];
  after.forEach((text, index) => {
    const left = pool.get(text) ?? 0;
    if (left > 0) pool.set(text, left - 1);
    else written.push(index);
  });
  const dropped = [...pool.values()].reduce((sum, count) => sum + count, 0);
  return { written, dropped };
}

/**
 * For a document shown as a run of text blocks (a Markdown document's paragraphs, headings and lists): the
 * indexes of `after` whose text `before` did not have.
 */
export const writtenTextBlocks = (before: readonly string[], after: readonly string[]) =>
  compareTexts(before, after).written;

function entryChanges(key: string, before: ResumeEntry, after: ResumeEntry) {
  const changed: string[] = [];
  // Something taken out leaves nothing of its own to mark, so the entry is marked as a whole.
  let whole = false;
  for (const field of ENTRY_FIELDS) {
    const previous = before[field] ?? "";
    const next = after[field] ?? "";
    if (previous === next) continue;
    if (next) changed.push(resumeBlockKey.field(key, field));
    else whole = true;
  }
  const previousBullets = before.bullets ?? [];
  const nextBullets = after.bullets ?? [];
  const bullets = compareTexts(previousBullets, nextBullets);
  for (const index of bullets.written) changed.push(resumeBlockKey.bullet(key, index));
  if (bullets.dropped > bullets.written.length) whole = true;
  if (!bullets.written.length && !bullets.dropped && previousBullets.some((text, index) => text !== nextBullets[index]))
    whole = true;
  return whole ? [resumeBlockKey.entry(key)] : changed;
}

const contact = (content: ResumeContent) =>
  JSON.stringify([
    content.basics.email ?? "",
    content.basics.phone ?? "",
    content.basics.location ?? "",
    (content.basics.links ?? []).map((link) => [link.label, link.url]),
  ]);

/**
 * The blocks of `next` that differ from `previous`, in the order the resume shows them. Something removed marks
 * what held it: an entry for a field or bullet, a section heading for an entry. Empty when nothing visible changed.
 */
export function diffResume(previous: ResumeContent, next: ResumeContent): string[] {
  const changed: string[] = [];
  if (previous.basics.name !== next.basics.name) changed.push(resumeBlockKey.name);
  if (contact(previous) !== contact(next)) changed.push(resumeBlockKey.contact);

  const previousGroups = resumeEntryGroups(previous);
  const before = new Map<string, { sectionKey: string; entry: ResumeEntry }>();
  for (const group of previousGroups)
    for (const item of group.entries) before.set(item.key, { sectionKey: group.key, entry: item.entry });

  const groupChanges = (group: ResumeEntryGroup) => {
    const prior = previousGroups.find((item) => item.key === group.key);
    const priorKeys = prior?.entries.map((item) => item.key) ?? [];
    const keys = group.entries.map((item) => item.key);
    if (!prior || prior.title !== group.title || priorKeys.some((key) => !keys.includes(key)))
      changed.push(resumeBlockKey.section(group.key));
    const moved = movedItems(priorKeys, keys);
    for (const item of group.entries) {
      const old = before.get(item.key);
      if (!old || old.sectionKey !== group.key || moved.has(item.key)) changed.push(resumeBlockKey.entry(item.key));
      else changed.push(...entryChanges(item.key, old.entry, item.entry));
    }
  };

  const groups = resumeEntryGroups(next);
  groups.filter((group) => group.placement === "main").forEach(groupChanges);

  const previousSkills = resumeSkillGroups(previous);
  const skills = resumeSkillGroups(next);
  if (skills.length) {
    const priorKeys = previousSkills.map((item) => item.key);
    const keys = skills.map((item) => item.key);
    if (
      !previousSkills.length ||
      resumeSkillsTitle(previous) !== resumeSkillsTitle(next) ||
      priorKeys.some((key) => !keys.includes(key))
    )
      changed.push(resumeBlockKey.section(RESUME_SKILLS_SECTION));
    const moved = movedItems(priorKeys, keys);
    for (const item of skills) {
      const old = previousSkills.find((other) => other.key === item.key)?.skill;
      if (
        !old ||
        moved.has(item.key) ||
        old.title !== item.skill.title ||
        old.items.join("\u0000") !== item.skill.items.join("\u0000")
      )
        changed.push(resumeBlockKey.skill(item.key));
    }
  }

  groups.filter((group) => group.placement === "additional").forEach(groupChanges);
  return changed;
}
