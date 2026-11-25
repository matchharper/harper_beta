import assert from "node:assert/strict";
import test from "node:test";
import { FakeAdmin } from "./testSupport";
import type { WorkspaceDeps, WorkspaceScope } from "./types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const workspace = import("./index");

const USER = "00000000-0000-4000-a000-000000000001";
const NOW = new Date("2026-11-24T12:00:00Z");
type Row = Record<string, any>;

function scopeFor(admin: FakeAdmin, deps: Partial<WorkspaceDeps> = {}): WorkspaceScope {
  return {
    admin: admin.asClient(), userId: USER, conversationId: "00000000-0000-4000-a000-000000000002", locale: "ko",
    timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] },
    deps: { now: () => NOW, ...deps },
  };
}

async function sessionFor(scope: WorkspaceScope) {
  const { WorkspaceSession, OffloadStore } = await workspace;
  return new WorkspaceSession(scope, { offloads: new OffloadStore("reply-1") });
}

const suggestion = (id: string, fields: Row = {}): Row => ({
  id, user_id: USER, kind: "event", url: "https://lu.ma/ai-seoul", title: "AI Engineers Seoul", source: "Luma",
  reason: "LLM 인프라 발표가 있어요", starts_at: "2026-12-03T10:00:00.000Z", ends_at: null, location: "Gangnam",
  published_at: null, expires_at: "2026-12-04T10:00:00.000Z", deadline: null, status: "new", origin: "harper_offer",
  created_at: "2026-11-22T00:00:00Z", ...fields,
});

test("home.md adds and removes items through the content suggestion executor and refuses changes", async () => {
  const admin = new FakeAdmin({ career_content_suggestions: [suggestion("11111111-2222-4333-8444-555555555555")] });
  const calls: Row[] = [];
  const session = await sessionFor(scopeFor(admin, {
    manageContentSuggestions: async input => {
      calls.push(input);
      return { modelOutput: `${input.operation}: ok` };
    },
  }));
  const text = await session.read({ path: "home.md" });
  assert.match(text, /\[c11111111 · new\] AI Engineers Seoul/);
  assert.match(text, /when: 2026-12-03 19:00/);
  const added = await session.edit({ path: "home.md", edits: [{ old: "", new: "Rust Meetup\n  kind: event\n  url: https://meetup.com/rust\n  when: 2026-12-10 19:30\n  why: 시스템 프로그래밍 관심과 맞아요" }] });
  assert.match(added, /add: ok/);
  assert.deepEqual(calls[0], { operation: "add", items: [{ kind: "event", url: "https://meetup.com/rust", title: "Rust Meetup", reason: "시스템 프로그래밍 관심과 맞아요", startsAt: "2026-12-10T19:30:00+09:00" }] });
  await session.edit({ path: "home.md", edits: [{ old: "[c11111111 · new] AI Engineers Seoul\n", new: "" }] });
  assert.deepEqual(calls[1], { operation: "remove", ids: ["11111111-2222-4333-8444-555555555555"] });
  const changed = await session.edit({ path: "home.md", edits: [{ old: "Gangnam", new: "Pangyo" }] });
  assert.match(changed, /a saved item cannot be changed \(c11111111\)/);
  const incomplete = await session.edit({ path: "home.md", edits: [{ old: "", new: "Something\n  kind: article" }] });
  assert.match(incomplete, /needs url; "Something" needs why/);
  assert.equal(calls.length, 2);
});

