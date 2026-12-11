import assert from "node:assert/strict";
import test from "node:test";

process.env.OPENAI_API_KEY ||= "test-key";
process.env.ANTHROPIC_API_KEY ||= "test-key";

// A background run has no progress handler: words written beside calls reach no one, so the next step must not be
// told they were shown (2026-12-10: told so, Haiku ended scheduled runs with an empty final text).
for (const withHandler of [false, true]) {
  test(`words beside calls are ${withHandler ? "" : "not "}reported as shown ${withHandler ? "with" : "without"} a progress handler`, async () => {
    const { runCareerChatAssistantStream } = await import("./llm");
    const { SHOWN_PROGRESS_FACT } = await import("@/lib/talentOnboarding/llm");
    const originalFetch = globalThis.fetch;
    const requests: any[] = [];
    globalThis.fetch = async (input, init) => {
      if (!String(input).includes("api.anthropic.com")) return Response.json([]);
      requests.push(JSON.parse(String(init?.body)));
      const first = requests.length === 1;
      const events = [
        { type: "message_start", message: { id: `m-${requests.length}`, type: "message", role: "assistant", content: [],
          model: "claude-haiku-5-5", stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: first ? "Three roles fit; checking them." : "Conclusion for the next run." } },
        { type: "content_block_stop", index: 0 },
        ...(first ? [
          { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "read-1", name: "read_context", input: {} } },
          { type: "content_block_stop", index: 1 },
        ] : []),
        { type: "message_delta", delta: { stop_reason: first ? "tool_use" : "end_turn" }, usage: { output_tokens: 1 } },
        { type: "message_stop" },
      ];
      return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    };
    try {
      await runCareerChatAssistantStream({
        primaryModel: "claude-haiku-5-5", usageLabel: "test:career-progress-fact",
        messages: [{ role: "user", content: "Periodic run came due." }],
        systemBlocks: [{ text: "Read the context as needed." }],
        tools: [{ type: "function", function: { name: "read_context", description: "Read context", parameters: { type: "object", properties: {} } } }],
        onTextDelta: () => undefined,
        ...(withHandler ? { onAssistantMessage: async () => undefined } : {}),
        executeTool: async () => ({ modelOutput: "context" }),
      });
      assert.equal(requests.length, 2);
      const followUp = JSON.stringify(requests[1].messages.at(-1));
      assert.equal(followUp.includes(SHOWN_PROGRESS_FACT), withHandler);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}
