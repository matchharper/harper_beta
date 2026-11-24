/**
 * Events: what woke Harper, rendered as facts (docs/harper-redesign/implementation-plan-ko.md B4).
 * P0 stub. Package P3 implements it and may tighten the builder argument types.
 */
import type { CareerConversationVersion } from "@/lib/career/conversationVersion";
import type { CareerBackgroundRun } from "@/lib/career/background/types";
import type { HarperChannel, HarperEvent } from "@/lib/career/harper/types";

function notImplemented(name: string): never {
  throw new Error(`${name} is not implemented yet (events package P3).`);
}

/** Fixed per channel and cacheable: how replies appear in web chat, email or voice. */
export function renderChannelRules(
  _channel: HarperChannel,
  _options: {
    locale: string;
    version: CareerConversationVersion;
    onboardingActive?: boolean;
    emailMode?: "reply" | "outbound";
    voiceMode?: "default" | "focused" | "mock";
  },
): string {
  return notImplemented("renderChannelRules");
}

/** `What woke you:`, `Facts:`, `References:` and `Now:` as the last line. */
export function renderEvent(_event: HarperEvent, _now: Date, _timeZone: string): string {
  return notImplemented("renderEvent");
}

export function buildChatMessageEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildChatMessageEvent");
}
export function buildButtonEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildButtonEvent");
}
export function buildFormAnswerEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildFormAnswerEvent");
}
export function buildOpportunityFeedbackEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildOpportunityFeedbackEvent");
}
export function buildSessionReturnEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildSessionReturnEvent");
}
export function buildFirstContactEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildFirstContactEvent");
}
export function buildCallEndedEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildCallEndedEvent");
}
export function buildVoiceTurnEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildVoiceTurnEvent");
}
export function buildEmailReplyEvent(_args: Record<string, unknown>): HarperEvent {
  return notImplemented("buildEmailReplyEvent");
}
export function buildBackgroundRunEvent(_run: CareerBackgroundRun, _extra: Record<string, unknown>): HarperEvent {
  return notImplemented("buildBackgroundRunEvent");
}
export function buildDelegatedTaskEvent(_work: unknown): HarperEvent {
  return notImplemented("buildDelegatedTaskEvent");
}
