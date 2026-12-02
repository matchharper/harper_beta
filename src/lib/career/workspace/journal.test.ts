import assert from "node:assert/strict";
import test from "node:test";
import { FakeAdmin } from "./testSupport";
import type { WorkspaceScope } from "./types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const workspace = import("./index");
const memoryReview = import("@/lib/career/background/memoryReview");

const USER = "00000000-0000-4000-a000-000000000001";
const CONVERSATION = "00000000-0000-4000-a000-000000000002";
const RUN = "00000000-0000-4000-a000-0000000000aa";
const NOW = new Date("2026-11-25T03:00:00Z");
type Row = Record<string, any>;

function scopeFor(admin: FakeAdmin, runKind: "chat" | "background" = "chat"): WorkspaceScope {
  return {
    admin: admin.asClient(), userId: USER, conversationId: CONVERSATION, locale: "ko",
    timeZone: "Asia/Seoul", runKind, provenance: { externalRead: false, sourceRefs: [] }, deps: { now: () => NOW },
  };
}

async function sessionFor(scope: WorkspaceScope) {
  const { WorkspaceSession, OffloadStore } = await workspace;
  return new WorkspaceSession(scope, { offloads: new OffloadStore("reply-1") });
}

const review = { toolContext: { backgroundInvocation: { runId: RUN, trigger: "career_memory_review" } } as any };

const message = (id: number, role: "user" | "assistant", content: string, createdAt: string, fields: Row = {}): Row => ({
  id, conversation_id: CONVERSATION, user_id: USER, role, content, message_type: "chat", payload: {}, created_at: createdAt, ...fields,
});

function seeded() {
  return new FakeAdmin({
    opportunity_discovery_run: [
      { id: RUN, talent_id: USER, trigger: "career_memory_review", trigger_payload: { reviewDay: "2026-11-24" }, created_at: "2026-11-24T17:10:00Z" },
      { id: "run-2", talent_id: USER, trigger: "career_daily_due", created_at: "2026-11-24T00:00:00Z",
        coverage: { conclusion: { text: "새 공고가 없어 연락하지 않았다.", delivered: false, at: "2026-11-24T00:05:00Z" } } },
    ],
    talent_messages: [
      message(1, "user", "어제 얘기", "2026-11-23T05:00:00Z"),
      message(2, "user", "연봉 협상할 때 뭐부터 말해야 해요?", "2026-11-24T01:00:00Z"),
      message(3, "assistant", "지금 받는 금액보다 원하는 범위를 먼저 말하는 게 좋아요.", "2026-11-24T01:02:00Z"),
      message(4, "assistant", "숨긴 메시지", "2026-11-24T01:03:00Z", { payload: { hidden: true } }),
      message(5, "user", "포트폴리오는 주말에 보낼게요", "2026-11-24T12:00:00Z", { message_type: "mail" }),
    ],
    talent_notes: [
      { id: "11111111-0000-4000-8000-000000000001", talent_id: USER, kind: "journal", title: "첫 탐색 방향 정리", content: "B2C 앱부터 보기로 했다.",
        source_refs: [], revision: 1, created_at: "2026-11-21T15:00:00Z", updated_at: "2026-11-22T17:00:00Z" },
    ],
    talent_external_operations: [
      { id: "op-1", user_id: USER, kind: "resource_search", status: "completed", created_at: "2026-11-24T02:00:00Z",
        request: { source: "gmail", mailboxGeneration: "gen-7", purpose: "면접 일정 메일 찾기" }, result: { count: 2 } },
    ],
  });
}

