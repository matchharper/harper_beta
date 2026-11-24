/**
 * Input of Harper's default periodic run (docs/harper-redesign/implementation-plan-ko.md B7).
 * P0 stub. Package P6 implements it.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { CareerBackgroundRun } from "./types";

export type StalledStep = {
  kind: "interested_no_next_step" | "prepared_not_approved" | "applied_no_reply";
  target: string;
  lastChangeAt: string;
  /** kind:target:lastChangeAt — the same stall wakes Harper once. */
  key: string;
  facts: string[];
};

export type PeriodicRunFacts = {
  since: string | null;
  /** Top unrecommended candidates with their company cards; '채용 중' once at the top. */
  candidates: string;
  followChanges: string[];
  hiringSignals: string[];
  closedPostings: string[];
  stalled: StalledStep[];
  unchangedStalledCount: number;
  previousConclusion: string;
  settings: string[];
};

export async function buildPeriodicRunInput(_args: {
  admin: TalentAdminClient;
  userId: string;
  run: CareerBackgroundRun;
  scheduleId: string | null;
  now: Date;
}): Promise<PeriodicRunFacts> {
  throw new Error("buildPeriodicRunInput is not implemented yet (background package P6).");
}

export async function recordPeriodicCoverage(_admin: TalentAdminClient, _runId: string, _keys: string[]): Promise<void> {
  throw new Error("recordPeriodicCoverage is not implemented yet (background package P6).");
}
