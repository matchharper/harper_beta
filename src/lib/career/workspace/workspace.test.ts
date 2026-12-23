import assert from "node:assert/strict";
import test from "node:test";
import { FakeAdmin, fakeWriteCareerNote } from "./testSupport";
import type { WorkspaceDeps, WorkspaceScope } from "./types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const workspace = import("./index");
const notesStore = import("@/lib/career/notes/store");

const USER = "00000000-0000-4000-a000-000000000001";
const CONVERSATION = "00000000-0000-4000-a000-000000000002";
const ACME = "3f2a9c1b-0000-4000-a000-000000000003";
const NOW = new Date("2026-11-24T12:00:00Z");

type Row = Record<string, any>;

const context = (ref: number, fields: Row): Row => ({
  id: ref, talent_id: USER, ref, collection: "memory", label: null, key: null, importance: 2,
  source_refs: [{ type: "conversation_message" }], revision: 1, created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-20T00:00:00Z", deleted_at: null, company_workspace_id: null, ...fields,
});

function baseTables(): Record<string, Row[]> {
  return {
    talent_contexts: [
      context(1, { collection: "brief", label: "Desired role", key: "desired_role", content: "AI PM", importance: null }),
      context(2, { content: "Worked on payments for 4 years", importance: 3, updated_at: "2026-11-21T00:00:00Z" }),
      context(3, { content: "Likes tea", importance: 1 }),
      context(4, { content: "Interviewed at Acme in 2024", company_workspace_id: ACME, company: { company_name: "Acme" } }),
      context(5, { content: "An offer from Beta arrived", source_refs: [{ type: "conversation_message" }, { type: "gmail", originId: "g1" }] }),
    ],
    company_workspace: [{ company_workspace_id: ACME, company_name: "Acme" }],
    talent_notes: [],
    talent_opportunity_recommendation: [],
    talent_setting: [{ user_id: USER, is_onboarding_done: true, preferred_locale: "ko", profile_visibility: "open", blocked_companies: [], engagement_types: ["full_time"] }],
  };
}

/** The write_talent_context executor's effect on the fake table, and the calls it received. */
function fakeContextExecutor(admin: FakeAdmin, calls: Row[]) {
  return async (input: Row) => {
    calls.push(input);
    const rows = admin.tables.talent_contexts;
    const applied: Row[] = [];
    for (const change of input.changes as Row[]) {
      if (change.op === "add") {
        const ref = Math.max(...rows.map(row => row.ref)) + 1;
        rows.push(context(ref, {
          collection: change.collection, content: change.content, label: change.label ?? (change.collection === "brief" ? "Career criteria" : null),
          key: change.key ?? null, importance: change.collection === "memory" ? change.importance ?? 1 : null,
          company_workspace_id: change.company ?? null, updated_at: NOW.toISOString(),
        }));
        applied.push({ ref });
        continue;
      }
      const row = rows.find(candidate => candidate.ref === change.ref);
      if (!row) throw new Error("unknown ref");
      if (change.op === "delete") row.deleted_at = NOW.toISOString();
      else Object.assign(row, {
        ...(change.content !== undefined ? { content: change.content } : {}),
        ...(change.importance !== undefined ? { importance: change.importance } : {}),
        ...(change.label !== undefined ? { label: change.label } : {}),
        source_refs: [...row.source_refs, { type: "conversation_message" }],
        revision: row.revision + 1,
      });
      applied.push({ ref: change.ref });
    }
    return { ok: true, applied };
  };
}

function scopeFor(admin: FakeAdmin, deps: Partial<WorkspaceDeps> = {}, runKind: "chat" | "background" = "chat"): WorkspaceScope {
  return {
    admin: admin.asClient(), userId: USER, conversationId: CONVERSATION, locale: "ko", timeZone: "Asia/Seoul", runKind,
    provenance: { externalRead: false, sourceRefs: [] },
    deps: { now: () => NOW, ...deps },
  };
}

async function sessionFor(scope: WorkspaceScope, ledger?: Record<string, string>) {
  const { WorkspaceSession, OffloadStore } = await workspace;
  return new WorkspaceSession(scope, { offloads: new OffloadStore("reply-1"), ledger });
}

