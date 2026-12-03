import assert from "node:assert/strict";
import test from "node:test";
import { carryCareerFormDraft } from "./carryDraft";
import type { CareerForm } from "./schema";

const form = (revision: number, items: CareerForm["items"]): CareerForm => ({ formId: 7, revision, kind: "form", items });

test("a revised form keeps what they typed into unchanged questions, and Harper's own changes win", () => {
  const before = form(1, [
    { id: "phone", label: "Phone", type: "text", content: {} },
    { id: "email", label: "Email", type: "text", content: { value: "a@x.com" } },
    { id: "privacy", label: "개인정보 동의", type: "consent", content: {} },
    { id: "job", label: "Job type", type: "select", content: { options: ["Full-time", "Intern"] } },
    { id: "resume", label: "이력서", type: "markdown", content: { value: "저장된 이력서가 없어요" } },
  ]);
  const after = form(2, [
    { id: "phone", label: "Phone", type: "text", content: {} },
    { id: "email", label: "Email", type: "text", content: { value: "b@x.com" } },
    { id: "privacy", label: "개인정보 동의", type: "consent", content: {} },
    { id: "job", label: "Desired job type", type: "select", content: { options: ["Full-time", "Intern"] } },
    { id: "resume", label: "이력서", type: "document", content: { documentId: "d1" } },
  ]);
  const values = carryCareerFormDraft(before, { phone: "010-1234", email: "c@x.com", privacy: true, job: "Intern" }, after);
  assert.equal(values.phone, "010-1234", "typed into a question asked the same way");
  assert.equal(values.email, "b@x.com", "Harper changed this answer itself");
  assert.equal(values.privacy, true, "the same consent, checked by them, stays checked");
  assert.equal(values.job, "", "the question changed, so their old answer doesn't carry over");
});

test("Harper reads the answers typed into the revision on screen, not those of an earlier one", async () => {
  const { typedAnswerLines } = await import("./drafts");
  const shown = form(2, [
    { id: "phone", label: "Phone", type: "text", content: {} },
    { id: "email", label: "Email", type: "text", content: { value: "a@x.com" } },
    { id: "sponsorship", label: "Sponsorship", type: "select", content: { options: ["Yes", "No"] } },
  ]);
  assert.deepEqual(typedAnswerLines(shown, { revision: 2, values: { phone: "010-1234", email: "a@x.com", sponsorship: "No" }, updatedAt: "" }),
    ["- Phone [phone]: 010-1234", "- Sponsorship [sponsorship]: No"]);
  assert.deepEqual(typedAnswerLines(shown, { revision: 1, values: { phone: "010-1234" }, updatedAt: "" }), []);
});
