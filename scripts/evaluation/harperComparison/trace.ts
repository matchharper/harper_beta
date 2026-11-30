/** Reading one case record of the comparison: the model's tool calls, token use and tool errors. */
type Row = Record<string, any>;

/** Tool calls the model made, in order, from the provider responses (OpenAI Responses, Anthropic, chat completions). */
export function toolCalls(record: Row) {
  const calls: Array<{ name: string; args: string }> = [];
  for (const exchange of record.exchanges ?? []) {
    const response = exchange.response && "final" in exchange.response ? exchange.response.final : exchange.response;
    for (const item of response?.output ?? [])
      if (item?.type === "function_call") calls.push({ name: item.name, args: String(item.arguments ?? "") });
    for (const block of response?.content ?? [])
      if (block?.type === "tool_use") calls.push({ name: block.name, args: JSON.stringify(block.input ?? {}) });
    for (const choice of response?.choices ?? [])
      for (const call of choice?.message?.tool_calls ?? []) calls.push({ name: call.function?.name, args: String(call.function?.arguments ?? "") });
  }
  return calls;
}

/** Model calls and tokens, embeddings left out. Anthropic's cached and cache-written tokens count as input. */
export function usage(record: Row) {
  const sum = { calls: 0, input: 0, cached: 0, output: 0, reasoning: 0 };
  for (const exchange of record.exchanges ?? []) {
    if (/embedding/.test(String(exchange.model ?? exchange.path ?? ""))) continue;
    const u = exchange.usage ?? {};
    sum.calls++;
    sum.input += (u.input_tokens ?? u.prompt_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    sum.cached += (u["input_tokens_details.cached_tokens"] ?? u["prompt_tokens_details.cached_tokens"] ?? 0) + (u.cache_read_input_tokens ?? 0);
    sum.output += u.output_tokens ?? u.completion_tokens ?? 0;
    sum.reasoning += u["output_tokens_details.reasoning_tokens"] ?? 0;
  }
  return sum;
}

/** Tools whose call ended in an error the model saw. */
export function toolErrors(record: Row) {
  return (record.console ?? []).filter((line: Row) => String(line.text).includes("TALENT TOOL ERROR"))
    .map((line: Row) => /tool: (\S+)/.exec(line.text)?.[1] ?? "?");
}