test("USER.md shows Brief and Memory rows; mail rows wait unconfirmed and company rows live in companies/", async () => {
  const admin = new FakeAdmin(baseTables());
  const session = await sessionFor(scopeFor(admin));
  const text = await session.read({ path: "USER.md" });
  assert.match(text, /^USER\.md · revision \w+ · updated 2026-11-21 09:00 · written row by row\n 1\t# USER\.md\n/);
  assert.match(text, /\[b1 · 2026-11-20\] Desired role \(key: desired_role\): AI PM/);
  assert.match(text, /## Memory · changes matching\n\s*\d+\t> [^\n]+\n\s*\d+\t\[m2 · 2026-11-21\] Worked on payments for 4 years/);
  assert.match(text, /\[m5 · 2026-11-20 · from mail, unconfirmed\] An offer from Beta arrived/);
  assert.doesNotMatch(text, /Interviewed at Acme/);
  const company = await session.read({ path: `companies/acme--${ACME.slice(0, 8)}.md` });
  assert.match(company, /Company 3f2a9c1b-0000-4000-a000-000000000003/);
  assert.match(company, /\[m4 · 2026-11-20\] Interviewed at Acme in 2024/);
});

test("editing USER.md goes through the write_talent_context executor, row by row", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const scope = scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] });
  const session = await sessionFor(scope);
  const result = await session.edit({ path: "USER.md", edits: [
    { old: "Likes tea", new: "Likes green tea" },
    { old: "", new: "[brief] Location: Seoul or remote" },
  ] }, { callId: "call-1" });
  assert.deepEqual(calls[0].changes, [
    { op: "update", ref: 3, content: "Likes green tea" },
    { op: "add", collection: "brief", content: "Seoul or remote", label: "Location" },
  ]);
  assert.match(result, /^USER\.md: m3 updated · b6 added\./);
  // Removing a row's marker line deletes it; moving a row changes its importance.
  const current = await session.read({ path: "USER.md" });
  assert.match(current, /Likes green tea/);
  await session.edit({ path: "USER.md", edits: [{ old: "[m3 · 2026-11-20] Likes green tea\n", new: "" }] });
  assert.deepEqual(calls[1].changes, [{ op: "delete", ref: 3 }]);
  const zero = await session.edit({ path: "USER.md", edits: [{ old: "not in the file", new: "x" }] });
  assert.match(zero, /old appears 0 times in USER\.md/);
  assert.equal(calls.length, 2);
  // A marker the file never had is a new row, not a refusal (the line is what was meant).
  await session.edit({ path: "USER.md", edits: [{ old: "", new: "[m99 · 2026-11-01] invented\n" }] });
  assert.deepEqual(calls[2].changes.map((change: { op: string }) => change.op), ["add"]);
});

test("a write of a row file is read as rows: by path it adds them, at a revision it makes them the whole file", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const scope = scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] });
  const session = await sessionFor(scope);
  // A title and bullets written freely: the title is not a row, a known heading keeps its section, a repeated row is that row.
  const added = await session.write({ path: "USER.md", content: "# What I know\n- Likes tea\n- Prefers small teams (said 2026-11-26)\n\n## Brief\n[brief] Location: Seoul\n" });
  assert.deepEqual(calls[0].changes, [
    { op: "add", collection: "brief", content: "Seoul", label: "Location" },
    { op: "add", collection: "memory", content: "Prefers small teams (said 2026-11-26)", importance: 2 },
  ]);
  assert.match(added, /^USER\.md: b6 added · m7 added under Memory · supporting context\./);

  // A company file that has no rows yet is created by a write.
  const company = await session.write({ path: "companies/acme.md", content: "# Acme — their view\n\n- 2026-11-26 passed on Strategy Lead: \"not startup-like, pay is low\"\n- Acme then: founded 2010, 111 people; pay unconfirmed (my estimate)\n" });
  assert.deepEqual(calls[1].changes.map((change: Row) => [change.op, change.collection, change.company, change.importance]), [
    ["add", "memory", ACME, 2], ["add", "memory", ACME, 2],
  ]);
  assert.match(company, /companies\/acme--3f2a9c1b\.md: m8 added under Memory · supporting context · m9 added under Memory · supporting context\./);

  // A marker copied from another file names no row here: the row is new, as an edit takes it, not dropped.
  await session.write({ path: "companies/acme.md", content: "# Acme\n\n[m1 · 2026-12-17] Wants to talk with the product team\n" });
  assert.deepEqual(calls[2].changes.map((change: Row) => [change.op, change.content]), [["add", "Wants to talk with the product team"]]);

  // At a revision read to the end, the written rows are the whole file: a row left out is removed.
  const read = await session.read({ path: "USER.md" });
  const revision = /revision (\w+)/.exec(read)![1];
  const kept = read.split("\n").slice(1).map(line => line.replace(/^\s*\d+\t/, "")).filter(line => !line.includes("Likes tea")).join("\n");
  await session.write({ path: `USER.md@${revision}`, content: kept });
  assert.deepEqual(calls[3].changes, [{ op: "delete", ref: 3 }]);
  const stale = await session.write({ path: `USER.md@${revision}`, content: kept });
  assert.match(stale, /Nothing was saved/);
});

test("editing a keyed Brief row keeps its label and key: the key annotation has its own colon", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const scope = scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] });
  const session = await sessionFor(scope);
  const text = await session.read({ path: "USER.md" });
  assert.match(text, /Desired role \(key: desired_role\): AI PM/);
  await session.edit({ path: "USER.md", edits: [{ old: "Desired role (key: desired_role): AI PM", new: "Desired role (key: desired_role): AI PM at an LLM product team" }] });
  assert.deepEqual(calls[0].changes, [{ op: "update", ref: 1, content: "AI PM at an LLM product team" }]);
  const { parseBrief } = await import("./adapters/userContext");
  assert.deepEqual(parseBrief("Desired role (key: desired_role): AI PM: LLM products"), { label: "Desired role", key: "desired_role", content: "AI PM: LLM products" });
  assert.deepEqual(parseBrief("Pay: KRW 110M+"), { label: "Pay", key: undefined, content: "KRW 110M+" });
  assert.deepEqual(parseBrief("Remote only"), { label: null, key: undefined, content: "Remote only" });
});

