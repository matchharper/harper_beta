import assert from "node:assert/strict";
import test from "node:test";
import { anthropicMessageStream } from "./anthropicStreamTestSupport";
import { buildCareerConversationPromptPlan } from "./prompts/conversationPlan";
import { CAREER_CAPABILITY_LOADER } from "./capabilities/registry";

const sse = (events: unknown[]) => new Response(
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
  { headers: { "Content-Type": "text/event-stream" } }
);

for (const streaming of [false, true])
for (const hasMemory of [false, true])
for (const hasToolNames of [false, true]) {
  test(`normal Career contract survives native tool continuation (stream=${streaming}, memory=${hasMemory}, toolNames=${hasToolNames})`, async () => {
    const originalFetch = globalThis.fetch;
    const keys = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"];
    const previous = keys.map((key) => process.env[key]);
    keys.forEach((key) => { process.env[key] = "test-key"; });
    const requests: any[] = [];
    const tools = [CAREER_CAPABILITY_LOADER, "read_document", "upsert_document"].map((name) => ({
      type: "function" as const,
      function: { name, description: name, parameters: { type: "object" } },
    }));
    const plan = buildCareerConversationPromptPlan({
      channel: "chat", isOnboardingDone: true, profile: null,
      structuredProfileText: "Complete confirmed profile.",
      talentContextSection: hasMemory ? "Search Brief\n[1] Remote\nRelevant memories\n[2] Confirmed project." : "",
      simulationAvailability: "inactive", gmailCapability: "available",
      toolNames: hasToolNames ? tools.map((tool) => tool.function.name) : [],
    });
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/rest/v1/")) return Response.json([]);
      assert.equal(String(url), "https://api.anthropic.com/v1/messages");
      const body = JSON.parse(String(init?.body));
      requests.push(body);
      assert.ok(requests.length <= 2);
      const first = requests.length === 1;
      const content = first
        ? [{ type: "tool_use", id: "read-fixture", name: "read_document", input: {} }]
        : [{ type: "text", text: "Prepared." }];
      const response = {
        id: `fixture-${requests.length}`, model: "claude-sonnet-5-5", content,
        stop_reason: first ? "tool_use" : "end_turn",
        usage: { input_tokens: 100, output_tokens: 10 },
      };
      return streaming ? sse([
        { type: "message_start", message: response },
        ...content.flatMap((block, index) => [
          { type: "content_block_start", index, content_block: block },
          { type: "content_block_stop", index },
        ]),
        { type: "message_delta", delta: { stop_reason: response.stop_reason }, usage: { output_tokens: 10 } },
        { type: "message_stop" },
      ]) : anthropicMessageStream(response as Parameters<typeof anthropicMessageStream>[0]); // the whole-message path collects a stream
    };
    try {
      const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
      const args = {
        primaryModel: "claude-sonnet-5-5", tools, systemBlocks: plan.promptBlocks,
        messages: [{ role: "user" as const, content: "Read the selected document." }],
        executeTool: async () => ({ ok: true }), onTextDelta: () => {},
        usageLabel: "test:career-cache-prefix",
      };
      assert.equal(await (streaming ? runCareerChatAssistantStream(args) : runCareerChatAssistant(args)), "Prepared.");
      assert.equal(requests.length, 2);
      const profile = plan.promptBlocks.find((b) => b.key === "profile_context")!.text;
      const memory = plan.promptBlocks.find((b) => b.key === "future_matching_insights")?.text;
      const cachedPrefix = (request: any) => {
        const indices = request.system.flatMap((block: any, index: number) => block.cache_control ? [index] : []);
        assert.equal(indices.length, hasMemory ? 2 : 1);
        assert.equal(request.system[indices[0]].text, profile);
        if (hasMemory) assert.equal(request.system[indices[1]].text, memory);
        // Anthropic allows four; with one system breakpoint the spare one ends the history.
        assert.equal((JSON.stringify(request).match(/"cache_control"/g) ?? []).length,
          hasMemory || request.messages.length === 1 ? 4 - Number(!hasMemory) : 4);
        return request.system.slice(0, indices.at(-1)! + 1);
      };
      assert.deepEqual(cachedPrefix(requests[0]), cachedPrefix(requests[1]));
      // The tool list has one breakpoint, so the conversation's own fits within Anthropic's four.
      for (const request of requests) {
        assert.equal(request.tools.filter((tool: any) => tool.cache_control).length, 1);
        assert.deepEqual(request.messages.at(-1).content.at(-1).cache_control, { type: "ephemeral" });
      }
      // The next completion resends the first one's conversation unchanged, so it reads it from the cache.
      const unmarked = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => key === "cache_control" ? undefined : v));
      assert.deepEqual(
        unmarked(requests[1].messages.slice(0, requests[0].messages.length)),
        unmarked(requests[0].messages)
      );
      assert.ok(plan.promptBlocks.some((block) => block.key === "career_main"));
      assert.ok(!plan.promptBlocks.some((block) => block.key === "tool_policy"));
      for (const request of requests) {
        assert.ok(!request.system.some((block: any) => block.text.includes("Tools executed in this user turn")));
        assert.ok(!request.system.some((block: any) => block.text.includes("## Tool Use Policy")));
      }
      for (const block of plan.promptBlocks) {
        for (const request of requests) {
          assert.equal(request.system.filter((b: any) => b.text === block.text).length, 1, block.key);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
      keys.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
    }
  });
}

