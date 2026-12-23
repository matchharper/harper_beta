import assert from "node:assert/strict";
import test from "node:test";
import { OpportunityType } from "@/lib/opportunityType";
import type { CareerHistoryOpportunity } from "../types";
import { getHistoryOpportunityActionRules } from "./HistoryOpportunityDetailActions";

const rules = (overrides: Partial<CareerHistoryOpportunity> = {}) =>
  getHistoryOpportunityActionRules({
    id: "fixture",
    sourceType: "external",
    isInternal: false,
    opportunityType: OpportunityType.ExternalJd,
    feedback: "positive",
    savedStage: "saved",
    status: "active",
    ...overrides,
  } as CareerHistoryOpportunity);

test("detail actions follow the saved stage", () => {
  const saved = rules();
  assert.deepEqual([saved.setAside, saved.canMarkApplied, saved.canApply], [false, true, true]);
  for (const savedStage of ["applied", "connected", "closed"] as const) {
    const later = rules({ savedStage });
    assert.deepEqual([later.setAside, later.canMarkApplied, later.canApply], [false, false, false], savedStage);
  }
  for (const overrides of [{ savedStage: "hidden" }, { feedback: "negative" }] as const) {
    const aside = rules(overrides);
    assert.deepEqual([aside.setAside, aside.canMarkApplied, aside.canApply], [true, true, true]);
  }
  const closed = rules({ isExpired: true });
  assert.deepEqual([closed.canMarkApplied, closed.canApply], [true, false], "a closed posting cannot be applied to");
});

test("a Harper connection keeps its own decision boundaries", () => {
  const internal = {
    sourceType: "internal",
    isInternal: true,
    opportunityType: OpportunityType.InternalRecommendation,
    savedStage: "connected",
  } as const;
  const kept = rules({ ...internal, feedback: "keep", status: "top_priority" });
  assert.deepEqual([kept.awaitsKeepDecision, kept.canAcceptKeep], [true, true]);
  const keptClosed = rules({ ...internal, feedback: "keep", isExpired: true });
  assert.deepEqual([keptClosed.awaitsKeepDecision, keptClosed.canAcceptKeep], [true, false]);
  const passed = rules({ ...internal, feedback: "negative" });
  assert.deepEqual([passed.canRevert, passed.canStopProcess], [true, false]);
  const justAccepted = rules({ ...internal, feedbackAt: new Date().toISOString() });
  assert.deepEqual([justAccepted.canRevert, justAccepted.canStopProcess], [true, true]);
  const acceptedLongAgo = rules({ ...internal, feedbackAt: "2020-01-01T00:00:00Z" });
  assert.deepEqual([acceptedLongAgo.canRevert, acceptedLongAgo.canStopProcess], [false, true]);
  const ended = rules({ ...internal, savedStage: "closed" });
  assert.deepEqual([ended.canRevert, ended.canStopProcess, ended.canApply], [false, false, false]);
});
