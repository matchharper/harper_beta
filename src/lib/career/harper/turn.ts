/**
 * Runs Harper for one event outside a user message: first contact, onboarding deferred,
 * a meeting invitation, an application draft and the other separate calls that fold into Harper
 * (src/lib/ops/careerLlmMap/redesign.json `aux` with fate "folded").
 * P0 stub. The integration package implements it on top of runCareerChatTurn.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { HarperEvent } from "./types";

export type HarperEventTurnArgs = {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  event: HarperEvent;
  /** A stable key so the same event never produces two turns. */
  idempotencyKey: string;
  /** Wait for the reply (chat/email first contact) or only enqueue it (background). */
  mode: "await" | "enqueue";
};

export type HarperEventTurnResult = {
  status: "completed" | "queued" | "skipped" | "failed";
  replyMessageId?: number | null;
  replyText?: string | null;
  error?: string;
};

export async function runHarperEventTurn(_args: HarperEventTurnArgs): Promise<HarperEventTurnResult> {
  throw new Error("runHarperEventTurn is not implemented yet (integration package).");
}
