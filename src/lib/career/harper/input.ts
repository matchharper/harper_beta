/**
 * Assembles one Harper call (docs/harper-redesign/implementation-plan-ko.md B5).
 * P0 stub. The integration package (I) implements it.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import type { CareerConversationVersion } from "@/lib/career/conversationVersion";
import type { HarperBlock, HarperChannel, HarperEvent, HarperRunKind, HarperWorkTarget } from "./types";
import type { OffloadStore, WorkspaceScope, WorkspaceSession } from "@/lib/career/workspace";
import type { SkillName } from "@/lib/career/skills";

export type PrepareHarperInputArgs = {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  channel: HarperChannel;
  runKind: HarperRunKind;
  event: HarperEvent;
  locale: string | null;
  timeZone: string;
  requestTime: Date;
  version?: CareerConversationVersion;
  onboardingActive: boolean;
  userChatTurnCount: number;
  delegated?: boolean;
};

export type HarperInput = {
  blocks: HarperBlock[];
  tools: TalentChatTool[];
  toolNames: string[];
  workspace: WorkspaceSession;
  offloads: OffloadStore;
  skills: SkillName[];
  metrics: { systemChars: number; toolChars: number; coreTokens: number };
};

const ORDER: HarperBlock["key"][] = ["harper", "skills_index", "workspace", "event_channel", "event", "work_bundle", "resumed_work"];

/** harper, skills_index ‖ workspace ‖ event_channel ‖ event, work_bundle (‖ = cache breakpoint). */
export function orderHarperBlocks(blocks: HarperBlock[]): HarperBlock[] {
  return [...blocks].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
}

export async function prepareHarperInput(_args: PrepareHarperInputArgs): Promise<HarperInput> {
  throw new Error("prepareHarperInput is not implemented yet (integration package).");
}

export async function buildWorkBundle(_args: { scope: WorkspaceScope; targets: HarperWorkTarget[]; skills: SkillName[] }): Promise<string> {
  throw new Error("buildWorkBundle is not implemented yet (integration package).");
}
