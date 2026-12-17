import assert from "node:assert/strict";
import test from "node:test";
import { readCareerConversationTextChatModel } from "./conversationTextChatModel.server";
import { DEFAULT_CAREER_TEXT_CHAT_MODEL } from "./textChatModelConfig";

test("server-generated replies reuse only this owner's conversation choice and default when none exists", async () => {
  for (const payload of [null, {}, { careerTextChatModel: "claude-sonnet-5-5-high", careerTextChatModelPicked: true }, { careerTextChatModel: "gpt-6.1-terra" }]) {
    const filters: unknown[] = [];
    const query: any = {
      select: () => query,
      eq: (key: string, value: string) => { filters.push([key, value]); return query; },
      not: () => query,
      order: (key: string, options: unknown) => { filters.push([key, options]); return query; },
      limit: () => query,
      maybeSingle: async () => ({ data: payload ? { payload } : null, error: null }),
    };
    const result = await readCareerConversationTextChatModel({ admin: { from: () => query } as any, userId: "owner", conversationId: "conversation" });
    assert.equal(result.model, payload && "careerTextChatModelPicked" in payload ? payload.careerTextChatModel : DEFAULT_CAREER_TEXT_CHAT_MODEL);
    assert.deepEqual(filters, [["user_id", "owner"], ["conversation_id", "conversation"], ["role", "user"], ["id", { ascending: false }]]);
  }
});

test("a saved form answer, which records no request choices, reads the conversation's newest recorded ones", async () => {
  const { readCareerConversationChoicePayload } = await import("./conversationTextChatModel.server");
  const recorded = { careerTextChatModel: "claude-sonnet-5-5", careerConversationVersion: "professional", careerRecommendationPace: "fast" };
  const query: any = {
    select: () => query, eq: () => query, not: () => query, order: () => query, limit: () => query,
    maybeSingle: async () => ({ data: { payload: recorded }, error: null }),
  };
  assert.deepEqual(await readCareerConversationChoicePayload({ admin: { from: () => query } as any, userId: "owner", conversationId: "conversation" }), recorded);
});
