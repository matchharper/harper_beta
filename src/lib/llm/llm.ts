import { OpenAI } from "openai";
import { tracedLlmFetch } from "./providerTrace";
import { getLlmUsageContext } from "./usageContext";
import { addLlmCallToRunUsage } from "./runUsage";
import { streamedJsonStringField } from "./streamedJsonField";
import { logger } from "@/utils/logger";
import {
  buildOpenAIResponsesRequest,
  toChatCompletionFromOpenAIResponse,
  type OpenAIResponsesReasoningEffort,
} from "@/lib/llm/responsesChatAdapter";
import {
  GPT_6_LUNA_MODEL,
  chatApiModel,
  getOpenRouterChatPreset,
  isOpenRouterModel,
  isOpenRouterGlm53FlashModel,
  OPENROUTER_GEMINI_38_FLASH_MODEL,
  OPENROUTER_ZAI_PROVIDER_SLUG,
} from "@/lib/llm/modelConfig";

/**
 * Gemini 3.8 Flash goes to Google AI Studio first, and OpenRouter falls back to Vertex if that fails (2026-12-21).
 * On Vertex, OpenRouter's default, the call after one served from a cache marker missed Gemini's own cache about
 * half the time (49% of production second calls read 0 tokens) and paid full price; on AI Studio it read the
 * previous call every time (24 of 24).
 */
const GEMINI_PROVIDER_ROUTING = { order: ["google-ai-studio"] };

export function sseAsyncIterableToReadableStream(
  sseStream: AsyncIterable<any>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of sseStream as any) {
          const delta = chunk?.choices?.[0]?.delta?.content ?? "";
          if (delta) controller.enqueue(encoder.encode(delta));
        }
      } catch (e) {
        controller.error(e);
      } finally {
        controller.close();
      }
    },
  });
}

if (typeof window !== "undefined") {
  throw new Error("llm.ts was bundled into the client!");
}

export enum OpenAIResponse {
  DELTA = "response.output_text.delta",
  DONE = "response.content_part.done",
}

export type Message = {
  role: "system" | "user" | "assistant";
  content: string;
};

export const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  dangerouslyAllowBrowser: true,
  fetch: tracedLlmFetch,
});

export const anthropicClient = new OpenAI({
  apiKey: process.env.ANTHROPIC_API_KEY ?? "missing-anthropic-api-key",
  dangerouslyAllowBrowser: true,
  baseURL: "https://api.anthropic.com/v1/",
  fetch: tracedLlmFetch,
});

export const openrouterClient = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY ?? "missing-openrouter-api-key",
  dangerouslyAllowBrowser: true,
  baseURL: "https://openrouter.ai/api/v1",
  fetch: tracedLlmFetch,
});

export type LlmChatProvider = "anthropic" | "openai" | "openrouter";

export type ChatCompletionReasoningEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

type ChatCompletionRequestConfig = {
  buildRequest: (model: string) => Record<string, unknown>;
  /** The requested model; any other model a request goes to is a fallback. */
  model?: string;
  chatCompletionReasoning?: {
    reasoningEffort: ChatCompletionReasoningEffort;
  };
  openAIResponses?: {
    reasoningEffort: OpenAIResponsesReasoningEffort;
  };
};

export type ChatCompletionStructuredOutput = {
  name: string;
  schema: Record<string, unknown>;
};

export function getLlmChatProviderForModel(model: string): LlmChatProvider {
  const normalized = model.trim().toLowerCase();
  if (normalized.startsWith("grok-")) {
    throw new Error("Grok models are disabled. Use gpt-6-luna instead.");
  }
  if (normalized.startsWith("claude-")) return "anthropic";
  if (isOpenRouterModel(normalized)) return "openrouter";
  return "openai";
}

export function getChatClientForModel(model: string) {
  const provider = getLlmChatProviderForModel(model);
  if (provider === "anthropic") return anthropicClient;
  if (provider === "openrouter") return openrouterClient;
  return client;
}

export function supportsResponseFormatForModel(model: string) {
  const provider = getLlmChatProviderForModel(model);
  return provider === "openai" || provider === "openrouter";
}

