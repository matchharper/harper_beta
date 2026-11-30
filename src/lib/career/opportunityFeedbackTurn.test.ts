import assert from "node:assert/strict";
import test from "node:test";
import { opportunityFeedbackTurnOptions, readOpportunityFeedbackInput } from "./opportunityFeedbackTurn";
import { CAREER_FEEDBACK_SILENT } from "./opportunityFeedbackEvent";

const opportunity: any = { id: "recommendation", roleId: "role", title: "Engineer", companyName: "Example", sourceType: "external", opportunityType: "external_jd", feedback: "negative", feedbackAt: "2026-10-30T03:00:00Z", feedbackReason: "여긴 안 갈래", isAccepted: false, savedStage: null, isExpired: false, recommendationSummary: "Public role", recommendationReasons: [] };
const note = (id: number, payload: Record<string, unknown>) => ({ id, role: "user", message_type: "opportunity_feedback_note", content: "피드백", payload } as any);
const button = (trigger = "delayed_external_feedback") => note(1, { opportunityFeedback: { recommendationId: opportunity.id, trigger }, careerDurable: true });
const deps = (record = opportunity) => ({
  pending: async () => [],
  setting: async () => ({ preferred_locale: "ko" }) as any,
  opportunities: async () => [record],
});
const scope: any = { admin: {}, userId: "owner", conversationId: "conversation" };

test("a turn started only by buttons answers the saved reactions and may stay silent", async () => {
  const options = await opportunityFeedbackTurnOptions({ ...scope, inputs: [button(), button()] }, deps());
  assert.ok(options);
  assert.equal(options.noMessageMarker, CAREER_FEEDBACK_SILENT);
  assert.equal(options.assistantModel, "claude-haiku-5-5");
  assert.equal(options.pendingOpportunityFeedbackContext, "");
  assert.equal(options.suppressOnboarding, true);
  // Facts come from the saved row, not from the request.
  assert.ok(options.proactiveContext?.includes("Saved decision: declined"));
  assert.ok(options.proactiveContext?.includes("여긴 안 갈래"));
  assert.equal(options.harper?.event?.kind, "opportunity_feedback");
});

test("an internal reaction keeps the conversation's own model", async () => {
  const options = await opportunityFeedbackTurnOptions({ ...scope, inputs: [button("immediate_internal_feedback")] },
    deps({ ...opportunity, sourceType: "internal", opportunityType: "internal" }));
  assert.equal(options?.assistantModel, undefined);
});

test("a chat message among the inputs makes it an ordinary chat turn", async () => {
  const chat = { id: 2, role: "user", message_type: "chat", content: "이 회사 어때요?", payload: { careerDurable: true } } as any;
  assert.equal(await opportunityFeedbackTurnOptions({ ...scope, inputs: [button(), chat] }, deps()), null);
  // An internal decline note is a request of its own, not a button follow-up.
  const decline = note(3, { opportunityDecision: { decision: "decline", recommendationId: opportunity.id }, careerDurable: true });
  assert.equal(await opportunityFeedbackTurnOptions({ ...scope, inputs: [decline] }, deps()), null);
  assert.equal(await opportunityFeedbackTurnOptions({ ...scope, inputs: [] }, deps()), null);
});

test("only a well-formed admitted payload is a button input", () => {
  assert.deepEqual(readOpportunityFeedbackInput(button()), { recommendationId: "recommendation", trigger: "delayed_external_feedback" });
  assert.equal(readOpportunityFeedbackInput(note(4, { opportunityFeedback: { recommendationId: "x", trigger: "other" } })), null);
  assert.equal(readOpportunityFeedbackInput(note(5, {})), null);
});
