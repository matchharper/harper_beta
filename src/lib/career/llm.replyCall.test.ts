import assert from "node:assert/strict";
import test from "node:test";
import { REPLY_SHOWN, REPLY_TOOL } from "./harper/tools/reply";
import { streamedJsonStringField } from "@/lib/llm/streamedJsonField";

const sse = (events: unknown[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

test("a streamed string field decodes across chunk boundaries, escapes and surrogate pairs", () => {
  const read = streamedJsonStringField("text");
  const chunks = ['{"te', 'xt": "호진님,\\', 'n좋은 곳 \\"다섯\\" 곳 \\ud83d', "\\ude00 끝", '", "other": "x"}'];
  assert.equal(chunks.map(read).join(""), '호진님,\n좋은 곳 "다섯" 곳 😀 끝');
});

async function withMockedProviders(work: (setFetch: (fetch: typeof globalThis.fetch) => void) => Promise<void>) {
  const originalFetch = globalThis.fetch;
  const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;
  const previousKeys = keys.map((key) => process.env[key]);
  for (const key of keys) process.env[key] = "test-key";
  let mockFetch: typeof fetch = async () => { throw new Error("Unexpected test request"); };
  globalThis.fetch = (...args) => mockFetch(...args);
  try {
    await work((next) => { mockFetch = next; });
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => {
      const previous = previousKeys[index];
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
const call = (id: string, name: string, input: unknown) => ({ type: "function_call", id: `fc-${id}`, call_id: id, name, arguments: JSON.stringify(input) });
const RECORDING = new Set(["upsert_opportunities", "write", "edit"]);
const REPLY = "호진님, 이번에는 다섯 곳을 골랐어요.\n\n가장 먼저 볼 곳은 [투모로로보틱스](role:r1)예요.";

/** A Responses stream: a reply call's arguments arrive in pieces, as the API sends them. */
function responseStream(id: string, output: any[]) {
  const events: unknown[] = [];
  for (const item of output) {
    if (item.type === "message") {
      events.push({ type: "response.output_text.delta", delta: item.content[0].text });
      continue;
    }
    events.push({ type: "response.output_item.added", item: { ...item, arguments: "" } });
    const args = item.arguments as string;
    for (let at = 0; at < args.length; at += 7) events.push({ type: "response.function_call_arguments.delta", item_id: item.id, delta: args.slice(at, at + 7) });
  }
  events.push({ type: "response.completed", response: { id, model: "gpt-6.1-terra", status: "completed", output, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
  return sse(events);
}

test("a reply call is shown as it streams, stays the reply, and the turn ends once a response records what it says", async () => {
  await withMockedProviders(async (setFetch) => {
    const { runCareerChatAssistantStream } = await import("./llm");
    const bodies: any[] = [];
    setFetch(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      const outputs = [
        [call("reply-1", "reply", { text: REPLY })],
        [call("publish-1", "upsert_opportunities", { items: [{ target: "1", explanation: "why", rank: 1 }] }), call("edit-1", "edit", { path: "goals/a/GOAL.md", edits: [] })],
      ];
      return responseStream(`resp-${bodies.length}`, outputs[bodies.length - 1]);
    });
    let shown = "";
    const executed: string[] = [];
    const result = await runCareerChatAssistantStream({
      primaryModel: "gpt-6.1-terra",
      openAIResponsesReasoningEffort: "medium",
      messages: [{ role: "user" as const, content: "기회 더 찾아줘" }],
      systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
      tools: [REPLY_TOOL, tool("upsert_opportunities"), tool("edit")],
      recordsOnly: (calls) => calls.length > 0 && calls.every((item) => RECORDING.has(item.name)),
      executeTool: async ({ name }) => { executed.push(name); return { ok: true, modelOutput: "Saved." }; },
      onTextDelta: (delta: string) => { shown += delta; },
      usageLabel: "test:career-reply-call",
    });
    assert.equal(result, REPLY);
    assert.equal(shown, REPLY, "the reply streamed once");
    assert.deepEqual(executed.sort(), ["edit", "upsert_opportunities"], "the loop runs the reply call itself");
    assert.equal(bodies.length, 2, "no model step after the records");
    const replyResult = bodies[1].input.find((item: any) => item.type === "function_call_output" && item.call_id === "reply-1");
    assert.equal(replyResult.output, REPLY_SHOWN);
  });
});

test("a reply written with calls that only record it ends the turn once they succeed", async () => {
  await withMockedProviders(async (setFetch) => {
    const { runCareerChatAssistantStream } = await import("./llm");
    let requests = 0;
    setFetch(async () => {
      requests++;
      return responseStream(`resp-${requests}`, [
        call("reply-1", "reply", { text: REPLY }),
        call("publish-1", "upsert_opportunities", { items: [{ target: "1", explanation: "why", rank: 1 }] }),
        call("edit-1", "edit", { path: "goals/a/GOAL.md", edits: [] }),
      ]);
    });
    const started: string[] = [];
    let release!: () => void;
    const published = new Promise<void>((resolve) => { release = resolve; });
    let shown = "";
    const result = await runCareerChatAssistantStream({
      primaryModel: "gpt-6.1-terra",
      openAIResponsesReasoningEffort: "medium",
      messages: [{ role: "user" as const, content: "기회 더 찾아줘" }],
      systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
      tools: [REPLY_TOOL, tool("upsert_opportunities"), tool("edit")],
      recordsOnly: (calls) => calls.length > 0 && calls.every((item) => RECORDING.has(item.name)),
      executeTool: async ({ name }) => {
        started.push(name);
        // The edit finishes only once the publish has started: the two run at the same time.
        if (name === "upsert_opportunities") release();
        if (name === "edit") assert.equal(await Promise.race([published.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000))]), true);
        return { ok: true, modelOutput: "Saved." };
      },
      onTextDelta: (delta: string) => { shown += delta; },
      usageLabel: "test:career-reply-call-closing",
    });
    assert.equal(result, REPLY);
    assert.equal(shown, REPLY);
    assert.equal(requests, 1, "no further model step after the reply and its records");
    assert.deepEqual(started.sort(), ["edit", "upsert_opportunities"]);
  });
});

test("after a reply call, a record that fails keeps the turn going and later text stays hidden", async () => {
  await withMockedProviders(async (setFetch) => {
    const { runCareerChatAssistantStream } = await import("./llm");
    let requests = 0;
    setFetch(async () => {
      requests++;
      const outputs = [
        [call("reply-1", "reply", { text: REPLY })],
        [call("publish-1", "upsert_opportunities", { items: [{ target: "1", explanation: "why", rank: 1 }] })],
        [call("publish-2", "upsert_opportunities", { items: [{ target: "2", explanation: "why", rank: 1 }] })],
      ];
      return responseStream(`resp-${requests}`, outputs[requests - 1]);
    });
    let shown = "";
    let publishes = 0;
    const result = await runCareerChatAssistantStream({
      primaryModel: "gpt-6.1-terra",
      openAIResponsesReasoningEffort: "medium",
      messages: [{ role: "user" as const, content: "기회 더 찾아줘" }],
      systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
      tools: [REPLY_TOOL, tool("upsert_opportunities")],
      recordsOnly: (calls) => calls.length > 0 && calls.every((item) => RECORDING.has(item.name)),
      executeTool: async () => (++publishes === 1 ? { ok: false, error: "closed role" } : { ok: true, modelOutput: "Saved." }),
      onTextDelta: (delta: string) => { shown += delta; },
      usageLabel: "test:career-reply-call-failed-record",
    });
    assert.equal(result, REPLY);
    assert.equal(shown, REPLY);
    assert.equal(requests, 3, "the failed publish is retried, and the retry that succeeds ends the turn");
  });
});
