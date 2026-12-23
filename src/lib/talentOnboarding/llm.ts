import { renderCareerImageMessages, type CareerDocumentImage } from "@/lib/talentOnboarding/documentImages.server";
import { formatToolResultText } from "@/lib/llm/promptText";
import { throwIfToolControlError } from "@/lib/llm/toolError";
import { runToolCall, unwrapToolCall, prepareToolDelivery, observeToolCall } from "@/lib/llm/toolExecution";
import { toolErrorResult, serializeToolResultForModel } from "@/lib/llm/toolError";
import type { CareerCapabilityRuntime } from "@/lib/career/capabilities/runtime";
import { careerToolCallGroups } from "@/lib/career/browser/concurrentPreparation";
import { REPLY_ALREADY_SHOWN, REPLY_EMPTY, REPLY_SHOWN, REPLY_TOOL_NAME } from "@/lib/career/harper/tools/reply";
import type { OffloadStore } from "@/lib/career/workspace/offloads";
import {
  createChatCompletionStreamWithFallback,
  createChatCompletionWithFallback,
  getLlmChatProviderForModel,
  supportsResponseFormatForModel,
  type ChatCompletionReasoningEffort,
  usesMaxCompletionTokensForModel,
} from "@/lib/llm/llm";
import {
  GPT_6_LUNA_MODEL,
  GPT_61_SOL_MODEL,
  GPT_61_SOL_ULTRAFAST_MODEL,
  GPT_61_TERRA_MODEL,
  getOpenAIChatPreset,
} from "@/lib/llm/modelConfig";
import {
  CAREER_AFTER_CONVERSATION,
  CAREER_TURN_START,
  careerSystemCacheBreakpoints,
  type CareerBlockPlacement,
} from "@/lib/career/prompts/promptCaching";
import { finalAnswerTextOf, type OpenAIResponsesReasoningEffort } from "@/lib/llm/responsesChatAdapter";
import {
  logLlmTokenUsage,
  logLlmTokenUsageForToolCalls,
} from "@/lib/llm/usageLogging";
import {
  logTalentToolCall,
  logTalentToolError,
  logTalentToolResult,
} from "./toolLogging";

export type TalentChatTextContentBlock = {
  prompt_cache_breakpoint?: {
    mode: "explicit";
  };
  text: string;
  type: "input_text" | "text";
};

export type TalentChatMessage = {
  careerImages?: CareerDocumentImage[];
  _responses_output?: any[];
  content: string | TalentChatTextContentBlock[];
  name?: string;
  reasoning?: string;
  reasoning_content?: string;
  reasoning_details?: unknown[];
  role: "system" | "user" | "assistant" | "tool";
  tool_call_id?: string;
  tool_calls?: Array<{
    function: {
      arguments: string;
      name: string;
    };
    id: string;
    type: "function";
  }>;
};

type TalentJsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

type TalentPromptCacheOptions = {
  key: string;
  mode: "explicit";
  ttl: "30m";
};

export type TalentChatTool = {
  function: {
    description: string;
    name: string;
    parameters: Record<string, unknown>;
  };
  type: "function";
};

type TalentAssistantModelConfig = {
  anthropicOverloadFallbackModel?: string;
  chatCompletionReasoningEffort?: ChatCompletionReasoningEffort;
  fallbackModel?: string;
  primaryModel?: string;
};

type LlmToolCostAttribution = {
  step: string;
  toolNames: readonly string[];
};

const DEFAULT_TALENT_PRIMARY_MODEL = GPT_6_LUNA_MODEL;
const DEFAULT_TALENT_FALLBACK_MODEL = "gpt-4.1-mini";
const DEFAULT_TALENT_ANTHROPIC_OVERLOAD_FALLBACK_MODEL = GPT_6_LUNA_MODEL;

