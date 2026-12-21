import assert from "node:assert/strict";
import test from "node:test";
import { approvedAnswersForRole, unusedApprovalForRole, type ApplicationAnswerRow, type ApplicationFormRow } from "./approvedAnswers";
import type { CareerForm, CareerFormResponse, CareerFormValue } from "@/lib/career/forms/schema";

const ROLE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const confirmation = (revision = 2, overrides: Partial<CareerForm> = {}): CareerForm => ({
  formId: 100, revision, kind: "form", title: "Acme — application review",
  relatedRefs: [{ type: "role", id: ROLE }],
  positive: { id: "approve", label: "Submit", message: "Submit it" },
  negative: { id: "decline", label: "Not now", message: "Not now" },
  items: [
    { id: "intro", label: "Acme · Engineer", type: "markdown", content: {} },
    { id: "apply_postings", label: "Postings", type: "multiselect", content: { options: [{ id: ROLE, label: "Acme — Engineer" }], value: [ROLE] } },
    { id: "first_name", label: "First name", type: "text", content: { value: "Jiwoo" }, required: true },
    { id: "why", label: "Why Acme?", type: "textarea", content: { value: "Drafted answer" } },
    { id: "sponsorship", label: "Will you need sponsorship?", type: "select", content: { options: [{ id: "no", label: "No" }, { id: "yes", label: "Yes" }], value: "no" } },
    { id: "privacy", label: "개인정보 수집·이용 동의 (필수)", type: "checkbox", content: { value: true }, required: true },
    { id: "talent_pool", label: "Talent pool (optional)", type: "checkbox", content: { value: false } },
    { id: "resume", label: "Resume", type: "document", content: { documentId: "33333333-3333-4333-8333-333333333333" } },
    { id: "harper_candidate_link", label: "Harper 후보 요약 링크 넣기", type: "checkbox", content: { value: true } },
  ],
  ...overrides,
});

const answer = (form: CareerForm, values: Record<string, CareerFormValue>, actionId = "approve"): CareerFormResponse =>
  ({ formId: form.formId, revision: form.revision, actionId, values, formSnapshot: form, requestId: `r-${form.formId}-${form.revision}` });
const row = (messageId: number, form: CareerForm): ApplicationFormRow => ({ messageId, form });
const answered = (messageId: number, response: CareerFormResponse): ApplicationAnswerRow => ({ messageId, response });

test("a submit run gets the answers the person approved on the form, as the site's fields", () => {
  const form = confirmation();
  const approving = answer(form, {
    apply_postings: [ROLE], first_name: "Jiwoo", why: "I built the payments platform.\nAnd led its team.",
    sponsorship: "yes", privacy: true, talent_pool: false, resume: "33333333-3333-4333-8333-333333333333", harper_candidate_link: false,
  });
  const found = approvedAnswersForRole(ROLE, [row(105, form)], [approving], []);
  assert.equal(found?.formId, 100);
  const text = found!.text;
  assert.match(text, /^The answers the person approved for this application, from form 100 revision 2 \(Acme — application review\)\. /);
  assert.doesNotMatch(text, /as the form showed them/);
  assert.match(text, /- First name: Jiwoo/);
  // Their edit, not the draft; a long answer keeps its lines under its field.
  assert.match(text, /- Why Acme\?: I built the payments platform\.\n  And led its team\./);
  // A choice is given by its label, as the site shows it.
  assert.match(text, /- Will you need sponsorship\?: Yes/);
  assert.match(text, /- 개인정보 수집·이용 동의 \(필수\): checked/);
  assert.match(text, /- Talent pool \(optional\): not checked/);
  assert.match(text, /a checked consent is their agreement to it/);
  // The postings list, the summary link box (its own instruction), files and display items are not site answers.
  assert.doesNotMatch(text, /Postings|Harper 후보 요약|Resume|Acme · Engineer/);
});

test("approved in chat, the form gives its answers as it stood when they approved", () => {
  const form = confirmation();
  const found = approvedAnswersForRole(ROLE, [row(105, form)], [], [])!;
  assert.match(found.text, /from form 100 revision 2 \(Acme — application review\), as the form showed them when they approved it\./);
  assert.match(found.text, /- Why Acme\?: Drafted answer/);
  assert.match(found.text, /- Will you need sponsorship\?: No/);
  // An answer to an earlier revision is not this revision's: the form as revised is what they approved.
  const earlier = answered(104, answer(confirmation(1), { first_name: "Old", why: "Old answer" }));
  assert.match(approvedAnswersForRole(ROLE, [row(105, form), row(100, confirmation(1))], [], [earlier])!.text, /- Why Acme\?: Drafted answer/);
  // Their answer to the newest revision, found in the conversation, is used.
  const latest = answered(106, answer(form, { first_name: "Jiwoo", why: "Final answer", sponsorship: "no", privacy: true }));
  const text = approvedAnswersForRole(ROLE, [row(105, form)], [], [latest])!.text;
  assert.match(text, /- Why Acme\?: Final answer/);
  assert.doesNotMatch(text, /as the form showed them/);
});