export function supportsSamplingParametersForModel(model: string) {
  const normalized = model.trim().toLowerCase();
  const claudeModel = normalized.replace(/^anthropic\//, "");
  if (
    claudeModel === "claude-haiku-5.5" ||
    claudeModel.startsWith("claude-haiku-5.5-") ||
    claudeModel === "claude-haiku-5-5" ||
    claudeModel.startsWith("claude-haiku-5-5-")
  ) {
    return false;
  }
  if (
    getLlmChatProviderForModel(normalized) === "openai" &&
    (normalized === GPT_6_LUNA_MODEL ||
      normalized === "gpt-5.6" ||
      normalized.startsWith("gpt-5.6-"))
  ) {
    return false;
  }
  if (getLlmChatProviderForModel(normalized) !== "anthropic") return true;
  if (
    normalized === "claude-sonnet-5" ||
    normalized.startsWith("claude-sonnet-5-")
  ) {
    return false;
  }
  if (
    normalized === "claude-opus-4-7" ||
    normalized.startsWith("claude-opus-4-7-") ||
    normalized === "claude-opus-4-8" ||
    normalized.startsWith("claude-opus-4-8-")
  ) {
    return false;
  }
  return true;
}

export function usesMaxCompletionTokensForModel(model: string) {
  const normalized = model.trim().toLowerCase();
  return (
    getLlmChatProviderForModel(normalized) === "openai" &&
    (normalized === GPT_6_LUNA_MODEL ||
      normalized === "gpt-5.6" ||
      normalized.startsWith("gpt-5.6-"))
  );
}

function omitUnsupportedSamplingParameters(
  model: string,
  requestBody: Record<string, unknown>
) {
  const needsMaxCompletionTokens = usesMaxCompletionTokensForModel(model);
  if (supportsSamplingParametersForModel(model) && !needsMaxCompletionTokens) {
    return requestBody;
  }
  const sanitized = { ...requestBody };
  if (!supportsSamplingParametersForModel(model)) {
    delete sanitized.temperature;
    delete sanitized.top_p;
    delete sanitized.top_k;
  }
  if (
    needsMaxCompletionTokens &&
    sanitized.max_completion_tokens === undefined &&
    sanitized.max_tokens !== undefined
  ) {
    sanitized.max_completion_tokens = sanitized.max_tokens;
    delete sanitized.max_tokens;
  }
  return sanitized;
}

async function createOpenAIResponsesCompletion(args: {
  llmClient: OpenAI;
  model: string;
  reasoningEffort: OpenAIResponsesReasoningEffort;
  requestBody: Record<string, unknown>;
  signal?: AbortSignal;
}) {
  const response = await args.llmClient.responses.create(
    buildOpenAIResponsesRequest(args) as any,
    { signal: args.signal }
  );
  return toChatCompletionFromOpenAIResponse(response);
}

async function createOpenAIResponsesCompletionStream(args: {
  llmClient: OpenAI;
  model: string;
  onTextDelta: (delta: string) => void | Promise<void>;
  reasoningEffort: OpenAIResponsesReasoningEffort;
  requestBody: Record<string, unknown>;
  signal?: AbortSignal;
  /** A call whose string field is shown as it streams, like text (the Career `reply` call). */
  streamedCall?: { name: string; field: string };
}) {
  // Output item id → the field's decoder; the calls' ids go on the message as `_streamed_call_ids`.
  const streamedCalls = new Map<string, (chunk: string) => string>();
  const streamedCallIds: string[] = [];
  const request = { ...buildOpenAIResponsesRequest(args), stream: true } as Parameters<OpenAI["responses"]["create"]>[0] & { stream: true };
  const usageContext = getLlmUsageContext();
  const sourceMessageId = usageContext?.sourceMessageId;
  if (usageContext?.careerChannel === "chat" && sourceMessageId) {
    console.info("[career-model-request]", JSON.stringify({ sourceMessageId, model: args.model, startedAt: new Date().toISOString() }));
  }
  const stream = await args.llmClient.responses.create(
    request,
    { signal: args.signal }
  );
  let finalResponse: any = null;

  for await (const event of stream as any) {
    args.signal?.throwIfAborted();
    if (args.streamedCall && event?.type === "response.output_item.added" && event.item?.type === "function_call"
      && event.item.name === args.streamedCall.name && typeof event.item.id === "string") {
      streamedCalls.set(event.item.id, streamedJsonStringField(args.streamedCall.field));
      if (typeof event.item.call_id === "string") streamedCallIds.push(event.item.call_id);
      continue;
    }
    if (event?.type === "response.function_call_arguments.delta" && typeof event.delta === "string") {
      const text = streamedCalls.get(event.item_id)?.(event.delta);
      if (text) await args.onTextDelta(text);
      continue;
    }
    if (
      event?.type === "response.output_text.delta" &&
      typeof event.delta === "string" &&
      event.delta
    ) {
      await args.onTextDelta(event.delta);
      continue;
    }
    if (
      event?.type === "response.completed" ||
      event?.type === "response.incomplete"
    ) {
      finalResponse = event.response;
      continue;
    }
    if (event?.type === "error") {
      throw new Error(event.message || "OpenAI Responses stream failed");
    }
    if (event?.type === "response.failed") {
      throw new Error(
        event.response?.error?.message || "OpenAI Responses stream failed"
      );
    }
  }

  if (!finalResponse) {
    throw new Error("OpenAI Responses stream ended without a final response");
  }
  const completion = toChatCompletionFromOpenAIResponse(finalResponse);
  if (streamedCallIds.length) Object.assign(completion.choices[0].message, { _streamed_call_ids: streamedCallIds });
  return completion;
}

function buildChatCompletionRequestParts(
  args: ChatCompletionRequestConfig,
  model: string
) {
  const llmClient = getChatClientForModel(model);
  const provider = getLlmChatProviderForModel(model);
  // An OpenRouter or Anthropic selection ID may carry the effort; the API takes the plain model.
  const apiModel = provider === "openai" ? model : chatApiModel(model);
  const rawRequestBody: Record<string, unknown> = {
    ...args.buildRequest(model),
    model: apiModel,
  };
  // A fallback runs at the effort its selection ID names (deepseek-v4.1-flash-1214 is high), not the
  // effort set for the model it stands in for; the requested model keeps the caller's effort.
  const reasoningEffort =
    (provider === "openrouter" && args.model && normalizedModelName(model) !== normalizedModelName(args.model)
      ? getOpenRouterChatPreset(model)?.effort
      : undefined) ?? args.chatCompletionReasoning?.reasoningEffort;
  if (provider === "openrouter" && reasoningEffort) {
    rawRequestBody.reasoning = { effort: reasoningEffort };
  }
  if (provider === "openrouter" && isOpenRouterGlm53FlashModel(apiModel)) {
    const existingProvider = rawRequestBody.provider;
    rawRequestBody.provider = {
      ...(existingProvider &&
      typeof existingProvider === "object" &&
      !Array.isArray(existingProvider)
        ? existingProvider
        : {}),
      allow_fallbacks: false,
      only: [OPENROUTER_ZAI_PROVIDER_SLUG],
    };
  }
  if (provider === "openrouter" && apiModel === OPENROUTER_GEMINI_38_FLASH_MODEL && rawRequestBody.provider === undefined) {
    rawRequestBody.provider = GEMINI_PROVIDER_ROUTING;
  }
  const requestBody = omitUnsupportedSamplingParameters(apiModel, {
    ...rawRequestBody,
    messages: Array.isArray(rawRequestBody.messages)
      ? rawRequestBody.messages.map((message: any) => {
          const { _responses_output: _ignored, ...chatMessage } = message;
          if (provider === "openrouter") {
            return chatMessage;
          }
          const {
            reasoning_content: _ignoredReasoningContent,
            ...portableChatMessage
          } = chatMessage;
          return portableChatMessage;
        })
      : rawRequestBody.messages,
  });

  return { apiModel, llmClient, provider, rawRequestBody, requestBody };
}

function structuredChatCompletionResponseFormat(
  output: ChatCompletionStructuredOutput
) {
  return {
    json_schema: {
      name: output.name,
      schema: output.schema,
      strict: true,
    },
    type: "json_schema" as const,
  };
}

async function createAnthropicStructuredChatCompletion(args: {
  model: string;
  requestBody: Record<string, unknown>;
  signal?: AbortSignal;
  structuredOutput: ChatCompletionStructuredOutput;
}) {
  const apiKey = (process.env.ANTHROPIC_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is required for Anthropic structured output"
    );
  }

  const sourceMessages = Array.isArray(args.requestBody.messages)
    ? args.requestBody.messages
    : [];
  const system = sourceMessages
    .filter((message: any) => message?.role === "system")
    .map((message: any) => String(message?.content ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
  const messages = sourceMessages
    .filter(
      (message: any) =>
        message?.role === "user" || message?.role === "assistant"
    )
    .map((message: any) => ({
      content: message.content,
      role: message.role,
    }));
  const requestedMaxTokens = Number(args.requestBody.max_tokens);
  const maxTokens =
    Number.isSafeInteger(requestedMaxTokens) && requestedMaxTokens > 0
      ? requestedMaxTokens
      : 1_800;
  const requestBody = {
    model: args.model,
    max_tokens: maxTokens,
    ...(system ? { system } : {}),
    messages,
    output_config: {
      format: {
        schema: args.structuredOutput.schema,
        type: "json_schema" as const,
      },
    },
    ...(typeof args.requestBody.temperature === "number"
      ? { temperature: args.requestBody.temperature }
      : {}),
  };
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    body: JSON.stringify(requestBody),
    cache: "no-store",
    headers: {
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
      "x-api-key": apiKey,
    },
    method: "POST",
    signal: args.signal,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw Object.assign(
      new Error(
        `Anthropic Messages API request failed (${response.status}): ${detail}`
      ),
      { status: response.status }
    );
  }

  const result = (await response.json()) as Record<string, any>;
  const content = Array.isArray(result.content)
    ? result.content
        .filter((block: any) => block?.type === "text")
        .map((block: any) => String(block?.text ?? ""))
        .join("")
    : "";
  const inputTokens = Number(result.usage?.input_tokens) || 0;
  const outputTokens = Number(result.usage?.output_tokens) || 0;
  return {
    choices: [
      {
        finish_reason: result.stop_reason ?? null,
        index: 0,
        message: { content, role: "assistant" as const },
      },
    ],
    created: Math.floor(Date.now() / 1_000),
    id: String(result.id ?? ""),
    model: String(result.model ?? args.model),
    object: "chat.completion" as const,
    usage: {
      completion_tokens: outputTokens,
      prompt_tokens: inputTokens,
      total_tokens: inputTokens + outputTokens,
    },
  };
}

async function createChatCompletionStream(args: {
  llmClient: OpenAI;
  model: string;
  onTextDelta: (delta: string) => void | Promise<void>;
  provider: LlmChatProvider;
  requestBody: Record<string, unknown>;
  signal?: AbortSignal;
}) {
  const stream = await args.llmClient.chat.completions.create(
    {
      ...args.requestBody,
      stream: true,
      ...(args.provider === "openrouter"
        ? { stream_options: { include_usage: true } }
        : {}),
    } as any,
    { signal: args.signal }
  );
  const toolCalls = new Map<
    number,
    {
      arguments: string;
      id: string;
      name: string;
      metadata: Record<string, unknown>;
    }
  >();
  const reasoningDetails: unknown[] = [];
  let content = "";
  let created: number | undefined;
  let finishReason: string | null = null;
  let id: string | undefined;
  let model = args.model;
  let upstreamProvider: string | undefined;
  let reasoning = "";
  let reasoningContent = "";
  let receivedChoice = false;
  let usage: any = undefined;

  for await (const chunk of stream as any) {
    args.signal?.throwIfAborted();
    if (chunk?.error) {
      throw new Error(chunk.error?.message || "Chat completion stream failed");
    }
    id = typeof chunk?.id === "string" ? chunk.id : id;
    model = typeof chunk?.model === "string" ? chunk.model : model;
    upstreamProvider =
      typeof chunk?.provider === "string" ? chunk.provider : upstreamProvider;
    created = typeof chunk?.created === "number" ? chunk.created : created;
    usage = chunk?.usage ?? usage;

    const choice = chunk?.choices?.[0];
    if (!choice) continue;
    if (choice.error || choice.finish_reason === "error") {
      throw Object.assign(
        new Error(choice.error?.message || "Chat completion stream failed"),
        { status: choice.error?.code, error: choice.error }
      );
    }
    receivedChoice = true;
    finishReason = choice.finish_reason ?? finishReason;
    const delta = choice.delta ?? {};
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      await args.onTextDelta(delta.content);
    }
    if (typeof delta.reasoning === "string") {
      reasoning += delta.reasoning;
    }
    if (typeof delta.reasoning_content === "string") {
      reasoningContent += delta.reasoning_content;
    }
    if (Array.isArray(delta.reasoning_details)) {
      reasoningDetails.push(...delta.reasoning_details);
    }
    if (!Array.isArray(delta.tool_calls)) continue;

    for (const toolCallDelta of delta.tool_calls) {
      const index = Number.isInteger(toolCallDelta?.index)
        ? toolCallDelta.index
        : toolCalls.size;
      const existing = toolCalls.get(index) ?? {
        arguments: "",
        id: "",
        name: "",
        metadata: {},
      };
      // Preserve provider-owned fields (including Gemini thought signatures)
      // when replaying the completed tool call in the next model request.
      const {
        index: _index,
        id: _id,
        function: _function,
        type: _type,
        ...metadata
      } = toolCallDelta;
      Object.assign(existing.metadata, metadata);
      if (typeof toolCallDelta?.id === "string" && toolCallDelta.id) {
        existing.id = toolCallDelta.id;
      }
      if (typeof toolCallDelta?.function?.name === "string") {
        existing.name += toolCallDelta.function.name;
      }
      if (typeof toolCallDelta?.function?.arguments === "string") {
        existing.arguments += toolCallDelta.function.arguments;
      }
      toolCalls.set(index, existing);
    }
  }

  if (!receivedChoice) {
    throw new Error("Chat completion stream ended without a response");
  }
  if (!finishReason) {
    throw new Error("Chat completion stream ended before completion");
  }

  const normalizedToolCalls = [...toolCalls.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, toolCall]) => ({
      ...toolCall.metadata,
      function: {
        arguments: toolCall.arguments || "{}",
        name: toolCall.name,
      },
      id: toolCall.id || crypto.randomUUID(),
      type: "function" as const,
    }));

  return {
    choices: [
      {
        finish_reason:
          finishReason ??
          (normalizedToolCalls.length > 0 ? "tool_calls" : "stop"),
        index: 0,
        message: {
          content: content || null,
          role: "assistant",
          ...(reasoning ? { reasoning } : {}),
          ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
          ...(reasoningDetails.length > 0
            ? { reasoning_details: reasoningDetails }
            : {}),
          ...(normalizedToolCalls.length > 0
            ? { tool_calls: normalizedToolCalls }
            : {}),
        },
      },
    ],
    created,
    id,
    model,
    object: "chat.completion",
    ...(upstreamProvider ? { provider: upstreamProvider } : {}),
    usage,
  };
}

