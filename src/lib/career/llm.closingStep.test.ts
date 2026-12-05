import assert from "node:assert/strict";
import test from "node:test";

// A step whose text comes with calls that only record it (publishing, file edits) is the reply once they all
// succeed, without another model call; when one fails, the words stay as progress and the reply goes on.
const sse = (events: unknown[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

const TEXT = "Two picks for you: Acme first, then Robo.";
const calls = [
  { id: "publish-1", name: "upsert_opportunities", input: { items: [{ target: "1", explanation: "why" }] } },
  { id: "edit-2", name: "edit", input: { path: "goals/a/GOAL.md" } },
];

function anthropicResponse(requests: number, streaming: boolean) {
  const final = requests > 1;
  const content = final ? [{ type: "text", text: "Fixed and published." }]
    : [{ type: "text", text: TEXT }, ...calls.map((call) => ({ type: "tool_use", ...call }))];
  if (!streaming) return Response.json({ id: `msg-${requests}`, content, stop_reason: final ? "end_turn" : "tool_use", usage: { input_tokens: 1, output_tokens: 1 } });
  return sse([
    { type: "message_start", message: { id: `msg-${requests}`, model: "claude-sonnet-4-6", usage: { input_tokens: 1, output_tokens: 0 } } },
    ...content.flatMap((block, index) => [{ type: "content_block_start", index, content_block: block }, { type: "content_block_stop", index }]),
    { type: "message_delta", delta: { stop_reason: final ? "end_turn" : "tool_use" }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ]);
}

function openAIResponse(requests: number, streaming: boolean) {
  const final = requests > 1;
  const text = final ? "Fixed and published." : TEXT;
  const response = {
    id: `resp-${requests}`, model: "gpt-6.1-sol", status: "completed",
    output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
      ...(final ? [] : calls.map((call) => ({ type: "function_call", call_id: call.id, name: call.name, arguments: JSON.stringify(call.input) }))),
    ],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  };
  return streaming ? sse([{ type: "response.output_text.delta", delta: text }, { type: "response.completed", response }]) : Response.json(response);
}

for (const provider of ["anthropic", "openai"] as const) {
  test(`${provider}: a reply's text written with a publish ends the reply when every call succeeds, and goes on when one fails`, async () => {
    const originalFetch = globalThis.fetch;
    const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;
    const previousKeys = keys.map((key) => process.env[key]);
    for (const key of keys) process.env[key] = "test-key";
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      return provider === "anthropic" ? anthropicResponse(requests, streamingNow) : openAIResponse(requests, streamingNow);
    };
    let streamingNow = false;
    try {
      const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
      for (const streaming of [false, true]) for (const publishFails of [false, true]) {
        streamingNow = streaming;
        requests = 0;
        const progress: string[] = [];
        const executed: string[] = [];
        const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
        const args = {
          primaryModel: provider === "anthropic" ? "claude-sonnet-4-6" : "gpt-6.1-sol",
          messages: [{ role: "user" as const, content: "Recommend me something." }],
          systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
          tools: ["upsert_opportunities", "edit"].map(tool),
          closesReply: (stepCalls: readonly { name: string }[]) => stepCalls.every((call) => ["upsert_opportunities", "edit"].includes(call.name)),
          executeTool: async ({ name }: { name: string; input: Record<string, unknown> }) => {
            executed.push(name);
            return name === "upsert_opportunities" && publishFails
              ? { ok: false, modelOutput: "Item 1 (1)\nNot done: the role closed." }
              : { ok: true, modelOutput: `${name} done` };
          },
          onAssistantMessage: (text: string) => { progress.push(text); },
          onTextDelta: () => {},
          usageLabel: "test:career-closing-step",
        };
        const result = await (streaming ? runCareerChatAssistantStream(args) : runCareerChatAssistant(args));
        const label = `${provider} streaming=${streaming} publishFails=${publishFails}`;
        assert.deepEqual(executed, ["upsert_opportunities", "edit"], label);
        if (publishFails) {
          assert.equal(requests, 2, `${label}: a failed publish is read before the reply ends`);
          assert.equal(result, "Fixed and published.", label);
          assert.deepEqual(progress, [TEXT], `${label}: the first words stay as progress`);
        } else {
          assert.equal(requests, 1, `${label}: no model call after the publish`);
          assert.equal(result, TEXT, label);
          assert.deepEqual(progress, [], `${label}: the words are the reply, not progress`);
        }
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
}

for (const provider of ["anthropic", "openai"] as const) {
  test(`${provider}: when only a file edit fails, the closing text stays the reply and the repair shows nothing`, async () => {
    const originalFetch = globalThis.fetch;
    const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;
    const previousKeys = keys.map((key) => process.env[key]);
    for (const key of keys) process.env[key] = "test-key";
    let requests = 0;
    let streamingNow = false;
    const bodies: string[] = [];
    globalThis.fetch = async (_url, init) => {
      requests++;
      bodies.push(String(init?.body ?? ""));
      return provider === "anthropic" ? anthropicResponse(requests, streamingNow) : openAIResponse(requests, streamingNow);
    };
    try {
      const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
      const { KEPT_REPLY_FACT } = await import("@/lib/talentOnboarding/llm");
      for (const streaming of [false, true]) {
        streamingNow = streaming;
        requests = 0;
        bodies.length = 0;
        const progress: string[] = [];
        const deltas: string[] = [];
        const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
        const args = {
          primaryModel: provider === "anthropic" ? "claude-sonnet-4-6" : "gpt-6.1-sol",
          messages: [{ role: "user" as const, content: "Recommend me something." }],
          systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
          tools: ["upsert_opportunities", "edit"].map(tool),
          closesReply: () => true,
          keepsReply: (callIds: readonly string[]) => callIds.join() === calls.map((call) => call.id).join(),
          executeTool: async ({ name }: { name: string; input: Record<string, unknown> }) => name === "edit"
            ? { ok: false, modelOutput: "goals/a/GOAL.md exists at revision 1." }
            : { ok: true, modelOutput: `${name} done` },
          onAssistantMessage: (text: string) => { progress.push(text); },
          onTextDelta: (delta: string) => { deltas.push(delta); },
          usageLabel: "test:career-closing-step",
        };
        const result = await (streaming ? runCareerChatAssistantStream(args) : runCareerChatAssistant(args));
        const label = `${provider} streaming=${streaming}`;
        assert.equal(requests, 2, `${label}: the failed edit is read`);
        assert.equal(result, TEXT, `${label}: the closing text is the reply`);
        assert.deepEqual(progress, [], `${label}: not shown a second time as progress`);
        assert.equal(deltas.join("").includes("Fixed and published."), false, `${label}: the repair's words are not shown`);
        assert.ok(bodies[1].includes(KEPT_REPLY_FACT), `${label}: the model is told its text was the reply`);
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
}

for (const provider of ["anthropic", "openai"] as const) {
  test(`${provider}: words written beside any other call are shown as progress, and the next step reads that they were shown`, async () => {
    const originalFetch = globalThis.fetch;
    const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;
    const previousKeys = keys.map((key) => process.env[key]);
    for (const key of keys) process.env[key] = "test-key";
    let requests = 0;
    let streamingNow = false;
    const bodies: string[] = [];
    globalThis.fetch = async (_url, init) => {
      requests++;
      bodies.push(String(init?.body ?? ""));
      return provider === "anthropic" ? anthropicResponse(requests, streamingNow) : openAIResponse(requests, streamingNow);
    };
    try {
      const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
      const { KEPT_REPLY_FACT, SHOWN_PROGRESS_FACT } = await import("@/lib/talentOnboarding/llm");
      for (const streaming of [false, true]) for (const hidden of [false, true]) {
        streamingNow = streaming;
        requests = 0;
        bodies.length = 0;
        const progress: string[] = [];
        const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
        const args = {
          primaryModel: provider === "anthropic" ? "claude-sonnet-4-6" : "gpt-6.1-sol",
          messages: [{ role: "user" as const, content: "Recommend me something." }],
          systemBlocks: [{ key: "tool_policy", text: "Use available tools." }],
          tools: ["upsert_opportunities", "edit"].map(tool),
          // Not a closing step (as a search is not): the words are progress.
          closesReply: () => false,
          executeTool: async ({ name }: { name: string; input: Record<string, unknown> }) => ({ ok: true, modelOutput: `${name} done` }),
          // A turn that needs no reply shows only its final text (chatTurn.ts): the handler declines the words.
          onAssistantMessage: (text: string) => { progress.push(text); return hidden ? false : undefined; },
          onTextDelta: () => {},
          usageLabel: "test:career-closing-step",
        };
        await (streaming ? runCareerChatAssistantStream(args) : runCareerChatAssistant(args));
        const label = `${provider} streaming=${streaming} hidden=${hidden}`;
        assert.equal(requests, 2, label);
        assert.deepEqual(progress, [TEXT], `${label}: the words were offered as progress`);
        assert.equal(bodies[1].includes(SHOWN_PROGRESS_FACT), !hidden, `${label}: the next step reads whether they were shown`);
        assert.equal(bodies[1].includes(KEPT_REPLY_FACT), false, `${label}: they are not the whole reply`);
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
}

test("a message sent while the files are repaired ends the reply with its kept words and waits for the next reply", async () => {
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-key";
  let requests = 0;
  let pending = false;
  globalThis.fetch = async () => { requests++; return anthropicResponse(requests, true); };
  try {
    const { runCareerChatAssistantStream } = await import("./llm");
    const { HarperRuntime } = await import("./harper/runtime");
    const { OffloadStore } = await import("./workspace/offloads");
    const tool = (name: string) => ({ type: "function" as const, function: { name, description: name, parameters: { type: "object", properties: {} } } });
    const tools = ["upsert_opportunities", "edit"].map(tool);
    const appended: unknown[] = [];
    const runtime = new HarperRuntime({
      mode: "progressive", eligibleTools: tools,
      promptArgs: () => ({ channel: "chat", isOnboardingDone: true, profile: null, structuredProfileText: "", talentContextSection: "", currentPreferences: { preferredLocale: "ko" } }) as any,
      inputInbox: { append: async (messages: unknown[]) => { appended.push(messages); return false; }, messageIds: () => [], hasPending: async () => pending, save: async () => {} },
      harper: { blocks: [{ key: "harper", text: "You are Harper.", cacheable: true }], tools, toolNames: ["upsert_opportunities", "edit"],
        workspace: { ledger: () => ({}) } as any, offloads: new OffloadStore("message:1"), skills: [], metrics: { systemChars: 0, toolChars: 0, coreTokens: 0 }, liveChat: true },
    });
    const progress: string[] = [];
    const deltas: string[] = [];
    const result = await runCareerChatAssistantStream({
      primaryModel: "claude-sonnet-4-6", toolRuntime: runtime,
      messages: [{ role: "user", content: "Recommend me something." }],
      systemBlocks: [{ key: "tool_policy", text: "Use available tools." }], tools,
      executeTool: async ({ name }: { name: string }) => {
        if (name !== "edit") return { ok: true, modelOutput: `${name} done` };
        pending = true; // The person sent a message while this reply was saving.
        return { ok: false, modelOutput: "goals/a/GOAL.md exists at revision 1." };
      },
      onAssistantMessage: (text: string) => { progress.push(text); },
      onTextDelta: (delta: string) => { deltas.push(delta); },
      usageLabel: "test:career-closing-step",
    });
    assert.equal(result, TEXT, "the kept words are the reply");
    assert.equal(requests, 1, "no repair call runs while their message waits");
    assert.deepEqual(progress, []);
    assert.equal(appended.length, 1, "only the first call took input; theirs waits for the next reply");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousKey;
  }
});
