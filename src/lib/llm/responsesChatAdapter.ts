import { getOpenAIChatPreset, ULTRAFAST_BASE_MODELS } from "./modelConfig";

export type OpenAIResponsesReasoningEffort =
  | "none"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

type ChatMessageWithResponsesOutput = Record<string, any> & {
  _responses_output?: any[];
};

type PromptCacheBreakpoint = {
  mode: "explicit";
};

function toOpenAIResponsesMessageContent(content: unknown) {
  if (!Array.isArray(content)) return String(content ?? "");
  return content.flatMap((part: any): any[] => {
    if (!part || typeof part !== "object") return [];
    if (part.type === "image_url") {
      const imageUrl =
        typeof part.image_url === "string"
          ? part.image_url
          : typeof part.image_url?.url === "string"
            ? part.image_url.url
            : "";
      if (!imageUrl) return [];
      const requestedDetail =
        typeof part.image_url?.detail === "string"
          ? part.image_url.detail
          : typeof part.detail === "string"
            ? part.detail
            : "auto";
      const detail = ["auto", "high", "low", "original"].includes(
        requestedDetail
      )
        ? requestedDetail
        : "auto";
      return [
        {
          detail,
          image_url: imageUrl,
          type: "input_image" as const,
        },
      ];
    }
    const text =
      typeof part.text === "string"
        ? part.text
        : typeof part.content === "string"
          ? part.content
          : "";
    if (!text) return [];
    const breakpoint = part.prompt_cache_breakpoint;
    return [
      {
        text,
        type: "input_text" as const,
        ...(breakpoint?.mode === "explicit"
          ? {
              prompt_cache_breakpoint: {
                mode: "explicit" as const,
              } satisfies PromptCacheBreakpoint,
            }
          : {}),
      },
    ];
  });
}

export function toOpenAIResponsesInput(messages: unknown) {
  if (!Array.isArray(messages)) return [];
  const input: any[] = [];

  for (const rawMessage of messages) {
    if (!rawMessage || typeof rawMessage !== "object") continue;
    const message = rawMessage as ChatMessageWithResponsesOutput;
    if (
      message.role === "assistant" &&
      Array.isArray(message._responses_output)
    ) {
      input.push(...message._responses_output);
      continue;
    }
    if (message.role === "tool") {
      input.push({
        call_id: String(message.tool_call_id ?? ""),
        // Text parts can carry a prompt cache breakpoint at the end of a tool result.
        output: Array.isArray(message.content)
          ? toOpenAIResponsesMessageContent(message.content)
          : String(message.content ?? ""),
        type: "function_call_output",
      });
      continue;
    }
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      if (message.content) {
        input.push({ content: message.content, role: "assistant" });
      }
      for (const toolCall of message.tool_calls) {
        if (toolCall?.type !== "function") continue;
        input.push({
          arguments: String(toolCall.function?.arguments ?? "{}"),
          call_id: String(toolCall.id ?? ""),
          name: String(toolCall.function?.name ?? ""),
          type: "function_call",
        });
      }
      continue;
    }
    if (
      message.role === "assistant" ||
      message.role === "developer" ||
      message.role === "system" ||
      message.role === "user"
    ) {
      input.push({
        content: toOpenAIResponsesMessageContent(message.content),
        role: message.role,
      });
    }
  }

  return input;
}

function toOpenAIResponsesTools(tools: unknown) {
  if (!Array.isArray(tools)) return undefined;
  return tools.flatMap((tool: any) => {
    if (tool?.type !== "function" || !tool.function?.name) return [];
    return [
      {
        description: tool.function.description,
        name: tool.function.name,
        parameters: tool.function.parameters ?? null,
        strict: tool.function.strict ?? false,
        type: "function" as const,
      },
    ];
  });
}

function toOpenAIResponsesToolChoice(toolChoice: unknown) {
  if (
    toolChoice === "auto" ||
    toolChoice === "none" ||
    toolChoice === "required"
  ) {
    return toolChoice;
  }
  const functionName = (toolChoice as any)?.function?.name;
  return functionName
    ? { name: functionName, type: "function" as const }
    : undefined;
}

function toOpenAIResponsesTextConfig(responseFormat: unknown) {
  if (
    responseFormat &&
    typeof responseFormat === "object" &&
    (responseFormat as { type?: unknown }).type === "json_schema"
  ) {
    const jsonSchema = (responseFormat as any).json_schema;
    if (
      jsonSchema &&
      typeof jsonSchema === "object" &&
      typeof jsonSchema.name === "string" &&
      jsonSchema.schema &&
      typeof jsonSchema.schema === "object"
    ) {
      return {
        format: {
          name: jsonSchema.name,
          schema: jsonSchema.schema,
          strict: jsonSchema.strict !== false,
          type: "json_schema" as const,
        },
      };
    }
  }
  if (
    responseFormat &&
    typeof responseFormat === "object" &&
    (responseFormat as { type?: unknown }).type === "json_object"
  ) {
    return { format: { type: "json_object" as const } };
  }
  return undefined;
}

