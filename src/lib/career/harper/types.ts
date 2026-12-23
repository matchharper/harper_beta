/**
 * Shared contract of the one-Harper runtime (docs/harper-redesign/implementation-plan-ko.md B1).
 * Every Harper call, in every channel and run, is assembled from these blocks and events.
 */
import type { CareerBlockPlacement } from "@/lib/career/prompts/promptCaching";

export type HarperChannel = "web_chat" | "email" | "voice" | "background";

/** Decides the per-read cap: chat 25,000 tokens, background 10,000 (README "읽기와 맥락 계약"). */
export type HarperRunKind = "chat" | "background";

export type HarperEventKind =
  | "user_message"
  | "button"
  | "form_answer"
  | "opportunity_feedback"
  | "return"
  | "first_contact"
  | "company_message"
  | "daily_review"
  | "periodic_run"
  | "user_schedule"
  | "call_ended"
  | "voice_turn"
  | "gmail_connected"
  | "unseen_reply"
  | "unanswered_forms"
  | "delegated_task"
  | "delegated_result"
  | "application_event"
  | "onboarding_deferred"
  | "memory_review"
  /** Something crossed from another person on a request (src/lib/connections; harper/connectionWakes.ts). */
  | "connection";

export type HarperWorkTarget = {
  kind: "matching" | "role" | "company" | "recommendation" | "schedule" | "work";
  id: string;
};

/**
 * What woke Harper. An event is a fact, never the person's words or consent.
 * `scenario` is a key of `src/lib/ops/careerLlmMap/redesign.json` scenarios.
 */
export type HarperEvent = {
  kind: HarperEventKind;
  scenario: string;
  channel: HarperChannel;
  summary: string;
  facts: string[];
  refs?: string[];
  observedAt?: string;
  targets?: HarperWorkTarget[];
  /** False when the run may end without contacting anyone. */
  replyExpected: boolean;
  /**
   * A run outside the conversation that the person's own written words started. What they told Harper before can be
   * changed by it, as in a reply to them; any other run without them leaves it for their confirmation.
   */
  theirWord?: boolean;
};

export type HarperBlockKey =
  | "harper"
  | "skills_index"
  | "workspace"
  | "event_channel"
  | "event"
  | "work_bundle"
  | "resumed_work"
  | "reply_check";

export type HarperBlock = {
  key: HarperBlockKey;
  text: string;
  cacheable: boolean;
  placement?: CareerBlockPlacement;
};

/** A large non-read tool result saved for this run and readable with `read`. */
export type OffloadEntry = {
  path: string;
  tool: string;
  callId: string;
  createdAt: string;
  text: string;
};

/** Stored on the reply checkpoint so a resumed run keeps its reads and offloads. */
export type HarperCheckpointState = {
  contract: "harper_v1";
  /** path → revision the run read to the end (whole-file writes need it). */
  readLedger: Record<string, string>;
  offloads: OffloadEntry[];
  /** The workspace block this reply started with. A resumed attempt sends the same block, so the
   * conversation behind it stays a cached prefix instead of being written to the cache again. */
  workspace?: string;
};