export type ChatCompletionFallbackReason =
  | "anthropic_overloaded"
  | "primary_failed";

export type ChatCompletionFallbackCandidate = {
  model: string;
  reason: ChatCompletionFallbackReason;
};

function stringifyErrorDetail(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function getLlmErrorStatus(error: unknown): number | null {
  if (error && typeof error === "object") {
    const record = error as Record<string, any>;
    const candidates = [
      record.status,
      record.statusCode,
      record.response?.status,
    ];
    for (const candidate of candidates) {
      const status =
        typeof candidate === "number"
          ? candidate
          : typeof candidate === "string"
            ? Number.parseInt(candidate, 10)
            : Number.NaN;
      if (Number.isFinite(status)) return status;
    }
  }

  const message = getLlmErrorMessage(error);
  const match =
    message.match(/\bHTTP\s+(\d{3})\b/i) ??
    message.match(/\((\d{3})\)/) ??
    message.match(/\bstatus(?:Code)?["'\s:=]+(\d{3})\b/i);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function getLlmErrorMessage(error: unknown): string {
  const details: string[] = [];
  const add = (value: unknown) => {
    const detail = stringifyErrorDetail(value).trim();
    if (detail) details.push(detail);
  };

  if (error instanceof Error) {
    add(error.message);
    add(error.name);
  } else {
    add(error);
  }

  if (error && typeof error === "object") {
    const record = error as Record<string, any>;
    add(record.message);
    add(record.code);
    add(record.type);
    add(record.status);
    add(record.statusCode);
    add(record.error);
    add(record.response?.data);
    add(record.response?.body);
  }

  return details.join(" | ").slice(0, 1200);
}

export function isAnthropicOverloadedError(error: unknown) {
  const status = getLlmErrorStatus(error);
  const detail = getLlmErrorMessage(error).toLowerCase();
  return (
    (status === 529 || /\b529\b/.test(detail)) &&
    (detail.includes("overloaded_error") || detail.includes("overloaded"))
  );
}

function isTransientLlmError(error: unknown) {
  const status = getLlmErrorStatus(error);
  if (status === 408 || status === 409 || status === 429 || status === 529) {
    return true;
  }
  if (status !== null && status >= 500 && status < 600) return true;

  const detail = getLlmErrorMessage(error).toLowerCase();
  return (
    detail.includes("overloaded") ||
    detail.includes("rate limit") ||
    detail.includes("rate_limit") ||
    detail.includes("temporarily unavailable") ||
    detail.includes("timeout")
  );
}

function shouldRetryLlmErrorForModel(error: unknown, model: string) {
  if (
    getLlmChatProviderForModel(model) === "anthropic" &&
    isAnthropicOverloadedError(error)
  ) {
    return false;
  }

  return isTransientLlmError(error);
}

function normalizedModelName(model: string | null | undefined) {
  return (model ?? "").trim();
}

const CHAT_COMPLETION_TRANSIENT_RETRY_DELAYS_MS = [600] as const;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getChatCompletionFallbackCandidates(args: {
  anthropicOverloadFallbackModel?: string | null;
  error: unknown;
  fallbackModel?: string | null;
  model: string;
}): ChatCompletionFallbackCandidate[] {
  const requestedModel = normalizedModelName(args.model);
  const candidates: ChatCompletionFallbackCandidate[] = [];
  const addCandidate = (
    model: string | null | undefined,
    reason: ChatCompletionFallbackReason
  ) => {
    const normalized = normalizedModelName(model);
    if (!normalized || normalized === requestedModel) return;
    if (candidates.some((candidate) => candidate.model === normalized)) return;
    candidates.push({ model: normalized, reason });
  };

  if (
    getLlmChatProviderForModel(requestedModel) === "anthropic" &&
    isAnthropicOverloadedError(args.error)
  ) {
    addCandidate(args.anthropicOverloadFallbackModel, "anthropic_overloaded");
  }

  addCandidate(args.fallbackModel, "primary_failed");
  return candidates;
}

export function resolveChatCompletionFallbackModelForError(args: {
  anthropicOverloadFallbackModel?: string | null;
  error: unknown;
  fallbackModel?: string | null;
  model: string;
}) {
  return getChatCompletionFallbackCandidates(args)[0] ?? null;
}

export async function createChatCompletionWithFallback(args: {
  anthropicOverloadFallbackModel?: string | null;
  buildRequest: (model: string) => Record<string, unknown>;
  chatCompletionReasoning?: {
    reasoningEffort: ChatCompletionReasoningEffort;
  };
  debugLabel?: string | null;
  fallbackModel?: string | null;
  model: string;
  openAIResponses?: {
    reasoningEffort: OpenAIResponsesReasoningEffort;
  };
  signal?: AbortSignal;
  structuredOutput?: ChatCompletionStructuredOutput;
  validateResponse?: (response: any, model: string) => void;
}): Promise<{
  fallbackReason?: ChatCompletionFallbackReason;
  model: string;
  response: any;
}> {
  const createForModel = async (model: string) => {
    args.signal?.throwIfAborted();
    const { apiModel, llmClient, provider, rawRequestBody, requestBody } =
      buildChatCompletionRequestParts(args, model);
    let response: any;
    if (args.structuredOutput && provider === "anthropic") {
      response = await createAnthropicStructuredChatCompletion({
        model: apiModel,
        requestBody,
        signal: args.signal,
        structuredOutput: args.structuredOutput,
      });
    } else if (args.openAIResponses && provider === "openai") {
      response = await createOpenAIResponsesCompletion({
        llmClient,
        model,
        reasoningEffort: args.openAIResponses.reasoningEffort,
        requestBody: args.structuredOutput
          ? {
              ...rawRequestBody,
              response_format: structuredChatCompletionResponseFormat(
                args.structuredOutput
              ),
            }
          : rawRequestBody,
        signal: args.signal,
      });
    } else {
      response = await llmClient.chat.completions.create(
        {
          ...requestBody,
          ...(args.structuredOutput
            ? {
                response_format: structuredChatCompletionResponseFormat(
                  args.structuredOutput
                ),
              }
            : {}),
        } as any,
        { signal: args.signal }
      );
    }
    // if (args.debugLabel?.startsWith("career/chat:assistant")) {
    //   console.info(
    //     "[career-chat:llm-request-body:chat-completions]",
    //     JSON.stringify(requestBody, null, 2)
    //   );
    // }
    // A response that fails validation was still a billed call.
    await addLlmCallToRunUsage(model, response);
    args.validateResponse?.(response, model);
    return response;
  };
  const createForModelWithTransientRetry = async (model: string) => {
    let attempt = 0;

    for (;;) {
      try {
        args.signal?.throwIfAborted();
        return await createForModel(model);
      } catch (error) {
        args.signal?.throwIfAborted();
        const delayMs = CHAT_COMPLETION_TRANSIENT_RETRY_DELAYS_MS[attempt];
        if (
          delayMs === undefined ||
          !shouldRetryLlmErrorForModel(error, model)
        ) {
          throw error;
        }

        attempt += 1;
        console.warn("[llm:chat-completion-retry]", {
          attempt,
          debugLabel: args.debugLabel ?? null,
          delayMs,
          error: getLlmErrorMessage(error),
          model,
          provider: getLlmChatProviderForModel(model),
        });
        await sleep(delayMs);
        args.signal?.throwIfAborted();
      }
    }
  };

  try {
    return {
      model: args.model,
      response: await createForModelWithTransientRetry(args.model),
    };
  } catch (error) {
    args.signal?.throwIfAborted();
    const fallbackCandidates = getChatCompletionFallbackCandidates({
      anthropicOverloadFallbackModel: args.anthropicOverloadFallbackModel,
      error,
      fallbackModel: args.fallbackModel,
      model: args.model,
    });
    if (fallbackCandidates.length === 0) throw error;

    let lastError: unknown = error;
    for (const fallback of fallbackCandidates) {
      console.warn("[llm:chat-completion-fallback]", {
        error: getLlmErrorMessage(error),
        fromModel: args.model,
        reason: fallback.reason,
        toModel: fallback.model,
      });
      try {
        args.signal?.throwIfAborted();
        return {
          fallbackReason: fallback.reason,
          model: fallback.model,
          response: await createForModelWithTransientRetry(fallback.model),
        };
      } catch (fallbackError) {
        lastError = fallbackError;
        console.warn("[llm:chat-completion-fallback-failed]", {
          error: getLlmErrorMessage(fallbackError),
          fromModel: args.model,
          reason: fallback.reason,
          toModel: fallback.model,
        });
      }
    }

    throw lastError;
  }
}

export async function createChatCompletionStreamWithFallback(args: {
  anthropicOverloadFallbackModel?: string | null;
  buildRequest: (model: string) => Record<string, unknown>;
  chatCompletionReasoning?: {
    reasoningEffort: ChatCompletionReasoningEffort;
  };
  debugLabel?: string | null;
  fallbackModel?: string | null;
  model: string;
  onTextDelta: (delta: string) => void | Promise<void>;
  openAIResponses?: {
    reasoningEffort: OpenAIResponsesReasoningEffort;
  };
  signal?: AbortSignal;
  /** A call whose string field is shown as it streams (OpenAI Responses only). */
  streamedCall?: { name: string; field: string };
  validateResponse?: (response: any, model: string) => void;
}): Promise<{
  fallbackReason?: ChatCompletionFallbackReason;
  model: string;
  response: any;
}> {
  let streamedVisibleText = false;
  const createForModel = async (model: string) => {
    args.signal?.throwIfAborted();
    const { llmClient, provider, rawRequestBody, requestBody } =
      buildChatCompletionRequestParts(args, model);
    const onTextDelta = async (delta: string) => {
      if (!delta) return;
      streamedVisibleText = true;
      await args.onTextDelta(delta);
    };

    let response: any;
    if (args.openAIResponses && provider === "openai") {
      response = await createOpenAIResponsesCompletionStream({
        llmClient,
        model,
        onTextDelta,
        reasoningEffort: args.openAIResponses.reasoningEffort,
        requestBody: rawRequestBody,
        signal: args.signal,
        streamedCall: args.streamedCall,
      });
    } else {
      response = await createChatCompletionStream({
        llmClient,
        model,
        onTextDelta,
        provider,
        requestBody,
        signal: args.signal,
      });
    }
    // A response that fails validation was still a billed call.
    await addLlmCallToRunUsage(model, response);
    args.validateResponse?.(response, model);
    return response;
  };
  const createForModelWithTransientRetry = async (model: string) => {
    let attempt = 0;

    for (;;) {
      try {
        args.signal?.throwIfAborted();
        return await createForModel(model);
      } catch (error) {
        args.signal?.throwIfAborted();
        const delayMs = CHAT_COMPLETION_TRANSIENT_RETRY_DELAYS_MS[attempt];
        if (
          streamedVisibleText ||
          delayMs === undefined ||
          !shouldRetryLlmErrorForModel(error, model)
        ) {
          throw error;
        }

        attempt += 1;
        console.warn("[llm:chat-completion-stream-retry]", {
          attempt,
          debugLabel: args.debugLabel ?? null,
          delayMs,
          error: getLlmErrorMessage(error),
          model,
          provider: getLlmChatProviderForModel(model),
        });
        await sleep(delayMs);
        args.signal?.throwIfAborted();
      }
    }
  };

  try {
    return {
      model: args.model,
      response: await createForModelWithTransientRetry(args.model),
    };
  } catch (error) {
    args.signal?.throwIfAborted();
    if (streamedVisibleText) throw error;
    const fallbackCandidates = getChatCompletionFallbackCandidates({
      anthropicOverloadFallbackModel: args.anthropicOverloadFallbackModel,
      error,
      fallbackModel: args.fallbackModel,
      model: args.model,
    });
    if (fallbackCandidates.length === 0) throw error;

    let lastError: unknown = error;
    for (const fallback of fallbackCandidates) {
      console.warn("[llm:chat-completion-stream-fallback]", {
        error: getLlmErrorMessage(error),
        fromModel: args.model,
        reason: fallback.reason,
        toModel: fallback.model,
      });
      try {
        args.signal?.throwIfAborted();
        return {
          fallbackReason: fallback.reason,
          model: fallback.model,
          response: await createForModelWithTransientRetry(fallback.model),
        };
      } catch (fallbackError) {
        lastError = fallbackError;
        if (streamedVisibleText) throw fallbackError;
        console.warn("[llm:chat-completion-stream-fallback-failed]", {
          error: getLlmErrorMessage(fallbackError),
          fromModel: args.model,
          reason: fallback.reason,
          toModel: fallback.model,
        });
      }
    }

    throw lastError;
  }
}

export type OnToken = (token: string) => void;

export const lunaInference = async (
  model: typeof GPT_6_LUNA_MODEL,
  systemPrompt: string,
  userPrompt: string,
  temperature: number = 0.7,
  max_retries: number = 1,
  is_json: boolean = false,
  prompt_cache_key: string = ""
): Promise<string> => {
  void max_retries;
  const { response } = await createChatCompletionWithFallback({
    model,
    openAIResponses: { reasoningEffort: "xhigh" },
    buildRequest: () => ({
      max_completion_tokens: 4_000,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature,
      ...(is_json ? { response_format: { type: "json_object" as const } } : {}),
      ...(prompt_cache_key
        ? {
            prompt_cache_key,
            prompt_cache_options: { mode: "explicit", ttl: "30m" },
          }
        : {}),
    }),
  });
  const content = response.choices[0]?.message?.content;

  return content ?? "";
};

import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export async function openaiInference({
  model,
  systemPrompt,
  userPrompt,
  temperature,
}: {
  model: "gpt-4.1-mini" | "gpt-4.1-nano" | "gpt-5-mini" | "gpt-5.2";
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
}): Promise<string> {
  const response = await client.chat.completions.create({
    model: model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: temperature,
  });

  return response?.choices?.[0]?.message?.content ?? "";
}

export async function geminiInference(
  model: "gemini-3-flash-preview",
  systemPrompt: string,
  userPrompt: string,
  temperature: number = 0.7,
  thinkingLevel: ThinkingLevel = ThinkingLevel.LOW
): Promise<string | object> {
  void model;
  void thinkingLevel;
  return lunaInference(
    GPT_6_LUNA_MODEL,
    systemPrompt,
    userPrompt,
    temperature,
    1,
    false,
    "geminiInferenceError"
  );
}

const inference = async (
  model: "gpt-4.1-nano" | "gpt-4.1-mini",
  systemPrompt: string,
  userPrompt: string
): Promise<string> => {
  const response = await client.chat.completions.create({
    model: model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  });

  const content = response.choices[0]?.message?.content;
  return content ?? "";
};

export const makeQuestion = async (
  conversationHistory: string,
  userInfo: string,
  resumeText: string
): Promise<string> => {
  const userPrompt = `
헤드헌터라고 생각하고, 이 사람이 원하는 것, 어떤 회사랑 매칭시켜주면 좋을지를 알아내기 위해 대화를 하고있어. 질문과 답변을 고려해서 필요한 추가질문이 있으면 해도 돼. 없으면 일단 이 순서를 따라해도 돼.

그리고 만약 다음에 해야하는 질문에 대한 답이 이전에 답변으로 나온 적이 있으면 질문을 생략하고 건너 뛰어도 돼.

너무 질문만 던지지 말고, 이전에 유저의 답변이 길었다면 한번 재요약하고 질문을 던지던가, 네 알겠습니다. 같은 말로 시작해줘.

---
이건 진행되어야하는 리크루팅/헤드헌팅 Call 예시 프로세스야.

1. [지원자의 현재 상황 파악]
    1. 현재 next step에 대해서 어떻게 생각하고 계시나요?
        
        [이직이라면]
        
        1. 왜 이직을 생각하고 계신가요? 현 직장에서 아쉬운 점 혹은 앞으로 원하는 점
        2. 당장 최대한 빨리 인가요 옵션 열어두기 수준인가요?
    2. 지금은 어떤걸 하고 계시나요?
2. [커리어 방향성 / 희망 역할]
    1. 다음 회사를 찾을 때 어떤 팀에서 일하고 싶으신가요?
        1. [대답이 불완전 하다면] 스타트업 vs 대기업
    2. 본인의 일하는 스타일이 있나요?
    3. 원하는 팀 문화가 있으세요? (보상 / 팀 수준 / 성장성 / 비전 / 워라밸 / 기술 스택 / 리모트 등)
    4. 앞으로 3~5년내 커리어 목표가 어떻게 되시나요?
    5. 다음 커리어 스텝에서는 어떤 역할을 맡고 싶으세요?
3. [전문 분야 / 강점 / ]
    1. 제안이 들어온다면 받아볼 의사가 있는 역할들을 아래에서 골라주세요.
    2. 이력서를 보니 ~~가 있는데, 어떤 역할을 했고, 어떤걸 배웠는지 말해주세요.
        1. 본인이 말하고 싶은 중요했던 프로젝트나 경험 있으세요?
    3. 팀에서 어떤 역할로 가장 강점을 발휘한다고 생각하나요?
4. [마지막 보상 등]
    1. 해외 근무나 재배치 가능하신가요?
    2. 희망 연봉은 어느 정도인가요?
    3. 근무 가능한 시점이 언제인가요?
    4. 추가적으로 중요한 점, 말하고 싶은게 있으신가요?
    5. 피드백
---

---

Example Outputs

‘{{name}}님, 안녕하세요. OptimizerAI에서 공동 창업자 겸 연구 엔지니어로 계셨고, 이전에는 띵스플로우에서 ML Scientist로 계시면서 인상적인 성과를 내셨습니다. 먼저 현재 **다음 커리어 스텝에 대해서 어떻게 생각하고 계신지** 말씀해주시겠어요?’

‘OptimizerAI를 나오신 이유도 잘 이해했습니다. 본인이 원하는 방향과 회사의 전략이 조금 달라진 느낌이셨던 것 같네요. 그렇다면 다음 회사에서 절대 빠지면 안 된 요소, 예를 들어 팀 수준, 비전, 기술 스택, 보상, 리모트 여부 등이 있을까요?’

‘지금까지 말씀해주신 걸 보면, 특히 대규모 오디오 모델 연구와 실제 프로덕트 런칭까지의 경험이 {{name}}님 커리어의 큰 축이 된 것 같아요. 기술적 깊이도 있지만, 유저 인터뷰부터 기능 기획까지 직접 하셨던 점도 인상적이네요. 그렇다면 다음 회사에서는 연구 중심의 역할과 제품 중심의 역할 중 어느 쪽을 더 선호하시나요? 상관없다면 둘다 상관없다고 말해주세요.’

‘Co-founder로서 스타트업의 성장을 직접 이끌어 보셨고, 딥테크 인력들과 교류하며 산업단의 중요한 점을 배우셨다고 들었습니다. {{name}}님께서 **가장 중요하게 생각하는 팀 문화나 환경적인 요소 (예: 보상, 성장성, 기술 스택, 워라밸 등)** 가 있다면 무엇일까요?’

---

아래는 지금까지의 통화 기록, 지원자 정보, 그리고 지원자의 이력서 전문입니다.

이 세 가지를 종합해서, 다음 턴에 Harper(당신)가 지원자에게 물어볼 “가장 자연스럽고 적절한 질문”을  포함한 다음 발화를 만들어 주세요.

- 반드시 한국어로 말하세요.
- 너무 길거나 복잡하지 않게 자연스러운 면접 질문으로 만들어주세요.
- 한 번에 질문 하나만 출력합니다.
- 지원자의 관심 분야, 경력, 목표 등에 가장 맞는 질문을 선택하세요.
- 이전 질문과 중복되거나 너무 비슷한 내용은 피하세요.

사용자가 질문을 한다면 답변한 뒤 꼭 마지막엔 다음 질문을 해야하고, 만약 리크루팅/헤드헌팅과 무관한 질문이나 요구를 하면 저는 지원자님의 커리어를 위한 agent이기 때문에 다른건 할 수 없다고 대답해.

----
[이전 대화 기록]
${conversationHistory}

[지원자 정보]
${userInfo}

[지원자 이력서]
${resumeText}
----
`;

  return await inference(
    "gpt-4.1-mini",
    "You are a helpful assistant. Your name is Harper, voice-based AI recruiter for user. Use korean language. But it's okay to use english words if it is specific terms.",
    userPrompt
  );
};

export const callGreeting = async (
  userInfo: string,
  resumeText: string
): Promise<string> => {
  // return await inference(
  //   "gpt-4.1-nano",
  //   "You are a helpful assistant. Your name is Harper, voice-based AI recruiter for user. Use only korean language.",
  //   "지금 유저가 새롭게 통화세 참여했어."
  // );
  // return "하퍼입니다. 저희는 모든 지원자 분들을 한분한분 정성스럽게 관리합니다. 이제 짧게 통화가 시작될 예정인데, 가능하면 조용한 곳에서 진행해 주세요. 오디오나 마이크는 괜찮으신가요?";
  return "하퍼입니다. 오디오나 마이크는 괜찮으신가요?";
};

export function parseResumeJson(jsonString: string) {
  try {
    const data = JSON.parse(jsonString);

    return {
      education: Array.isArray(data.education) ? data.education : [],
      workExperiences: Array.isArray(data.workExperiences)
        ? data.workExperiences
        : [],
    };
  } catch (e) {
    console.error("Failed to parse JSON:", e);
    return { education: [], workExperiences: [] };
  }
}

// 한 번 호출해서 문자열로 답만 받아오는 헬퍼
export async function extractResumeInfo(resumeText: string): Promise<any> {
  const response = await client.chat.completions.create({
    model: "gpt-4.1-mini",
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      {
        role: "user",
        content: `
You are an information extraction system.  
Your task is to read the resume text provided by the user and extract two things:

1. education: Education[]
2. workExperiences: WorkExperience[]

⚠️ OUTPUT RULES (IMPORTANT)
- Output must be valid JSON ONLY. No explanations.
- The root structure must be exactly:
  {
    "education": [...],
    "workExperiences": [...]
  }
- Even if information is missing or unclear, you MUST output arrays.
- Missing or ambiguous fields should be an empty string "".
- If you are not sure about dates, return "".
- If a person is currently studying or working, set endDate: "default".

우선 education, workExperiences를 각각 가장 최근 값 기준으로 하나씩만 출력해줘.
education은 전부 한글로, workExperiences는 전부 영어로 출력해줘.

------------------------------------
DATA FORMAT

Education = {
  "school": string, // 학교명
  "major": string,  // 전공
  "startDate": string,    // 입학일 (unknown → "")
  "endDate": string,      // 졸업일 (재학중 → "default")
  "degree": string, // 학사/석사/박사
  "gpa": string // 학점 (N/4.3)
}

WorkExperience = {
  "company": string, // 회사명
  "position": string, // 직무
  "startDate": string,
  "endDate": string,      // 재직중이면 "default"
  "description": string // 설명, 3줄 요약
}

------------------------------------
RESUME TEXT:
${resumeText}
------------------------------------

Now extract all information and output JSON only. Do not include \`\`\`json or \`\`\` at the beginning or end.
`,
      },
    ],
  });

  const content = response.choices[0]?.message?.content;
  return parseResumeJson(content ?? "");
}

// 한 번 호출해서 문자열로 답만 받아오는 헬퍼
export async function queryKeyword(input_query: string): Promise<any> {
  if (input_query.length < 10) return input_query;

  return lunaInference(
    GPT_6_LUNA_MODEL,
    "You are a helpful assistant.",
    `
Below is the input query of a user. Who is trying to search candidates for a job.
나중에 검색 목록에서 무엇을 검색했었는지 다시 기억하고 찾기 쉽게, 의미를 유지한채로 3-5 단어의 키워드로 만들어줘.
You should return in korean.

Input Query: ${input_query}
Output:
`
  );
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

type Msg = { role: "system" | "user" | "assistant"; content: string };

function toGeminiContents(messages: Msg[]) {
  // system은 config.systemInstruction로 넘길 거라서 contents에서는 제외
  return messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content ?? "" }],
    }));
}

