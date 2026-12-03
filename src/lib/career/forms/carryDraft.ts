import { getCareerFormContent, getCareerFormInitialValues, type CareerForm, type CareerFormItem, type CareerFormValue } from "./schema";

/** The question an item asks, without the answer it was shown with. */
function question(item: CareerFormItem | undefined) {
  if (!item) return "";
  const { value: _value, ...content } = getCareerFormContent(item);
  return JSON.stringify([item.type, item.label, item.description ?? "", content]);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Harper revised a form the person was typing into: the new revision's answers, except where they typed an answer to a
 * question it still asks the same way and Harper left that answer as it was. What Harper changed on purpose wins.
 */
export function carryCareerFormDraft(previous: CareerForm, typed: Record<string, CareerFormValue>, next: CareerForm) {
  const before = getCareerFormInitialValues(previous);
  const values = getCareerFormInitialValues(next);
  for (const item of next.items) {
    if (!(item.id in values) || !(item.id in typed)) continue;
    const old = previous.items.find(row => row.id === item.id);
    if (question(old) !== question(item)) continue;
    const theyTyped = !same(typed[item.id], before[item.id]);
    const harperKept = same(values[item.id], before[item.id]);
    if (theyTyped && harperKept) values[item.id] = typed[item.id];
  }
  return values;
}
