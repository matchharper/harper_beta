import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpenAIResponsesRequest,
  finalAnswerTextOf,
  toChatCompletionFromOpenAIResponse,
  toOpenAIResponsesInput,
} from "./responsesChatAdapter";
import { buildLlmImageMessageContent } from "./imageInput";

test("sends each Sol Ultrafast selection as its base model on the ultrafast tier", () => {
  const cases = [
    ["gpt-6.1-sol-ultrafast-low", "gpt-6.1-sol", "ultrafast"],
    ["gpt-6.2-sol-ultrafast", "gpt-6.2-sol", "ultrafast"],
    ["gpt-6.2-sol-ultrafast-medium", "gpt-6.2-sol", "ultrafast"],
    ["gpt-6.2-sol-low", "gpt-6.2-sol", undefined],
  ] as const;
  for (const [selection, model, serviceTier] of cases) {
    const request = buildOpenAIResponsesRequest({
      model: selection,
      reasoningEffort: "low",
      requestBody: { messages: [{ content: "hello", role: "user" }] },
    }) as Record<string, unknown>;
    assert.equal(request.model, model, selection);
    assert.equal(request.service_tier, serviceTier, selection);
  }
});

test("does not silently cap agent reasoning and output when the caller omits a limit", () => {
  const request = buildOpenAIResponsesRequest({
    model: "gpt-6-luna",
    reasoningEffort: "high",
    requestBody: { messages: [{ content: "Continue delegated work", role: "user" }] },
  });
  assert.equal(Object.hasOwn(request, "max_output_tokens"), false);
});

test("preserves an explicit completion budget over the legacy token field", () => {
  const request = buildOpenAIResponsesRequest({
    model: "gpt-6-luna",
    reasoningEffort: "high",
    requestBody: { messages: [], max_completion_tokens: 32000, max_tokens: 4000 },
  });
  assert.equal(request.max_output_tokens, 32000);
});

test("builds a stateless high-reasoning Responses request", () => {
  const request = buildOpenAIResponsesRequest({
    model: "gpt-6-luna",
    reasoningEffort: "high",
    requestBody: {
      max_tokens: 4_000,
      messages: [{ content: "Hello", role: "user" }],
      parallel_tool_calls: false,
      response_format: { type: "json_object" },
      tools: [
        {
          function: {
            name: "lookup",
            parameters: { properties: {}, type: "object" },
          },
          type: "function",
        },
      ],
    },
  });

  assert.deepEqual(request.reasoning, { effort: "high" });
  assert.deepEqual(request.text, { format: { type: "json_object" } });
  assert.equal(request.store, false);
  assert.deepEqual(request.include, ["reasoning.encrypted_content"]);
  assert.equal(request.max_output_tokens, 4_000);
  assert.equal(request.parallel_tool_calls, false);
});

test("maps Responses function calls into the existing chat tool shape", () => {
  const rawOutput = [
    { encrypted_content: "opaque", type: "reasoning" },
    {
      arguments: '{"sections":["members"]}',
      call_id: "call_1",
      name: "get_more_data",
      type: "function_call",
    },
  ];
  const completion = toChatCompletionFromOpenAIResponse({
    id: "resp_1",
    model: "gpt-6-luna",
    output: rawOutput,
    status: "completed",
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  });

  assert.deepEqual(completion.choices[0].message.tool_calls, [
    {
      function: {
        arguments: '{"sections":["members"]}',
        name: "get_more_data",
      },
      id: "call_1",
      type: "function",
    },
  ]);
  assert.equal(completion.usage.prompt_tokens, 10);
  assert.equal(completion.usage.completion_tokens, 5);
  assert.equal(completion.choices[0].message._responses_output, rawOutput);
});