test("rows written after reading mail carry the mail source and stay out of the starting input", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const scope = scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] });
  const session = await sessionFor(scope);
  session.markExternalRead({ type: "gmail", originId: "g2" });
  const receipt = await session.edit({ path: "USER.md", edits: [{ old: "", new: "Has an interview at Gamma next week" }] });
  assert.match(receipt, /carry the outside source they came from/);
  const added = admin.tables.talent_contexts.find(row => row.content === "Has an interview at Gamma next week")!;
  assert.deepEqual(added.source_refs.at(-1), { type: "gmail", originId: "g2" });
  const { readWorkspaceCore } = await workspace;
  const core = await readWorkspaceCore(scopeFor(admin));
  const user = core.files.find(file => file.path === "USER.md")!;
  assert.match(user.text, /^2 rows were written from outside text/);
  assert.doesNotMatch(user.text, /Gamma|offer from Beta/);
  assert.match(user.text, /Worked on payments/);
});

test("a run whose input carries a company's message writes rows that wait unconfirmed, without reading anything", async () => {
  const admin = new FakeAdmin(baseTables());
  const scope = scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, []) as WorkspaceDeps["writeTalentContext"] }, "background");
  scope.provenance = { externalRead: true, sourceRefs: [{ type: "company", originId: "intro-1" }] };
  const session = await sessionFor(scope);
  await session.edit({ path: "USER.md", edits: [{ old: "", new: "Wants KRW 100M or more" }] });
  const added = admin.tables.talent_contexts.find(row => row.content === "Wants KRW 100M or more")!;
  assert.deepEqual(added.source_refs.at(-1), { type: "company", originId: "intro-1" });
  assert.match(await (await sessionFor(scopeFor(admin))).read({ path: "USER.md" }), /from a company's message, unconfirmed\] Wants KRW 100M or more/);
});

test("a company file appends Memory linked to that company", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const session = await sessionFor(scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] }));
  const result = await session.edit({ path: `companies/acme--${ACME.slice(0, 8)}.md`, edits: [{ old: "", new: "Would move only for a lead role" }] });
  assert.deepEqual(calls[0].changes, [{ op: "add", collection: "memory", content: "Would move only for a lead role", importance: 1, company: ACME }]);
  assert.match(result, /m6 added under Memory · continuity/);
  const brief = await session.edit({ path: `companies/acme--${ACME.slice(0, 8)}.md`, edits: [{ old: "", new: "[brief] Salary: 1억" }] });
  assert.match(brief, /Brief rows live in USER\.md/);
});

test("HARPER.md: create, whole writes need the revision read to the end, edits compare revisions", async () => {
  const admin = new FakeAdmin(baseTables());
  const session = await sessionFor(scopeFor(admin));
  assert.match(await session.read({ path: "HARPER.md" }), /HARPER\.md does not exist yet; write creates it/);
  assert.match(await session.write({ path: "HARPER.md", content: "Prefers two options at a time.\n" }), /HARPER\.md created · revision 1/);
  assert.equal(admin.tables.talent_notes[0].kind, "harper");
  const fresh = await sessionFor(scopeFor(admin));
  assert.match(await fresh.write({ path: "HARPER.md", content: "x" }), /exists at revision 1\. A whole write replaces it and needs HARPER\.md@1/);
  assert.match(await fresh.write({ path: "HARPER.md@1", content: "x" }), /neither your input nor a read this reply showed all of HARPER\.md/);
  await fresh.read({ path: "HARPER.md" });
  assert.equal(fresh.ledger()["HARPER.md"], "1");
  assert.match(await fresh.write({ path: "HARPER.md@1", content: "Prefers two options at a time. Dislikes posting summaries.\n" }), /replaced · revision 2/);
  assert.match(await fresh.write({ path: "HARPER.md@1", content: "y" }), /read HARPER\.md to the end at revision 2, not 1/);
  assert.match(await fresh.edit({ path: "HARPER.md", edits: [{ old: "Dislikes posting summaries.", new: "Dislikes reading postings back." }] }), /edited · revision 3/);
  assert.equal(fresh.ledger()["HARPER.md"], "3");
  // Someone else changes it: the stored revision moves on and an old whole write is refused.
  admin.tables.talent_notes[0].revision = 7;
  assert.match(await fresh.write({ path: "HARPER.md@3", content: "z" }), /HARPER\.md is at revision 7, not 3/);
  assert.match(await fresh.edit({ path: "PREFERENCES.md", edits: [{ old: "", new: "Weekly digest on Mondays." }] }), /PREFERENCES\.md created · revision 1/);
  const { listNotes } = await notesStore;
  const listed = await listNotes(admin.asClient(), { userId: USER });
  assert.equal(listed.total, 0, "HARPER.md and PREFERENCES.md are not notes");
});

