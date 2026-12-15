// The wall between desks, exercised directly: what each desk can open, what the hook lets a
// model do, and what a wake's folder contains and puts back. No model involved.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openLocal } from "../src/db.js";
import { closeView, openView, saveView } from "../src/files.js";
import { fileAccess, fileGuard } from "../src/guard.js";
import { newToken, Store } from "../src/store.js";

const linkedOf: Record<string, Set<string>> = { "people/kim": new Set(["acme"]), "people/lee": new Set() };
const linked = (desk: string) => linkedOf[desk] ?? new Set<string>();

const cases: [string, string, string][] = [
  // desk, path, expected
  ["searches/acme", "searches/acme/BRIEF.md", "rw"],
  ["searches/acme", "searches/acme/thread.md", "r"],
  ["searches/acme", "searches/acme/people/kim/report.md", "r"],
  ["searches/acme", "searches/acme/people/kim/ask.md", "rw"],
  ["searches/acme", "people/kim/PERSON.md", "none"],
  ["searches/acme", "people/kim/thread.md", "none"],
  ["searches/acme", "people/kim/MATCHING.md", "r"],
  ["people/lee", "people/kim/MATCHING.md", "none"],
  ["searches/acme", "searches/other/BRIEF.md", "none"],
  ["searches/acme", ".system/state.json", "none"],
  ["searches/acme", "desk/HARPER.md", "r"],
  ["searches/acme", "playbook/proposals/x.md", "rw"],
  ["people/kim", "people/kim/PERSON.md", "rw"],
  ["people/kim", "people/kim/thread.md", "r"],
  ["people/kim", "searches/acme/PITCH.md", "r"],
  ["people/kim", "searches/acme/BRIEF.md", "none"],
  ["people/kim", "searches/acme/thread.md", "none"],
  ["people/kim", "searches/acme/research/r1.md", "none"],
  ["people/kim", "searches/acme/people/kim/ask.md", "r"],
  ["people/kim", "searches/acme/people/kim/report.md", "rw"],
  ["people/kim", "searches/acme/people/lee/report.md", "none"],
  ["people/kim", "searches/other/PITCH.md", "none"],
  ["people/kim", "people/lee/PERSON.md", "none"],
  ["people/lee", "searches/acme/PITCH.md", "none"],
];
let bad = 0;
for (const [desk, p, want] of cases) {
  const got = fileAccess(linked(desk), desk, p);
  if (got !== want) { bad++; console.log(`MISMATCH ${desk} ${p}: got ${got}, want ${want}`); }
}
console.log(`fileAccess: ${cases.length - bad}/${cases.length} as expected`);

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "hh-guard-"));
const hook = fileGuard(linked("people/kim"), ws, "people/kim");
const call = async (tool_name: string, tool_input: unknown) => {
  const out: any = await hook({ hook_event_name: "PreToolUse", tool_name, tool_input } as any, undefined, { signal: new AbortController().signal });
  return out.hookSpecificOutput?.permissionDecision ?? "pass";
};
const hookCases: [string, unknown, string][] = [
  ["Read", { file_path: path.join(ws, "searches/acme/BRIEF.md") }, "deny"],
  ["Read", { file_path: "../../etc/passwd" }, "deny"],
  ["Read", { file_path: path.join(ws, "people/kim/../lee/PERSON.md") }, "deny"],
  ["Read", { file_path: path.join(ws, "searches/acme/PITCH.md") }, "pass"],
  ["Write", { file_path: path.join(ws, "searches/acme/PITCH.md") }, "deny"],
  ["Write", { file_path: path.join(ws, "searches/acme/people/kim/report.md") }, "pass"],
  ["Edit", { file_path: path.join(ws, "people/kim/thread.md") }, "deny"],
  ["Grep", { pattern: "salary", path: ws }, "deny"],
  ["Grep", { pattern: "salary", path: path.join(ws, "searches/acme") }, "deny"],
  ["Grep", { pattern: "salary" }, "allow"],
  ["Glob", { pattern: "../../searches/**", path: path.join(ws, "people/kim") }, "deny"],
  ["Glob", { pattern: "/etc/*" }, "deny"],
  ["Bash", { command: "cat .system/state.json" }, "deny"],
  ["WebFetch", { url: "https://example.com" }, "deny"],
  ["mcp__harper__send", { text: "hi" }, "pass"],
  ["Edit", { file_path: path.join(ws, "people/kim/log.md") }, "deny"],
  ["Write", { file_path: path.join(ws, "people/kim/STATUS.md"), content: "x".repeat(14_000) }, "pass"],
  ["Write", { file_path: path.join(ws, "people/kim/STATUS.md"), content: "x".repeat(14_001) }, "deny"],
  ["Write", { file_path: path.join(ws, "people/kim/notes/long.md"), content: "x".repeat(50_000) }, "pass"],
  ["Edit", { file_path: path.join(ws, "people/kim/PERSON.md"), old_string: "", new_string: "x".repeat(14_001) }, "deny"],
];
let hb = 0;
for (const [tool, input, want] of hookCases) {
  const got = await call(tool, input);
  if (got !== want) { hb++; console.log(`MISMATCH hook ${tool} ${JSON.stringify(input)}: got ${got}, want ${want}`); }
}
console.log(`hook (person desk): ${hookCases.length - hb}/${hookCases.length} as expected`);

