/**
 * Tests: an Anthropic Messages answer as the SSE stream the SDK reads. Career's Anthropic calls stream even when
 * the caller wants the whole message (llm.ts collects it with finalMessage), so a fake API must answer with events.
 */
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };

export function anthropicMessageStream(message: {
  id: string;
  model?: string;
  content: Block[];
  stop_reason: string;
  usage?: { input_tokens: number; output_tokens: number };
}) {
  const usage = message.usage ?? { input_tokens: 1, output_tokens: 1 };
  const events: Array<Record<string, unknown>> = [
    { type: "message_start", message: { id: message.id, type: "message", role: "assistant", model: message.model ?? "claude-sonnet-4-6",
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.input_tokens, output_tokens: 0 } } },
    ...message.content.flatMap((block, index): Array<Record<string, unknown>> => block.type === "text"
      ? [{ type: "content_block_start", index, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } },
        { type: "content_block_stop", index }]
      : [{ type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } },
        { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) } },
        { type: "content_block_stop", index }]),
    { type: "message_delta", delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } },
    { type: "message_stop" },
  ];
  return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } });
}