test("journal/ is written only by the nightly review, dated to the day it reviews, with that day's mail sources", async () => {
  const admin = seeded();
  const chat = await sessionFor(scopeFor(admin));
  const refused = await chat.write({ path: "journal/salary.md", content: "# 연봉 협상 조언\n\n내용" });
  assert.match(refused, /read-only; the nightly review writes the journal/);
  assert.equal((admin.tables.talent_notes ?? []).length, 1);

  const run = await sessionFor(scopeFor(admin, "background"));
  const created = await run.write({ path: "journal/salary.md", content: "# 연봉 협상 조언: 원하는 범위부터\n\n2026-11-24 10:00, 그는 물었다." }, review);
  assert.match(created, /journal\/2026-11-24-연봉-협상-조언-원하는-범위부터--[0-9a-f]{8}\.md created/);
  const second = await run.write({ path: "journal/portfolio.md", content: "# 포트폴리오는 주말에\n\n메일로 알려 왔다." }, review);
  assert.match(second, /journal\/2026-11-24-포트폴리오는-주말에--/);
  const rows = (admin.tables.talent_notes as Row[]).filter(row => row.kind === "journal" && row.title !== "첫 탐색 방향 정리");
  assert.deepEqual(rows.map(row => row.created_at), ["2026-11-23T15:00:00.000Z", "2026-11-23T15:00:01.000Z"]);
  assert.deepEqual(rows[0].source_refs, [{ type: "gmail", generation: "gen-7" }]);

  const listing = await chat.read({ path: "journal/" });
  assert.ok(listing.indexOf("포트폴리오는 주말에") < listing.indexOf("연봉 협상 조언") && listing.indexOf("연봉 협상 조언") < listing.indexOf("첫 탐색 방향 정리"));
  const path = /journal\/2026-11-24-연봉[^\s]*\.md/.exec(created)![0];
  const read = await chat.read({ path });
  assert.match(read, /What happened on 2026-11-24, as Harper's nightly review of that day wrote it/);
  assert.match(read, /그는 물었다/);
  const editRefused = await chat.edit({ path, edits: [{ old: "그는", new: "그녀는" }] });
  assert.match(editRefused, /read-only/);
  const edited = await run.edit({ path, edits: [{ old: "그는 물었다", new: "그가 물었다" }] }, review);
  assert.match(edited, /edited · revision 2/);

  const { readWorkspaceCore, renderWorkspaceCore } = await workspace;
  const core = renderWorkspaceCore(await readWorkspaceCore(scopeFor(admin)));
  assert.match(core, /journal\/ · 3 entries written by the nightly review:\n- journal\/2026-11-24-포트폴리오는-주말에--[0-9a-f]{8}\.md · 포트폴리오는 주말에/);
});

test("records/conversation/ holds each day's visible messages in original words with their ids", async () => {
  const admin = seeded();
  const session = await sessionFor(scopeFor(admin));
  const day = await session.read({ path: "records/conversation/2026-11-24.md" });
  assert.match(day, /\[message:2 · 10:00\] Person: 연봉 협상할 때 뭐부터 말해야 해요\?/);
  assert.match(day, /\[message:3 · 10:02\] Harper: 지금 받는 금액보다/);
  assert.match(day, /\[message:5 · 21:00 · email\] Person: 포트폴리오는 주말에 보낼게요/);
  assert.doesNotMatch(day, /숨긴 메시지|어제 얘기/);
  const listing = await session.read({ path: "records/conversation/" });
  assert.match(listing, /records\/conversation\/2026-11-24\.md/);
  assert.match(listing, /records\/conversation\/2026-11-23\.md/);
  const refused = await session.write({ path: "records/conversation/2026-11-24.md", content: "x" });
  assert.match(refused, /read-only/);
});

test("the review run starts from the day as the records hold it, and its earlier journal", async () => {
  const admin = seeded();
  const { reviewDayRecord } = await memoryReview;
  const text = await reviewDayRecord(admin.asClient(), USER, "2026-11-24");
  assert.match(text, /## The conversation on 2026-11-24 \(Asia\/Seoul\), 3 messages in original words/);
  assert.match(text, /\[message:2 · 10:00\] Person: 연봉 협상할 때/);
  assert.match(text, /### 09:05 · career_daily_due\nNothing from it reached them\. Its final text, kept private:\n새 공고가 없어 연락하지 않았다\./);
  assert.match(text, /- 11:00 · gmail · completed · returned 2 · 면접 일정 메일 찾기/);
  assert.match(text, /## Your journal of the latest earlier day, 2026-11-22, in full\n### journal\/2026-11-22-첫-탐색-방향-정리--11111111\.md \(revision 1\)\n# 첫 탐색 방향 정리\n\nB2C 앱부터 보기로 했다\./);
  assert.doesNotMatch(text, /어제 얘기|숨긴 메시지/);
});
