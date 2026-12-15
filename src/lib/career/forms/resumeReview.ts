/**
 * A resume item laid out for the person to look through: the whole resume it starts from, with each change Harper
 * proposes marked on the line it touches, whether they keep it or not (resumeItem.ts holds the changes and the answer).
 * The tree follows the resume's own JSON, so the changes land by the same paths applyResumeChanges uses; a removed line
 * stays in its place, marked. Pure.
 */
import type { ResumeContent } from "@/lib/resumes/schema";
import { movedItems } from "@/lib/resumes/movedItems";
import type { ResumeAnswer } from "./schema";
import type { ResumeItemChange } from "./resumeItem";

type Marks = {
  /** Change that brought it; it is not in the resume the item starts from. */
  added?: string;
  /** Change that takes it out. */
  removed?: string;
  /** Changes that put it where it now is. */
  moved?: string[];
};
export type ReviewText = Marks & {
  kind: "text";
  key: string;
  text: string;
  /** Where their own wording for this text is kept (ResumeAnswer.edits); null where it can't be typed over. */
  place: string | null;
  sets: Array<{ id: string; text: string }>;
};
export type ReviewList = Marks & { kind: "list"; key: string; place: string | null; items: ReviewNode[]; touched?: boolean };
export type ReviewObject = Marks & { kind: "object"; key: string; id?: string; fields: Record<string, ReviewNode> };
export type ReviewNode = ReviewText | ReviewList | ReviewObject;

