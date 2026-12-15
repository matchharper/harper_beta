import assert from "node:assert/strict";
import test from "node:test";
import { parseResumeInput, structureResume } from "@/lib/resumes/schema";
import { careerFormValueSchema, type CareerFormItem } from "./schema";
import { keptResumeChanges, prepareResumeItemChanges, readResumeAnswer, resumeWithAnswer, writeResumeAnswer } from "./resumeItem";
import { reviewResume, reviewedLine, reviewedText, type ReviewList, type ReviewObject, type ReviewText } from "./resumeReview";

const DOCUMENT_ID = "b00f9944-e939-4d66-93e5-7f44f2655ba4";
const resume = structureResume(parseResumeInput({
  action: "create", document_name: "Resume",
  content: {
    language: "ko", basics: { name: "김하퍼" },
    experience: [
      { title: "Engineer", organization: "First", bullets: ["one", "two", "three"] },
      { title: "Scientist", organization: "Second", bullets: ["four"] },
    ],
    skills: [{ title: "Skills", items: ["Python", "React"] }],
  },
}));
const [first, second] = resume.content.experience!.map(entry => entry.id!);
const skill = resume.content.skills![0].id!;
const item = (written: unknown[]): CareerFormItem => {
  const { changes, records } = prepareResumeItemChanges({ documentId: DOCUMENT_ID, revision: 1, resume }, written);
  return { id: "resume", label: "Resume", type: "resume", content: { documentId: DOCUMENT_ID, changes, records, value: changes.map(change => change.id) } };
};
const changesOf = (field: CareerFormItem) => (field.content as { changes: never[] }).changes;
const experience = (root: ReviewObject) => root.fields.experience as ReviewList;

test("a new entry put on top by moving the others down is one change to look at", () => {
  const field = item([
    { op: "add", path: "/experience/-", value: { title: "Founder", organization: "Now", bullets: ["agents"] }, why: "new" },
    { op: "move", path: `/experience/${first}`, to: "/experience/-" },
    { op: "move", path: `/experience/${second}`, to: "/experience/-" },
    { op: "move", path: `/experience/${first}/bullets/2`, to: `/experience/${first}/bullets/0` },
  ]);
  const model = reviewResume(resume.content, changesOf(field));
  assert.deepEqual(model.hidden, ["c2", "c3"]);
  assert.deepEqual(model.shown, ["c1", "c4"]);
  const entries = experience(model.root).items as ReviewObject[];
  assert.deepEqual(entries.map(entry => entry.added ?? entry.id), ["c1", first, second]);
  const bullets = (entries[1].fields.bullets as ReviewList).items as ReviewText[];
  assert.deepEqual(bullets.map(bullet => [bullet.text, bullet.moved ?? null]), [["three", ["c4"]], ["one", null], ["two", null]]);
});

test("their own wording goes out with whichever changes they keep", () => {
  const field = item([
    { op: "remove", path: `/experience/${first}/bullets/0` },
    { op: "set", path: `/experience/${first}/bullets/0`, value: "two, better" },
    { op: "add", path: `/experience/${first}/bullets/-`, value: "added" },
  ]);
  const base = `/experience/${first}/bullets`;
  const value = { kept: ["c1", "c2", "c3"], edits: { [`${base}/2`]: "three, mine", c2: "two, mine", [`/skills/${skill}/items`]: "Python, Rust" } };
  assert.ok(careerFormValueSchema.safeParse(value).success);
  const made = resumeWithAnswer(field, value, resume.content);
  assert.deepEqual(made.experience![0].bullets, ["two, mine", "three, mine", "added"]);
  assert.deepEqual(made.skills![0].items, ["Python", "Rust"]);
  // Dropping the changes moves the lines back; their wording for the resume's own line stays on that line.
  assert.deepEqual(resumeWithAnswer(field, { ...value, kept: [] }, resume.content).experience![0].bullets, ["one", "two", "three, mine"]);

  const model = reviewResume(resume.content, changesOf(field));
  const lines = ((experience(model.root).items[0] as ReviewObject).fields.bullets as ReviewList).items as ReviewText[];
  const kept = new Set(value.kept);
  assert.deepEqual(lines.map(line => [line.removed ?? null, reviewedText(line, value, kept).text]),
    [["c1", "one"], [null, "two, mine"], [null, "three, mine"], [null, "added"]]);
  assert.equal(reviewedText(lines[1], value, new Set()).text, "two");
  const skills = ((model.root.fields.skills as ReviewList).items[0] as ReviewObject).fields.items as ReviewList;
  assert.deepEqual(reviewedLine(skills, value, kept), { text: "Python, Rust", original: "Python, React", place: `/skills/${skill}/items`, typed: true, ids: [] });
});

test("wording typed into an entry a change brings is part of that change; an unknown place is refused", () => {
  const field = item([{ op: "add", path: "/experience/-", value: { title: "Founder", bullets: ["agents"] } }]);
  const [change] = keptResumeChanges(field, { kept: ["c1"], edits: { "c1/bullets/0": "agents, mine" } }, resume.content);
  assert.deepEqual(change.value, { title: "Founder", bullets: ["agents, mine"] });
  assert.throws(() => keptResumeChanges(field, { kept: ["c1"], edits: { "c1/nowhere": "x" } }, resume.content), /no text at that place/);
  assert.throws(() => resumeWithAnswer(field, { kept: [], edits: { "/experience/0/title": "x" } }, resume.content), /no text at that place/);
  assert.throws(() => resumeWithAnswer(field, { kept: [], edits: { "/basics/name": " " } }, resume.content), /empty/);
});

test("without wording of their own the answer stays the list of kept changes", () => {
  const field = item([{ op: "set", path: "/basics/name", value: "하퍼" }]);
  assert.deepEqual(readResumeAnswer(field, undefined), { kept: ["c1"], edits: {} });
  assert.deepEqual(writeResumeAnswer({ kept: ["c1"], edits: {} }), ["c1"]);
  assert.deepEqual(readResumeAnswer(field, []), { kept: [], edits: {} });
});
