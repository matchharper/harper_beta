/**
 * Anthropic server-side tool-result clearing for Claude runs (README "읽기와 맥락 계약" 7;
 * docs/harper-redesign/implementation-plan-ko.md B9). P0 stub; package P7 implements and wires it.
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

/** Undefined for models that do not take server-side context editing (OpenAI keeps its prefix). */
export function careerContextManagement(_model: string): CareerContextManagement | undefined {
  return undefined;
}
