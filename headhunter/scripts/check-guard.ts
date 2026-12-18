// What each desk can open, exercised directly: the table of who reads and writes what, the size
// of the files that are shown whole, and what a wake's folder contains and puts back. No model involved.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openLocal } from "../src/db.js";
import { closeView, openView, saveView } from "../src/files.js";
import { fileAccess, tooLong } from "../src/guard.js";
import { newToken, Store } from "../src/store.js";

const linkedOf: Record<string, Set<string>> = { "people/kim": new Set(["acme"]), "people/lee": new Set(), "searches/acme": new Set(["kim", "searches/acme-2025"]) };
const linked = (desk: string) => linkedOf[desk] ?? new Set<string>();

const cases: [string, string, string][] = [
  // desk, path, expected
  ["searches/acme", "searches/acme/BRIEF.md", "rw"],
  ["searches/acme", "searches/acme/thread.md", "r"],
  ["searches/acme", "searches/acme/people/kim/ask.md", "rw"],
  ["searches/acme", "people/kim/PERSON.md", "r"],
  ["searches/acme", "people/kim/thread.md", "r"],
  ["searches/acme", "people/lee/PERSON.md", "none"],
  ["searches/acme", "people/lee/MATCHING.md", "r"],
  ["searches/acme", "people/kim/MATCHING.md", "r"],
  ["people/lee", "people/kim/MATCHING.md", "none"],
  ["searches/acme", "searches/other/BRIEF.md", "none"],
  ["searches/acme", "searches/acme-2025/BRIEF.md", "r"],
  ["searches/acme", "searches/acme-2025/thread.md", "r"],
  ["searches/acme", "searches/acme-2025/people/park/ask.md", "r"],
  ["people/kim", "searches/acme-2025/BRIEF.md", "none"],
  ["searches/acme", ".system/state.json", "none"],
  ["searches/acme", "desk/HARPER.md", "r"],
  ["searches/acme", "playbook/proposals/x.md", "rw"],
  ["searches/acme", "pool/anyone.md", "rw"],
  ["people/kim", "pool/anyone.md", "none"],
  ["people/kim", "pool/kim-own.md", "rw"],
  ["people/kim", "people/kim/PERSON.md", "rw"],
  ["people/kim", "people/kim/thread.md", "r"],
  ["people/kim", "searches/acme/PITCH.md", "r"],
  ["people/kim", "searches/acme/BRIEF.md", "none"],
  ["people/kim", "searches/acme/thread.md", "none"],
  ["people/kim", "searches/acme/research/company.md", "none"],
  ["people/kim", "searches/acme/conversations.md", "none"],
  ["searches/acme", "searches/acme/CRITERIA.md", "rw"],
  ["searches/acme", "searches/acme/scores/people.md", "r"],
  ["people/kim", "searches/acme/CRITERIA.md", "none"],
  ["people/kim", "searches/acme/scores/people.md", "none"],
  ["harper/review", "searches/acme/CRITERIA.md", "r"],
  ["people/kim", "searches/acme/research/people.md", "none"],
  ["people/kim", "searches/acme/people.md", "none"],
  ["people/kim", "searches/acme/STATUS.md", "none"],
  ["people/kim", "searches/acme/docs/d1.md", "r"],
  ["people/kim", "searches/acme/people/kim/ask.md", "r"],
  ["people/kim", "searches/acme/people/lee/ask.md", "none"],
  ["harper/review", "searches/acme/thread.md", "r"],
  ["harper/review", "playbook/LESSONS.md", "rw"],
  ["searches/acme", "playbook/finding-and-judging.md", "rw"],
  ["people/lee", "playbook/approaching-people.md", "rw"],
  ["searches/acme", "harper/review/STATUS.md", "none"],
  ["people/kim", "searches/other/PITCH.md", "none"],
  ["people/kim", "searches/other/MATCHING.md", "r"],
  ["searches/acme", "searches/other/MATCHING.md", "none"],
  ["people/kim", "people/lee/PERSON.md", "none"],
  ["people/lee", "searches/acme/PITCH.md", "none"],
];
let bad = 0;
for (const [desk, p, want] of cases) {
  const got = fileAccess(linked(desk), desk, p, desk === "people/kim" ? "pool/kim-own.md" : undefined);
  if (got !== want) { bad++; console.log(`MISMATCH ${desk} ${p}: got ${got}, want ${want}`); }
}
console.log(`fileAccess: ${cases.length - bad}/${cases.length} as expected`);

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "hh-guard-"));
const sizes: [string, number, boolean][] = [
  ["people/kim/STATUS.md", 14_000, true],
  ["people/kim/STATUS.md", 14_001, false],
  ["people/kim/notes/long.md", 50_000, true],
];
const hb = sizes.filter(([p, n, fits]) => (tooLong(p, n) === null) !== fits).length;
console.log(`sizes: ${sizes.length - hb}/${sizes.length} as expected`);