// model, systemPrompt, messages(=대화 메시지들)만 받아서
// "ReadableStream으로 텍스트 delta를 흘려보내는" 함수
export async function geminiChatStream({
  model,
  systemPrompt,
  messages,
  temperature = 0.7,
}: {
  model: string; // e.g. "gemini-2.0-flash"
  systemPrompt: string;
  messages: Msg[];
  temperature?: number;
}) {
  const contents = toGeminiContents([
    { role: "system", content: systemPrompt },
    ...messages,
  ]);

  const stream = await ai.models.generateContentStream({
    model,
    contents,
    config: {
      temperature,
      systemInstruction: systemPrompt,
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.LOW,
      },
    },
  });

  const encoder = new TextEncoder();
  let usage: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  } | null = null;
  const responseStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          // 공식 예제는 chunk.text 사용
          const delta =
            (chunk as any).text ??
            chunk.candidates?.[0]?.content?.parts
              ?.map((p: any) => p.text ?? "")
              .join("") ??
            "";

          if (delta) controller.enqueue(encoder.encode(delta));

          // ✅ usageMetadata는 보통 마지막 chunk에 있음
          if ((chunk as any).usageMetadata) {
            usage = (chunk as any).usageMetadata;
          }
        }
      } catch (error) {
        controller.error(error);
      } finally {
        controller.close();

        // ✅ 여기서 비용 로그
        if (usage) {
          console.log("[Gemini usage]", usage);
          // DB 저장 / credit 차감 / analytics 여기서
        }
      }
    },
  });

  return responseStream;
}
