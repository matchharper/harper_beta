// What each desk can read and write. Harper sees both sides of a search from either desk, so
// that what it tells one side is true and good for both. Two walls stay: one company's search
// is closed to every other company's (a company's own earlier searches are open to its next one),
// and a person's desk does not open other candidates' folders.
import path from "node:path";
import { config } from "./config.js";
import type { DeskId } from "./store.js";

export type Access = "rw" | "r" | "none";

// The last four are of a search a member asked for: the request's own files, and what this desk last gave its Harper.
export const SEARCH_SYSTEM_FILES = new Set(["thread.md", "conversations.md", "log.md", "REQUEST.md", "SHARE.md", "SEARCH.md", "QUESTIONS.md"]);
export const PERSON_SYSTEM_FILES = new Set(["thread.md", "log.md"]);
export const REVIEW_SYSTEM_FILES = new Set(["thread.md", "log.md"]);

// Files that are put in front of a wake whole, every time. Past the size that is shown,
// their reader would be working from a cut-off copy, so they cannot grow past it.
export function alwaysShown(rel: string) {
  const segs = rel.split(path.sep).filter(Boolean);
  const name = segs.at(-1) ?? "";
  if (segs.length === 3 && segs[0] === "searches") return ["STATUS.md", "BRIEF.md", "CRITERIA.md", "PITCH.md"].includes(name);
  if (segs.length === 3 && segs[0] === "people") return ["STATUS.md", "PERSON.md"].includes(name);
  if ((segs.length === 2 && segs[0] === "playbook" && name.endsWith(".md")) || segs.join("/") === "harper/review/STATUS.md") return true;
  return segs.length === 5 && segs[0] === "searches" && segs[2] === "people" && name === "ask.md";
}

// `linked`: for a person's desk, the searches that asked about them; for a search's desk, the
// people it is talking with, and the same company's other searches as `searches/<id>`.
// `own`: for a person's desk, the path of that person's file in `pool/`.
export function fileAccess(linked: ReadonlySet<string>, desk: DeskId, rel: string, own?: string): Access {
  const segs = rel.split(path.sep).filter(Boolean);
  if (segs.length === 0 || segs[0] === ".." || segs[0].startsWith(".")) return "none";
  if (segs[0] === "desk") return "r";
  const [kind, id] = desk.split("/");
  if (kind === "harper") {
    if (segs[0] === "playbook") return "rw";
    if (segs[0] === "harper") return segs.length === 3 && REVIEW_SYSTEM_FILES.has(segs[2]) ? "r" : "rw";
    return "r";
  }
  // How Harper judges and acts in every search, one file for each kind of situation. Any wake
  // corrects it the moment it learns something; the review keeps it short and true.
  if (segs[0] === "playbook") return "rw";
  if (kind === "searches") {
    // What each person said they would want to hear about, kept free of anything said in
    // confidence (PERSON.md), so that a later search can find people Harper already knows.
    if (segs[0] === "people" && segs.length === 3 && segs[2] === "MATCHING.md") return "r";
    if (segs[0] === "people") return segs[1] !== undefined && linked.has(segs[1]) ? "r" : "none";
    // What Harper learned about a field, a lab or a team while looking, and about each person
    // it read, for every later search.
    if (segs[0] === "library" || segs[0] === "pool") return "rw";
    // The same company's other searches, earlier or alongside: whom it said yes and no to and
    // why, its real bar, who decides, how it likes to work. Read only; each search keeps its own.
    if (segs[0] === "searches" && segs[1] !== id && linked.has(`searches/${segs[1]}`)) return "r";
    if (segs[0] !== "searches" || segs[1] !== id) return "none";
    return segs[2] === "docs" || segs[2] === "scores" || (segs.length === 3 && SEARCH_SYSTEM_FILES.has(segs[2])) ? "r" : "rw";
  }
  // The file every search reads about this person: kept free of what they said in confidence.
  if (segs[0] === "pool") return own && segs.join("/") === own ? "rw" : "none";
  if (segs[0] === "people" && segs[1] === id) {
    if (segs[2] === "docs") return "r";
    return segs.length === 3 && PERSON_SYSTEM_FILES.has(segs[2]) ? "r" : "rw";
  }
  // What every open search offers and to whom, in a few lines kept free of confidences, so that
  // Harper can weigh the opening it talks about against the others it knows.
  if (segs[0] === "searches" && segs.length === 3 && segs[2] === "MATCHING.md") return "r";
  if (segs[0] === "searches" && linked.has(segs[1])) {
    // What is about the opportunity, named one by one: a search keeps its list of candidates
    // under whatever name it likes, so anything not named here may tell of other people. The
    // brief and the research hold what the company said in confidence (terms, fees, requests) and
    // what its answers about others taught, and the conversation with the company names whom
    // Harper brought it: they stay closed. The pitch is written to be told.
    if (segs[2] === "people") return segs[3] === id ? "r" : "none";
    if (segs[2] === "docs") return "r";
    // So does SHARE.md, the text a member's company said yes to.
    return ["PITCH.md", "SHARE.md"].includes(segs.slice(2).join("/")) ? "r" : "none";
  }
  return "none";
}

// Why a file that is shown whole cannot be this long, or null when it fits.
export const tooLong = (rel: string, size: number) =>
  alwaysShown(rel) && size > config.coreFileChars
    ? `${rel} would be ${size} characters. It is shown whole at the start of a wake only up to ${config.coreFileChars}, so it cannot be longer than that. Keep in it what is true now; what happened earlier is already in log.md and thread.md, and longer material can live in another file.`
    : null;
