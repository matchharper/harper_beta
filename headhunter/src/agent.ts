// One Claude Agent SDK session, locked down: only the listed built-in tools exist, only
// the given MCP servers are connected, no settings or CLAUDE.md are loaded from disk, and
// every tool call passes the guard before it runs.
import { type HookCallback, type McpServerConfig, query } from "@anthropic-ai/claude-agent-sdk";
import { agentEnv } from "./config.js";

export type Step =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; input: unknown }
  | { type: "result"; name?: string; text: string; error?: boolean };

export type AgentRun = { final: string; steps: Step[]; costUsd: number; turns: number; ended: string; usage?: unknown };

export async function runAgent(opts: {
  system: string;
  prompt: string;
  model: string;
  cwd: string;
  tools: string[];
  mcpServers?: Record<string, McpServerConfig>;
  guard?: HookCallback;
  maxTurns: number;
  maxBudgetUsd: number;
  maxMinutes: number;
}): Promise<AgentRun> {
  const run: AgentRun = { final: "", steps: [], costUsd: 0, turns: 0, ended: "unknown" };
  const names = new Map<string, string>();
  const mcp = Object.keys(opts.mcpServers ?? {}).map((name) => `mcp__${name}__*`);
  // A session that stops answering would otherwise hold its desk, and the runner, forever.
  const abort = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, opts.maxMinutes * 60_000);
  try {
    const stream = query({
      prompt: opts.prompt,
      options: {
        abortController: abort,
        cwd: opts.cwd,
        model: opts.model,
        systemPrompt: opts.system,
        settingSources: [],
        tools: opts.tools,
        mcpServers: opts.mcpServers ?? {},
        strictMcpConfig: true,
        allowedTools: [...opts.tools, ...mcp],
        permissionMode: "dontAsk",
        hooks: opts.guard ? { PreToolUse: [{ hooks: [opts.guard], onFailure: "block" }] } : undefined,
        maxTurns: opts.maxTurns,
        maxBudgetUsd: opts.maxBudgetUsd,
        persistSession: false,
        env: agentEnv(),
      },
    });
    for await (const msg of stream) {
      if (msg.type === "assistant") {
        for (const block of msg.message.content) {
          if (block.type === "text" && block.text.trim()) run.steps.push({ type: "text", text: block.text });
          if (block.type === "tool_use") {
            names.set(block.id, block.name);
            run.steps.push({ type: "tool", name: block.name, input: block.input });
          }
        }
      } else if (msg.type === "user" && Array.isArray(msg.message.content)) {
        for (const block of msg.message.content) {
          if (block.type !== "tool_result") continue;
          const body = Array.isArray(block.content)
            ? block.content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n")
            : String(block.content ?? "");
          run.steps.push({ type: "result", name: names.get(block.tool_use_id), text: body.slice(0, 4000), error: block.is_error || undefined });
        }
      } else if (msg.type === "result") {
        run.costUsd = msg.total_cost_usd ?? 0;
        run.turns = msg.num_turns ?? 0;
        run.ended = msg.subtype;
        run.usage = msg.usage;
        if (msg.subtype === "success") run.final = msg.result ?? "";
      }
    }
  } catch (error) {
    if (run.ended === "unknown" || run.ended === "success") run.ended = `error: ${(error as Error).message.slice(0, 300)}`;
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) run.ended = `stopped after ${opts.maxMinutes} minutes without finishing`;
  if (!run.final) run.final = run.steps.filter((s) => s.type === "text").at(-1)?.text ?? "";
  return run;
}