function cleanModelText(raw: string) {
  return raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function getMessageContent(message: any) {
  if (typeof message?.content === "string") {
    return message.content;
  }

  if (Array.isArray(message?.content)) {
    return message.content
      .map((item: any) => {
        if (typeof item?.text === "string") return item.text;
        if (typeof item?.content === "string") return item.content;
        return "";
      })
      .join("");
  }

  return "";
}

function flattenTalentMessageContent(content: TalentChatMessage["content"]) {
  if (typeof content === "string") return content;
  return content
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

const EXPLICIT_PROMPT_CACHE_MODELS = new Set<string>([
  GPT_6_LUNA_MODEL,
  GPT_61_TERRA_MODEL,
  GPT_61_SOL_MODEL,
  GPT_61_SOL_ULTRAFAST_MODEL,
]);

function supportsExplicitPromptCache(model: string) {
  const normalized = model.trim().toLowerCase();
  // Effort presets select one of the base models below.
  const base = getOpenAIChatPreset(normalized)?.tierModel ?? normalized;
  return (
    getLlmChatProviderForModel(normalized) === "openai" &&
    (EXPLICIT_PROMPT_CACHE_MODELS.has(base) ||
      base === "gpt-5.6" ||
      base.startsWith("gpt-5.6-"))
  );
}

type CareerPromptLayoutBlock = {
  key?: string;
  text: string;
  cacheable?: boolean;
  placement?: CareerBlockPlacement;
};

/** System blocks of one completion, plus notes that apply only to it. */
export type CareerPromptLayout = {
  systemBlocks: readonly CareerPromptLayoutBlock[];
  notes?: readonly string[];
};

const EXPLICIT_BREAKPOINT = { prompt_cache_breakpoint: { mode: "explicit" as const } };

function withCacheBreakpoint(message: any) {
  if (message.role === "assistant") return message;
  if (typeof message.content === "string") {
    return message.content.trim()
      ? { ...message, content: [{ type: "input_text", text: message.content, ...EXPLICIT_BREAKPOINT }] }
      : message;
  }
  if (!Array.isArray(message.content)) return message;
  const lastText = message.content.findLastIndex(
    (part: any) => typeof part?.text === "string" && part.text.trim()
  );
  if (lastText < 0) return message;
  return {
    ...message,
    content: message.content.map((part: any, index: number) =>
      index === lastText ? { ...part, ...EXPLICIT_BREAKPOINT } : part
    ),
  };
}

/**
 * Builds the provider transcript for one completion. With explicit caching,
 * content that changes inside a turn follows the last breakpoint; otherwise
 * everything stays in one system message as before.
 */
function layoutCareerPrompt(
  messages: any[],
  layout: CareerPromptLayout,
  explicit: { readEnd?: number } | null
) {
  const blocks = layout.systemBlocks.filter((block) => block.text.trim());
  const systemIndex = messages.findIndex((message) => message.role === "system");
  const out = [...messages];
  if (!explicit) {
    if (systemIndex >= 0) {
      out[systemIndex] = {
        role: "system",
        content: [...blocks.map((block) => block.text), ...(layout.notes ?? [])].join("\n\n"),
      };
    }
    return out;
  }

  const fixed = blocks.filter((block) => !block.placement);
  const turnStart = blocks.filter((block) => block.placement === CAREER_TURN_START).map((block) => block.text);
  const later = [
    ...blocks.filter((block) => block.placement === CAREER_AFTER_CONVERSATION).map((block) => block.text),
    ...(layout.notes ?? []),
  ];
  if (systemIndex >= 0) {
    // One text part per reusable prefix; the text matches the joined system prompt.
    const marks = careerSystemCacheBreakpoints(fixed);
    const parts: any[] = [];
    let segment: string[] = [];
    fixed.forEach((block, index) => {
      segment.push(block.text);
      const isLast = index === fixed.length - 1;
      if (marks.has(index) || isLast) {
        parts.push({
          type: "input_text",
          text: segment.join("\n\n") + (isLast ? "" : "\n\n"),
          ...(marks.has(index) ? EXPLICIT_BREAKPOINT : {}),
        });
        segment = [];
      }
    });
    out[systemIndex] = { role: "system", content: parts };
  }
  // What woke the turn follows the message that began it, so every completion of the turn reads it there
  // and keeps it in the cached prefix. Indexes from the previous completion shift past it.
  const start = turnStart.length ? out.findLastIndex((message, index) => index > systemIndex && message.role === "user") : -1;
  if (turnStart.length && start < 0) later.unshift(...turnStart);
  if (start >= 0) out.splice(start + 1, 0, { role: "developer", content: turnStart.join("\n\n") });
  const shifted = (index: number | undefined) => index === undefined || start < 0 || index < start ? index : index + 1;
  // One shape for every step, so marking a message later does not change the prefix.
  for (const [index, message] of out.entries()) {
    if (index > systemIndex && message.role !== "assistant" && typeof message.content === "string" && message.content.trim()) {
      out[index] = { ...message, content: [{ type: "input_text", text: message.content }] };
    }
  }
  // The previous completion ended at readEnd; this one writes up to its last item.
  const last = out.length - 1;
  for (const index of new Set([shifted(explicit.readEnd), last])) {
    if (index !== undefined && index > systemIndex && index <= last) {
      out[index] = withCacheBreakpoint(out[index]);
    }
  }
  if (later.length) out.push({ role: "developer", content: later.join("\n\n") });
  return out;
}

/**
 * Gemini through OpenRouter bills everything up to a cache marker at the cached-read price plus storage,
 * even on the call that first writes it, and reads it every time. OpenRouter uses one marker for Gemini.
 *
 * It goes on the last message with text before the final one (2026-12-21): there the first call of a
 * turn read the conversation too, not the system message alone, and cost half as much. A marker on the
 * final message billed the prompt twice; one on a tool message or on an assistant message that calls tools
 * without text was ignored, so messages that call tools are passed over.
 *
 * Only a loop's first call carries it (2026-12-18). With the marker, every later call of the loop read
 * up to the marker alone and paid full price for the tool results after it; without it, Gemini's own
 * cache read about 94% of each later call (on AI Studio, see GEMINI_PROVIDER_ROUTING in llm/llm.ts).
 */
function withGeminiCacheMarker(messages: any[], model: string) {
  if (!/^google\/gemini/.test(model)) return messages;
  for (let index = messages.length - 2; index >= 0; index -= 1) {
    const marked = withCacheControlOnText(messages[index]);
    if (marked) return messages.map((message, i) => (i === index ? marked : message));
  }
  return messages;
}

function withCacheControlOnText(message: any) {
  if (!["system", "user", "assistant"].includes(message?.role) || message.tool_calls?.length) return null;
  const marker = { cache_control: { type: "ephemeral" } };
  if (typeof message.content === "string") {
    return message.content.trim() ? { ...message, content: [{ type: "text", text: message.content, ...marker }] } : null;
  }
  if (!Array.isArray(message.content)) return null;
  const last = message.content.findLastIndex((part: any) => typeof part?.text === "string" && part.text.trim());
  if (last < 0) return null;
  return { ...message, content: message.content.map((part: any, i: number) => (i === last ? { ...part, ...marker } : part)) };
}

function getOpenAiResponseToolCallNames(response: any) {
  const toolCalls = response?.choices?.[0]?.message?.tool_calls;
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls
    .map((toolCall) => String(toolCall?.function?.name ?? "").trim())
    .filter(Boolean);
}

async function createTalentChatCompletion(args: {
  abortSignal?: AbortSignal;
  anthropicOverloadFallbackModel?: string;
  chatCompletionReasoningEffort?: ChatCompletionReasoningEffort;
  fallbackModel?: string;
  messages: TalentChatMessage[];
  onTextDelta?: (delta: string) => void | Promise<void>;
  openAIResponsesReasoningEffort?: OpenAIResponsesReasoningEffort;
  primaryModel?: string;
  /** Career system blocks; replaces the system message for this completion. */
  promptLayout?: CareerPromptLayout;
  /** Index of the last message the previous completion of this loop sent. */
  cacheReadEnd?: number;
  temperature: number;
  toolCostAttribution?: LlmToolCostAttribution;
  tools?: TalentChatTool[];
  usageLabel?: string;
}) {
  const {
    anthropicOverloadFallbackModel = DEFAULT_TALENT_ANTHROPIC_OVERLOAD_FALLBACK_MODEL,
    chatCompletionReasoningEffort,
    fallbackModel = DEFAULT_TALENT_FALLBACK_MODEL,
    messages,
    onTextDelta,
    openAIResponsesReasoningEffort,
    primaryModel = DEFAULT_TALENT_PRIMARY_MODEL,
    promptLayout,
    temperature,
    tools,
    usageLabel,
  } = args;

  const toolPayload =
    tools && tools.length > 0
      ? ({ tools: tools as any, tool_choice: "auto" as const } as const)
      : undefined;

  const providerMessages = await renderCareerImageMessages(messages, "chat");
  const completionArgs = {
    signal: args.abortSignal,
    anthropicOverloadFallbackModel,
    ...(chatCompletionReasoningEffort
      ? {
          chatCompletionReasoning: {
            reasoningEffort: chatCompletionReasoningEffort,
          },
        }
      : {}),
    fallbackModel,
    model: primaryModel,
    debugLabel: usageLabel,
    ...(openAIResponsesReasoningEffort
      ? {
          openAIResponses: {
            reasoningEffort: openAIResponsesReasoningEffort,
          },
        }
      : {}),
    buildRequest: (model: string) => {
      // Breakpoints are a Responses API field; other providers get the old shape.
      const explicitCache = Boolean(
        promptLayout && openAIResponsesReasoningEffort && supportsExplicitPromptCache(model)
      );
      const laidOut = promptLayout
        ? layoutCareerPrompt(providerMessages, promptLayout, explicitCache ? { readEnd: args.cacheReadEnd } : null)
        : providerMessages;
      return {
        messages: (args.cacheReadEnd === undefined ? withGeminiCacheMarker(laidOut, model) : laidOut) as any,
        temperature,
        ...(toolPayload ?? {}),
        ...(explicitCache
          ? { prompt_cache_options: { mode: "explicit" as const, ttl: "30m" as const } }
          : {}),
      };
    },
  };
  const { model, response } = onTextDelta
    ? await createChatCompletionStreamWithFallback({
        ...completionArgs,
        onTextDelta,
        // A reply call's text reaches the person as it is written (harper/tools/reply.ts).
        ...(tools?.some(tool => tool.function.name === REPLY_TOOL_NAME) ? { streamedCall: { name: REPLY_TOOL_NAME, field: "text" } } : {}),
      })
    : await createChatCompletionWithFallback(completionArgs);
  logLlmTokenUsage({
    label: usageLabel,
    meta: { offeredToolNames: (tools ?? []).map(tool => tool.function.name) },
    model,
    response,
  });
  const toolCallNames = getOpenAiResponseToolCallNames(response);
  if (toolCallNames.length > 0) {
    logLlmTokenUsageForToolCalls({
      baseLabel: usageLabel,
      model,
      response,
      step: "tool_call",
      toolNames: toolCallNames,
    });
  } else if (args.toolCostAttribution) {
    logLlmTokenUsageForToolCalls({
      baseLabel: usageLabel,
      model,
      response,
      step: args.toolCostAttribution.step,
      toolNames: args.toolCostAttribution.toolNames,
    });
  }
  return response;
}

export type TalentCompletionMetadata = {
  model: string;
  finishReason: string | null;
  completionTokens?: number;
};

export async function runTalentAssistantCompletion(args: {
  onCompletionMetadata?: (metadata: TalentCompletionMetadata) => void;
  onUsage?: (metadata: { model: string; usage: unknown }) => void;
  abortSignal?: AbortSignal;
  anthropicOverloadFallbackModel?: string;
  chatCompletionReasoningEffort?: ChatCompletionReasoningEffort;
  fallbackModel?: string;
  jsonSchema?: TalentJsonSchema;
  maxTokens?: number;
  openAIResponsesPromptCache?: TalentPromptCacheOptions;
  primaryModel?: string;
  messages: TalentChatMessage[];
  openAIResponsesReasoningEffort?: OpenAIResponsesReasoningEffort;
  temperature?: number;
  jsonMode?: boolean;
  usageLabel?: string;
}) {
  const {
    abortSignal,
    anthropicOverloadFallbackModel = DEFAULT_TALENT_ANTHROPIC_OVERLOAD_FALLBACK_MODEL,
    chatCompletionReasoningEffort,
    fallbackModel = DEFAULT_TALENT_FALLBACK_MODEL,
    jsonSchema,
    maxTokens,
    messages,
    openAIResponsesPromptCache,
    openAIResponsesReasoningEffort,
    primaryModel = DEFAULT_TALENT_PRIMARY_MODEL,
    temperature = 0.35,
    jsonMode = false,
    usageLabel,
  } = args;
  const providerMessages = await renderCareerImageMessages(messages, "chat");
  const { model, response } = await createChatCompletionWithFallback({
    anthropicOverloadFallbackModel,
    ...(chatCompletionReasoningEffort
      ? {
          chatCompletionReasoning: {
            reasoningEffort: chatCompletionReasoningEffort,
          },
        }
      : {}),
    fallbackModel,
    model: primaryModel,
    debugLabel: usageLabel,
    signal: abortSignal,
    ...(openAIResponsesReasoningEffort
      ? {
          openAIResponses: {
            reasoningEffort: openAIResponsesReasoningEffort,
          },
        }
      : {}),
    buildRequest: (model) => {
      const useExplicitPromptCache = Boolean(
        openAIResponsesPromptCache && supportsExplicitPromptCache(model)
      );
      const responseFormat =
        (jsonMode || jsonSchema) && supportsResponseFormatForModel(model)
          ? jsonSchema
            ? ({
                json_schema: {
                  name: jsonSchema.name,
                  schema: jsonSchema.schema,
                  strict: jsonSchema.strict !== false,
                },
                type: "json_schema",
              } as const)
            : ({ type: "json_object" } as const)
          : undefined;
      return {
        messages: withGeminiCacheMarker(useExplicitPromptCache
          ? providerMessages
          : providerMessages.map((message, index) => messages[index].careerImages?.length ? message : ({
              ...message,
              content: flattenTalentMessageContent(messages[index].content),
            })), model) as any,
        temperature,
        ...(maxTokens
          ? usesMaxCompletionTokensForModel(model)
            ? { max_completion_tokens: maxTokens }
            : { max_tokens: maxTokens }
          : {}),
        ...(useExplicitPromptCache
          ? {
              prompt_cache_key: openAIResponsesPromptCache!.key,
              prompt_cache_options: {
                mode: openAIResponsesPromptCache!.mode,
                ttl: openAIResponsesPromptCache!.ttl,
              },
            }
          : {}),
        ...(responseFormat && { response_format: responseFormat }),
      };
    },
  });
  logLlmTokenUsage({
    label: usageLabel,
    model,
    response,
  });
  args.onCompletionMetadata?.({
    model,
    finishReason: response.choices[0]?.finish_reason ?? null,
    completionTokens: response.usage?.completion_tokens,
  });
  args.onUsage?.({ model, usage: response.usage });
  return cleanModelText(getMessageContent(response.choices[0]?.message));
}

/** Told with the results of a closing step whose text stays the reply although a call failed (onKeptReply). */
export const KEPT_REPLY_FACT = "Your text above was shown to the person as this reply's message. Nothing you write from here is shown to them.";
/** Words written beside calls reach the person as they are (progress); the next step reads that, as it reads a kept reply. */
export const SHOWN_PROGRESS_FACT = "Your text above was shown to the person as it is. What you write next is shown after it.";
/** An email reply sends one email, the text the reply ends with; words written beside calls stay with Harper (events/channels.ts). */
export const HELD_TEXT_FACT = "Your text above was not sent. The person receives only the text you end this reply with.";

/**
 * What became of words a step wrote beside its calls, from the channel's onAssistantMessage: false, not shown (an event
 * that expects no reply); "held", kept back because only the reply's final text is delivered (an email reply); else shown.
 */
export type CareerProgressDelivery = "shown" | "held" | undefined;
export function careerProgressDelivery(result: unknown): CareerProgressDelivery {
  return result === "held" ? "held" : result === false ? undefined : "shown";
}
/** Offers a step's words to the channel. Without a handler nothing beside calls is shown (a background run, whose only
 * output is what it sends and its final text), so the next step is told nothing rather than that the person saw it. */
export async function deliverCareerProgress(
  handler: ((text: string) => void | boolean | "held" | Promise<void | boolean | "held">) | undefined,
  text: string
): Promise<CareerProgressDelivery> {
  return handler ? careerProgressDelivery(await handler(text)) : undefined;
}
export function careerProgressFact(delivery: CareerProgressDelivery) {
  return delivery === "held" ? HELD_TEXT_FACT : delivery === "shown" ? SHOWN_PROGRESS_FACT : "";
}

export async function runTalentAssistantToolLoop(args: {
  abortSignal?: AbortSignal;
  getSystemPrompt?: () => string;
  toolRuntime?: CareerCapabilityRuntime;
  /**
   * Whether a step's text is the reply once these calls all succeed, ending the reply there. Defaults to the
   * runtime's answer (CareerCapabilityRuntime.closesReply).
   */
  closesReply?: (calls: readonly { name: string; input: Record<string, unknown> }[]) => boolean;
  /**
   * Whether a closing step's text stays the reply although some of its calls failed. Defaults to the runtime's answer
   * (CareerCapabilityRuntime.keepsReply).
   */
  keepsReply?: (callIds: readonly string[]) => boolean;
  /** Whether calls only record what a shown reply says (CareerCapabilityRuntime.recordsOnly). */
  recordsOnly?: (calls: readonly { name: string; input: Record<string, unknown> }[]) => boolean;
  /** Receives the text that stays the reply (career/llm.ts withKeptReply). */
  onKeptReply?: (text: string) => void;
  /** Receives a reply call's text once it was shown (career/llm.ts withKeptReply, harper/tools/reply.ts). */
  onReplyDelivered?: (text: string) => void;
  /** A reply call was shown, by the model response at this index (the work log's line for it). */
  onReplyShown?: (loop: number) => void;
  formatToolFailure?: (args: {
    name: string;
    callId: string;
    input: Record<string, unknown>;
    error: unknown;
    diagnostics: readonly unknown[];
  }) => string;
  executeTool: (args: {
    callId?: string;
    input: Record<string, unknown>;
    /** Index of the model response that requested this call. */
    loop?: number;
    name: string;
  }) => Promise<unknown>;
  maxToolLoops?: number;
  maxTotalToolCalls?: number;
  modelConfig?: TalentAssistantModelConfig;
  /** Harper runs: large non-read results are saved here and previewed (README "읽기와 맥락 계약" 6). */
  offloads?: OffloadStore;
  messages: TalentChatMessage[];
  /** Commit visible prose before executing this completion's tool batch. */
  onAssistantMessage?: (text: string) => void | boolean | "held" | Promise<void | boolean | "held">;
  onToolStart?: (args: {
    id: string;
    input: Record<string, unknown>;
    name: string;
  }) => void | Promise<void>;
  onStopToolStart?: (args: {
    id: string;
    input: Record<string, unknown>;
    name: string;
  }) => void | Promise<void>;
  onTextDelta?: (delta: string) => void | Promise<void>;
  openAIResponsesReasoningEffort?: OpenAIResponsesReasoningEffort;
  /**
   * The returned reply is only the model's final answer: a Responses message item labelled as intermediate
   * commentary is left out (finalAnswerTextOf). For callers that send the reply on as written (Ashley's mails).
   */
  finalAnswerOnly?: boolean;
  stopAfterToolNames?: string[];
  temperature?: number;
  tools: TalentChatTool[];
  usageLabel?: string;
}) {
  const replyText = (message: any) =>
    cleanModelText(
      (args.finalAnswerOnly ? finalAnswerTextOf(message) : null) ?? getMessageContent(message)
    );
  const {
    executeTool,
    maxToolLoops = 3,
    maxTotalToolCalls = 4,
    modelConfig,
    messages,
    onStopToolStart,
    onTextDelta,
    onToolStart,
    openAIResponsesReasoningEffort,
    stopAfterToolNames = [],
    temperature = 0.35,
    tools,
    usageLabel,
  } = args;

  if (tools.length === 0 && !args.toolRuntime && !onTextDelta) {
    return runTalentAssistantCompletion({
      anthropicOverloadFallbackModel:
        modelConfig?.anthropicOverloadFallbackModel,
      chatCompletionReasoningEffort: modelConfig?.chatCompletionReasoningEffort,
      fallbackModel: modelConfig?.fallbackModel,
      messages,
      openAIResponsesReasoningEffort,
      primaryModel: modelConfig?.primaryModel,
      temperature,
      usageLabel,
    });
  }

  if (tools.length === 0 && !args.toolRuntime) {
    args.abortSignal?.throwIfAborted();
    const response = await createTalentChatCompletion({
      abortSignal: args.abortSignal,
      anthropicOverloadFallbackModel:
        modelConfig?.anthropicOverloadFallbackModel,
      chatCompletionReasoningEffort: modelConfig?.chatCompletionReasoningEffort,
      fallbackModel: modelConfig?.fallbackModel,
      messages,
      onTextDelta,
      openAIResponsesReasoningEffort,
      primaryModel: modelConfig?.primaryModel,
      temperature,
      usageLabel,
    });
    return cleanModelText(getMessageContent(response.choices[0]?.message));
  }

  const workingMessages = (args.toolRuntime?.resumedMessages("chat") as TalentChatMessage[] | undefined) ?? [...messages];
  const deliver = (tool: string, callId: string, text: string) =>
    args.offloads ? args.offloads.maybeOffload({ tool, callId, text }) : text;
  let totalToolCalls = 0;
  let pendingToolResultAttribution: string[] = [];
  // Last message of the previous completion; its cache entry ends there.
  let previousRequestEnd: number | undefined;
  // A reply call's text was shown; nothing written after it is (harper/tools/reply.ts).
  let replyShown = false;

  const refreshSystem = () => {
    if (!args.getSystemPrompt) return;
    const index = workingMessages.findIndex((m) => m.role === "system");
    if (index >= 0)
      workingMessages[index] = {
        role: "system",
        content: args.getSystemPrompt(),
      };
  };
  for (let loop = 0; loop < (args.toolRuntime?.maxToolLoops ?? (tools.some(t => t.function.name === "manage_simulation_session") ? Math.max(8, maxToolLoops) : maxToolLoops)); loop += 1) {
    const stopAfterToolNameSet = new Set(args.stopAfterToolNames ?? stopAfterToolNames);
    refreshSystem();
    const capabilityStep = args.toolRuntime?.resolveStep();
    const stepTools = capabilityStep?.tools ?? tools;
    const offeredNames = new Set(stepTools.map(tool => tool.function.name));
    if (capabilityStep) {
      const content = capabilityStep.systemBlocks.map(b => b.text).join("\n\n");
      const systemIndex = workingMessages.findIndex(m => m.role === "system");
      if (systemIndex >= 0) workingMessages[systemIndex] = { role: "system", content };
    }
    const toolCostAttribution =
      pendingToolResultAttribution.length > 0
        ? {
            step: "tool_result_response",
            toolNames: pendingToolResultAttribution,
          }
        : undefined;
    pendingToolResultAttribution = [];
    args.abortSignal?.throwIfAborted();
    const complete = (abortSignal?: AbortSignal) => {
      // Read when sent: the runtime may append new user input before this call.
      const requestEnd = workingMessages.length - 1;
      const cacheReadEnd = previousRequestEnd;
      previousRequestEnd = requestEnd;
      return createTalentChatCompletion({
        abortSignal,
        anthropicOverloadFallbackModel:
          modelConfig?.anthropicOverloadFallbackModel,
        cacheReadEnd,
        chatCompletionReasoningEffort: modelConfig?.chatCompletionReasoningEffort,
        fallbackModel: modelConfig?.fallbackModel,
        messages: workingMessages,
        onTextDelta,
        openAIResponsesReasoningEffort,
        primaryModel: modelConfig?.primaryModel,
        ...(capabilityStep ? { promptLayout: { systemBlocks: capabilityStep.systemBlocks } } : {}),
        temperature,
        toolCostAttribution,
        tools: stepTools,
        usageLabel,
      });
    };
    const response = capabilityStep
      ? await args.toolRuntime!.runCompletion(capabilityStep, { transport: "chat", model: modelConfig?.primaryModel, messages: workingMessages }, complete)
      : await complete(args.abortSignal);

    const message = response.choices[0]?.message as any;
    const assistantContent = cleanModelText(getMessageContent(message));
    const toolCalls = Array.isArray(message?.tool_calls)
      ? message.tool_calls.map((call: any) => ({ ...call, id: String(call.id ?? crypto.randomUUID()) }))
      : [];

    if (toolCalls.length === 0) {
      return args.finalAnswerOnly ? replyText(message) : assistantContent;
    }

    // Text that comes with calls which only record it (publishing, file edits) is the reply once they all succeed.
    const closing = Boolean(assistantContent) && Boolean((args.closesReply ?? args.toolRuntime?.closesReply.bind(args.toolRuntime))?.(toolCalls.map((toolCall: any) => {
      let input: unknown = {};
      try { input = JSON.parse(String(toolCall.function?.arguments ?? "{}")); } catch { input = {}; }
      return { name: String(toolCall.function?.name ?? "").trim(), input: input && typeof input === "object" ? input as Record<string, unknown> : {} };
    })));
    // false: the words were not shown (an event that expects no reply shows only the final text).
    let progress: CareerProgressDelivery = Boolean(assistantContent) && !closing ? await deliverCareerProgress(args.onAssistantMessage, assistantContent) : undefined;
    // Reply calls whose text already reached the person as it streamed. Words committed above as progress took the
    // streamed text with them, so the call shows it again.
    const streamedReplies = new Set<string>(assistantContent && !closing ? [] : (message?._streamed_call_ids ?? []));

    workingMessages.push({
      ...(Array.isArray(message?._responses_output)
        ? { _responses_output: message._responses_output }
        : {}),
      ...(typeof message?.reasoning === "string"
        ? { reasoning: message.reasoning }
        : {}),
      ...(typeof message?.reasoning_content === "string"
        ? { reasoning_content: message.reasoning_content }
        : {}),
      ...(Array.isArray(message?.reasoning_details)
        ? { reasoning_details: message.reasoning_details }
        : {}),
      role: "assistant",
      content: assistantContent,
      tool_calls: toolCalls.map((toolCall: any) => ({
        id: String(toolCall.id ?? crypto.randomUUID()),
        type: "function",
        function: {
          name: String(toolCall.function?.name ?? ""),
          arguments: String(toolCall.function?.arguments ?? "{}"),
        },
      })),
    });

    const remainingToolCalls = (args.toolRuntime?.maxToolCalls ?? (tools.some(t => t.function.name === "manage_simulation_session") ? Math.max(8, maxTotalToolCalls) : maxTotalToolCalls)) - totalToolCalls;
    const executableToolCalls =
      remainingToolCalls > 0 ? toolCalls.slice(0, remainingToolCalls) : [];
    const skippedToolCalls = toolCalls.slice(executableToolCalls.length);
    const attemptedToolNames: string[] = [];

    for (const skippedToolCall of skippedToolCalls) {
      workingMessages.push({
        role: "tool",
        tool_call_id: String(skippedToolCall.id ?? crypto.randomUUID()),
        name: String(skippedToolCall.function?.name ?? "unknown_tool"),
        content: formatToolResultText({
          error: "Tool call limit reached. Continue without more tool usage.",
        }),
      });
    }

    type ToolMessage = (typeof workingMessages)[number];
    /** One call: its result messages, whether it ends the turn and whether it failed. Messages are added in call order after its group. */
    const runCall = async (toolCall: any): Promise<{ messages: ToolMessage[]; stop?: boolean; failed?: boolean }> => {
      const out: ToolMessage[] = [];
      totalToolCalls += 1;

      const toolName = String(toolCall.function?.name ?? "").trim();
      const toolCallId = String(toolCall.id ?? crypto.randomUUID());
      const rawArguments = String(toolCall.function?.arguments ?? "{}");

      let parsedArguments: Record<string, unknown> = {};
      try {
        const parsed = rawArguments ? JSON.parse(rawArguments) : {};
        parsedArguments =
          parsed && typeof parsed === "object" ? parsed : { value: parsed };
      } catch {
        parsedArguments = { _raw: rawArguments };
      }

      if (toolName === REPLY_TOOL_NAME && args.onReplyDelivered && offeredNames.has(toolName)) {
        const text = cleanModelText(typeof parsedArguments.text === "string" ? parsedArguments.text : "");
        if (replyShown || !text) return { messages: [{ role: "tool", tool_call_id: toolCallId, name: toolName,
          content: replyShown ? REPLY_ALREADY_SHOWN : REPLY_EMPTY }], failed: true };
        replyShown = true;
        if (!streamedReplies.has(toolCallId)) await onTextDelta?.(text);
        args.onReplyDelivered(text);
        args.onReplyShown?.(loop);
        return { messages: [{ role: "tool", tool_call_id: toolCallId, name: toolName, content: REPLY_SHOWN }] };
      }
      const callError = capabilityStep ? args.toolRuntime!.claimCall(toolName, capabilityStep)
        : !offeredNames.has(toolName) ? "tool_not_offered" : null;
      if (callError || args.toolRuntime?.isInternalTool(toolName)) {
        const loadCapture = await runToolCall(async () => callError ? { ok: false, error: callError } : args.toolRuntime!.load(parsedArguments, capabilityStep!, toolName), { callId: toolCallId, name: toolName, input: parsedArguments });
        if (!loadCapture.returned) throwIfToolControlError(loadCapture.error);
        out.push({ role: "tool", tool_call_id: toolCallId, name: toolName, content: prepareToolDelivery(loadCapture, formatToolResultText) });
        return { messages: out, failed: true };
      }
      attemptedToolNames.push(toolName);
      logTalentToolCall({
        callId: toolCallId,
        input: parsedArguments,
        loop,
        name: toolName,
        source: usageLabel ?? "talent-assistant-tool-loop",
      });
      const toolStartedAt = Date.now();
      let capturedDiagnostics: readonly unknown[] = [];
      try {
        await observeToolCall(() => onToolStart?.({
          id: toolCallId,
          name: toolName,
          input: parsedArguments,
        }));
        if (stopAfterToolNameSet.has(toolName)) {
          await observeToolCall(() => onStopToolStart?.({
            id: toolCallId,
            name: toolName,
            input: parsedArguments,
          }));
        }
        const toolCapture = await runToolCall(async () => {
            const result = await executeTool({
          callId: toolCallId,
          name: toolName,
          input: parsedArguments,
          loop,
        });
            if (capabilityStep) await observeToolCall(() => args.toolRuntime!.recordResult(toolName, result, capabilityStep, parsedArguments, toolCallId));
            return result;
          }, { callId: toolCallId, name: toolName, input: parsedArguments });
          capturedDiagnostics = toolCapture.diagnostics;
          const result = unwrapToolCall(toolCapture);

        logTalentToolResult({
          callId: toolCallId,
          durationMs: Date.now() - toolStartedAt,
          name: toolName,
          result,
          diagnostics: toolCapture.diagnostics,
          source: usageLabel ?? "talent-assistant-tool-loop",
        });

        out.push({
          role: "tool",
          tool_call_id: toolCallId,
          name: toolName,
          content: deliver(toolName, toolCallId, prepareToolDelivery(toolCapture, formatToolResultText)),
        });
        const failed = result !== null && typeof result === "object" && (result as { ok?: unknown }).ok === false;
        if (stopAfterToolNameSet.has(toolName) || args.toolRuntime?.shouldFinishAfterTool(toolName, parsedArguments, result) || (result !== null && typeof result === "object" && "awaitingUserInput" in result && result.awaitingUserInput === true)) {
          return { messages: out, stop: true, failed };
        }
        if (failed) return { messages: out, failed };
      } catch (error) {
        throwIfToolControlError(error);
        args.abortSignal?.throwIfAborted();
        logTalentToolError({
          callId: toolCallId,
          durationMs: Date.now() - toolStartedAt,
          error,
          name: toolName,
          source: usageLabel ?? "talent-assistant-tool-loop",
        });
        const failureOutput = args.formatToolFailure
          ? args.formatToolFailure({ name: toolName, callId: toolCallId, input: parsedArguments, error, diagnostics: capturedDiagnostics })
          : serializeToolResultForModel(toolErrorResult(error), formatToolResultText, capturedDiagnostics);
        if (capabilityStep) await observeToolCall(() => args.toolRuntime!.recordResult(
          toolName, { ok: false, status: "failed", modelOutput: failureOutput }, capabilityStep, parsedArguments, toolCallId
        ));
        out.push({
          role: "tool",
          tool_call_id: toolCallId,
          name: toolName,
          content: deliver(toolName, toolCallId, failureOutput),
        });
        return { messages: out, failed: true };
      }
      return { messages: out };
    };
    const parsedInput = (toolCall: any): unknown => {
      try { return JSON.parse(String(toolCall.function?.arguments ?? "{}")); } catch { return null; }
    };
    // A response's calls run at the same time; only calls that touch the same thing wait for each other
    // (careerToolCallGroups). Results return in call order.
    const groups = careerToolCallGroups(executableToolCalls.map((toolCall: any) => ({
      name: String(toolCall.function?.name ?? "").trim(), input: parsedInput(toolCall) })));
    // Whether every call of a closing step ran and succeeded.
    let recorded = closing && skippedToolCalls.length === 0;
    const outputs: ToolMessage[][] = executableToolCalls.map(() => []);
    const failedCall = new Set<number>();
    let stop = false;
    for (const group of groups) {
      const calls = group.map((index) => executableToolCalls[index]);
      if (stop) {
        group.forEach((index, at) => { outputs[index] = [{ role: "tool", tool_call_id: calls[at].id, name: calls[at].function?.name,
          content: formatToolResultText({ ok: false, error: "turn_ended_by_terminal_tool", executed: false }) }]; });
        continue;
      }
      if (await args.toolRuntime?.shouldDeferToolCall()) {
        recorded = false;
        for (const index of group) failedCall.add(index);
        group.forEach((index, at) => { outputs[index] = [{ role: "tool", tool_call_id: String(calls[at].id),
          name: String(calls[at].function?.name ?? "unknown_tool"), content: args.toolRuntime!.deferredToolMessage() }]; });
        continue;
      }
      // allSettled: a started call is never left unread because another call in its group threw.
      const settled = await Promise.allSettled(calls.map((toolCall: any) => runCall(toolCall)));
      const thrown = settled.find((outcome) => outcome.status === "rejected");
      if (thrown) throw (thrown as PromiseRejectedResult).reason;
      settled.forEach((outcome, at) => {
        const { messages, stop: ends, failed } = (outcome as PromiseFulfilledResult<{ messages: ToolMessage[]; stop?: boolean; failed?: boolean }>).value;
        outputs[group[at]] = messages;
        if (ends) stop = true;
        if (failed) { recorded = false; failedCall.add(group[at]); }
      });
    }
    workingMessages.push(...outputs.flat());
    // A reply call was shown (in this response or an earlier one) and this response's other calls only record what it
    // says, all of them done: the turn ends here, as a closing step's text does (harper/tools/reply.ts).
    const records: Array<{ index: number; call: { name: string; input: Record<string, unknown> } }> = executableToolCalls.flatMap((toolCall: any, index: number) =>
      String(toolCall.function?.name ?? "").trim() === REPLY_TOOL_NAME ? [] : [{ index, call: {
        name: String(toolCall.function?.name ?? "").trim(),
        input: (parsedInput(toolCall) ?? {}) as Record<string, unknown>,
      } }]);
    if (!stop && replyShown && skippedToolCalls.length === 0 && records.length > 0
      && records.every(record => !failedCall.has(record.index))
      && (args.recordsOnly ?? args.toolRuntime?.recordsOnly.bind(args.toolRuntime))?.(records.map(record => record.call))) return "";
    if (stop) {
      // Words held back as a possible reply stay visible as progress, as they would have before the calls ran.
      if (closing) await args.onAssistantMessage?.(assistantContent);
      return "";
    }
    if (closing) {
      if (recorded) return assistantContent;
      const lastResult = workingMessages.at(-1);
      if (args.onKeptReply && lastResult?.role === "tool"
        && (args.keepsReply ?? args.toolRuntime?.keepsReply.bind(args.toolRuntime))?.(toolCalls.map((toolCall: any) => toolCall.id))) {
        args.onKeptReply(assistantContent);
        lastResult.content = `${lastResult.content}\n\n${KEPT_REPLY_FACT}`;
      } else {
        // A call failed or waited, so the words were not the end: they stay as progress and the reply goes on.
        progress = await deliverCareerProgress(args.onAssistantMessage, assistantContent);
      }
    }
    // Words shown as progress: the next step reads that they reached the person, so it goes on from them. Words held
    // back (an email reply): the next step reads that only the text it ends with goes out.
    const lastToolResult = workingMessages.at(-1);
    const progressFact = careerProgressFact(progress);
    if (progressFact && lastToolResult?.role === "tool") lastToolResult.content = `${lastToolResult.content}\n\n${progressFact}`;
    pendingToolResultAttribution = attemptedToolNames;
  }

  refreshSystem();
  // This note applies only to the last completion, so it follows the conversation.
  const finalLayout: CareerPromptLayout | undefined = args.toolRuntime
    ? {
        systemBlocks: args.toolRuntime.resolveStep().systemBlocks,
        notes: ["Tool calls are exhausted for this turn. Answer using the completed results; do not claim unexecuted work is complete."],
      }
    : undefined;

  const fallback = await createTalentChatCompletion({
      abortSignal: args.abortSignal,
    anthropicOverloadFallbackModel: modelConfig?.anthropicOverloadFallbackModel,
    cacheReadEnd: previousRequestEnd,
    ...(finalLayout ? { promptLayout: finalLayout } : {}),
    chatCompletionReasoningEffort: modelConfig?.chatCompletionReasoningEffort,
    fallbackModel: modelConfig?.fallbackModel,
    messages: workingMessages,
    onTextDelta,
    openAIResponsesReasoningEffort,
    primaryModel: modelConfig?.primaryModel,
    temperature,
    toolCostAttribution:
      pendingToolResultAttribution.length > 0
        ? {
            step: "tool_result_response",
            toolNames: pendingToolResultAttribution,
          }
        : undefined,
    usageLabel,
  });

  return replyText(fallback.choices[0]?.message);
}
