import { emptyRequiredItems, type CareerForm, type CareerFormItem, type CareerFormValue } from "./schema";

/**
 * How an open form is laid out so the person sees first what only they can answer. Display only: the items, their
 * values and what is sent stay the same.
 * - `ask`: required items left empty (the rule approving names them by, emptyRequiredItems), and questions with no answer.
 * - `read`: what to read before approving: resume and files, long written answers, boxes and consents, the postings
 *   list, decisions about the application itself, Harper's notes, and anything else that is not plainly a short fact.
 * - `filled`: short one-line answers already filled in from their record (a name, an email, a chosen option).
 * `fold` is set when the filled answers are many enough to tuck away; otherwise the form shows as it always did.
 * Each group keeps the items' own order.
 */
export type CareerFormArrangement = {
  ask: CareerFormItem[];
  read: CareerFormItem[];
  filled: CareerFormItem[];
  fold: boolean;
};

/** Below this many filled answers, folding hides little and moves things around for nothing. */
export const CAREER_FORM_FOLD_MIN = 4;
/** Longer than this, an answer is something written for this application, to be read before it goes. */
const SHORT_ANSWER_MAX = 80;
/** Types the person answers by typing or choosing; with no value they are questions waiting for them. */
const QUESTION_TYPES = new Set(["text", "textarea", "change", "select", "multiselect", "document"]);
/** Types whose answer is one value on one line. */
const SHORT_TYPES = new Set(["text", "select"]);
/** Items the application runs on rather than facts about the person (application skill, browser/approvedRoles.ts). */
const isApplicationDecision = (item: CareerFormItem) =>
  item.id === "apply_postings" || item.id === "submit_scope" || item.id.startsWith("account_");

function isShortFact(item: CareerFormItem, value: CareerFormValue | undefined) {
  // An item Harper explained carries something to read with it.
  if (!SHORT_TYPES.has(item.type) || item.description?.trim() || isApplicationDecision(item)) return false;
  if (typeof value === "number") return true;
  if (typeof value !== "string") return false;
  const answer = value.trim();
  return Boolean(answer) && !answer.includes("\n") && answer.length <= SHORT_ANSWER_MAX;
}

/**
 * `values` are the form's own starting values (getCareerFormInitialValues), so an item stays in its place while the
 * person types: clearing a filled answer does not move it.
 */
export function arrangeCareerFormItems(form: Pick<CareerForm, "items">, values: Record<string, CareerFormValue | undefined>): CareerFormArrangement {
  // Empty by the same rule approving uses for required items, asked of every item.
  const empty = new Set(emptyRequiredItems({ items: form.items.map(item => ({ ...item, required: true })) }, values).map(item => item.id));
  const arrangement: CareerFormArrangement = { ask: [], read: [], filled: [], fold: false };
  for (const item of form.items) {
    const value = values[item.id];
    if (empty.has(item.id) && (item.required || QUESTION_TYPES.has(item.type))) arrangement.ask.push(item);
    else if (isShortFact(item, value)) arrangement.filled.push(item);
    else arrangement.read.push(item);
  }
  arrangement.fold = arrangement.filled.length >= CAREER_FORM_FOLD_MIN;
  return arrangement;
}