// A wake's folder: only what the desk may read comes out, and only what it may write goes back.
const db = await openLocal(path.join(ws, "db"));
const store = new Store(db);
const at = "2026-12-14T00:00:00.000Z";
for (const id of ["acme", "other"]) await store.addSearch({ id, company: id, contacts: [], origin: "request", replyToken: newToken(), createdAt: at });
for (const id of ["kim", "lee"]) await store.addPersonWithinDailyLimit({ id, name: id, emails: [`${id}@x.test`], refs: [], replyToken: newToken(), createdAt: at }, 99);
await store.addLink({ search: "acme", person: "kim", openedAt: at });
const files: Record<string, string> = {
  "searches/acme/BRIEF.md": "salary band 9", "searches/acme/PITCH.md": "pitch", "searches/acme/people/kim/ask.md": "ask",
  "searches/acme/people/kim/report.md": "report v1", "searches/other/PITCH.md": "other pitch", "people/kim/PERSON.md": "kim",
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
expect("kim's folder has PITCH, ask, report, own record", ["searches/acme/PITCH.md", "searches/acme/people/kim/ask.md", "searches/acme/people/kim/report.md", "people/kim/PERSON.md", "people/kim/thread.md", "desk/HARPER.md"].every(has));
expect("kim's folder has no BRIEF, other search, other person", !["searches/acme/BRIEF.md", "searches/other/PITCH.md", "people/lee/PERSON.md"].some(has));
fs.writeFileSync(path.join(view.root, "searches/acme/people/kim/report.md"), "report v2");
fs.writeFileSync(path.join(view.root, "searches/acme/PITCH.md"), "tampered");
fs.writeFileSync(path.join(view.root, "people/kim/thread.md"), "tampered");
fs.mkdirSync(path.join(view.root, "people/kim/notes"), { recursive: true });
fs.writeFileSync(path.join(view.root, "people/kim/notes/a.md"), "note");
const changed = await saveView(store, view, at, "w1");
closeView(view);
expect("save writes back the report and the new note only", changed.sort().join(",") === "people/kim/notes/a.md,searches/acme/people/kim/report.md");
expect("the pitch kim cannot write is unchanged", (await store.readFile("searches/acme/PITCH.md")) === "pitch");
expect("the report has its new text", (await store.readFile("searches/acme/people/kim/report.md")) === "report v2");
await store.updatePerson("lee", { suppressed: { at, reason: "asked to stop" } });
const searchView = await openView(store, "searches/acme", new Date(at));
expect("the search sees the report but no person file", fs.existsSync(path.join(searchView.root, "searches/acme/people/kim/report.md")) && !fs.existsSync(path.join(searchView.root, "people/kim/PERSON.md")));
expect("the search sees what people want to hear about, except from someone who asked to stop",
  fs.existsSync(path.join(searchView.root, "people/kim/MATCHING.md")) && !fs.existsSync(path.join(searchView.root, "people/lee/MATCHING.md")));
fs.writeFileSync(path.join(searchView.root, "people/kim/MATCHING.md"), "tampered");
await saveView(store, searchView, at, "w2");
expect("a search cannot change someone's MATCHING.md", (await store.readFile("people/kim/MATCHING.md")) === "kim: robotics leads, after spring");
closeView(searchView);
await db.close();
fs.rmSync(ws, { recursive: true, force: true });
console.log(`views: ${vb ? `${vb} MISMATCHED` : "all as expected"}`);
process.exit(bad || hb || vb ? 1 : 0);