test("nothing is given for a declined form, another role's form or a start form", () => {
  const form = confirmation();
  assert.equal(approvedAnswersForRole(ROLE, [row(105, form)], [answer(form, { privacy: true }, "decline")], []), null);
  assert.equal(approvedAnswersForRole(OTHER, [row(105, form)], [], []), null);
  const start = confirmation(1, { items: [...confirmation().items, { id: "submit_scope", label: "How far", type: "select", content: { value: "review" } }] });
  assert.equal(approvedAnswersForRole(ROLE, [row(105, start)], [], []), null);
  assert.equal(approvedAnswersForRole(ROLE, [], [], []), null);
});

test("the form the authorizing answer approved is used, and later questions for the application follow it", () => {
  const form = confirmation();
  const newer: CareerForm = { ...confirmation(1), formId: 200, title: "Acme — another look" };
  const approving = answer(form, { first_name: "Jiwoo", why: "Approved text", sponsorship: "no", privacy: true });
  assert.match(approvedAnswersForRole(ROLE, [row(200, newer), row(105, form)], [approving], [])!.text, /from form 100 revision 2.*\n(.|\n)*Approved text/);
  // A question that appeared only while submitting, answered on its own form after the approval.
  const followUp: CareerForm = {
    formId: 300, revision: 1, kind: "form", title: "One more question from Acme", relatedRefs: [{ type: "role", id: ROLE }],
    items: [{ id: "notice", label: "Notice period", type: "text", content: { value: "" }, required: true }],
  };
  const unanswered: CareerForm = { ...followUp, formId: 310, title: "Not answered yet", items: [{ id: "x", label: "Unanswered question", type: "text", content: { value: "" } }] };
  const text = approvedAnswersForRole(ROLE, [row(310, unanswered), row(300, followUp), row(105, form)], [approving],
    [answered(301, answer(followUp, { notice: "1 month" }))])!.text;
  assert.match(text, /Answered later on form 300 \(One more question from Acme\):\n- Notice period: 1 month/);
  assert.doesNotMatch(text, /Unanswered question/);
});

test("a posting listed on a form that names several roles shares that form's answers", () => {
  const form = confirmation(1, { relatedRefs: [{ type: "role", id: OTHER }], items: [
    { id: "apply_postings", label: "Postings", type: "multiselect", content: { options: [{ id: ROLE, label: "A" }, { id: OTHER, label: "B" }], value: [ROLE, OTHER] } },
    { id: "email", label: "Email", type: "text", content: { value: "me@example.com" } },
  ] });
  assert.match(approvedAnswersForRole(ROLE, [row(105, form)], [], [])!.text, /- Email: me@example\.com/);
});

test("an approval given while they were signing in is told with the browser they hand back, until a submit run uses it", () => {
  const form = confirmation();
  const approved = { messageId: 106, response: answer(form, { privacy: true }), at: "2026-12-10T10:05:00Z" };
  assert.deepEqual(unusedApprovalForRole(ROLE, [row(105, form)], [approved], []),
    { formId: 100, revision: 2, messageId: 106, title: "Acme — application review" });
  // A submit run started after the approval has used it; one started before it has not.
  assert.equal(unusedApprovalForRole(ROLE, [row(105, form)], [approved], ["2026-12-10T10:06:00Z"]), null);
  assert.ok(unusedApprovalForRole(ROLE, [row(105, form)], [approved], ["2026-12-10T10:00:00Z"]));
  // A decline, an answer to an older revision, another role, or a start form is not an approval to tell.
  const declinedRow = { ...approved, response: answer(form, {}, "decline") };
  assert.equal(unusedApprovalForRole(ROLE, [row(105, form)], [declinedRow], []), null);
  assert.equal(unusedApprovalForRole(ROLE, [row(107, confirmation(3)), row(105, form)], [approved], []), null);
  assert.equal(unusedApprovalForRole(OTHER, [row(105, form)], [approved], []), null);
  const start = confirmation(2, { items: [...form.items, { id: "submit_scope", label: "How far", type: "select", content: { value: "review" } }] });
  assert.equal(unusedApprovalForRole(ROLE, [row(105, start)], [approved], []), null);
  // Without the time of the answer it cannot be ordered against the runs, so nothing is told.
  assert.equal(unusedApprovalForRole(ROLE, [row(105, form)], [{ ...approved, at: undefined }], []), null);
});

test("a posting a form lists as role:<id> shares that form's answers", () => {
  const form = confirmation(1, { relatedRefs: [{ type: "role", id: OTHER }], items: [
    { id: "apply_postings", label: "Postings", type: "multiselect", content: { options: [{ id: `role:${ROLE}`, label: "A" }], value: [`role:${ROLE}`] } },
    { id: "email", label: "Email", type: "text", content: { value: "me@example.com" } },
  ] });
  assert.match(approvedAnswersForRole(ROLE, [row(105, form)], [], [])!.text, /- Email: me@example\.com/);
});
