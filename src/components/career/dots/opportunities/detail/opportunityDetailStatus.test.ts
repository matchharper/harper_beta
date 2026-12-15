import assert from "node:assert/strict";
import test from "node:test";
import type {
  CareerApplicationProgress,
  CareerApplicationStepState,
} from "@/lib/career/applicationProgress/types";
import {
  getAppliedActor,
  getOpportunityDetailStatus,
  type OpportunityDetailStatusFacts,
} from "./opportunityDetailStatus";

const facts = (overrides: Partial<OpportunityDetailStatusFacts> = {}): OpportunityDetailStatusFacts => ({
  feedback: "positive",
  stage: "saved",
  internal: false,
  ...overrides,
});

const application = (
  overrides: Partial<CareerApplicationProgress> = {},
  steps: CareerApplicationStepState[] = ["current", "todo", "todo"]
): CareerApplicationProgress => ({
  id: "role-1",
  companyName: "Example",
  title: "Engineer",
  status: "running",
  steps: (["fill", "confirm", "submit"] as const).map((key, index) => ({ key, state: steps[index] })),
  updatedAt: "2026-12-13T03:00:00.000Z",
  ...overrides,
});

test("an opportunity the person has not answered is a recommendation, whatever stage its type starts at", () => {
  assert.deepEqual(getOpportunityDetailStatus(facts({ feedback: null })), { status: "recommended" });
  // A Harper connection starts at 진행중 by default; unanswered, nothing is in progress.
  assert.deepEqual(
    getOpportunityDetailStatus(facts({ feedback: null, stage: "connected", internal: true })),
    { status: "recommended" }
  );
});

test("the stage the person left it at names the state", () => {
  assert.deepEqual(getOpportunityDetailStatus(facts()), { status: "saved" });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied" })), { status: "applied" });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "connected" })), { status: "in_progress" });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "offer" })), { status: "offer" });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "closed" })), { status: "ended" });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "hidden" })), { status: "ended" });
  // 보관 without an answer (feedback null, stage hidden) sits with the ended ones, not with recommendations.
  assert.deepEqual(getOpportunityDetailStatus(facts({ feedback: null, stage: "hidden" })), { status: "ended" });
});

test("a passed recommendation stays passed, even with an application record beside it", () => {
  assert.deepEqual(
    getOpportunityDetailStatus(facts({ feedback: "negative", application: application() })),
    { status: "passed" }
  );
});

test("a Harper connection kept for later is saved; an accepted one is in progress", () => {
  assert.deepEqual(
    getOpportunityDetailStatus(facts({ feedback: "keep", stage: "connected", internal: true })),
    { status: "saved" }
  );
  assert.deepEqual(
    getOpportunityDetailStatus(facts({ feedback: "positive", stage: "connected", internal: true })),
    { status: "in_progress" }
  );
});

test("an application that is moving comes before the stage, with the step it is on", () => {
  assert.deepEqual(getOpportunityDetailStatus(facts({ application: application() })), {
    status: "preparing",
    step: 1,
  });
  assert.deepEqual(
    getOpportunityDetailStatus(
      facts({ stage: "applied", application: application({ status: "waiting" }, ["done", "skipped", "current"]) })
    ),
    { status: "preparing", step: 3 }
  );
});

test("an application waiting on the person says what they can do", () => {
  assert.deepEqual(
    getOpportunityDetailStatus(
      facts({
        application: application(
          { status: "needs_you", action: { kind: "answer_form", formId: 7 } },
          ["done", "current", "todo"]
        ),
      })
    ),
    { status: "needs_you", need: { kind: "answer_form", formId: 7 }, step: 2 }
  );
  assert.deepEqual(
    getOpportunityDetailStatus(
      facts({ application: application({ status: "needs_you", action: { kind: "open_browser", sessionId: "s1" } }) })
    ).need,
    { kind: "open_browser", sessionId: "s1" }
  );
  assert.deepEqual(
    getOpportunityDetailStatus(
      facts({ application: application({ status: "needs_you", action: { kind: "reply_in_chat" } }) })
    ).need,
    { kind: "reply_in_chat" }
  );
  // A closed login browser and a stopped run wait for the person to say "go on", which they do in the chat.
  for (const action of [{ kind: "reopen_browser", sessionId: "s1" }, { kind: "continue" }] as const) {
    assert.deepEqual(
      getOpportunityDetailStatus(facts({ application: application({ status: "needs_you", action }) })).need,
      { kind: "continue_in_chat" }
    );
  }
});

test("a submission Harper could not finish asks the person to look, unless they stopped it or moved on", () => {
  const failed = application({ status: "failed", failure: { reason: "error" } });
  assert.deepEqual(getOpportunityDetailStatus(facts({ application: failed })), {
    status: "needs_you",
    need: { kind: "see_chat" },
  });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied", application: failed })), {
    status: "applied",
  });
  assert.deepEqual(
    getOpportunityDetailStatus(
      facts({ application: application({ status: "failed", failure: { reason: "stopped" } }) })
    ),
    { status: "saved" }
  );
});

test("who applied is said only when a record says it", () => {
  const submitted = application({ status: "submitted" }, ["done", "done", "done"]);
  assert.deepEqual(getOpportunityDetailStatus(facts({ application: submitted })), {
    status: "applied",
    appliedBy: "harper",
  });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied", harperSubmitted: true })), {
    status: "applied",
    appliedBy: "harper",
  });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied", appliedActor: "harper_submission" })), {
    status: "applied",
    appliedBy: "harper",
  });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied", appliedActor: "user" })), {
    status: "applied",
    appliedBy: "self",
  });
  // Harper wrote down what the person said: neither Harper's submission nor the person's own mark.
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied", appliedActor: "harper" })), {
    status: "applied",
  });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "applied" })), { status: "applied" });
});

test("Harper's submission does not pull back an opportunity that has moved past it", () => {
  const submitted = application({ status: "submitted" }, ["done", "done", "done"]);
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "connected", application: submitted })), {
    status: "in_progress",
  });
  assert.deepEqual(getOpportunityDetailStatus(facts({ stage: "closed", harperSubmitted: true })), {
    status: "ended",
  });
});

test("the applied actor comes from the newest change to 지원함", () => {
  assert.equal(getAppliedActor(undefined), null);
  assert.equal(
    getAppliedActor([
      { kind: "saved_stage_changed", savedStage: "applied", createdAt: "2026-12-01T00:00:00Z", actor: "user" },
      { kind: "saved_stage_changed", savedStage: "applied", createdAt: "2026-12-05T00:00:00Z", actor: "harper_submission" },
      { kind: "saved_stage_changed", savedStage: "connected", createdAt: "2026-12-09T00:00:00Z", actor: "user" },
      { kind: "memo", savedStage: null, createdAt: "2026-12-10T00:00:00Z" },
    ]),
    "harper_submission"
  );
  // The payload does not carry the actor yet: the record alone names nobody.
  assert.equal(
    getAppliedActor([{ kind: "saved_stage_changed", savedStage: "applied", createdAt: "2026-12-05T00:00:00Z" }]),
    null
  );
});
