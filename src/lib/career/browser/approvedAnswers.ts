/**
 * The answers the person approved for a web application, given to its submit run by code.
 *
 * A browser run knows only its task text (application skill: "It knows only what you give it"), and Harper often wrote
 * the approval as a reference ("use form 585538 revision 3 answers exactly as approved"), which the browser cannot read.
 * 12/1~12/10: 51 submit runs stopped because the approved answers were not in their task (49 applications; 35 went in
 * on a later run, a median 4 minutes later, and 14 did not). A browser that closed and came back also lost what an
 * earlier run had typed. So every submit run for a role carries that role's approved answers, read from the form the
 * person approved: their answer to its newest revision, or the form as it stood when they approved it in chat, plus
 * answers to later forms for the same application (a question that appeared only while submitting). Harper's task still
 * wins where it deliberately sets a different value (a change they asked for in chat after approving).
 */
import { getCareerFormContent, getCareerFormInitialValues, type CareerForm, type CareerFormItem, type CareerFormResponse, type CareerFormValue } from "@/lib/career/forms/schema";
import { APPLICATION_START_ITEM_IDS, PROFILE_LINK_BOX_LABEL } from "@/lib/shareLinks/formGuard";
import { roleRef } from "@/lib/career/roleRef";

export type ApplicationFormRow = { messageId: number; form: CareerForm };
/** at: when the answer was saved, where the reader needs to order it against runs. */
export type ApplicationAnswerRow = { messageId: number; response: CareerFormResponse; at?: string };

/** Items whose value is typed or chosen on the site; documents, résumé edits and display items are not answers there. */
const ANSWER_TYPES = new Set(["text", "textarea", "select", "multiselect", "checkbox", "consent"]);

const isStartForm = (form: CareerForm) => form.items.some(item => item.id === "submit_scope");

function optionIds(item: CareerFormItem | undefined) {
  const options = item ? getCareerFormContent(item).options : undefined;
  return (Array.isArray(options) ? options : []).flatMap(option =>
    typeof option === "string" ? [option] : option && typeof option === "object" && typeof (option as { id?: unknown }).id === "string" ? [(option as { id: string }).id] : []);
}

/** Whether the form is about this role: tied to it, or listing it among the postings it applies to. */
function formIsForRole(form: CareerForm, roleId: string) {
  return (form.relatedRefs ?? []).some(ref => ref.type === "role" && String(ref.id) === roleId)
    || optionIds(form.items.find(item => item.id === "apply_postings")).map(roleRef).includes(roleId);
}

/**
 * The form whose approval submits the application: the confirmation form that lists its postings (one look before it
 * goes out, since 12/1), or an earlier flow's review of a prepared browser. A start form only handed the work over.
 */
function approvesSubmission(form: CareerForm) {
  if (form.kind !== "form" || isStartForm(form)) return false;
  return form.items.some(item => item.id === "apply_postings")
    || (form.relatedRefs ?? []).some(ref => ref.type === "browser_session");
}

const isProfileLinkBox = (item: CareerFormItem) => item.type === "checkbox" && (item.id.startsWith("harper_candidate_link")
  || item.label.includes(PROFILE_LINK_BOX_LABEL) || item.label.includes("후보 요약 링크") || /candidate summary link/i.test(item.label));

function optionLabels(item: CareerFormItem) {
  const labels = new Map<string, string>();
  const options = getCareerFormContent(item).options;
  for (const option of Array.isArray(options) ? options : []) {
    if (typeof option === "string") labels.set(option, option);
    else if (option && typeof option === "object" && typeof (option as { id?: unknown }).id === "string") {
      const { id, label } = option as { id: string; label?: unknown };
      labels.set(id, typeof label === "string" && label.trim() ? label.trim() : id);
    }
  }
  return labels;
}

function valueText(item: CareerFormItem, value: CareerFormValue | undefined) {
  if (item.type === "checkbox" || item.type === "consent") return value === true ? "checked" : "not checked";
  const values = (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])
    .map(entry => typeof entry === "string" ? entry.trim() : String(entry)).filter(Boolean);
  if (!values.length) return "(left empty)";
  const labels = item.type === "select" || item.type === "multiselect" ? optionLabels(item) : null;
  // A long answer keeps its own lines, indented under its field.
  return values.map(entry => labels?.get(entry) ?? entry).join(", ").replace(/\r?\n/g, "\n  ");
}

