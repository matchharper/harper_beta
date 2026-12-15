/**
 * A resume item of a form: the resume that goes out, written as the resume it starts from and the changes Harper made
 * for this posting, each with why (career-background-apply-and-resume-tailoring-design-ko.md 10.3). The person keeps
 * or drops each change on the form; approving attaches the resume with the changes they kept, made by code from those
 * exact changes, so what they saw is what goes. Pure.
 *
 * Paths into a list are positions (bullets/1), so a change can rest on an earlier one: after a bullet moves up, "bullet
 * 1" is another bullet. Each change records the earlier ones it rests on (`requires`); the form keeps or drops them
 * together, and the resume made on approval is checked against what each kept change showed.
 *
 * The person can also type into the resume while they look (ResumeReview). Their wording is kept by place (`edits`),
 * either text of the resume it starts from, by its path there (/experience/<id>/bullets/1), or text a change brings, by
 * the change's id and the place in its value (c3, c1/bullets/0). Both stay put whichever changes they keep or drop.
 */
import { applyResumeChanges, applyResumeChangesWithRecords, type ResumeChange, type ResumeChangeRecord } from "@/lib/resumes/changes";
import { parseResumeInput, structureResume, type StructuredResume } from "@/lib/resumes/schema";
import { getCareerFormContent, resumeAnswerSchema, type CareerFormItem, type CareerFormValue, type ResumeAnswer } from "./schema";

export const RESUME_ITEM_TYPE = "resume";

export type ResumeItemChange = ResumeChange & { id: string; requires?: string[] };
export type ResumeItemRecord = ResumeChangeRecord & { id: string; requires?: string[] };

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** What the person reads of a change, for telling whether it still does the same thing. */
const shown = (record: ResumeChangeRecord) =>
  JSON.stringify([record.op, record.section, record.entries, record.field ?? null, record.before ?? null, record.after ?? null]);

/** Each change applied in turn to content; a change that can't be applied gives null. */
function replay(content: unknown, changes: readonly ResumeChange[]): Array<ResumeChangeRecord | null | undefined> {
  const records: Array<ResumeChangeRecord | null | undefined> = [];
  let current = content;
  for (const change of changes) {
    try {
      const applied = applyResumeChangesWithRecords(current, [change]);
      current = applied.result;
      records.push(applied.records[0]);
    } catch {
      records.push(null);
    }
  }
  return records;
}

/**
 * The changes as the item keeps them: each checked against the resume as the earlier ones leave it, with the record the
 * person reads (where, before, after, why) and the earlier changes it rests on. A change that moves nothing is left
 * out. Throws with the change's place when one can't be applied, or when the resume they make together isn't valid.
 */
export function prepareResumeItemChanges(base: { documentId: string; revision: number; resume: StructuredResume }, written: unknown[]) {
  // Without changes the item is that resume as it is.
  if (!written.length) return { changes: [] as ResumeItemChange[], records: [] as ResumeItemRecord[] };
  try {
    // The resume approving it would make, with every change kept: the same checks the copy runs then.
    structureResume(parseResumeInput({
      action: "copy", document_id: base.documentId, expected_revision: base.revision, document_name: "check", changes: written,
    }), base.resume);
  } catch (error) {
    throw new Error(`changes: ${message(error)}`);
  }
  const changes: ResumeItemChange[] = [];
  const records: ResumeItemRecord[] = [];
  let content: unknown = base.resume.content;
  written.forEach((change, index) => {
    let applied: { result: unknown; records: ResumeChangeRecord[] };
    try {
      applied = applyResumeChangesWithRecords(content, [change as ResumeChange]);
    } catch (error) {
      throw new Error(`changes[${index}]: ${message(error)}`);
    }
    content = applied.result;
    const [record] = applied.records;
    if (!record) return;
    const id = `c${changes.length + 1}`;
    changes.push({ ...(change as ResumeChange), id });
    records.push({ ...record, id });
  });
  // An earlier change this one rests on: without it, this one fails or does something other than what it shows.
  changes.forEach((change, index) => {
    const requires = changes.slice(0, index).filter((_, skipped) => {
      const replayed = replay(base.resume.content, [...changes.slice(0, index).filter((__, at) => at !== skipped), change]).at(-1);
      return !replayed || shown(replayed) !== shown(records[index]);
    }).map(earlier => earlier.id);
    if (requires.length) {
      change.requires = requires;
      records[index].requires = requires;
    }
  });
  return { changes, records };
}

/** The ids a choice keeps once the changes they rest on come with them (keep) or the ones resting on them go (drop). */
export function toggleResumeChange(records: readonly Pick<ResumeItemRecord, "id" | "requires">[], kept: readonly string[], id: string, keep: boolean) {
  const next = new Set(kept);
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    if (keep) {
      next.add(current);
      stack.push(...(records.find(record => record.id === current)?.requires ?? []));
    } else {
      next.delete(current);
      stack.push(...records.filter(record => record.requires?.includes(current)).map(record => record.id));
    }
  }
  return records.map(record => record.id).filter(recordId => next.has(recordId));
}

