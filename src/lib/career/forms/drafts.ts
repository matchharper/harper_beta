import { carryCareerFormDraft } from "./carryDraft";
import { careerFormTypedAnswers, formatCareerFormValue } from "./format";
import { careerFormValueSchema, getCareerFormInitialValues, type CareerForm, type CareerFormValue } from "./schema";

/**
 * What the person has typed into an open form and not sent, kept on the server as they type, so it reaches Harper
 * whatever tab or device their next message comes from (2026-12-02: a message sent with the form closed made Harper
 * ask again for every answer already typed). One row per form in talent_external_operations; nothing reads it as an
 * answer, an approval or consent, and it goes away once the form is answered.
 */
const KIND = "career_form_draft";

type Scope = { admin: unknown; userId: string; conversationId: string };
export type CareerFormDraft = { revision: number; values: Record<string, CareerFormValue>; updatedAt: string };

const db = (scope: Scope) => (scope.admin as { from: (table: string) => any }).from("talent_external_operations");
const keyOf = (scope: Scope, formId: number) => `${scope.conversationId}:${formId}`;

/** Only answers to this revision's own questions, in the shapes a form takes. */
function valuesFor(form: CareerForm, values: unknown): Record<string, CareerFormValue> {
  const asked = getCareerFormInitialValues(form);
  if (!values || typeof values !== "object" || Array.isArray(values)) return {};
  return Object.fromEntries(Object.entries(values as Record<string, unknown>).flatMap(([id, value]) => {
    if (!(id in asked)) return [];
    const parsed = careerFormValueSchema.safeParse(value);
    return parsed.success ? [[id, parsed.data]] : [];
  }));
}

export async function writeCareerFormDraft(scope: Scope, form: CareerForm, values: unknown) {
  const { error } = await db(scope).upsert({
    user_id: scope.userId, conversation_id: scope.conversationId, kind: KIND, idempotency_key: keyOf(scope, form.formId),
    status: "open", request: { formId: form.formId, revision: form.revision, values: valuesFor(form, values) },
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,kind,idempotency_key" });
  if (error) throw new Error(error.message);
}

export async function readCareerFormDrafts(scope: Scope, formIds: number[]): Promise<Map<number, CareerFormDraft>> {
  const ids = [...new Set(formIds)].filter(id => Number.isSafeInteger(id) && id > 0);
  if (!ids.length) return new Map();
  const { data, error } = await db(scope).select("request,updated_at").eq("user_id", scope.userId).eq("kind", KIND)
    .eq("conversation_id", scope.conversationId).in("idempotency_key", ids.map(id => keyOf(scope, id)));
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as Array<{ request?: Record<string, unknown>; updated_at?: string }>).flatMap(row => {
    const formId = Number(row.request?.formId);
    const revision = Number(row.request?.revision);
    const values = row.request?.values;
    return Number.isSafeInteger(formId) && Number.isSafeInteger(revision) && values && typeof values === "object"
      ? [[formId, { revision, values: values as Record<string, CareerFormValue>, updatedAt: String(row.updated_at ?? "") }]] : [];
  }));
}

export async function deleteCareerFormDrafts(scope: Scope, formIds: number[]) {
  const ids = [...new Set(formIds)].filter(id => Number.isSafeInteger(id) && id > 0);
  if (!ids.length) return;
  const { error } = await db(scope).delete().eq("user_id", scope.userId).eq("kind", KIND)
    .eq("conversation_id", scope.conversationId).in("idempotency_key", ids.map(id => keyOf(scope, id)));
  if (error) throw new Error(error.message);
}

/** The draft of the revision on screen; a draft of an earlier revision is not shown as this one's answers. */
export function currentDraft(form: CareerForm, draft: CareerFormDraft | undefined) {
  return draft && draft.revision === form.revision ? draft : undefined;
}

/** Harper changed the form: what they typed moves to the new revision as the screen would carry it (carryDraft.ts). */
export async function carryCareerFormDraftToRevision(scope: Scope, previous: CareerForm, next: CareerForm) {
  const draft = currentDraft(previous, (await readCareerFormDrafts(scope, [previous.formId])).get(previous.formId));
  if (!draft) return;
  await writeCareerFormDraft(scope, next, carryCareerFormDraft(previous, draft.values, next));
}

/** The answers typed in and not sent, as Harper reads them beside the form. */
export function typedAnswerLines(form: CareerForm, draft: CareerFormDraft | undefined) {
  const typed = careerFormTypedAnswers(form, currentDraft(form, draft)?.values);
  return typed.map(answer => `- ${answer.label} [${answer.id}]: ${formatCareerFormValue(answer.value)}`);
}
