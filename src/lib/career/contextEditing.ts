/**
 * Anthropic server-side tool-result clearing for Claude runs (README "읽기와 맥락 계약" 7;
 * docs/harper-redesign/implementation-plan-ko.md B9).
 *
 * The server clears old tool results before the model reads the request; the transcript
 * we keep and resend is never edited by the client, so continued thinking stays intact.
 * OpenAI models get no edits: their cached prefix stays as first sent.
 */
export const CAREER_CONTEXT_EDITING_BETA = "context-management-2025-06-27";

export type CareerContextManagement = {
  edits: Array<{
    type: "clear_tool_uses_20250919";
    trigger: { type: "input_tokens"; value: number };
    keep: { type: "tool_uses"; value: number };
    clear_at_least?: { type: "input_tokens"; value: number };
    exclude_tools?: string[];
  }>;
};

/** One edit the server applied to a request, as reported in its response. */
export type CareerAppliedContextEdit = {
  type: string;
  cleared_input_tokens?: number;
  cleared_tool_uses?: number;
};

/**
 * Clearing starts below Haiku's 100,000-token price step, keeps the three latest
 * results, and removes at least 20,000 tokens at a time so the cache is not
 * rebuilt for small gains. The reply checklist (`upsert_plan`) is never cleared.
 */
export function careerContextManagement(model: string): CareerContextManagement | undefined {
  if (!model.trim().toLowerCase().startsWith("claude-")) return undefined;
  return {
    edits: [
      {
        type: "clear_tool_uses_20250919",
        trigger: { type: "input_tokens", value: 80_000 },
        keep: { type: "tool_uses", value: 3 },
        clear_at_least: { type: "input_tokens", value: 20_000 },
        exclude_tools: ["upsert_plan"],
      },
    ],
  };
}

/** `context_management.applied_edits` of a Messages response or stream event, when any. */
export function readAppliedContextEdits(value: unknown): CareerAppliedContextEdit[] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const edits = (value as { applied_edits?: unknown }).applied_edits;
  if (!Array.isArray(edits)) return undefined;
  const applied = edits.flatMap((edit): CareerAppliedContextEdit[] => {
    if (!edit || typeof edit !== "object" || typeof (edit as { type?: unknown }).type !== "string") return [];
    const { type, cleared_input_tokens, cleared_tool_uses } = edit as Record<string, unknown>;
    return [{
      type: type as string,
      ...(typeof cleared_input_tokens === "number" ? { cleared_input_tokens } : {}),
      ...(typeof cleared_tool_uses === "number" ? { cleared_tool_uses } : {}),
    }];
  });
  return applied.length ? applied : undefined;
}
