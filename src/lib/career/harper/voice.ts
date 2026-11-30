/**
 * Harper in a voice call (docs/harper-redesign/implementation-plan-ko.md C-1, B6).
 * The live voice model speaks; its backend is Harper with the voice channel rules and the
 * voice tool list, plus the two tools only a call has.
 */
import { getRealtimeTools, TALENT_TOOL_NAMES } from "@/lib/talentOnboarding/tools";
import { resolveHarperTools } from "./tools/registry";

/** Tools only a live call has: ending the call, and recording answers to a company's optional questions. */
export const HARPER_CALL_ONLY_TOOLS: readonly string[] = [TALENT_TOOL_NAMES.END_CALL, TALENT_TOOL_NAMES.RECORD_CALL_ANSWERS];

export type HarperRealtimeTool = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

/** Every tool a Harper call can offer, in the realtime format. */
export function harperRealtimeToolCandidates(locale?: string | null): HarperRealtimeTool[] {
  const harper = resolveHarperTools({ channel: "voice", delegated: false }).tools.map(tool => ({
    type: "function" as const,
    name: tool.function.name,
    description: tool.function.description,
    parameters: tool.function.parameters,
  }));
  const callOnly = getRealtimeTools("voice", { responseLocale: locale }).filter(tool => HARPER_CALL_ONLY_TOOLS.includes(tool.name));
  return [...harper, ...callOnly];
}

/**
 * The tools this call offers. A call for a company's optional questions records the answers and ends;
 * other calls have Harper's voice list and can end themselves.
 */
export function harperCallToolNames(candidates: readonly { name: string }[], options: { internalCall: boolean }): string[] {
  const names = candidates.map(tool => tool.name);
  if (options.internalCall) return names.filter(name => HARPER_CALL_ONLY_TOOLS.includes(name));
  return names.filter(name => name !== TALENT_TOOL_NAMES.RECORD_CALL_ANSWERS);
}
