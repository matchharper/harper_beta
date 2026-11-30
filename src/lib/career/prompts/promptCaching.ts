/**
 * Blocks whose text changes between completions of the same turn. Explicit
 * cache transports (the Responses API, Anthropic Messages) send them after the
 * conversation, behind the last cache breakpoint; other transports keep them at
 * the end of the system prompt.
 */
export const CAREER_AFTER_CONVERSATION = "after_conversation" as const;

/**
 * Blocks that differ from turn to turn but not within one (what woke this turn and the material it
 * starts from). Explicit cache transports send them once, right after the message that began the
 * turn, so the turn's later completions read them where the turn began rather than after their own
 * last tool result. At the end they read as a new wake-up: a periodic run that had already emailed
 * wrote that it had sent nothing (2026-11-27). Other transports keep them in the system prompt.
 */
export const CAREER_TURN_START = "turn_start" as const;

export type CareerBlockPlacement = typeof CAREER_AFTER_CONVERSATION | typeof CAREER_TURN_START;

type PromptCacheBlock = {
  key?: string;
  text: string;
  cacheable?: boolean;
  placement?: CareerBlockPlacement;
};

// These blocks depend on the currently offered capabilities or tool-loop step.
// Their cacheable metadata must not put them ahead of the saved user context.
const TOOL_DEPENDENT_BLOCK_KEYS = new Set([
  "default_conversation_guidance",
  "capability_catalog",
  "tool_policy",
  "handbook_catalog",
]);

// Fixed for one turn but different on every turn; nothing else should follow it.
const LAST_RUNTIME_BLOCK_KEYS = new Set(["current_time"]);

/** Reorder whole blocks only; preserve every instruction and data value. */
export function orderCareerPromptBlocksForCaching<T extends PromptCacheBlock>(
  blocks: readonly T[]
): T[] {
  if (!blocks.some((block) => block.key === "profile_context")) {
    return [...blocks];
  }

  const instructions: T[] = [];
  const profiles: T[] = [];
  const talentContexts: T[] = [];
  const runtime: T[] = [];
  const lastRuntime: T[] = [];
  for (const block of blocks) {
    if (block.key === "profile_context") profiles.push(block);
    else if (block.key === "future_matching_insights") {
      talentContexts.push(block);
    } else if (
      block.cacheable &&
      !TOOL_DEPENDENT_BLOCK_KEYS.has(block.key ?? "") &&
      !block.key?.startsWith("handbook:")
    ) {
      instructions.push(block);
    } else if (LAST_RUNTIME_BLOCK_KEYS.has(block.key ?? "")) {
      lastRuntime.push(block);
    } else runtime.push(block);
  }

  return [...instructions, ...profiles, ...talentContexts, ...runtime, ...lastRuntime];
}

// Harper input (docs/harper-redesign B5): harper, skills_index, event_channel ‖ workspace ‖ event, work_bundle.
// The first prefix is the same for everyone on a channel, the second for this person until a
// file changes. Event and work bundle change on every reply and follow the conversation (CAREER_TURN_START).
const HARPER_BREAKPOINT_KEYS = new Set(["event_channel", "workspace"]);

/** Indexes of system blocks that end a reusable prefix. */
export function careerSystemCacheBreakpoints(
  blocks: readonly PromptCacheBlock[]
): Set<number> {
  const indexes = new Set<number>();
  if (blocks.some((block) => block.key === "harper")) {
    for (const [index, block] of blocks.entries()) {
      if (block.cacheable && HARPER_BREAKPOINT_KEYS.has(block.key ?? "")) indexes.add(index);
    }
    return indexes;
  }
  if (blocks.some((block) => block.key === "profile_context")) {
    // Explicit data boundaries keep tool policies and per-turn state outside
    // both reusable prefixes, including when Brief/Memory is empty.
    for (const [index, block] of blocks.entries()) {
      if (
        block.cacheable &&
        (block.key === "profile_context" ||
          block.key === "future_matching_insights")
      ) {
        indexes.add(index);
      }
    }
    return indexes;
  }
  const lastCacheableIndex = blocks.reduce(
    (index, block, currentIndex) => (block.cacheable ? currentIndex : index),
    -1
  );
  if (lastCacheableIndex >= 0) indexes.add(lastCacheableIndex);
  return indexes;
}
