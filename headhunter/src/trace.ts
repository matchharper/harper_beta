// What a Claude Code session did while it held a wake, beyond Harper's own tools: web searches,
// pages and papers it read, questions it put to the people data, and the researchers it sent
// out with what they did in turn. `hh do` records Harper's tools; everything else happens inside
// the session and would otherwise be lost when it ends. The session's own transcript has it, so
// `hh done` reads it back for the time the wake was open and keeps it with the wake's steps,
// where the team screen shows how people were found.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { WakeStep } from "./store.js";

type Line = { type?: string; timestamp?: string; message?: { content?: unknown } };
type Block = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean };

// Reading the desk's files and the session's own bookkeeping says nothing about the work.
const QUIET = new Set(["Read", "Glob", "Grep", "ToolSearch", "TodoWrite", "TaskOutput", "BashOutput"]);
const HARNESS = /\bhh\s+--\s+(next|do|done|tools)\b/;
const RESULT_CHARS = 400;
const INPUT_CHARS = 3000;

function transcript(sessionId: string) {
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
  if (!fs.existsSync(projects)) return null;
  for (const dir of fs.readdirSync(projects)) {
    const file = path.join(projects, dir, `${sessionId}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

const text = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((c) => (typeof c === "string" ? c : c?.type === "text" ? String(c.text ?? "") : "")).join("\n")
      : "";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function trimInput(name: string, input: Record<string, unknown> = {}) {
  // What a file said is kept with the file itself; here only where it went.
  if (name === "Write" || name === "Edit" || name === "MultiEdit") return { file_path: input.file_path };
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === "string" ? clip(v, INPUT_CHARS) : v]));
}

function readSteps(file: string, from: number, until: number, by?: string, reports?: Map<string, string>): WakeStep[] {
  const uses = new Map<string, { step: WakeStep; at: string }>();
  const steps: WakeStep[] = [];
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    if (!raw.trim()) continue;
    let line: Line;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    const at = line.timestamp ? Date.parse(line.timestamp) : NaN;
    if (!Number.isFinite(at) || at < from || at > until) continue;
    const blocks = Array.isArray(line.message?.content) ? (line.message!.content as Block[]) : [];
    for (const b of blocks) {
      if (line.type === "assistant" && b.type === "tool_use" && b.name && b.id) {
        if (QUIET.has(b.name)) continue;
        if (b.name === "Bash" && HARNESS.test(String(b.input?.command ?? ""))) continue;
        const step: WakeStep = { type: "tool", name: b.name, input: trimInput(b.name, b.input), at: line.timestamp, ...(by ? { by } : {}) };
        uses.set(b.id, { step, at: line.timestamp! });
        steps.push(step);
      } else if (line.type === "user" && b.type === "tool_result" && b.tool_use_id && uses.has(b.tool_use_id)) {
        const use = uses.get(b.tool_use_id)!;
        const isAgent = use.step.name === "Agent" || use.step.name === "Task";
        // A researcher sent to the background answers later; its own last words are the report.
        const said = text(b.content);
        const report = isAgent && /^Async agent launched/.test(said) ? reports?.get(String(use.step.input?.description ?? "")) : undefined;
        steps.push({ type: "result", name: use.step.name, text: clip(report ?? said, isAgent ? 6000 : RESULT_CHARS), at: line.timestamp, ...(b.is_error ? { error: true } : {}), ...(by ? { by } : {}) });
      }
    }
  }
  return steps;
}

function lastWords(file: string) {
  let last = "";
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    if (!raw.includes('"assistant"')) continue;
    try {
      const line: Line = JSON.parse(raw);
      const said = line.type === "assistant" ? text(line.message?.content).trim() : "";
      if (said) last = said;
    } catch {
      // A line cut short while the researcher was still writing.
    }
  }
  return last;
}

/** The session's work between `from` and now, its researchers' included. Empty outside a Claude Code session. */
export function sessionTrace(from: Date, sessionId = process.env.CLAUDE_CODE_SESSION_ID): WakeStep[] {
  if (!sessionId) return [];
  const file = transcript(sessionId);
  if (!file) return [];
  const start = from.getTime();
  const until = Date.now() + 60_000;
  const agents = path.join(file.replace(/\.jsonl$/, ""), "subagents");
  const reports = new Map<string, string>();
  const researched: WakeStep[] = [];
  if (fs.existsSync(agents)) {
    for (const f of fs.readdirSync(agents).filter((f) => f.endsWith(".jsonl"))) {
      const full = path.join(agents, f);
      if (fs.statSync(full).mtimeMs < start) continue;
      let by = f.replace(/\.jsonl$/, "");
      try {
        const meta = JSON.parse(fs.readFileSync(full.replace(/\.jsonl$/, ".meta.json"), "utf8"));
        if (meta.description) by = String(meta.description);
      } catch {
        // A researcher without a description is named by its file.
      }
      researched.push(...readSteps(full, start, until, by));
      const last = lastWords(full);
      if (last) reports.set(by, last);
    }
  }
  const steps = [...readSteps(file, start, until, undefined, reports), ...researched];
  return steps.sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
}