export type ResumeReviewModel = {
  language: ResumeContent["language"];
  root: ReviewObject;
  /** The changes shown as marks, in the order they were written. */
  shown: string[];
  /** Moves that leave the order as it was (the rest moved around one new entry): applied, with nothing to look at. */
  hidden: string[];
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const escape = (part: string) => part.replace(/~/g, "~0").replace(/\//g, "~1");
const parse = (path: string) => path.slice(1).split("/").map(part => part.replace(/~1/g, "/").replace(/~0/g, "~"));
/** Links keep the address they have: one typed wrong would only be refused once they approve. */
const TYPED_OVER = (place: string) => !/\/url$/.test(place);

function build(value: unknown, place: string, marks: Marks = {}): ReviewNode {
  if (Array.isArray(value)) {
    const ids = value.some(item => isObject(item) && typeof item.id === "string");
    return { kind: "list", key: place, place, ...marks,
      items: value.map((item, index) => build(item, `${place}/${ids && isObject(item) && typeof item.id === "string" ? escape(item.id) : index}`)) };
  }
  if (isObject(value)) return {
    kind: "object", key: place, ...marks, ...(typeof value.id === "string" ? { id: value.id } : {}),
    fields: Object.fromEntries(Object.entries(value).flatMap(([name, item]) => name === "id" || item === undefined || item === null ? [] : [[name, build(item, `${place}/${escape(name)}`)]])),
  };
  return { kind: "text", key: place, text: String(value ?? ""), place: TYPED_OVER(place) ? place : null, sets: [], ...marks };
}

const alive = (list: ReviewList) => list.items.filter(item => !item.removed);

function itemAt(list: ReviewList, selector: string): ReviewNode {
  const items = alive(list);
  const byId = items.find(item => item.kind === "object" && item.id === selector);
  const found = byId ?? (!items.some(item => item.kind === "object" && item.id) && /^\d+$/.test(selector) ? items[Number(selector)] : undefined);
  if (!found) throw new Error(`Nothing at ${selector}`);
  return found;
}

/** Puts an item before another, or at the end of the list. */
function insert(list: ReviewList, item: ReviewNode, selector: string) {
  const end = selector === "-" || (/^\d+$/.test(selector) && Number(selector) === alive(list).length);
  const at = end ? list.items.length : list.items.indexOf(itemAt(list, selector));
  list.items.splice(at, 0, item);
}

function replaceList(list: ReviewList, value: unknown[], id: string) {
  const left = alive(list);
  const next = value.map((item, index): ReviewNode => {
    const same = left.findIndex(old => old.kind === "text" && latest(old) === item);
    return same >= 0 ? left.splice(same, 1)[0] : build(item, `${id}/${index}`, { added: id });
  });
  for (const item of left) item.removed = id;
  list.items = [...next, ...list.items.filter(item => !next.includes(item))];
}
const latest = (text: ReviewText) => text.sets.at(-1)?.text ?? text.text;

function apply(root: ReviewObject, change: ResumeItemChange) {
  const parts = parse(change.path);
  const key = parts.at(-1)!;
  let parent: ReviewNode = root;
  for (const part of parts.slice(0, -1)) {
    if (parent.kind === "list") parent.touched = true;
    const next: ReviewNode | undefined = parent.kind === "list" ? itemAt(parent, part) : parent.kind === "object" ? parent.fields[part] : undefined;
    if (!next || next.removed) throw new Error(`Nothing at ${change.path}`);
    parent = next;
  }
  const { id } = change;
  if (parent.kind === "list") {
    const list = parent;
    list.touched = true;
    if (change.op === "add") return insert(list, build(change.value, id, { added: id }), key);
    const item = itemAt(list, key);
    if (change.op === "remove") item.removed = id;
    else if (change.op === "move") {
      const to = parse(change.to!).at(-1)!;
      const before = to === "-" ? null : itemAt(list, to);
      if (before === item) return;
      list.items.splice(list.items.indexOf(item), 1);
      list.items.splice(before ? list.items.indexOf(before) : list.items.length, 0, item);
      item.moved = [...(item.moved ?? []), id];
    } else if (item.kind === "text") item.sets.push({ id, text: String(change.value ?? "") });
    else throw new Error(`Nothing to set at ${change.path}`);
    return;
  }
  if (parent.kind !== "object") throw new Error(`Nothing at ${change.path}`);
  const current: ReviewNode | undefined = parent.fields[key];
  if (change.op === "add") {
    if (current?.kind === "list" && !current.removed) { current.touched = true; current.items.push(build(change.value, id, { added: id })); }
    else parent.fields[key] = { kind: "list", key: change.path, place: null, touched: true, items: [build(change.value, id, { added: id })] };
  } else if (change.op === "remove") {
    if (!current) throw new Error(`Nothing at ${change.path}`);
    current.removed = id;
  } else if (current?.kind === "text") { delete current.removed; current.sets.push({ id, text: String(change.value ?? "") }); }
  else if (current?.kind === "list" && Array.isArray(change.value)) { current.touched = true; replaceList(current, change.value, id); }
  else parent.fields[key] = build(change.value, id, { added: id });
}

/** Only what really changed places is marked as moved, whichever items the changes moved to get there. */
function settleMoves(node: ReviewNode, before: Map<ReviewList, ReviewNode[]>, hidden: Set<string>) {
  if (node.kind === "text") return;
  if (node.kind === "object") return Object.values(node.fields).forEach(field => settleMoves(field, before, hidden));
  const moves = node.items.flatMap(item => item.moved ?? []);
  if (moves.length) {
    const changed = movedItems(before.get(node) ?? [], node.items);
    const unplaced: string[] = [];
    for (const item of node.items) if (item.moved && !changed.has(item)) { unplaced.push(...item.moved); delete item.moved; }
    // The order changed by moving the others: those moves are this item's.
    const bare = node.items.find(item => changed.has(item) && !item.moved);
    if (bare && unplaced.length) bare.moved = unplaced;
    else unplaced.forEach(id => hidden.add(id));
  }
  node.items.forEach(item => settleMoves(item, before, hidden));
}

/** Throws when a change has no place in this content (the resume changed since the form was made). */
export function reviewResume(content: ResumeContent, changes: readonly ResumeItemChange[]): ResumeReviewModel {
  const root = build(content, "") as ReviewObject;
  const before = new Map<ReviewList, ReviewNode[]>();
  const remember = (node: ReviewNode) => {
    if (node.kind === "list") { before.set(node, [...node.items]); node.items.forEach(remember); }
    else if (node.kind === "object") Object.values(node.fields).forEach(remember);
  };
  remember(root);
  for (const change of changes) apply(root, change);
  const hidden = new Set<string>();
  settleMoves(root, before, hidden);
  return { language: content.language, root, hidden: [...hidden], shown: changes.map(change => change.id).filter(id => !hidden.has(id)) };
}

export type ReviewedText = {
  /** The text that goes out, with the changes they keep and their own wording. */
  text: string;
  /** The text of the resume it starts from; null for text a change brings. */
  original: string | null;
  /** Where typing over what is shown is kept; null when it can't be typed over. */
  place: string | null;
  /** They typed over it. */
  typed: boolean;
};

/** What one text reads as under this answer. */
export function reviewedText(node: ReviewText, answer: ResumeAnswer, kept: ReadonlySet<string>): ReviewedText {
  const set = node.sets.filter(entry => kept.has(entry.id)).at(-1);
  const place = set ? set.id : node.place;
  const typed = place !== null && Object.hasOwn(answer.edits, place);
  // Text inside what a change brings has its place in that change (c1/title), never a path of the resume.
  const original = node.key.startsWith("/") ? node.text : null;
  return { text: typed ? answer.edits[place!] : set?.text ?? node.text, original, place, typed };
}

/** A list shown on one line (a skill group's items), before and under this answer. */
export function reviewedLine(list: ReviewList, answer: ResumeAnswer, kept: ReadonlySet<string>): ReviewedText & { ids: string[] } {
  const texts = list.items.filter((item): item is ReviewText => item.kind === "text");
  const ids = [...new Set(texts.flatMap(item => [item.added, item.removed, ...(item.moved ?? []), ...item.sets.map(set => set.id)]).filter((id): id is string => Boolean(id)))];
  // Typed as one line, so only a line no change touches item by item can be typed over.
  const place = list.touched || !list.place ? null : list.place;
  const typed = place !== null && Object.hasOwn(answer.edits, place);
  const now = texts.filter(item => (!item.added || kept.has(item.added)) && !(item.removed && kept.has(item.removed)))
    .map(item => reviewedText(item, answer, kept).text).join(", ");
  const original = list.key.startsWith("/") ? texts.filter(item => !item.added).map(item => item.text).join(", ") : null;
  return { text: typed ? answer.edits[place!] : now, original, place, typed, ids };
}