test("replays raw reasoning and function items before the tool output", () => {
  const rawOutput = [
    { encrypted_content: "opaque", type: "reasoning" },
    {
      arguments: "{}",
      call_id: "call_1",
      name: "get_more_data",
      type: "function_call",
    },
  ];

  assert.deepEqual(
    toOpenAIResponsesInput([
      { content: "Be helpful", role: "system" },
      { content: "Who is on the team?", role: "user" },
      {
        _responses_output: rawOutput,
        content: null,
        role: "assistant",
        tool_calls: [
          {
            function: { arguments: "{}", name: "get_more_data" },
            id: "call_1",
            type: "function",
          },
        ],
      },
      {
        content: '{"members":[]}',
        role: "tool",
        tool_call_id: "call_1",
      },
    ]),
    [
      { content: "Be helpful", role: "system" },
      { content: "Who is on the team?", role: "user" },
      ...rawOutput,
      {
        call_id: "call_1",
        output: '{"members":[]}',
        type: "function_call_output",
      },
    ]
  );
});

test("converts legacy assistant tool messages when raw response items are absent", () => {
  assert.deepEqual(
    toOpenAIResponsesInput([
      {
        content: "",
        role: "assistant",
        tool_calls: [
          {
            function: { arguments: "{}", name: "read_role" },
            id: "call_2",
            type: "function",
          },
        ],
      },
    ]),
    [
      {
        arguments: "{}",
        call_id: "call_2",
        name: "read_role",
        type: "function_call",
      },
    ]
  );
});

test("maps Chat Completions image parts to Responses image inputs", () => {
  const content = buildLlmImageMessageContent("이 이미지를 읽어줘", [
    {
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      detail: "auto",
      mime: "image/png",
      name: "screenshot.png",
      size: 8,
    },
  ]);

  assert.deepEqual(toOpenAIResponsesInput([{ content, role: "user" }]), [
    {
      content: [
        { text: "이 이미지를 읽어줘", type: "input_text" },
        {
          detail: "auto",
          image_url: "data:image/png;base64,iVBORw0KGgo=",
          type: "input_image",
        },
      ],
      role: "user",
    },
  ]);
});

// Ashley's reply sent 2026-11-30 09:26 KST opened with the model's progress note glued to the answer
// ("…before drafting the reply.Hi Alex,"): two message items, joined with nothing between them.
const commentaryThenAnswer = [
  { encrypted_content: "opaque", type: "reasoning" },
  {
    content: [{ text: "I'll check what's available for the two roles before drafting the reply.", type: "output_text" }],
    phase: "commentary",
    role: "assistant",
    type: "message",
  },
  {
    content: [{ text: "Hi Alex,\n\nSorry for the slow reply.", type: "output_text" }],
    phase: "final_answer",
    role: "assistant",
    type: "message",
  },
];

test("the final answer leaves out a message the model labels as commentary", () => {
  const message = toChatCompletionFromOpenAIResponse({ output: commentaryThenAnswer, status: "completed" })
    .choices[0].message;

  assert.equal(finalAnswerTextOf(message), "Hi Alex,\n\nSorry for the slow reply.");
  // Other callers read content, which stays as it was.
  assert.equal(
    message.content,
    "I'll check what's available for the two roles before drafting the reply.Hi Alex,\n\nSorry for the slow reply."
  );
});

test("the final answer keeps unlabelled messages and is empty when there is only commentary", () => {
  const unlabelled = toChatCompletionFromOpenAIResponse({
    output: [{ content: [{ text: "Hi.", type: "output_text" }], role: "assistant", type: "message" }],
  }).choices[0].message;
  assert.equal(finalAnswerTextOf(unlabelled), "Hi.");

  const onlyCommentary = toChatCompletionFromOpenAIResponse({ output: commentaryThenAnswer.slice(0, 2) })
    .choices[0].message;
  assert.equal(finalAnswerTextOf(onlyCommentary), "");
});

test("the final answer is null for a message that did not come from the Responses API", () => {
  assert.equal(finalAnswerTextOf({ content: "Hi.", role: "assistant" }), null);
});