function answerLines(form: CareerForm, values: Record<string, CareerFormValue | undefined>) {
  return form.items
    .filter(item => ANSWER_TYPES.has(item.type) && !APPLICATION_START_ITEM_IDS.includes(item.id) && !isProfileLinkBox(item))
    .map(item => `- ${item.label.trim() || item.id}: ${valueText(item, values[item.id])}`);
}

const declined = (form: CareerForm, response: CareerFormResponse) =>
  Boolean(response.actionId && form.negative && response.actionId === form.negative.id);

/** The answer to exactly this revision of the form, if any. */
const answerTo = (form: CareerForm, answers: ApplicationAnswerRow[]) =>
  answers.find(row => row.response.formId === form.formId && row.response.revision === form.revision && !row.response.answers)?.response;

/**
 * The approved answers for one role as text for its submit run, or null when no approving form for it is known or the
 * person declined it. `forms`: the role's form rows, newest first (each revision is its own row). `approving`: the form
 * answers carried by the message that authorizes this run; `answers`: the conversation's form answers, newest first.
 * The form the authorizing answer approved is the one used, as it was shown; else the newest approving form, with
 * their answer to its newest revision or, approved in chat, as it stands.
 */
export function approvedAnswersForRole(roleId: string, forms: ApplicationFormRow[], approving: CareerFormResponse[], answers: ApplicationAnswerRow[]) {
  const newest = new Map<number, ApplicationFormRow>();
  for (const row of forms) if (formIsForRole(row.form, roleId) && !newest.has(row.form.formId)) newest.set(row.form.formId, row);
  const latest = [...newest.values()];
  const approved = approving.find(response => !response.answers && approvesSubmission(response.formSnapshot) && formIsForRole(response.formSnapshot, roleId));
  const form = approved?.formSnapshot ?? latest.find(row => approvesSubmission(row.form))?.form;
  if (!form) return null;
  const answered = approved ?? answerTo(form, answers);
  if (answered && declined(form, answered)) return null;
  const lines = answerLines(form, answered?.values ?? getCareerFormInitialValues(form));
  // Questions asked after it for the same application (one that appeared only while submitting), as answered.
  const later = latest.filter(row => row.form.formId > form.formId && row.form.kind === "form" && !isStartForm(row.form)
    && !approvesSubmission(row.form)).reverse().flatMap(row => {
    const answer = approving.find(response => response.formId === row.form.formId && response.revision === row.form.revision)
      ?? answerTo(row.form, answers);
    if (!answer || answer.answers || declined(row.form, answer)) return [];
    const added = answerLines(row.form, answer.values);
    return added.length ? [`Answered later on form ${row.form.formId}${row.form.title ? ` (${row.form.title.trim()})` : ""}:`, ...added] : [];
  });
  if (!lines.length && !later.length) return null;
  const title = form.title?.trim();
  return {
    formId: form.formId,
    text: [
      `The answers the person approved for this application, from form ${form.formId} revision ${form.revision}${title ? ` (${title})` : ""}${answered ? "" : ", as the form showed them when they approved it"}. Enter them as written; a checked consent is their agreement to it. Where the task deliberately sets a different value for one of these fields, the task's is the newer one.`,
      ...lines,
      ...later,
    ].join("\n"),
  };
}

/**
 * The person's approval of this role's application that no submit run has used yet: their answer (not a decline) to the
 * newest revision of its confirmation form, saved after every submit run for the role. The confirmation can be approved
 * while they are still signing in (application skill), so the browser they hand back carries this fact (control.ts).
 * `submitRunsAt`: when the role's submit runs started.
 */
export function unusedApprovalForRole(roleId: string, forms: ApplicationFormRow[], answers: ApplicationAnswerRow[], submitRunsAt: string[]) {
  const newest = new Map<number, ApplicationFormRow>();
  for (const row of forms) if (formIsForRole(row.form, roleId) && !newest.has(row.form.formId)) newest.set(row.form.formId, row);
  const form = [...newest.values()].find(row => approvesSubmission(row.form))?.form;
  if (!form) return null;
  const answer = answers.find(row => row.response.formId === form.formId && row.response.revision === form.revision && !row.response.answers);
  if (!answer?.at || declined(form, answer.response)) return null;
  const at = Date.parse(answer.at);
  if (!Number.isFinite(at) || submitRunsAt.some(started => Date.parse(started) >= at)) return null;
  return { formId: form.formId, revision: form.revision, messageId: answer.messageId, title: form.title?.trim() || undefined };
}