test("appointments.md records, updates and cancels through the appointment executor", async () => {
  const admin = new FakeAdmin({
    meeting_schedules: [{
      id: "a1b2c3d4-0000-4000-a000-000000000001", talent_id: USER, role_id: null, scheduling_source: "external", title: "Toss 2nd interview",
      content: "Bring the system design notes", timezone: "Asia/Seoul", confirmed_start_at: "2026-11-26T05:00:00.000Z",
      confirmed_end_at: "2026-11-26T06:00:00.000Z", status: "confirmed", version: 2, source_key: "gmail:t1", source_refs: {},
    }],
  });
  const calls: Row[] = [];
  const session = await sessionFor(scopeFor(admin, {
    upsertTalentSchedules: async input => {
      calls.push(input);
      return { schedule: { id: "f0f0f0f0-0000-4000-a000-000000000009", version: 1 } };
    },
  }));
  const text = await session.read({ path: "appointments.md" });
  assert.match(text, /\[aa1b2c3d4 · v2\] Toss 2nd interview\n\s*\d+\t  when: 2026-11-26 14:00 to 15:00 \(Asia\/Seoul\)/);
  const moved = await session.edit({ path: "appointments.md", edits: [{ old: "2026-11-26 14:00 to 15:00", new: "2026-11-26 16:00 to 17:00" }] });
  assert.match(moved, /aa1b2c3d4 updated\. No company message or calendar invitation was sent\./);
  assert.deepEqual(calls[0], { action: "update", schedule_id: "a1b2c3d4-0000-4000-a000-000000000001", expected_version: 2, starts_at: "2026-11-26T16:00", ends_at: "2026-11-26T17:00", timezone: "Asia/Seoul" });
  await session.edit({ path: "appointments.md", edits: [{ old: "", new: "Coffee chat with Acme\n  when: 2026-11-28 10:00 to 10:30 (Asia/Seoul)\n  notes: Gangnam station" }] });
  assert.equal(calls[1].action, "create");
  assert.equal(calls[1].starts_at, "2026-11-28T10:00");
  assert.equal(calls[1].timezone, "Asia/Seoul");
  assert.match(String(calls[1].source_key), /^workspace:[0-9a-f]{16}$/);
  // An interview whose end nobody said is recorded by its start alone, as the file's note shows.
  assert.match(text, /`when: <date> <start> \(<time zone>\)`, with ` to <end>` after the start when the end is known/);
  await session.edit({ path: "appointments.md", edits: [{ old: "", new: "Lumen AI 1st interview\n  when: 2026-12-01 19:00 (Asia/Seoul)" }] });
  assert.equal(calls[2].action, "create");
  assert.equal(calls[2].starts_at, "2026-12-01T19:00");
  assert.equal("ends_at" in calls[2], false);
  await session.edit({ path: "appointments.md", edits: [{ old: "[aa1b2c3d4 · v2] Toss 2nd interview\n", new: "" }] });
  assert.deepEqual(calls.at(-1), { action: "cancel", schedule_id: "a1b2c3d4-0000-4000-a000-000000000001", expected_version: 2 });
});

test("records/recommendations is one read-only file per recommendation, newest first", async () => {
  const items = [
    { id: "aaaa1111-0000-4000-a000-000000000001", roleId: "r1", targetKind: "role", companyName: "Acme", title: "Backend Engineer", sourceType: "external", opportunityType: "external", recommendedAt: "2026-11-22T00:00:00Z", recommendationReasons: ["Payments depth"], recommendationConcerns: [], feedback: "positive", feedbackAt: "2026-11-23T00:00:00Z", feedbackReason: "좋은 팀", savedStage: "saved", status: "active", isExpired: false, employmentTypes: [], location: "Seoul", workMode: null, externalJdUrl: "https://acme.com/jobs/1" },
    { id: "bbbb2222-0000-4000-a000-000000000002", roleId: "w9", targetKind: "company", companyName: "Beta", title: "Beta", sourceType: "external", opportunityType: "company", recommendedAt: "2026-11-10T00:00:00Z", recommendationReasons: [], recommendationConcerns: [], feedback: null, feedbackAt: null, feedbackReason: null, savedStage: null, status: "active", isExpired: false, employmentTypes: [], location: null, workMode: null, externalJdUrl: null },
  ];
  const session = await sessionFor(scopeFor(new FakeAdmin({}), { opportunityHistory: async () => items as never }));
  const listing = await session.read({ path: "records/recommendations/" });
  const lines = listing.split("\n");
  assert.match(lines[1], /^records\/recommendations\/2026-11-22-acme-backend-engineer--aaaa1111\.md · \d+ tokens · 2026-11-22 09:00 · Acme · Backend Engineer · positive · saved$/);
  assert.match(lines[2], /^records\/recommendations\/2026-11-10-beta-beta--bbbb2222\.md/);
  const file = await session.read({ path: "records/recommendations/2026-11-22-acme-backend-engineer--aaaa1111.md" });
  assert.match(file, /Reaction: positive on 2026-11-23 09:00 — 좋은 팀/);
  assert.match(file, /read-only/);
  assert.match(await session.write({ path: "records/recommendations/x--aaaa1111.md", content: "x" }), /read-only; the server writes records/);
  const records = await session.read({ path: "records" });
  assert.match(records, /^records\/recommendations\/ · folder · 2 entries/m);
});

