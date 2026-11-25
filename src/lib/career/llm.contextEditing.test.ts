import assert from "node:assert/strict";
import test from "node:test";
import { CLAUDE_MODEL } from "@/lib/llm/modelConfig";
import { OffloadStore } from "@/lib/career/workspace/offloads";

process.env.ANTHROPIC_API_KEY ||= "test-anthropic-key";
process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role";

const CONTEXT_MANAGEMENT = {
  edits: [{
    type: "clear_tool_uses_20250919",
    trigger: { type: "input_tokens", value: 80_000 },
    keep: { type: "tool_uses", value: 3 },
    clear_at_least: { type: "input_tokens", value: 20_000 },
    exclude_tools: ["upsert_plan"],
  }],
};
const APPLIED = [{ type: "clear_tool_uses_20250919", cleared_input_tokens: 31_000, cleared_tool_uses: 6 }];

type Captured = { url: string; headers: Headers; body: any };

async function withRuntime<T>(runtime: string | undefined, work: () => Promise<T>) {
  const previous = process.env.CAREER_AGENT_RUNTIME;
  if (runtime === undefined) delete process.env.CAREER_AGENT_RUNTIME;
  else process.env.CAREER_AGENT_RUNTIME = runtime;
  try { return await work(); }
  finally {
    if (previous === undefined) delete process.env.CAREER_AGENT_RUNTIME;
    else process.env.CAREER_AGENT_RUNTIME = previous;
  }
}

function mockFetch(respond: (request: Captured, index: number) => Response) {
  const requests: Captured[] = [];
  const llmLogs: any[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/rest/v1/llm_logs")) {
      llmLogs.push(JSON.parse(String(init?.body)));
      return Response.json([], { status: 201 });
    }
    if (url.includes("/rest/v1/")) return Response.json([]);
    const request = { url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
    requests.push(request);
    return respond(request, requests.length - 1);
  };
  return { requests, llmLogs, restore: () => { globalThis.fetch = original; } };
}

async function until(condition: () => boolean) {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++)
    await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(condition(), "condition was not met in time");
}

function message(content: unknown[], extra: Record<string, unknown> = {}) {
  return Response.json({
    id: "message", type: "message", role: "assistant", model: CLAUDE_MODEL, content,
    stop_reason: content.some((block: any) => block.type === "tool_use") ? "tool_use" : "end_turn",
    usage: { input_tokens: 10, output_tokens: 2 }, ...extra,
  });
}