// A wake's folder: only what the desk may read comes out, and only what it may write goes back.
const db = await openLocal(path.join(ws, "db"));
const store = new Store(db);
const at = "2026-12-14T00:00:00.000Z";
for (const id of ["acme", "other"]) await store.addSearch({ id, company: id, contacts: [], origin: "request", replyToken: newToken(), createdAt: at });
for (const id of ["kim", "lee"]) await store.addPersonWithinDailyLimit({ id, name: id, emails: [`${id}@x.test`], refs: [], replyToken: newToken(), createdAt: at }, 99);
await store.addLink({ search: "acme", person: "kim", openedAt: at });
const files: Record<string, string> = {
  "searches/acme/BRIEF.md": "salary band 9", "searches/acme/PITCH.md": "pitch", "searches/acme/people/kim/ask.md": "ask",
  "searches/acme/people/lee/ask.md": "ask about lee", "searches/other/PITCH.md": "other pitch", "people/kim/PERSON.md": "kim",
  "people/lee/PERSON.md": "lee", "playbook/README.md": "playbook", "people/kim/MATCHING.md": "kim: robotics leads, after spring",
  "people/lee/MATCHING.md": "lee: anything",
};
for (const [p, body] of Object.entries(files)) await store.writeFile(p, body, at);

let vb = 0;
const expect = (label: string, ok: boolean) => {
  if (!ok) { vb++; console.log(`MISMATCH view: ${label}`); }
};
const view = await openView(store, "people/kim", new Date(at));
const has = (p: string) => fs.existsSync(path.join(view.root, p));
expect("kim's folder has the opportunity and kim's own record", ["searches/acme/PITCH.md", "searches/acme/people/kim/ask.md", "people/kim/PERSON.md", "people/kim/thread.md", "desk/HARPER.md"].every(has));
expect("but not the brief or the conversation with the company, which tell of confidences and other candidates", !["searches/acme/BRIEF.md", "searches/acme/thread.md"].some(has));
expect("kim's folder has no other candidate's folder, other search, other person", !["searches/acme/people/lee/ask.md", "searches/other/PITCH.md", "people/lee/PERSON.md"].some(has));
fs.writeFileSync(path.join(view.root, "searches/acme/PITCH.md"), "tampered");
fs.writeFileSync(path.join(view.root, "searches/acme/thread.md"), "tampered");
fs.writeFileSync(path.join(view.root, "people/kim/thread.md"), "tampered");
fs.mkdirSync(path.join(view.root, "people/kim/notes"), { recursive: true });
fs.writeFileSync(path.join(view.root, "people/kim/notes/a.md"), "note");
const changed = await saveView(store, view, at, "w1");
closeView(view);
expect("save writes back the new note only", changed.saved.join(",") === "people/kim/notes/a.md");
expect("the pitch kim cannot write is unchanged", (await store.readFile("searches/acme/PITCH.md")) === "pitch");
await store.updatePerson("lee", { suppressed: { at, reason: "asked to stop" } });
const searchView = await openView(store, "searches/acme", new Date(at));
expect("the search reads the record and conversation of the person it talks with", fs.readFileSync(path.join(searchView.root, "people/kim/PERSON.md"), "utf8") === "kim" && fs.existsSync(path.join(searchView.root, "people/kim/thread.md")));
expect("the search sees nothing of someone who is not its own and asked to stop", !fs.existsSync(path.join(searchView.root, "people/lee/MATCHING.md")) && !fs.existsSync(path.join(searchView.root, "people/lee/PERSON.md")));
fs.writeFileSync(path.join(searchView.root, "people/kim/PERSON.md"), "tampered");
await saveView(store, searchView, at, "w2");
expect("a search cannot change someone's record", (await store.readFile("people/kim/PERSON.md")) === "kim");
closeView(searchView);
const otherView = await openView(store, "searches/other", new Date(at));
expect("another company's search sees what kim asked to hear about and nothing else of kim or acme",
  fs.existsSync(path.join(otherView.root, "people/kim/MATCHING.md")) && !fs.existsSync(path.join(otherView.root, "people/kim/PERSON.md")) && !fs.existsSync(path.join(otherView.root, "searches/acme")));
closeView(otherView);
const reviewView = await openView(store, "harper/review", new Date(at));
fs.writeFileSync(path.join(reviewView.root, "playbook/LESSONS.md"), "ask about pay first");
fs.writeFileSync(path.join(reviewView.root, "searches/acme/BRIEF.md"), "tampered");
expect("the review reads both sides and writes only the playbook", fs.existsSync(path.join(reviewView.root, "people/kim/PERSON.md")) && (await saveView(store, reviewView, at, "w3")).saved.join(",") === "playbook/LESSONS.md");
closeView(reviewView);
await db.close();
fs.rmSync(ws, { recursive: true, force: true });
console.log(`views: ${vb ? `${vb} MISMATCHED` : "all as expected"}`);
process.exit(bad || hb || vb ? 1 : 0);
