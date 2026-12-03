import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { getEncoding } from "js-tiktoken";
import {
  SKILL_NAMES,
  HIDDEN_SKILL_NAMES,
  findSkill,
  listSkillFiles,
  listSkills,
  parseSkillMarkdown,
  readSkillFile,
  renderSkillBodies,
  renderSkillsIndex,
} from "./index";

const folder = path.join(process.cwd(), "src/lib/career/skills");
const tokens = (text: string) => getEncoding("o200k_base").encode(text).length;

test("all 16 skills load from their folders with valid frontmatter", () => {
  const skills = listSkills();
  assert.deepEqual(skills.map(skill => skill.name), [...SKILL_NAMES]);
  assert.equal(skills.length, 16);
  const folders = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  assert.deepEqual(folders.sort(), [...SKILL_NAMES, ...HIDDEN_SKILL_NAMES].sort());
  for (const skill of skills) {
    const markdown = readFileSync(path.join(folder, skill.name, "SKILL.md"), "utf8");
    assert.deepEqual(parseSkillMarkdown(markdown), { name: skill.name, description: skill.description, body: skill.body });
    // Agent Skills: a description says what and when, within 1,024 characters, on one line in the index.
    assert.ok(skill.description.length > 0 && skill.description.length <= 1024, skill.name);
    assert.doesNotMatch(skill.description, /\n/, skill.name);
    assert.doesNotMatch(skill.body, /^---/, skill.name);
    assert.match(skill.version, /^[0-9a-f]{12}$/, skill.name);
  }
});

test("each skill body stays within 5,000 o200k tokens", () => {
  for (const skill of listSkills()) {
    const count = tokens(skill.body);
    assert.ok(count <= 5_000, `${skill.name}: ${count} tokens`);
  }
});

test("every reference file on disk is registered and readable at its workspace path", () => {
  for (const name of SKILL_NAMES) {
    const directory = path.join(folder, name, "references");
    const onDisk = (() => {
      try {
        return readdirSync(directory).filter(file => !file.startsWith("."));
      } catch {
        return [];
      }
    })();
    const skill = findSkill(name)!;
    assert.deepEqual(Object.keys(skill.references).sort(), onDisk.map(file => `references/${file}`).sort(), name);
    for (const file of onDisk) {
      const text = readFileSync(path.join(directory, file), "utf8");
      assert.equal(skill.references[`references/${file}`], text);
      assert.equal(readSkillFile(`skills/${name}/references/${file}`), text);
    }
    assert.equal(readSkillFile(`/skills/${name}/SKILL.md`), readFileSync(path.join(folder, name, "SKILL.md"), "utf8"));
  }
  assert.equal(listSkillFiles().length, SKILL_NAMES.length + 5);
  assert.equal(readSkillFile("skills/unknown/SKILL.md"), undefined);
  assert.equal(readSkillFile("skills/resume/references/missing.md"), undefined);
  assert.equal(findSkill("unknown"), undefined);
});

test("the index is one stable line per skill under a short heading", () => {
  const index = renderSkillsIndex();
  assert.equal(index, renderSkillsIndex());
  const lines = index.split("\n");
  assert.equal(lines[0], "## Skills index");
  const entries = lines.filter(line => line.startsWith("- "));
  assert.deepEqual(entries, listSkills().map(skill => `- ${skill.name} — ${skill.description}`));
  assert.equal(lines.length, entries.length + 2);
});

test("developer skills are available for explicit rendering but absent from all workspace discovery", () => {
  for (const name of HIDDEN_SKILL_NAMES) {
    const markdown = readFileSync(path.join(folder, name, "SKILL.md"), "utf8");
    const skill = parseSkillMarkdown(markdown);
    assert.ok(renderSkillBodies([name]).includes(skill.body));
    assert.equal(findSkill(name), undefined);
    assert.equal(readSkillFile(`skills/${name}/SKILL.md`), undefined);
    assert.equal(readSkillFile(`/skills/${name}/SKILL.md`), undefined);
    assert.ok(!listSkillFiles().some(file => file.path.includes(name)));
    assert.ok(!renderSkillsIndex().includes(name));
  }
});

test("bodies render once each, in index order, marked with name and path", () => {
  const text = renderSkillBodies(["resume", "first-conversation", "resume"]);
  assert.equal(text.match(/<skill /g)?.length, 2);
  assert.ok(text.indexOf('name="first-conversation"') < text.indexOf('name="resume"'));
  assert.ok(text.startsWith(`<skill name="first-conversation" path="skills/first-conversation/SKILL.md">\n${findSkill("first-conversation")!.body}\n</skill>`));
  assert.equal(renderSkillBodies([]), "");
});

test("frontmatter accepts plain, quoted and block values and rejects what it cannot read", () => {
  const body = "\n# Title\n\nBody.\n";
  assert.deepEqual(parseSkillMarkdown(`---\nname: resume\ndescription: Plain text: with a colon # comment\n---${body}`),
    { name: "resume", description: "Plain text: with a colon", body: "# Title\n\nBody." });
  assert.equal(parseSkillMarkdown(`---\r\nname: 'resume'\r\ndescription: 'It''s quoted'\r\n---${body}`).description, "It's quoted");
  assert.equal(parseSkillMarkdown(`---\nname: resume\ndescription: "Say \\"when\\""\n---${body}`).description, 'Say "when"');
  assert.equal(parseSkillMarkdown(`---\nname: resume\ndescription: >-\n  Folded over\n  two lines.\nmetadata:\n  owner: team\n---${body}`).description,
    "Folded over two lines.");
  assert.equal(parseSkillMarkdown(`---\nname: resume\ndescription: |\n  Kept\n  lines.\n---${body}`).description, "Kept\nlines.");
  assert.throws(() => parseSkillMarkdown(`# No frontmatter${body}`), /frontmatter/);
  assert.throws(() => parseSkillMarkdown(`---\nname: not-a-skill\ndescription: x\n---${body}`), /unknown skill/);
  assert.throws(() => parseSkillMarkdown(`---\nname: resume\n---${body}`), /no description/);
  assert.throws(() => parseSkillMarkdown(`---\nname: resume\nname: resume\ndescription: x\n---${body}`), /twice/);
  assert.throws(() => parseSkillMarkdown(`---\nname: resume\ndescription: "open\n---${body}`), /unterminated/);
});
