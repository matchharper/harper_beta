import assert from "node:assert/strict";
import test from "node:test";

const sse = (events: unknown[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

test("one response's calls run at once, a call on a file another reads waits for it, and results keep call order", async () => {
  const originalFetch = globalThis.fetch;
  // llm.ts builds both providers' clients when it loads, so both keys must exist (the requests themselves are mocked).
  const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;
  const previousKeys = keys.map((key) => process.env[key]);
  for (const key of keys) process.env[key] = "test-key";
  let mockFetch: typeof fetch = async () => { throw new Error("Unexpected test request"); };
  globalThis.fetch = (...args) => mockFetch(...args);
  try {
    const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
    for (const streaming of [false, true]) {
      const calls = [
        { id: "read-a", name: "read", input: { path: "goals/a/GOAL.md" } },
        { id: "publish-b", name: "upsert_opportunities", input: { items: [] } },
        { id: "edit-c", name: "edit", input: { path: "goals/a/GOAL.md" } },
      ];
      // The streaming loop runs up to three tools a step by default; the other cases are in careerToolCallGroups' test.
      let requests = 0;
      let deliveredOrder: string[] = [];
      mockFetch = async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        requests++;
        const final = requests > 1;
        if (final) {
          const last = body.messages.at(-1);
          deliveredOrder = (Array.isArray(last?.content) ? last.content : []).filter((block: any) => block.type === "tool_result").map((block: any) => block.tool_use_id);
        }
        const content = final ? [{ type: "text", text: "done" }] : calls.map((call) => ({ type: "tool_use", ...call }));
        if (!streaming) return Response.json({ id: `msg-${requests}`, content, stop_reason: final ? "end_turn" : "tool_use", usage: { input_tokens: 1, output_tokens: 1 } });
        return sse([
          { type: "message_start", message: { id: `msg-${requests}`, model: "claude-sonnet-4-6", usage: { input_tokens: 1, output_tokens: 0 } } },
          ...content.flatMap((block, index) => [{ type: "content_block_start", index, content_block: block }, { type: "content_block_stop", index }]),
          { type: "message_delta", delta: { stop_reason: final ? "end_turn" : "tool_use" }, usage: { output_tokens: 1 } },
          { type: "message_stop" },
        ]);
      };
      const events: string[] = [];
      let releaseFirst!: () => void;
      const secondStarted = new Promise<void>((resolve) => { releaseFirst = resolve; });
      let overlapped = false;
      const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
      const args = {
        primaryModel: "claude-sonnet-4-6",
        messages: [{ role: "user" as const, content: "Look into these." }],
        systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
        tools: ["read", "upsert_opportunities", "edit"].map(tool),
        executeTool: async ({ callId = "" }: { callId?: string; name: string; input: Record<string, unknown> }) => {
          events.push(`start ${callId}`);
          if (callId === "publish-b") releaseFirst();
          if (callId === "read-a") {
            // The read finishes only after the publish has started; one at a time would time out here.
            overlapped = await Promise.race([secondStarted.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000))]);
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          events.push(`end ${callId}`);
          return { ok: true, modelOutput: `${callId} done` };
        },
        onTextDelta: () => {},
        usageLabel: "test:career-concurrent-reads",
      };
      const result = await (streaming ? runCareerChatAssistantStream(args) : runCareerChatAssistant(args));
      const label = `streaming=${streaming}`;
      assert.equal(result, "done", label);
      assert.equal(overlapped, true, `${label}: the read and the publish ran at once`);
      // The edit of the file the read reads starts only after the read ended.
      const at = (event: string) => events.indexOf(event);
      assert.ok(at("start edit-c") > at("end read-a"), `${label}: ${events.join(", ")}`);
      assert.deepEqual(deliveredOrder, calls.map((call) => call.id), `${label}: results keep call order`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => {
      const previous = previousKeys[index];
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
});

test("the OpenAI tool loop runs a response's calls at once too", async () => {
  const originalFetch = globalThis.fetch;
  const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;
  const previousKeys = keys.map((key) => process.env[key]);
  for (const key of keys) process.env[key] = "test-key";
  let mockFetch: typeof fetch = async () => { throw new Error("Unexpected test request"); };
  globalThis.fetch = (...args) => mockFetch(...args);
  try {
    const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
    for (const streaming of [false, true]) {
      const calls = [
        { id: "read-a", name: "read", arguments: JSON.stringify({ path: "goals/a/GOAL.md" }) },
        { id: "publish-b", name: "upsert_opportunities", arguments: JSON.stringify({ items: [] }) },
        { id: "edit-c", name: "edit", arguments: JSON.stringify({ path: "goals/a/GOAL.md" }) },
      ];
      let requests = 0;
      let deliveredOrder: string[] = [];
      mockFetch = async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        requests++;
        const final = requests > 1;
        if (final) deliveredOrder = (Array.isArray(body.input) ? body.input : [])
          .filter((item: any) => item?.type === "function_call_output").map((item: any) => item.call_id);
        const response = {
          id: `resp-${requests}`, model: "gpt-6.1-sol", status: "completed",
          output: final
            ? [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] }]
            : calls.map((call) => ({ type: "function_call", call_id: call.id, name: call.name, arguments: call.arguments })),
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        };
        return streaming
          ? sse([...(final ? [{ type: "response.output_text.delta", delta: "done" }] : []), { type: "response.completed", response }])
          : Response.json(response);
      };
      const events: string[] = [];
      let releaseFirst!: () => void;
      const secondStarted = new Promise<void>((resolve) => { releaseFirst = resolve; });
      let overlapped = false;
      const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
      const args = {
        primaryModel: "gpt-6.1-sol",
        messages: [{ role: "user" as const, content: "Look into these." }],
        systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
        tools: ["read", "upsert_opportunities", "edit"].map(tool),
        executeTool: async ({ callId = "" }: { callId?: string; name: string; input: Record<string, unknown> }) => {
          events.push(`start ${callId}`);
          if (callId === "publish-b") releaseFirst();
          if (callId === "read-a") {
            overlapped = await Promise.race([secondStarted.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000))]);
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          events.push(`end ${callId}`);
          return { ok: true, modelOutput: `${callId} done` };
        },
        onTextDelta: () => {},
        usageLabel: "test:career-concurrent-reads-openai",
      };
      const result = await (streaming ? runCareerChatAssistantStream(args) : runCareerChatAssistant(args));
      const label = `openai streaming=${streaming}`;
      assert.equal(result, "done", label);
      assert.equal(overlapped, true, `${label}: the read and the publish ran at once`);
      const at = (event: string) => events.indexOf(event);
      assert.ok(at("start edit-c") > at("end read-a"), `${label}: ${events.join(", ")}`);
      assert.deepEqual(deliveredOrder, calls.map((call) => call.id), `${label}: results keep call order`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => {
      const previous = previousKeys[index];
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
});
