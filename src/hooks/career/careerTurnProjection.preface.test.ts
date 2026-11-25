import assert from "node:assert/strict";
import test from "node:test";
import { createCareerTurnProjection } from "./careerTurnProjection";
import type { CareerMessage } from "@/components/career/types";
import { toTalentMessageResponse } from "@/lib/talentOnboarding/models";

const at = (second: number) => `2026-11-05T00:00:${String(second).padStart(2, "0")}Z`;
const source: CareerMessage = { id: 1, role: "user", content: "기회 찾아줘", createdAt: at(0), messageType: "chat" };
const activity: CareerMessage = {
  id: 2, role: "assistant", content: "", createdAt: at(1), messageType: "career_turn_activity",
  workReplyId: "invocation:a", workStartedAt: at(1), workPending: true,
  workEvents: [{ id: "tool:0", kind: "tool", text: "공고 찾는 중", createdAt: at(3) }],
};
// Saved when the first tool was about to run, after the reply had started.
const preface: CareerMessage = {
  id: 3, role: "assistant", content: "어떤 방향이 맞을지 먼저 찾아볼게요.", createdAt: at(2),
  messageType: "chat", prefaceReplyId: "invocation:a",
};
const running = { latestMessageId: 3, activeInvocationIds: ["a"], activities: [{ id: "a", startedAt: at(1), logs: [] }] };

test("a preface sits right above its reply's activity, though it was saved after the reply started", () => {
  const rows = createCareerTurnProjection()([source, activity, preface], running);
  assert.deepEqual(rows.map(row => row.id), [1, 3, 2]);
  assert.equal(rows[1].workReplyId, undefined, "the preface stays its own chat bubble");

  const final: CareerMessage = { ...activity, id: 4, messageType: "chat", content: "세 곳을 찾았어요.",
    workPending: false, createdAt: at(5), workCompletedAt: at(5) };
  const done = createCareerTurnProjection()([source, activity, preface, final]);
  assert.deepEqual(done.map(row => row.id), [1, 3, 4]);
  assert.deepEqual(done[2].workEvents?.map(event => event.text), ["공고 찾는 중"]);
});

test("with input sent during the work, the preface stays above the reply's first part", () => {
  const input: CareerMessage = { ...source, id: 5, content: "연봉도 봐줘", createdAt: at(4) };
  const later = { ...activity, workEvents: [...activity.workEvents!, { id: "tool:1", kind: "tool" as const, text: "연봉 확인 중", createdAt: at(6) }] };
  const rows = createCareerTurnProjection()([source, later, preface, input], { ...running, latestMessageId: 5 });
  assert.deepEqual(rows.map(row => row.workReplyId ? `${row.workReplyId}:${row.workEvents?.map(e => e.text).join(",")}` : row.id),
    [1, 3, "invocation:a:공고 찾는 중", 5, "invocation:a:연봉 확인 중"]);
});

test("a preface keeps its place without its reply, and leaves with the deleted reply", () => {
  assert.deepEqual(createCareerTurnProjection()([source, preface]).map(row => row.id), [1, 3]);
  const rows = createCareerTurnProjection()([source, activity, preface], running, ["invocation:a"]);
  assert.deepEqual(rows.map(row => row.id), [1]);
});

test("the saved preface row carries its reply id, never the reply's own id", () => {
  const response = toTalentMessageResponse({
    id: 3, user_id: "user", conversation_id: "conversation", role: "assistant", content: preface.content,
    message_type: "chat", created_at: at(2), payload: { careerPrefaceReplyId: "invocation:a" },
  });
  assert.equal(response.prefaceReplyId, "invocation:a");
  assert.equal(response.workReplyId, undefined);
  const ordinary = toTalentMessageResponse({ id: 4, user_id: "user", conversation_id: "conversation",
    role: "assistant", content: "", message_type: "chat", created_at: at(2) });
  assert.equal(ordinary.prefaceReplyId, undefined);
});
