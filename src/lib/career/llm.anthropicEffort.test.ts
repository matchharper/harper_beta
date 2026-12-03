import assert from "node:assert/strict";
import test from "node:test";
import { CLAUDE_MODEL } from "@/lib/llm/modelConfig";

test("a Sonnet effort selection calls Anthropic with the plain model and that effort", async () => {
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.ANTHROPIC_API_KEY;
  const previousOpenAIKey = process.env.OPENAI_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.OPENAI_API_KEY = "test-openai-key";
  const requests: any[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/rest/v1/")) return Response.json([]);
    assert.equal(String(url), "https://api.anthropic.com/v1/messages");
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({
      id: `sonnet-${requests.length}`, model: CLAUDE_MODEL,
      content: [{ type: "text", text: "확인했어요." }],
      stop_reason: "end_turn",
      usage: { input_tokens: 100, output_tokens: 20 },
    });
  };
  try {
    const { runCareerChatAssistant } = await import("./llm");
    const { resolveCareerTextChatModel } = await import("./textChatModelConfig");
    for (const selection of [`${CLAUDE_MODEL}-xhigh`, CLAUDE_MODEL]) {
      const { anthropicEffort, model } = resolveCareerTextChatModel(selection);
      await runCareerChatAssistant({
        primaryModel: model,
        anthropicEffort,
        systemBlocks: [{ key: "chat", text: "Answer the user." }],
        messages: [{ role: "user", content: "안녕하세요" }],
        tools: [],
        executeTool: async () => ({ ok: true, content: "" }),
        usageLabel: "career/chat:assistant",
      });
    }
    assert.equal(requests.length, 2);
    assert.equal(requests[0].model, CLAUDE_MODEL);
    assert.deepEqual(requests[0].output_config, { effort: "xhigh" });
    assert.equal(requests[1].model, CLAUDE_MODEL);
    assert.deepEqual(requests[1].output_config, { effort: "medium" });
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousKey;
    if (previousOpenAIKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousOpenAIKey;
  }
});
