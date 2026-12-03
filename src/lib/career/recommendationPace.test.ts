import "@/lib/llm/registerMarkdownText";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { harperPromptForVersion, RECOMMENDATION_SECTIONS } from "./prompts/mainPrompts";
import { renderReplyCheck } from "./events";
import { readSkillFile, renderSkillBodies, renderSkillsIndex } from "./skills";
import {
  CAREER_RECOMMENDATION_PACE_SNAPSHOTS,
  readCareerRecommendationPace,
  resolveCareerRecommendationPace,
  type CareerRecommendationSnapshotPace,
} from "./recommendationPace";

const PACES = Object.keys(CAREER_RECOMMENDATION_PACE_SNAPSHOTS) as CareerRecommendationSnapshotPace[];
const snapshot = (pace: CareerRecommendationSnapshotPace, file: string) =>
  readFileSync(path.join(__dirname, "prompts/snapshots", CAREER_RECOMMENDATION_PACE_SNAPSHOTS[pace], file), "utf8");
const RECOMMENDING_SKILLS = ["opportunity-search", "recommendation-writing"] as const;

/** `## ` sections by heading, each with its `###` subsections. */
function sections(markdown: string) {
  const parts = markdown.split(/\n(?=## )/);
  return new Map(parts.map(part => [part.split("\n")[0], part.trim()]));
}

test("only dev controls choose the balanced or thorough pace, and a stored payload keeps it", () => {
  for (const pace of PACES) {
    assert.equal(resolveCareerRecommendationPace(pace, false), "fast");
    assert.equal(resolveCareerRecommendationPace(pace, true), pace);
    assert.equal(readCareerRecommendationPace({ careerRecommendationPace: pace }), pace);
  }
  assert.equal(resolveCareerRecommendationPace("anything", true), "fast");
  assert.equal(readCareerRecommendationPace({}), "fast");
});

test("a snapshot pace takes harper.md's recommending sections from its snapshot and keeps the rest current", () => {
  const fast = sections(harperPromptForVersion("professional", "fast"));
  for (const pace of PACES) {
    const paced = sections(harperPromptForVersion("professional", pace));
    const old = sections(snapshot(pace, "harper.md"));
    assert.deepEqual([...paced.keys()], [...fast.keys()]);
    for (const [heading, text] of paced) {
      const recommending = (RECOMMENDATION_SECTIONS as readonly string[]).includes(heading);
      assert.equal(text, recommending ? old.get(heading) : fast.get(heading), `${pace}: ${heading}`);
    }
  }
});

test("friendly voice still applies on top of a snapshot pace", () => {
  for (const pace of PACES)
    assert.notEqual(harperPromptForVersion("friendly", pace), harperPromptForVersion("professional", pace));
});

test("the recommendation skills follow the pace in bodies, files and the index", () => {
  for (const pace of PACES) {
    const index = renderSkillsIndex(pace).split("\n");
    const oldIndex = snapshot(pace, "rendered/skills-index.md").split("\n");
    for (const name of RECOMMENDING_SKILLS) {
      const old = snapshot(pace, `skills/${name}/SKILL.md`);
      assert.equal(readSkillFile(`skills/${name}/SKILL.md`, pace), old);
      assert.ok(renderSkillBodies([name], pace).includes(old.replace(/^---[\s\S]*?\n---\n/, "").trim()));
      const line = (lines: string[]) => lines.find(entry => entry.startsWith(`- ${name} — `));
      assert.equal(line(index), line(oldIndex), `${pace}: ${name} in the skills index`);
    }
    // Other skills are the same in every pace.
    assert.equal(readSkillFile("skills/application/SKILL.md", pace), readSkillFile("skills/application/SKILL.md", "fast"));
  }
  // The fast pace reads the live opportunity-search skill, which has moved on from both snapshots.
  for (const pace of PACES)
    assert.notEqual(readSkillFile("skills/opportunity-search/SKILL.md", "fast"), snapshot(pace, "skills/opportunity-search/SKILL.md"));
});

test("the reply check follows the pace", () => {
  for (const pace of PACES) {
    for (const channel of ["web_chat", "email", "background"] as const) {
      assert.equal(renderReplyCheck(channel, pace), snapshot(pace, `rendered/reply-check/${channel}.md`).trim());
      assert.notEqual(renderReplyCheck(channel, "fast"), renderReplyCheck(channel, pace));
    }
    assert.equal(renderReplyCheck("voice", pace), "");
  }
});