function sse(events: Array<Record<string, unknown>>) {
  return new Response(
    events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

test("Harper runtime: the non-streaming Claude call goes through the SDK beta with context management and logs applied edits", async () => {
  const mock = mockFetch(() => message([{ type: "text", text: "확인했어요." }], { context_management: { applied_edits: APPLIED } }));
  try {
    const { runCareerChatAssistant } = await import("./llm");
    const text = await withRuntime("harper", () => runCareerChatAssistant({
      primaryModel: CLAUDE_MODEL, anthropicEffort: null,
      systemBlocks: [{ key: "harper", text: "You are Harper." }],
      messages: [{ role: "user", content: "안녕하세요" }],
      tools: [], executeTool: async () => ({}), usageLabel: "career/chat:assistant",
    }));
    assert.equal(text, "확인했어요.");
    const [request] = mock.requests;
    assert.match(request.url, /^https:\/\/api\.anthropic\.com\/v1\/messages(\?beta=true)?$/);
    assert.match(request.headers.get("anthropic-beta") ?? "", /context-management-2025-06-27/);
    assert.deepEqual(request.body.context_management, CONTEXT_MANAGEMENT);
    assert.equal(request.body.betas, undefined, "betas travel as a header, not in the body");
    await until(() => mock.llmLogs.length > 0);
    assert.deepEqual(mock.llmLogs[0].meta.contextManagement, { appliedEdits: APPLIED });
  } finally {
    mock.restore();
  }
});

test("Harper runtime: the streaming Claude fetch sends the beta header and body, and records edits from message_delta", async () => {
  const mock = mockFetch(() => sse([
    { type: "message_start", message: { id: "stream", model: CLAUDE_MODEL, usage: { input_tokens: 12, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "찾아볼게요." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 }, context_management: { applied_edits: APPLIED } },
    { type: "message_stop" },
  ]));
  try {
    const { runCareerChatAssistantStream } = await import("./llm");
    let streamed = "";
    const text = await withRuntime("harper", () => runCareerChatAssistantStream({
      primaryModel: CLAUDE_MODEL, anthropicEffort: null,
      systemBlocks: [{ key: "harper", text: "You are Harper." }],
      messages: [{ role: "user", content: "기회 찾아줘" }],
      tools: [], executeTool: async () => ({}), usageLabel: "career/chat:assistant",
      onTextDelta: delta => { streamed += delta; },
    }));
    assert.equal(text, "찾아볼게요.");
    assert.equal(streamed, "찾아볼게요.");
    const [request] = mock.requests;
    assert.equal(request.url, "https://api.anthropic.com/v1/messages");
    assert.equal(request.headers.get("anthropic-beta"), "context-management-2025-06-27");
    assert.equal(request.body.stream, true);
    assert.deepEqual(request.body.context_management, CONTEXT_MANAGEMENT);
    await until(() => mock.llmLogs.length > 0);
    assert.deepEqual(mock.llmLogs[0].meta.contextManagement, { appliedEdits: APPLIED });
  } finally {
    mock.restore();
  }
});

test("legacy runtime: Claude requests carry no beta header or context management", async () => {
  const mock = mockFetch((_request, index) => index === 0
    ? message([{ type: "text", text: "네." }])
    : sse([
        { type: "message_start", message: { id: "stream", model: CLAUDE_MODEL, usage: { input_tokens: 1, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "네." } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
      ]));
  try {
    const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
    const common = {
      primaryModel: CLAUDE_MODEL, anthropicEffort: null,
      systemBlocks: [{ text: "Be brief." }],
      messages: [{ role: "user" as const, content: "안녕" }],
      tools: [], executeTool: async () => ({}),
    };
    await withRuntime("legacy", async () => {
      await runCareerChatAssistant(common);
      await runCareerChatAssistantStream({ ...common, onTextDelta: () => {} });
    });
    assert.equal(mock.requests.length, 2);
    assert.equal(mock.requests[0].url, "https://api.anthropic.com/v1/messages");
    for (const request of mock.requests) {
      assert.equal(request.headers.get("anthropic-beta"), null);
      assert.equal(request.body.context_management, undefined);
    }
  } finally {
    mock.restore();
  }
});

test("offload hook: a large non-read result reaches the model as a saved file with a preview; read results pass through", async () => {
  const big = "회사 조사 ".repeat(8_000);
  const mock = mockFetch((_request, index) => index === 0
    ? message([
        { type: "text", text: "살펴볼게요." },
        { type: "tool_use", id: "call-research", name: "web_search", input: { query: "Harper" } },
        { type: "tool_use", id: "call-read", name: "read", input: { path: "USER.md" } },
      ])
    : message([{ type: "text", text: "정리했어요." }]));
  try {
    const { runCareerChatAssistant } = await import("./llm");
    const offloads = new OffloadStore("reply-1");
    const text = await runCareerChatAssistant({
      primaryModel: CLAUDE_MODEL, anthropicEffort: null,
      systemBlocks: [{ text: "Use tools." }],
      messages: [{ role: "user", content: "조사해줘" }],
      tools: ["web_search", "read"].map(name => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } })),
      executeTool: async () => ({ modelOutput: big }),
      offloads,
    });
    assert.equal(text, "정리했어요.");
    const results = mock.requests[1].body.messages.at(-1).content.filter((block: any) => block.type === "tool_result");
    const research = results.find((block: any) => block.tool_use_id === "call-research");
    const read = results.find((block: any) => block.tool_use_id === "call-read");
    assert.match(research.content, /^Saved as tool-results\/call-research\.txt · [\d,]+ chars · first 2,000 below\n/);
    assert.ok(research.content.length < 2_200);
    assert.ok(read.content.length > 30_000, "read results are never offloaded");
    assert.deepEqual(offloads.list().map(entry => entry.path), ["tool-results/call-research.txt"]);
    assert.ok(offloads.read("tool-results/call-research.txt")!.text.length > 30_000);
  } finally {
    mock.restore();
  }
});

test("offload hook: the OpenAI tool loop saves large results the same way and leaves small ones alone", async () => {
  const { client } = await import("@/lib/llm/llm");
  const { runCareerChatAssistant } = await import("./llm");
  const prototype = Object.getPrototypeOf(client.responses);
  const originalCreate = prototype.create;
  const bodies: any[] = [];
  prototype.create = async (body: any) => {
    bodies.push(body);
    const first = bodies.length === 1;
    return { id: `response-${bodies.length}`, model: "gpt-6-luna", status: "completed",
      output: [
        { type: "message", role: "assistant", content: [{ type: "output_text", text: first ? "살펴볼게요." : "정리했어요." }] },
        ...(first ? [
          { type: "function_call", id: "fc-big", call_id: "call-big", name: "open_url", arguments: "{}" },
          { type: "function_call", id: "fc-small", call_id: "call-small", name: "open_url", arguments: "{}" },
        ] : []),
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
  };
  try {
    const offloads = new OffloadStore("reply-2");
    let calls = 0;
    const text = await runCareerChatAssistant({
      primaryModel: "gpt-6-luna",
      systemBlocks: [{ text: "Use tools." }],
      messages: [{ role: "user", content: "읽어줘" }],
      tools: [{ type: "function", function: { name: "open_url", description: "Open", parameters: { type: "object", properties: {} } } }],
      executeTool: async () => ({ modelOutput: ++calls === 1 ? "x".repeat(40_000) : "짧은 결과" }),
      offloads,
    });
    assert.equal(text, "정리했어요.");
    const sent = JSON.stringify(bodies[1]);
    assert.match(sent, /Saved as tool-results\/call-big\.txt · 40,000 chars · first 2,000 below/);
    assert.ok(!sent.includes("x".repeat(3_000)));
    assert.ok(sent.includes("짧은 결과"));
    assert.deepEqual(offloads.list().map(entry => entry.path), ["tool-results/call-big.txt"]);
  } finally {
    prototype.create = originalCreate;
  }
});
