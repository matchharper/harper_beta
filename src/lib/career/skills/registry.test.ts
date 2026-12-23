import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { getEncoding } from "js-tiktoken";
import {
  SKILL_NAMES,
  CONNECTION_SKILL_NAMES,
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
  assert.deepEqual(folders.sort(), [...SKILL_NAMES, ...CONNECTION_SKILL_NAMES, ...HIDDEN_SKILL_NAMES].sort());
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

test("connection skills exist only for a person with connections on, after the ordinary ones", () => {
  // Without connections nothing shows them: the index, the listing, a read by path and a lookup by name.
  for (const name of CONNECTION_SKILL_NAMES) {
    assert.equal(findSkill(name), undefined);
    assert.equal(readSkillFile(`skills/${name}/SKILL.md`), undefined);
    assert.ok(!listSkillFiles().some(file => file.path.startsWith(`skills/${name}/`)));
    assert.ok(!renderSkillsIndex().includes(`- ${name} — `));
  }
  const skills = listSkills(undefined, true);
  assert.deepEqual(skills.map(skill => skill.name), [...SKILL_NAMES, ...CONNECTION_SKILL_NAMES]);
  // Their index is the ordinary one with three lines after it.
  const index = renderSkillsIndex(undefined, true);
  assert.ok(index.startsWith(`${renderSkillsIndex()}\n- ${CONNECTION_SKILL_NAMES[0]} — `));
  for (const name of CONNECTION_SKILL_NAMES) {
    const markdown = readFileSync(path.join(folder, name, "SKILL.md"), "utf8");
    const skill = findSkill(name, undefined, true)!;
    assert.deepEqual(parseSkillMarkdown(markdown), { name, description: skill.description, body: skill.body });
    assert.equal(readSkillFile(`skills/${name}/SKILL.md`, undefined, true), markdown);
    assert.ok(skill.description.length > 0 && skill.description.length <= 1024, name);
    assert.doesNotMatch(skill.description, /\n/, name);
    const count = tokens(skill.body);
    assert.ok(count <= 5_000, `${name}: ${count} tokens`);
  }
  assert.ok(renderSkillBodies(["asks"], undefined, true).startsWith('<skill name="asks" path="skills/asks/SKILL.md">'));
});

test("first-conversation for a person with connections on keeps the base text outside its declared changes", () => {
  const base = findSkill("first-conversation")!;
  for (const pace of ["fast", "balanced", "thorough"] as const) {
    const variant = findSkill("first-conversation", pace, true)!;
    assert.notEqual(variant.body, base.body);
    assert.equal(variant.description, base.description);
    assert.match(variant.body, /\n## More than jobs\n/);
    assert.doesNotMatch(variant.body, /as the agent who will work on their career/);
    assert.doesNotMatch(variant.body, /the kinds of work they are open to, optional materials/);
    assert.match(variant.body, /It did not ask what they want from Harper/);
    assert.doesNotMatch(variant.body, /End by proposing the one piece of work/);
    assert.match(variant.body, /Everyone else gets the first message's one question/);
    // Everything before the examples (but the paragraph on what the signup form took, and the one on the first
    // message, which holds the introduction and the ending) and everything from the next section on is the base text.
    const examples = "The examples below show the quality wanted in chat.", next = "\n## Getting to know a new user\n";
    assert.equal(variant.body.slice(variant.body.indexOf(next)), base.body.slice(base.body.indexOf(next)));
    const head = (body: string) => body.slice(0, body.indexOf(examples)).split("\n")
      .filter(line => !line.includes("Introduce yourself in a sentence") && !line.startsWith("They joined through a short signup form")
        // The message with the first search's results: postings only for someone a job could be for.
        && !line.startsWith("The message with the search's results follows the first one.")
        // A Harper-connected posting they came from: Harper introduces them to the company itself.
        && !line.startsWith("- **They came from a specific opportunity.**") && !line.startsWith("- **They signed up on the posting's card.**"));
    assert.match(variant.body, /offer to introduce them to the company: you introduce them, and the company decides whether to talk/);
    assert.doesNotMatch(variant.body, /this is Harper's recommendation/);
    assert.match(variant.body, /Not everyone is with you for a job/);
    assert.deepEqual(head(variant.body), head(base.body));
    assert.ok(tokens(variant.body) <= 5_000, `${tokens(variant.body)} tokens`);
    // What the workspace shows at the skill's path is this same variant.
    assert.ok(readSkillFile("skills/first-conversation/SKILL.md", pace, true)!.includes("## More than jobs"));
  }
  assert.ok(!base.body.includes("## More than jobs"));
});

test("proactive-contact for a person with connections on differs only in what the default run is for", () => {
  for (const pace of ["fast", "balanced", "thorough"] as const) {
    const base = findSkill("proactive-contact", pace)!, variant = findSkill("proactive-contact", pace, true)!;
    const changed = variant.body.split("\n").filter((line, index) => line !== base.body.split("\n")[index]);
    assert.equal(changed.length, 1);
    // Not everyone is with Harper for a job: searching the job market on every run is for someone who would take one.
    assert.match(changed[0], /given what they are with you for/);
    assert.doesNotMatch(changed[0], /Every default run searches/);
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