test("profiles/ lists every saved version and reads one with the ID and revision update_profile takes", async () => {
  const DEFAULT = "cccc1111-0000-4000-a000-000000000001", COPY = "dddd2222-0000-4000-a000-000000000002";
  const version = (id: string, fields: Row) => ({ id, talent_id: USER, purpose: null, is_archived: false, created_at: "2026-11-01T00:00:00Z", ...fields });
  const snapshot = { talentUser: { user_id: USER, name: "Kim", headline: "Payments PM", bio: "결제 PM" }, talentExperiences: [], talentEducations: [], talentExtras: [] };
  const admin = new FakeAdmin({ talent_profiles: [
    version(DEFAULT, { title: "기본 프로필", current_revision: 3, is_default: true, updated_at: "2026-11-20T00:00:00Z" }),
    version(COPY, { title: "Lumen AI 지원용", purpose: "AI PM 지원", current_revision: 1, is_default: false, updated_at: "2026-11-22T00:00:00Z" }),
  ] }, {
    read_talent_profile_v1: async args => ({ profileId: args.p_profile_id, revision: 1, title: "Lumen AI 지원용", purpose: "AI PM 지원", isDefault: false, isArchived: false, snapshot }),
  });
  const session = await sessionFor(scopeFor(admin));
  const listing = (await session.read({ path: "profiles/" })).split("\n");
  assert.match(listing[1], /^profiles\/lumen-ai-지원용--dddd2222 · 2026-11-22 09:00 · profile dddd2222-0000-4000-a000-000000000002 · Lumen AI 지원용 · revision 1 — AI PM 지원$/);
  assert.match(listing[2], /^profiles\/기본-프로필--cccc1111 · .* · revision 3 · default$/);
  const file = await session.read({ path: "profiles/lumen-ai-지원용--dddd2222" });
  assert.match(file, /^profile dddd2222-0000-4000-a000-000000000002 · Lumen AI 지원용 · revision 1 — AI PM 지원$/m);
  assert.match(file, /Payments PM/);
  assert.deepEqual(admin.rpcCalls.at(-1), { name: "read_talent_profile_v1", args: { p_talent_id: USER, p_profile_id: COPY, p_revision: null } });
  assert.match(await session.write({ path: "profiles/lumen-ai-지원용--dddd2222", content: "x" }), /read-only; update_profile changes it/);
  // profile.md is the default version; its header carries that version's ID and revision.
  assert.match(await session.read({ path: "profile.md" }), /^profile cccc1111-0000-4000-a000-000000000001 · 기본 프로필 · revision 3 · default$/m);
});