test("on Anthropic what woke the turn stays where the turn began; the reply check follows the last tool result and the cached conversation", async () => {
  const { withConversationBlocks } = await import("./llm");
  const blocks = [
    { text: "What woke you: a schedule came due.", placement: "turn_start" as const },
    { text: "## Candidates", placement: "turn_start" as const },
    { text: "## Before this reply goes out", placement: "after_conversation" as const },
  ];
  const afterTools = withConversationBlocks([
    { role: "assistant", content: "지난 답" },
    { role: "user", content: "더 추천해 줘" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }, { type: "text", text: "follow-up note" }] },
  ], blocks);
  assert.deepEqual(afterTools[1], { role: "user", content: [
    { type: "text", text: "더 추천해 줘" },
    { type: "text", text: "What woke you: a schedule came due.\n\n## Candidates" },
  ] });
  const cached = { cache_control: { type: "ephemeral" } };
  assert.deepEqual(afterTools.at(-1), { role: "user", content: [
    { type: "tool_result", tool_use_id: "t1", content: "ok" },
    { type: "text", text: "follow-up note", ...cached },
    { type: "text", text: "## Before this reply goes out" },
  ] });
  // On the turn's first completion both land on its only message, in the same order as before.
  assert.deepEqual(withConversationBlocks([{ role: "user", content: "안녕" }], blocks).at(-1)?.content, [
    { type: "text", text: "안녕" },
    { type: "text", text: "What woke you: a schedule came due.\n\n## Candidates", ...cached },
    { type: "text", text: "## Before this reply goes out" },
  ]);
  assert.deepEqual(withConversationBlocks([{ role: "user", content: "안녕" }], []).at(-1)?.content, [
    { type: "text", text: "안녕", ...cached },
  ]);
});

test("a fixed tool list under a system breakpoint frees its breakpoint for the end of the history", async () => {
  const { buildAnthropicCachedInput } = await import("./llm");
  const tools = ["read", "reply"].map((name) => ({
    type: "function" as const,
    function: { name, description: name, parameters: { type: "object" } },
  }));
  const systemBlocks = [
    { key: "harper", text: "You are Harper.", cacheable: true },
    { key: "event_channel", text: "Channel: chat", cacheable: true },
    { key: "workspace", text: "USER.md", cacheable: true },
    { key: "event", text: "What woke you: a message.", placement: "turn_start" as const },
    { key: "reply_check", text: "## Before this reply goes out", placement: "after_conversation" as const },
  ];
  const turn = (messages: any[]) => buildAnthropicCachedInput({ messages, systemBlocks, tools });
  const cached = { cache_control: { type: "ephemeral" } };
  const first = await turn([
    { role: "user", content: "추천해 줘" },
    { role: "assistant", content: "세 곳을 찾았어요." },
    { role: "user", content: "더 보여 줘" },
  ]);
  assert.equal(first.tools.filter((tool) => tool.cache_control).length, 0);
  assert.deepEqual(first.messages.at(-1)?.content, [
    { type: "text", text: "더 보여 줘", ...cached },
    { type: "text", text: "What woke you: a message.", ...cached },
    { type: "text", text: "## Before this reply goes out" },
  ]);
  const later = await turn([
    { role: "user", content: "더 보여 줘" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
  ]);
  assert.deepEqual(later.messages[0].content, [
    { type: "text", text: "더 보여 줘", ...cached },
    { type: "text", text: "What woke you: a message." },
  ]);
  for (const request of [first, later]) {
    assert.equal((JSON.stringify(request).match(/"cache_control"/g) ?? []).length, 4);
  }
  // The next turn sends the earlier message as it was saved, without the turn-start text, so the
  // conversation up to the history breakpoint is byte for byte what the last turn cached.
  const next = await turn([
    { role: "user", content: "추천해 줘" },
    { role: "assistant", content: "세 곳을 찾았어요." },
    { role: "user", content: "더 보여 줘" },
    { role: "assistant", content: "두 곳 더 있어요." },
    { role: "user", content: "고마워" },
  ]);
  const unmarked = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => key === "cache_control" ? undefined : v));
  assert.deepEqual(unmarked(next.messages.slice(0, 2)), unmarked(first.messages.slice(0, 2)));
  assert.deepEqual(unmarked(next.messages[2].content), unmarked(first.messages[2].content.slice(0, 1)));
});
