import assert from "node:assert/strict";
import test from "node:test";
import { parseResumeInput, structureResume } from "@/lib/resumes/schema";
import { applyResumeChanges } from "@/lib/resumes/changes";
import { getCareerFormInitialValues, type CareerForm, type CareerFormItem } from "./schema";
import { formatCareerFormForModel } from "./format";
import { keptResumeChanges, prepareResumeItemChanges, resumeItemChangeIds, toggleResumeChange } from "./resumeItem";

const DOCUMENT_ID = "b00f9944-e939-4d66-93e5-7f44f2655ba4";
const base = () => structureResume(parseResumeInput({
  action: "create",
  document_name: "Hojin Kim",
  content: {
    language: "en",
    basics: { name: "Hojin Kim" },
    experience: [{ title: "ML Engineer", organization: "Optimizer", bullets: ["Trained models", "Shipped a voice product"] }],
  },
}));

test("a resume item keeps each change with the record the person reads, and a change that moves nothing is left out", () => {
  const resume = base();
  const entry = resume.content.experience![0].id;
  const { changes, records } = prepareResumeItemChanges({ documentId: DOCUMENT_ID, revision: 1, resume }, [
    { op: "move", path: `/experience/${entry}/bullets/1`, to: `/experience/${entry}/bullets/0`, why: "Customer work first" },
    { op: "set", path: `/experience/${entry}/bullets/1`, value: "Trained and deployed models for three customers", why: "Shows customer delivery" },
    // Already last: nothing moves.
    { op: "move", path: `/experience/${entry}/bullets/1`, to: `/experience/${entry}/bullets/-` },
  ]);
  assert.deepEqual(changes.map(change => change.id), ["c1", "c2"]);
  assert.deepEqual(records.map(({ id, op, before, after, why }) => ({ id, op, before, after, why })), [
    { id: "c1", op: "move", before: undefined, after: "Shipped a voice product", why: "Customer work first" },
    { id: "c2", op: "set", before: "Trained models", after: "Trained and deployed models for three customers", why: "Shows customer delivery" },
  ]);

  const item: CareerFormItem = { id: "resume", label: "Resume", type: "resume", content: { documentId: DOCUMENT_ID, revision: 1, changes, records, value: ["c1", "c2"] } };
  // Independent edits rest on nothing.
  assert.equal(changes[0].requires, undefined);
  const form: CareerForm = { formId: 1, revision: 1, kind: "form", items: [item] };
  // Every change starts kept; what they drop stays out of the resume that goes.
  assert.deepEqual(getCareerFormInitialValues(form), { resume: ["c1", "c2"] });
  assert.deepEqual(resumeItemChangeIds(item), ["c1", "c2"]);
  // The edit names bullet 1 after the move: it rests on the move, and they are kept or dropped together.
  assert.deepEqual(changes[1].requires, ["c1"]);
  assert.deepEqual(toggleResumeChange(records, ["c1", "c2"], "c1", false), []);
  assert.deepEqual(toggleResumeChange(records, [], "c2", true), ["c1", "c2"]);
  assert.deepEqual(toggleResumeChange(records, ["c1", "c2"], "c2", false), ["c1"]);
  // Kept alone, it would rewrite another bullet than the one shown: approving says so instead of sending it.
  assert.throws(() => keptResumeChanges(item, ["c2"], resume.content), /c2 rests on c1/);
  const kept = keptResumeChanges(item, ["c1", "c2"], resume.content);
  assert.equal("id" in kept[0] || "requires" in kept[1], false);
  assert.deepEqual(applyResumeChanges(resume.content, kept).experience![0].bullets,
    ["Shipped a voice product", "Trained and deployed models for three customers"]);
  assert.deepEqual(keptResumeChanges(item, ["c1"], resume.content).map(change => change.op), ["move"]);
  // No answer keeps the item's own value.
  assert.equal(keptResumeChanges(item, undefined).length, 2);

  // The model reads the changes (with their ids) and which ones the value keeps, not the screen's records.
  const shown = formatCareerFormForModel(form);
  assert.match(shown, /changes \(value lists the ones kept\):\n {2}- op: move; .*id: c1/);
  assert.doesNotMatch(shown, /records/);
});

test("a wrong path is reported with the change's place, before anything is saved", () => {
  const resume = base();
  // Without changes the item is that resume as it is.
  assert.deepEqual(prepareResumeItemChanges({ documentId: DOCUMENT_ID, revision: 1, resume }, []), { changes: [], records: [] });
  assert.throws(
    () => prepareResumeItemChanges({ documentId: DOCUMENT_ID, revision: 1, resume }, [
      { op: "set", path: "/experience/not-an-id/title", value: "Lead" },
    ]),
    /changes: .*not found/,
  );
});