test("PREFERENCES.md is their words: a run without them adds lines but changes none, and Harper's own files stay Harper's", async () => {
  const admin = new FakeAdmin(baseTables());
  await (await sessionFor(scopeFor(admin))).edit({ path: "PREFERENCES.md", edits: [{ old: "", new: "Weekly digest on Mondays.\nNo calls before 10am." }] });
  const unattended = await sessionFor(scopeFor(admin, {}, "background"));
  assert.match(await unattended.edit({ path: "PREFERENCES.md", edits: [{ old: "Weekly digest on Mondays.", new: "Daily digest." }] }),
    /Nothing was saved: PREFERENCES\.md holds what they said[\s\S]*write in TO_BRING_UP\.md/);
  await unattended.read({ path: "PREFERENCES.md" });
  assert.match(await unattended.write({ path: "PREFERENCES.md@1", content: "No calls before 10am.\n" }), /Nothing was saved/);
  assert.match(await unattended.edit({ path: "PREFERENCES.md", edits: [{ old: "No calls before 10am.", new: "No calls before 10am.\nEvents in Seoul are welcome (2026-11-24, they said)." }] }),
    /edited · revision 2/);
  assert.match(String(admin.tables.talent_notes[0].content), /Weekly digest on Mondays\.\nNo calls before 10am\.\nEvents in Seoul/);
  assert.match(await unattended.write({ path: "HARPER.md", content: "Prefers a short list over a long one.\n" }), /created/);
  // What to raise with them later is Harper's list: a run without them adds to it and takes items off.
  assert.match(await unattended.write({ path: "TO_BRING_UP.md", content: "- Ask whether the Monday digest still suits them.\n- Tell them the design lead role reopened.\n" }), /created/);
  assert.match(await unattended.edit({ path: "TO_BRING_UP.md", edits: [{ old: "- Tell them the design lead role reopened.\n", new: "" }] }), /edited · revision 2/);
  const bringUp = admin.tables.talent_notes.find((row: any) => row.kind === "bring_up");
  assert.equal(bringUp?.content, "- Ask whether the Monday digest still suits them.\n");
});

