import { getLlmUsageContext } from "@/lib/llm/usageContext";
import {
  formatToolError,
  serializeToolResultForModel,
} from "@/lib/llm/toolError";
function safeSerialize(value: unknown, maxLength = 3000) {
  let serialized: string;
  try {
    serialized = JSON.stringify(value, null, 2);
  } catch {
    serialized = String(value);
  }

  return serialized.length > maxLength
    ? `${serialized.slice(0, maxLength)}\n...<truncated>`
    : serialized;
}

// update_profile is update_talent_profile's Harper name (src/lib/career/harper/tools).
const REDACTED_INPUT_TOOLS = ["generate_resume", "upsert_document", "update_talent_profile", "update_profile", "ready_for_role"];

/** Harper's read and search show documents and mail through paths, which stay out of logs as read_document and Gmail did. */
function privateWorkspacePath(name: string, input: unknown) {
  const path = input && typeof input === "object" ? (input as Record<string, unknown>).path : undefined;
  return (name === "read" || name === "search") && typeof path === "string" && /^\/?(documents|mail)(\/|$)/.test(path);
}

function sanitizeTalentToolResultForLog(name: string, result: unknown, input?: unknown) {
  if (
    [...REDACTED_INPUT_TOOLS, "read_document"].includes(name) ||
    privateWorkspacePath(name, input)
  )
    return { redacted: true };
  if (name !== "search_connected_gmail") return result;

  const record =
    result && typeof result === "object" && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : null;
  const emails = Array.isArray(record?.emails) ? record.emails : [];

  return {
    emailCount: emails.length,
    status: typeof record?.status === "string" ? record.status : "unknown",
    truncated: record?.truncated === true,
  };
}

export function logTalentToolCall(args: {
  callId?: string | null;
  input?: unknown;
  loop?: number;
  name: string;
  source: string;
}) {
  if (getLlmUsageContext()?.previewUsage) return;
  console.warn(
    [
      "",
      "",
      "============================================================",
      "!!! TALENT TOOL CALL !!!",
      `source: ${args.source}`,
      `tool: ${args.name}`,
      args.callId ? `callId: ${args.callId}` : null,
      typeof args.loop === "number" ? `loop: ${args.loop}` : null,
      "input:",
      safeSerialize(
        REDACTED_INPUT_TOOLS.includes(args.name)
          ? { redacted: true }
          : args.input ?? {}
      ),
      "============================================================",
      "",
    ]
      .filter(Boolean)
      .join("\n")
  );
}

export function logTalentToolResult(args: {
  callId?: string | null;
  durationMs: number;
  name: string;
  result?: unknown;
  /** The call's input, when the result's privacy depends on what was read. */
  input?: unknown;
  diagnostics?: readonly unknown[];
  source: string;
}) {
  if (getLlmUsageContext()?.previewUsage) return;
  console.warn(
    [
      "",
      "============================================================",
      "TALENT TOOL RESULT",
      `source: ${args.source}`,
      `tool: ${args.name}`,
      args.callId ? `callId: ${args.callId}` : null,
      `durationMs: ${Math.round(args.durationMs)}`,
      ...(args.diagnostics ?? []).map(
        (value) => `diagnostic: ${formatToolError(value)}`
      ),
      "result:",
      serializeToolResultForModel(
        sanitizeTalentToolResultForLog(args.name, args.result ?? {}, args.input),
        (value) => safeSerialize(value, 1500)
      ),
      "============================================================",
      "",
    ]
      .filter(Boolean)
      .join("\n")
  );
}

export function logTalentToolError(args: {
  callId?: string | null;
  durationMs: number;
  error: unknown;
  name: string;
  source: string;
}) {
  if (getLlmUsageContext()?.previewUsage) return;
  console.error(
    [
      "",
      "============================================================",
      "!!! TALENT TOOL ERROR !!!",
      `source: ${args.source}`,
      `tool: ${args.name}`,
      args.callId ? `callId: ${args.callId}` : null,
      `durationMs: ${Math.round(args.durationMs)}`,
      "error:",
      formatToolError(args.error),
      "============================================================",
      "",
    ]
      .filter(Boolean)
      .join("\n")
  );
}