export function buildOpenAIResponsesRequest(args: {
  model: string;
  reasoningEffort: OpenAIResponsesReasoningEffort;
  requestBody: Record<string, unknown>;
}) {
  const tierModel = getOpenAIChatPreset(args.model)?.tierModel ?? args.model;
  const ultrafastBaseModel = ULTRAFAST_BASE_MODELS[tierModel];
  const tools = toOpenAIResponsesTools(args.requestBody.tools);
  const text = toOpenAIResponsesTextConfig(args.requestBody.response_format);
  const promptCacheKey =
    typeof args.requestBody.prompt_cache_key === "string"
      ? args.requestBody.prompt_cache_key.trim()
      : "";
  const promptCacheOptions = args.requestBody.prompt_cache_options;
  const normalizedPromptCacheOptions =
    promptCacheOptions &&
    typeof promptCacheOptions === "object" &&
    (promptCacheOptions as any).mode === "explicit"
      ? {
          mode: "explicit" as const,
          ttl: "30m" as const,
        }
      : null;
  const maxOutputTokens =
    args.requestBody.max_completion_tokens ?? args.requestBody.max_tokens;
  return {
    include: ["reasoning.encrypted_content"],
    input: toOpenAIResponsesInput(args.requestBody.messages),
    ...(maxOutputTokens == null
      ? {}
      : { max_output_tokens: Number(maxOutputTokens) }),
    ...(ultrafastBaseModel
      ? { model: ultrafastBaseModel, service_tier: "ultrafast" as const }
      : { model: tierModel }),
    reasoning: { effort: args.reasoningEffort },
    store: false,
    ...(promptCacheKey ? { prompt_cache_key: promptCacheKey } : {}),
    ...(normalizedPromptCacheOptions
      ? { prompt_cache_options: normalizedPromptCacheOptions }
      : {}),
    ...(text ? { text } : {}),
    ...(tools && tools.length > 0
      ? {
          ...(typeof args.requestBody.parallel_tool_calls === "boolean"
            ? {
                parallel_tool_calls: args.requestBody.parallel_tool_calls,
              }
            : {}),
          tool_choice: toOpenAIResponsesToolChoice(
            args.requestBody.tool_choice
          ),
          tools,
        }
      : {}),
  };
}

/** The output_text of a Responses output's message items, joined as the API returned them. */
function outputMessageText(output: any[], keep: (item: any) => boolean = () => true) {
  return output
    .flatMap((item: any) =>
      item?.type === "message" && Array.isArray(item.content) && keep(item)
        ? item.content
        : []
    )
    .flatMap((part: any) =>
      part?.type === "output_text" && typeof part.text === "string"
        ? [part.text]
        : []
    )
    .join("");
}

/**
 * A Responses completion's final answer only. The API labels a message item `phase: "commentary"` when it is
 * intermediate commentary (a progress note such as "I'll check the roles first") and `final_answer` when it is the
 * answer; the completion's `content` joins both with nothing between them. Callers that send the text on as written
 * (Ashley's mails) read this instead. Items without a phase are kept, so a model that does not label them reads as
 * before. Null when the message did not come from the Responses API.
 */
export function finalAnswerTextOf(message: unknown): string | null {
  const output = (message as ChatMessageWithResponsesOutput | null | undefined)?._responses_output;
  if (!Array.isArray(output)) return null;
  return outputMessageText(output, (item) => item.phase !== "commentary");
}

export function toChatCompletionFromOpenAIResponse(response: any) {
  const output = Array.isArray(response?.output) ? response.output : [];
  const toolCalls = output.flatMap((item: any) =>
    item?.type === "function_call"
      ? [
          {
            function: {
              arguments: String(item.arguments ?? "{}"),
              name: String(item.name ?? ""),
            },
            id: String(item.call_id ?? item.id ?? ""),
            type: "function" as const,
          },
        ]
      : []
  );
  const text = outputMessageText(output);
  const usage = response?.usage ?? {};

  return {
    choices: [
      {
        finish_reason:
          toolCalls.length > 0
            ? "tool_calls"
            : response?.status === "incomplete"
              ? "length"
              : "stop",
        index: 0,
        message: {
          _responses_output: output,
          content: text || null,
          role: "assistant",
          ...(toolCalls.length > 0 && { tool_calls: toolCalls }),
        },
      },
    ],
    created: response?.created_at,
    id: response?.id,
    model: response?.model,
    service_tier: response?.service_tier,
    object: "chat.completion",
    usage: {
      ...usage,
      completion_tokens: usage.output_tokens,
      prompt_tokens: usage.input_tokens,
    },
  };
}