test("a file every reply reads whole can't grow past its budget, and one already past it can still shrink", async () => {
  const admin = new FakeAdmin(baseTables());
  const session = await sessionFor(scopeFor(admin));
  const long = Array.from({ length: 400 }, (_, index) => `- 2026-11-${String(index % 28 + 1).padStart(2, "0")}: observation ${index} about how they like recommendations to be framed`).join("\n");
  assert.match(await session.write({ path: "HARPER.md", content: long }), /Nothing was saved: HARPER\.md would be [\d,]+ tokens, and every reply reads it whole within 2,000\. Make room/);
  assert.equal(admin.tables.talent_notes?.length ?? 0, 0);
  // A file that got past the budget before (written elsewhere) is edited down, not frozen.
  admin.tables.talent_notes = [{ id: "33333333-0000-4000-a000-000000000033", talent_id: USER, kind: "harper", title: "HARPER.md", content: long, revision: 1,
    source_refs: [], created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" }];
  assert.match(await session.edit({ path: "HARPER.md", edits: [{ old: "- 2026-11-01: observation 0 about how they like recommendations to be framed\n", new: "" }] }), /edited · revision 2/);
  assert.match(await session.edit({ path: "HARPER.md", edits: [{ old: "", new: "- 2026-11-25: one more line" }] }), /Nothing was saved: HARPER\.md would be/);
});

test("a whole file this reply wrote is written again by its path alone, unless it changed in between", async () => {
  const admin = new FakeAdmin(baseTables(), { write_career_note_v1: fakeWriteCareerNote });
  const session = await sessionFor(scopeFor(admin));
  // 2026-12-01: a goal created earlier in the reply, written again with the reply's recommendations.
  const created = await session.write({ path: "goals/early-team/GOAL.md", content: "# 초기 팀 핵심 멤버\n\n지역은 모두 열려 있다.\n" });
  const path = /^(goals\/\S+\/GOAL\.md) created · revision 1/.exec(created)![1];
  assert.match(await session.write({ path, content: "# 초기 팀 핵심 멤버\n\n다섯 곳을 소개했다.\n" }), /replaced · revision 2/);
  assert.match(await session.write({ path: "HARPER.md", content: "Prefers two options at a time.\n" }), /created · revision 1/);
  assert.match(await session.write({ path: "HARPER.md", content: "Prefers two options at a time. Dislikes summaries.\n" }), /replaced · revision 2/);
  // Someone else changed it after this reply wrote it: replacing it again needs reading it first.
  admin.tables.talent_notes.find(note => note.kind === "harper")!.revision = 7;
  assert.match(await session.write({ path: "HARPER.md", content: "y" }), /exists at revision 7\. A whole write replaces it and needs HARPER\.md@7 after reading it to the end/);
});

test("goals are think notes written through the note RPC; work notes are earlier records, read-only", async () => {
  const admin = new FakeAdmin(baseTables(), { write_career_note_v1: fakeWriteCareerNote });
  const session = await sessionFor(scopeFor(admin));
  const created = await session.write({ path: "goals/llm-search/GOAL.md", content: "# LLM 백엔드 이직\n\n연구와 제품을 함께 하는 팀으로 간다.\n" });
  const call = admin.rpcCalls.find(entry => entry.name === "write_career_note_v1")!;
  assert.equal(call.args.p_kind, "think");
  assert.equal(call.args.p_title, "LLM 백엔드 이직");
  const goal = admin.tables.talent_notes[0];
  const path = `goals/llm-백엔드-이직--${goal.id.slice(0, 8)}/GOAL.md`;
  assert.match(created, new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} created · revision 1`));
  assert.match(await session.read({ path }), /# LLM 백엔드 이직/);
  assert.match(await session.edit({ path, edits: [{ old: "간다", new: "옮긴다" }, { old: "", new: "Signals: two passes on infra roles." }] }), /edited · revision 2/);
  assert.equal(goal.content, "연구와 제품을 함께 하는 팀으로 옮긴다.\nSignals: two passes on infra roles.");
  const twice = await session.edit({ path, edits: [{ old: "o", new: "0" }] });
  assert.match(twice, /old appears \d+ times/);
  // What was done is told by the journal now (harness 4.6); a work note is neither created nor changed.
  assert.match(await session.write({ path: "notes/acme-research.md", content: "# Acme 조사\n\n리드가 바뀌었다." }),
    /read-only; work notes are earlier records .*journal\//);
  admin.tables.talent_notes.push({ id: "5d0c4f1e-0000-4000-8000-000000000001", talent_id: USER, kind: "work", title: "Acme 조사", content: "리드가 바뀌었다.", matching_id: null, company_workspace_id: null, source_refs: [], revision: 1, created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" });
  const listing = await session.read({ path: "notes/" });
  assert.match(listing, /^notes\/ · 1 entry, newest first\nnotes\/acme-조사--5d0c4f1e\.md · \d+ tokens · /);
  assert.match(await session.read({ path: "notes/acme-조사--5d0c4f1e.md" }), /리드가 바뀌었다/);
  assert.match(await session.edit({ path: "notes/acme-조사--5d0c4f1e.md", edits: [{ old: "", new: "더" }] }), /read-only/);
  const goals = await session.read({ path: "goals" });
  assert.match(goals, /goals\/llm-백엔드-이직--[0-9a-f]{8}\/ · folder · 1 entry/);
  assert.match(goals, /\n  goals\/llm-백엔드-이직--[0-9a-f]{8}\/GOAL\.md · \d+ tokens/);
  assert.match(await session.write({ path: `${path.replace("GOAL.md", "search.md")}`, content: "x" }), /does not exist|read-only/);
  assert.match(await session.write({ path: path.replace("GOAL.md", "notes/first.md"), content: "# First\n" }),
    /this goal has no search, so it has no earlier work notes/);
});

test("action_items.md says what the list is and is written row by row", async () => {
  const admin = new FakeAdmin({
    ...baseTables(),
    career_action_items: [{ id: "8c1d3c62-2f6e-4a5e-9f0b-7d7f9f1d2e3a", user_id: USER, deleted_at: null, revision: 2, title: "Review the Acme draft", description: "", button_text: "Review", action: { type: "send_message", text: "Show me the Acme draft" }, priority: 1, urgency: "soon" }],
  });
  const session = await sessionFor(scopeFor(admin));
  const text = await session.read({ path: "action_items.md" });
  assert.match(text, /The person's to-do list on Career home/);
  assert.match(text, /\[a8c1d3c62\] Review the Acme draft/);
  assert.match(text, /send: Show me the Acme draft/);
  assert.match(await session.edit({ path: "action_items.md", edits: [{ old: "urgency: soon", new: "urgency: asap" }] }), /use soon or urgent/);
});

test("large tool results are saved for the run and read back; read results never are", async () => {
  const { OffloadStore, OFFLOAD_THRESHOLD_CHARS, WorkspaceSession } = await workspace;
  const offloads = new OffloadStore("reply-1");
  const big = Array.from({ length: 2_000 }, (_, index) => `result line ${index}`).join("\n");
  assert.ok(big.length > OFFLOAD_THRESHOLD_CHARS);
  const preview = offloads.maybeOffload({ tool: "open_url", callId: "call_9", text: big });
  assert.match(preview, /^Saved as tool-results\/call_9\.txt · [\d,]+ chars · first 2,000 below\n/);
  assert.equal(offloads.maybeOffload({ tool: "read", callId: "call_10", text: big }), big);
  const session = new WorkspaceSession(scopeFor(new FakeAdmin(baseTables())), { offloads });
  const listing = await session.read({ path: "tool-results/" });
  assert.match(listing, /tool-results\/call_9\.txt · [\d,]+ tokens/);
  const read = await session.read({ path: "tool-results/call_9.txt", offset: 1990 });
  assert.match(read, /lines 1,990–2,000 of 2,000/);
  assert.match(read, /result line 1999/);
  const restored = new OffloadStore("reply-1", offloads.snapshot());
  assert.equal(restored.read("tool-results/call_9.txt")?.text, big);
});

test("search returns locations by words and meaning, older dated records rank lower, totals when cut", async () => {
  const admin = new FakeAdmin({
    ...baseTables(),
    talent_notes: [
      { id: "aaaaaaaa-0000-4000-a000-000000000001", talent_id: USER, kind: "work", title: "Payments search", content: "payments teams in Seoul", matching_id: null, company_workspace_id: null, revision: 1, created_at: "2026-06-01T00:00:00Z", updated_at: "2026-06-01T00:00:00Z" },
      { id: "bbbbbbbb-0000-4000-a000-000000000002", talent_id: USER, kind: "work", title: "Payments again", content: "payments roles in fintech", matching_id: null, company_workspace_id: null, revision: 1, created_at: "2026-11-23T00:00:00Z", updated_at: "2026-11-23T00:00:00Z" },
    ],
  }, {
    match_talent_context_memories: () => [{ ref: 3, score: 0.8 }],
  });
  const scope = scopeFor(admin, { embed: async () => [0.1, 0.2] });
  const session = await sessionFor(scope);
  const result = await session.search({ query: "payments" });
  const lines = result.split("\n");
  assert.match(lines[0], /^search "payments" · \d+ hits$/);
  const recent = lines.findIndex(line => line.startsWith("notes/payments-again--bbbbbbbb.md"));
  const old = lines.findIndex(line => line.startsWith("notes/payments-search--aaaaaaaa.md"));
  assert.ok(recent > 0 && old > recent, "the June note ranks below the November one");
  assert.ok(lines.some(line => /^USER\.md lines \d+–\d+ · 2026-11-21 · \[m2/.test(line)), "a confirmed fact is found by its words");
  const meaning = await session.search({ query: "drinks", path: "USER.md" });
  assert.match(meaning, /USER\.md lines \d+–\d+ · 2026-11-20 · Likes tea/);
  const cut = await session.search({ query: "payments", limit: 1 });
  assert.match(cut.split("\n")[0], /· best 1 shown$/);
  assert.match(await session.search({ query: "payments", since: "2026-11-01", path: "notes/" }), /^search "payments" in notes\/ · 1 hit\nnotes\/payments-again/);
});

test("search looks up meaning while it looks for words", async () => {
  const admin = new FakeAdmin(baseTables(), { match_talent_context_memories: () => [{ ref: 3, score: 0.8 }] });
  const log: string[] = [];
  const from = admin.from.bind(admin);
  admin.from = (table: string) => {
    const query = from(table);
    const then = query.then.bind(query);
    // Every table read takes a round trip.
    query.then = ((resolve: any, reject: any) => new Promise(done => setTimeout(done, 15))
      .then(() => { log.push(`read ${table}`); return then(resolve, reject); })) as typeof query.then;
    return query;
  };
  const session = await sessionFor(scopeFor(admin, { embed: async () => { log.push("meaning started"); return [0.1, 0.2]; } }));
  await session.search({ query: "payments" });
  assert.ok(log.indexOf("meaning started") === 0, log.slice(0, 4).join(", "));
});

test("the starting input keeps each file within its budget and says what it left out", async () => {
  const tables = baseTables();
  for (let ref = 10; ref < 400; ref++)
    tables.talent_contexts.push(context(ref, { content: `Fact number ${ref}: ${"detail ".repeat(12)}`, importance: ref % 3 + 1, updated_at: new Date(Date.UTC(2026, 9, 1) + ref * 3_600_000).toISOString() }));
  tables.talent_notes.push({ id: "cccccccc-0000-4000-a000-000000000001", talent_id: USER, kind: "harper", title: "HARPER.md", content: "Working style note. ".repeat(600), revision: 4, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" });
  const admin = new FakeAdmin(tables);
  const { readWorkspaceCore, renderWorkspaceCore, CORE_BUDGET } = await workspace;
  const core = await readWorkspaceCore(scopeFor(admin, {
    opportunityHistory: async () => [],
    readAgentContacts: async () => ({ messages: [], nextOffset: null }),
  }));
  const user = core.files.find(file => file.path === "USER.md")!;
  assert.ok(user.tokens <= CORE_BUDGET.user + 200, `USER.md core is ${user.tokens} tokens`);
  assert.match(user.text, /^USER\.md is [\d,]+ tokens; this input shows every Brief row and the Memory rows that fit 6,000 tokens by importance and recency \(down to \d{4}-\d{2}-\d{2}\); \d+ Memory rows are only in USER\.md\./);
  assert.match(user.text, /\[b1 · /);
  const harper = core.files.find(file => file.path === "HARPER.md")!;
  assert.equal(harper.complete, false);
  assert.match(harper.text, /^HARPER\.md is [\d,]+ tokens; its first \d+ of \d+ lines \([\d,]+ tokens\) are below, and the rest stays in the file\./);
  assert.ok(harper.tokens <= CORE_BUDGET.harper + 100, `HARPER.md core is ${harper.tokens} tokens`);
  const rendered = renderWorkspaceCore(core);
  assert.match(rendered, /### action_items\.md/);
  assert.match(rendered, /### profile\.md\n# profile\.md/);
  assert.match(rendered, /## Settings\n- Preferred language: /);
  assert.doesNotMatch(rendered, /Recommendations: Harper-connected|Default periodic run: every/);
  // Work notes are earlier records only; an account with none gets no notes/ line.
  assert.doesNotMatch(rendered, /^notes\//m);
  assert.match(rendered, /records\/recommendations\/ · 0 recommendations/);
  assert.doesNotMatch(rendered, /read_\w+|read it first|read more/i);
});

test("candidates.md attaches company cards, and says so when cards cannot be read", async () => {
  const matching = "dddddddd-0000-4000-a000-000000000001";
  const tables = baseTables();
  tables.talent_matchings = [{ id: matching, talent_id: USER, title: "Fintech PM", description: "", criteria: { brief: [{ ref: 1, label: "Desired role", content: "AI PM" }] }, revision: 2, archived_at: null, created_at: "2026-11-10T00:00:00Z", updated_at: "2026-11-22T00:00:00Z" }];
  tables.talent_notes = [{ id: "eeeeeeee-0000-4000-a000-000000000001", talent_id: USER, kind: "think", title: "Fintech move", content: "Direction", matching_id: matching, company_workspace_id: null, revision: 1, created_at: "2026-11-10T00:00:00Z", updated_at: "2026-11-22T00:00:00Z" }];
  const admin = new FakeAdmin(tables);
  const poolOptions = async () => ({ total: 4, options: [
    { text: "[1] Acme · PM (role r1) · score 82\nSeoul", companyWorkspaceId: ACME, standing: "open" as const },
    { text: "[3] Acme · Data PM (role r3) · score 70", companyWorkspaceId: ACME, standing: "open" as const },
    { text: "[2] Acme · Lead PM (role r2) · score 75 · recommended 11-22 (like)", companyWorkspaceId: ACME, standing: "recommended" as const },
    { text: "[4] Acme · Ops PM (role r4) · score 60", companyWorkspaceId: ACME, standing: "closed" as const },
  ] });
  const sameBrief = [{ ref: 1, label: "Desired role", content: "AI PM" }];
  const searchHistory = async () => ({ lines: ["- 2026-11-30 16:04 · named \"Acme\" → 1 evaluated, 1 new to this goal, 1 recommended from it"], latestBrief: sameBrief });
  const session = await sessionFor(scopeFor(admin, {
    poolOptions,
    searchHistory,
    explorationSummary: async () => "Options evaluated for this matching: 2 (postings 2 · companies 0) · recommended 1 · reactions 1. Read them with section=pool.",
    poolOptionDetails: async (_admin, args) => args.options.map(option => option.text.startsWith("[1] ")
      ? ["Seoul · Payments software for banks · team 120 (+20% in 12 months)", "Posting: Owns the payments roadmap."] : []),
  }));
  const goal = "goals/fintech-move--eeeeeeee";
  const search = await session.read({ path: `${goal}/search.md` });
  // Read-only files that come back whole carry no line numbers.
  assert.match(search, /## Conditions\nEach search scores options against their search brief in USER.md as it stands when the search runs, within this search's scope, set 2026-11-10:\n\(no scope beyond their search brief\)\n\n## Searches/);
  assert.match(search, /## Searches, newest first\n- 2026-11-30 16:04 · named "Acme" → 1 evaluated/);
  assert.doesNotMatch(search, /section=pool/);
  const candidates = await session.read({ path: `${goal}/candidates.md` });
  assert.match(candidates, /4 options evaluated: 2 not yet recommended at 2 companies, 1 recommended to them, 1 postings closed since/);
  // A leading option shows what a search result shows in place of its own short line; one without details keeps it.
  assert.match(candidates, /## Not yet recommended, one company per entry, first in the list's order \(2\)\n\[1\] Acme · PM \(role r1\) · score 82\n  Seoul · Payments software for banks · team 120 \(\+20% in 12 months\)\n  Posting: Owns the payments roadmap\.\n\[3\] Acme · Data PM/);
  assert.match(candidates, /## Recommended to them, newest first \(1\)\n\[2\] Acme · Lead PM/);
  assert.match(candidates, /## Postings closed since they were evaluated \(1\)\n\[4\] Acme · Ops PM/);
  // The starting input says the goal's search is there and how large, without listing its options.
  const { readWorkspaceCore, renderWorkspaceCore } = await workspace;
  const core = renderWorkspaceCore(await readWorkspaceCore(scopeFor(admin, {
    poolOptions,
    poolCounts: async () => ({ evaluated: 1457, recommended: 31, notYet: 1426, lastSearch: "2026-11-30 16:04", lastBrief: sameBrief }),
  })));
  assert.match(core, /goals\/fintech-move--eeeeeeee\/ · its search: 1,457 options evaluated, 31 recommended to them, 1,426 not yet; last searched 2026-11-30 16:04 \(search\.md, candidates\.md\)/);
  assert.doesNotMatch(core, /Acme · PM/);
  assert.doesNotMatch(core, /has changed since/);

  // A brief that moved after the latest search shows in search.md and on the goal line.
  const earlierBrief = [{ ref: 1, label: "Desired role", content: "Product lead" }];
  const moved = await sessionFor(scopeFor(new FakeAdmin(tables), {
    poolOptions, explorationSummary: async () => "",
    searchHistory: async () => ({ lines: ["- 2026-11-30 16:04 · named \"Acme\" → 1 evaluated · scored against an earlier brief"], latestBrief: earlierBrief }),
  }));
  assert.match(await moved.read({ path: `${goal}/search.md` }),
    /Their search brief has changed since the latest search \(latest change [^)]+\): edited \[1\] Desired role\. The options scored so far were judged by the earlier brief; the next search scores against the current one\./);
  const movedCore = renderWorkspaceCore(await readWorkspaceCore(scopeFor(new FakeAdmin(tables), {
    poolCounts: async () => ({ evaluated: 1457, recommended: 31, notYet: 1426, lastSearch: "2026-11-30 16:04", lastBrief: earlierBrief }),
  })));
  assert.match(movedCore, /last searched 2026-11-30 16:04; their search brief has changed since that search \(1 change\), so these were scored against an earlier one \(search\.md, candidates\.md\)/);

  // search finds options a search evaluated, by company or title, with where each stands.
  const found = await (await sessionFor(scopeFor(new FakeAdmin(tables), {
    poolSearch: async (_admin, args) => args.query.toLowerCase().includes("acme")
      ? [{ matchingId: matching, companyWorkspaceId: ACME, text: "[3] Acme · Data PM (role r3) · score 70 · not yet recommended", date: "2026-11-30T07:00:00Z", score: 1 }]
      : [],
  }))).search({ query: "Acme", path: "goals/" });
  assert.match(found, /goals\/fintech-move--eeeeeeee\/candidates\.md · 2026-11-30 · an evaluated option: \[3\] Acme · Data PM \(role r3\) · score 70 · not yet recommended/);
  const failing = await sessionFor(scopeFor(admin, { poolOptions, poolOptionDetails: async () => { throw new Error("not ready"); } }));
  assert.match(await failing.read({ path: `${goal}/candidates.md` }), /could not be read this time; their lines are short\.\n\n## Not yet recommended, one company per entry, first in the list's order \(2\)\n\[1\] Acme · PM \(role r1\) · score 82\n  Seoul\n/);
});

test("folders list newest first two levels deep, and the root lists the workspace", async () => {
  const admin = new FakeAdmin(baseTables());
  const session = await sessionFor(scopeFor(admin));
  const root = await session.read({ path: "/" });
  for (const entry of ["USER.md", "HARPER.md", "PREFERENCES.md", "action_items.md", "goals/", "notes/", "companies/", "records/", "shared/", "mail/", "calendar/", "skills/", "docs/", "tool-results/"])
    assert.match(root, new RegExp(`^${entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · `, "m"));
  const skills = await session.read({ path: "skills/" });
  assert.match(skills, /^skills\/first-conversation\/ · folder/m);
  assert.match(skills, /^  skills\/first-conversation\/SKILL\.md · [\d,]+ tokens/m);
  const skill = await session.read({ path: "skills/application/SKILL.md" });
  assert.match(skill, /^skills\/application\/SKILL\.md · revision \w+ · read-only\n/);
  const docs = await session.read({ path: "docs/product.md" });
  assert.match(docs, /# Harper product/);
});

test("a run without the person adds to USER.md but leaves what they stated for them to confirm", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const scope = scopeFor(admin, { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] }, "background");
  const session = await sessionFor(scope);
  const refused = await session.edit({ path: "USER.md", edits: [{ old: "Likes tea", new: "Likes coffee" }] });
  assert.match(refused, /m3 is what they told Harper, and this run has no one to confirm a change with/);
  assert.equal(calls.length, 0, "nothing reached the executor");
  await session.edit({ path: "USER.md", edits: [{ old: "", new: "Prefers mornings for calls" }] });
  assert.deepEqual(calls[0].changes.map((change: Row) => change.op), ["add"]);
  // A row this run wrote itself is still its own to correct.
  await session.edit({ path: "USER.md", edits: [{ old: "Prefers mornings for calls", new: "" }] });
  assert.deepEqual(calls[1].changes.map((change: Row) => change.op), ["delete"]);
  // When something they wrote themselves started the run, that is their word: what they said before can change by it.
  const started = await sessionFor({ ...scope, theirWord: true, provenance: { externalRead: false, sourceRefs: [] } });
  await started.edit({ path: "USER.md", edits: [{ old: "Likes tea", new: "Likes coffee" }] });
  assert.deepEqual(calls[2].changes.map((change: Row) => change.op), ["update"]);
  assert.doesNotMatch(await started.read({ path: "USER.md" }), /written by Harper without them\] Likes coffee/);
});

test("a row a run without the person wrote stays Harper's record until they say it in conversation", async () => {
  const admin = new FakeAdmin(baseTables());
  const calls: Row[] = [];
  const deps = { writeTalentContext: fakeContextExecutor(admin, calls) as WorkspaceDeps["writeTalentContext"] };
  await (await sessionFor(scopeFor(admin, deps, "background"))).edit({ path: "USER.md", edits: [{ old: "", new: "Applied to Krafton; submission not confirmed" }] });
  // The next night's run is another run, yet the row is still Harper's to correct; it stays in the input, marked.
  const nextNight = await sessionFor(scopeFor(admin, deps, "background"));
  assert.match(await nextNight.read({ path: "USER.md" }), /· written by Harper without them\] Applied to Krafton; submission not confirmed/);
  await nextNight.edit({ path: "USER.md", edits: [{ old: "Applied to Krafton; submission not confirmed", new: "Applied to Krafton" }] });
  assert.deepEqual(calls[1].changes.map((change: Row) => change.op), ["update"]);
  // Said again in conversation, it is their word, and a run without them leaves it.
  await (await sessionFor(scopeFor(admin, deps))).edit({ path: "USER.md", edits: [{ old: "Applied to Krafton", new: "Applied to Krafton on Nov 29" }] });
  const refused = await (await sessionFor(scopeFor(admin, deps, "background"))).edit({ path: "USER.md", edits: [{ old: "Applied to Krafton on Nov 29", new: "" }] });
  assert.match(refused, /is what they told Harper, and this run has no one to confirm a change with/);
});

test("the core's activity line leaves out Harper's own search and read receipts, so a reply's tool calls don't change it", async () => {
  const admin = new FakeAdmin(baseTables(), {
    career_search_history_v1: async () => [{ id: "s1", created_at: new Date().toISOString(), status: "completed",
      request: { tool: "open_url", scope: { detail: "page" } }, result: {} }],
  });
  const { readWorkspaceCore, renderWorkspaceCore } = await workspace;
  const rendered = renderWorkspaceCore(await readWorkspaceCore(scopeFor(admin, {
    opportunityHistory: async () => [],
    readAgentContacts: async () => ({ messages: [], nextOffset: null }),
  })));
  assert.match(rendered, /records\/activity\/ · search receipts, events and questions · no events or questions yet/);
  assert.doesNotMatch(rendered, /open_url/);
  assert.equal(admin.rpcCalls.some(call => call.name === "career_search_history_v1"), false);
});