test("reading mail marks the run, records the receipt and refuses when Gmail is not connected", async () => {
  const receipts: Row[] = [];
  const emails = [
    { messageId: "m1", threadId: "t1", from: "recruiter@acme.com", to: "me@x.com", cc: null, subject: "Interview", receivedAt: "2026-11-23T01:00:00Z", snippet: "Can you do Thursday?", content: "Can you do Thursday at 2pm?" },
    { messageId: "m2", threadId: "t1", from: "me@x.com", to: "recruiter@acme.com", cc: null, subject: "Re: Interview", receivedAt: "2026-11-23T03:00:00Z", snippet: "Yes", content: "Yes, Thursday works." },
  ];
  const scope = scopeFor(new FakeAdmin({}), {
    gmailSearch: async args => ({ status: "ok", mailboxGeneration: "gen-7", emails: args.threadId ? emails : emails.slice(0, 1), truncated: false, nextPageToken: null, assistantInstruction: "" }),
    recordMailReceipt: async (input, _result, context) => { receipts.push({ input, call: context.toolCallId }); },
  });
  const session = await sessionFor(scope);
  const thread = await session.read({ path: "mail/t1" }, { callId: "call-5" });
  assert.match(thread, /From the person's Gmail, newest message first\./);
  assert.ok(thread.indexOf("Yes, Thursday works.") < thread.indexOf("Can you do Thursday at 2pm?"));
  assert.equal(scope.provenance.externalRead, true);
  assert.deepEqual(scope.provenance.sourceRefs, [{ type: "gmail", originId: "gen-7" }]);
  assert.deepEqual(receipts[0], { input: { query: "", thread_id: "t1", max_results: 100, include_content: true }, call: "call-5" });
  const hits = await session.search({ query: "from:acme.com interview", path: "mail/" });
  assert.match(hits, /^search "from:acme\.com interview" in mail\/ · 1 hit\nmail\/t1 · 2026-11-23 · recruiter@acme\.com · Interview/);
  const offline = await sessionFor(scopeFor(new FakeAdmin({}), {
    gmailSearch: async () => ({ status: "connection_required", emails: [], truncated: false, nextPageToken: null, assistantInstruction: "" }),
  }));
  assert.equal(await offline.read({ path: "mail/t1" }), "Gmail is not connected; no mail was read.");
});

test("the evaluation context reads USER.md, the active goal and the named companies' records, without unconfirmed rows", async () => {
  const company = "3f2a9c1b-0000-4000-a000-000000000003";
  const admin = new FakeAdmin({
    talent_contexts: [
      { id: 1, talent_id: USER, ref: 1, collection: "brief", label: "Location", key: null, content: "Seoul", importance: null, source_refs: [], revision: 1, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z", deleted_at: null, company_workspace_id: null },
      { id: 2, talent_id: USER, ref: 2, collection: "memory", label: null, key: null, content: "Turned down Acme in 2024 over pay", importance: 3, source_refs: [], revision: 1, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-03T00:00:00Z", deleted_at: null, company_workspace_id: company },
      { id: 3, talent_id: USER, ref: 3, collection: "memory", label: null, key: null, content: "Unconfirmed mail fact", importance: 2, source_refs: [{ type: "web" }], revision: 1, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-03T00:00:00Z", deleted_at: null, company_workspace_id: null },
    ],
    company_workspace: [{ company_workspace_id: company, company_name: "Acme" }],
    talent_notes: [{ id: "eeeeeeee-0000-4000-a000-000000000001", talent_id: USER, kind: "think", title: "Fintech move", content: "Direction: payments infra", matching_id: null, company_workspace_id: null, revision: 3, created_at: "2026-11-10T00:00:00Z", updated_at: "2026-11-22T00:00:00Z" }],
    talent_opportunity_recommendation: [],
  });
  const { renderEvaluationUserContext } = await workspace;
  const first = await renderEvaluationUserContext({ admin: admin.asClient(), userId: USER, companyWorkspaceIds: [company] });
  assert.match(first.text, /## USER\.md\n# USER\.md/);
  assert.match(first.text, /Location: Seoul/);
  assert.match(first.text, /## goals\/fintech-move--eeeeeeee\/GOAL\.md\n# Fintech move/);
  assert.match(first.text, /## This person and Acme \(3f2a9c1b-0000-4000-a000-000000000003\)\nMemory \[2\] 2026-11-03: Turned down Acme in 2024 over pay/);
  assert.doesNotMatch(first.text, /Unconfirmed mail fact/);
  assert.match(first.version, /^[0-9a-f]{16}$/);
  const again = await renderEvaluationUserContext({ admin: admin.asClient(), userId: USER, companyWorkspaceIds: [company] });
  assert.equal(again.version, first.version);
});

test("the evaluation context is empty when the workspace holds nothing, so callers keep their fallback", async () => {
  const { renderEvaluationUserContext } = await workspace;
  const empty = await renderEvaluationUserContext({ admin: new FakeAdmin({ talent_contexts: [], talent_notes: [] }).asClient(), userId: USER });
  assert.equal(empty.text, "");
});