/** A resume item's answer, however it was sent; no answer is the item's own value (every change). */
export function readResumeAnswer(item: CareerFormItem, value: CareerFormValue | undefined): ResumeAnswer {
  if (Array.isArray(value)) return { kept: value, edits: {} };
  const typed = resumeAnswerSchema.safeParse(value);
  if (typed.success) return typed.data;
  const own = getCareerFormContent(item).value;
  return { kept: Array.isArray(own) ? own as string[] : [], edits: {} };
}

/** The answer as it is saved: the kept changes alone while they typed nothing of their own. */
export const writeResumeAnswer = ({ kept, edits }: ResumeAnswer): CareerFormValue =>
  Object.keys(edits).length ? { kept, edits } : kept;

const pointerParts = (pointer: string) => pointer.split("/").slice(1).map(part => part.replace(/~1/g, "/").replace(/~0/g, "~"));

/** Their wording for a stored text; a list shown on one line (a skill group's items) is typed with commas. */
function typedValue(stored: unknown, text: string, place: string) {
  const typed = text.trim();
  if (!typed) throw new Error(`${place}: the text is empty.`);
  if (typeof stored === "string") return typed;
  if (Array.isArray(stored) && stored.every(entry => typeof entry === "string")) return typed.split(/\s*,\s*/).filter(Boolean);
  throw new Error(`${place}: there is no text at that place.`);
}

/** The value of a change with what they typed into it. */
function changeWithEdits(change: ResumeItemChange, edits: ResumeAnswer["edits"]): ResumeItemChange {
  const own = Object.entries(edits).filter(([place]) => place === change.id || place.startsWith(`${change.id}/`));
  if (!own.length) return change;
  const holder = { value: structuredClone(change.value) };
  for (const [place, text] of own) {
    const parts = ["value", ...pointerParts(place)];
    let parent: any = holder;
    for (const part of parts.slice(0, -1)) parent = parent && typeof parent === "object" && Object.hasOwn(parent, part) ? parent[part] : undefined;
    const key = parts.at(-1)!;
    if (!parent || typeof parent !== "object" || !Object.hasOwn(parent, key)) throw new Error(`${place}: there is no text at that place.`);
    parent[key] = typedValue(parent[key], text, place);
  }
  return { ...change, value: holder.value };
}

/**
 * What they typed over the text the resume starts with, as changes to apply to it before Harper's: setting a text
 * moves nothing, so the paths of the kept changes still hold.
 */
export function resumePersonChanges(item: CareerFormItem, value: CareerFormValue | undefined, baseContent: unknown): ResumeChange[] {
  return Object.entries(readResumeAnswer(item, value).edits).flatMap(([place, text]) => {
    if (!place.startsWith("/")) return [];
    let stored: any = baseContent;
    for (const part of pointerParts(place)) stored = Array.isArray(stored)
      ? stored.find(entry => entry?.id === part) ?? (/^\d+$/.test(part) && !stored.some(entry => entry?.id) ? stored[Number(part)] : undefined)
      : stored && typeof stored === "object" && Object.hasOwn(stored, part) ? stored[part] : undefined;
    return [{ op: "set" as const, path: place, value: typedValue(stored, text, place) }];
  });
}

/** The resume this answer makes, as the person sees it before approving. */
export function resumeWithAnswer<T>(item: CareerFormItem, value: CareerFormValue | undefined, baseContent: T): T {
  return applyResumeChanges(
    applyResumeChanges(baseContent, resumePersonChanges(item, value, baseContent)),
    keptResumeChanges(item, value, baseContent));
}

/**
 * The changes the person kept, in the order they were written, ready to apply to the resume the item starts from. No
 * answer keeps the item's own value (all of them). With that resume's content, each kept change is checked to do what
 * it showed; a kept change resting on one they dropped throws, naming both.
 */
export function keptResumeChanges(item: CareerFormItem, value: CareerFormValue | undefined, baseContent?: unknown): ResumeChange[] {
  const content = getCareerFormContent(item);
  const changes = (Array.isArray(content.changes) ? content.changes : []) as ResumeItemChange[];
  const records = (Array.isArray(content.records) ? content.records : []) as ResumeItemRecord[];
  const answer = readResumeAnswer(item, value);
  const keptIds = new Set(answer.kept);
  const kept = changes.filter(change => keptIds.has(change.id));
  if (baseContent !== undefined) {
    const replayed = replay(baseContent, kept);
    kept.forEach((change, index) => {
      const record = records.find(row => row.id === change.id);
      const result = replayed[index];
      if (record && (!result || shown(result) !== shown(record))) {
        const missing = (change.requires ?? []).filter(id => !keptIds.has(id));
        throw new Error(`Change ${change.id} rests on ${missing.length ? missing.join(", ") : "a change that was dropped"}; keep or drop them together.`);
      }
    });
  }
  return kept.map(change => changeWithEdits(change, answer.edits)).map(({ id: _id, requires: _requires, ...change }) => change);
}

/** The ids of the item's changes, for checking an answer. */
export function resumeItemChangeIds(item: CareerFormItem): string[] {
  const changes = getCareerFormContent(item).changes;
  return Array.isArray(changes) ? changes.flatMap(change => typeof change?.id === "string" ? [change.id] : []) : [];
}
