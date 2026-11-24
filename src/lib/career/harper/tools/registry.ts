/**
 * The fixed Harper tool list (docs/harper-redesign/implementation-plan-ko.md B6).
 * P0 stub. Package P4 implements it by wrapping the existing executors with new model-facing schemas.
 */
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import type { TalentToolExecutionContext } from "@/lib/talentOnboarding/tools";
import type { HarperChannel } from "@/lib/career/harper/types";
import type { OffloadStore, WorkspaceSession } from "@/lib/career/workspace";

export type HarperToolContext = TalentToolExecutionContext & {
  workspace: WorkspaceSession;
  offloads: OffloadStore;
  harperChannel: HarperChannel;
  delegated: boolean;
};

export type HarperToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  channels: HarperChannel[];
  /** Existing tool names this tool replaces; analytics and old transcripts map through them. */
  legacy: string[];
  execute(input: Record<string, unknown>, context: HarperToolContext): Promise<unknown>;
};

/** Old tool name → new tool name, for logs, cost attribution and old transcripts. */
export const TOOL_NAME_ALIASES: Record<string, string> = {};

function notImplemented(name: string): never {
  throw new Error(`${name} is not implemented yet (tools package P4).`);
}

export function resolveHarperTools(_args: { channel: HarperChannel; delegated: boolean }): { tools: TalentChatTool[]; names: string[] } {
  return notImplemented("resolveHarperTools");
}

export async function executeHarperTool(_name: string, _input: Record<string, unknown>, _context: HarperToolContext): Promise<unknown> {
  return notImplemented("executeHarperTool");
}
