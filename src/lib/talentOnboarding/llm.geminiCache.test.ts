import assert from "node:assert/strict";
import test from "node:test";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";

async function sentMessages(messages: any[]) {
  const { openrouterClient } = await import("@/lib/llm/llm");
  const { runTalentAssistantCompletion } = await import("@/lib/talentOnboarding/llm");
  const completions = openrouterClient.chat.completions as any;
  const originalCreate = completions.create;
  let body: any = null;
  completions.create = async (received: any) => {
    body = received;
    return { choices: [{ message: { content: "ok" } }] };
  };
  try {
    await runTalentAssistantCompletion({ messages, primaryModel: "google/gemini-3.8-flash-low" });
  } finally {
    completions.create = originalCreate;
  }
  return body;
}

const markedIndexes = (messages: any[]) =>
  messages.flatMap((message, index) =>
    Array.isArray(message.content) && message.content.some((part: any) => part.cache_control) ? [index] : []);

test("Gemini's cache marker covers the conversation up to the message before the last", async () => {
  const body = await sentMessages([
    { role: "system", content: "system" },
    { role: "user", content: "first question" },
    { role: "assistant", content: "first answer" },
    { role: "user", content: "new question" },
  ]);
  assert.deepEqual(markedIndexes(body.messages), [2]);
  assert.deepEqual(body.messages[2].content, [{ type: "text", text: "first answer", cache_control: { type: "ephemeral" } }]);
  assert.equal(body.messages[3].content, "new question");
});

test("Gemini's cache marker passes over tool results and calls to the last message with text", async () => {
  const body = await sentMessages([
    { role: "system", content: "system" },
    { role: "user", content: "find roles" },
    { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "search", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "c1", content: "results" },
    { role: "user", content: "new question" },
  ]);
  assert.deepEqual(markedIndexes(body.messages), [1]);
});

test("a prompt of a system message and one request marks the system message", async () => {
  const body = await sentMessages([
    { role: "system", content: "system" },
    { role: "user", content: "request" },
  ]);
  assert.deepEqual(markedIndexes(body.messages), [0]);
});

test("Gemini 3.8 Flash goes to AI Studio first with fallbacks left on", async () => {
  const body = await sentMessages([
    { role: "system", content: "system" },
    { role: "user", content: "request" },
  ]);
  assert.equal(body.model, "google/gemini-3.8-flash");
  assert.deepEqual(body.provider, { order: ["google-ai-studio"] });
});
