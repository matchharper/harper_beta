import assert from "node:assert/strict";
import test from "node:test";
import type {
  CareerApplicationProgress,
  CareerApplicationStepState,
} from "@/lib/career/applicationProgress/types";
import { OpportunityType } from "@/lib/opportunityType";
import type { CareerHistoryOpportunity } from "../../types";
import { buildProgressSections, getProgressRowStatus } from "./progressStatus";

const NOW = Date.parse("2026-12-13T03:00:00.000Z");
const DAY_MS = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY_MS).toISOString();

const opportunity = (overrides: Partial<CareerHistoryOpportunity> = {}): CareerHistoryOpportunity =>
  ({
    id: "opportunity-1",
    roleId: "role-1",
    companyName: "Example",
    title: "Engineer",
    isInternal: false,
    sourceType: "external",
    opportunityType: OpportunityType.ExternalJd,
    feedback: "positive",
    feedbackAt: at(-3),
    recommendedAt: at(-5),
    savedStage: "saved",
    status: "active",
    ...overrides,
  }) as CareerHistoryOpportunity;

const application = (
  overrides: Partial<CareerApplicationProgress> = {},
  steps: CareerApplicationStepState[] = ["current", "todo", "todo"]
): CareerApplicationProgress => ({
  id: "role-1",
  kind: "role",
  companyName: "Example",
  title: "Engineer",
  status: "running",
  steps: [
    { key: "fill", state: steps[0] },
    { key: "confirm", state: steps[1] },
    { key: "submit", state: steps[2] },
  ],
  updatedAt: at(0),
  ...overrides,
});

const status = (item: CareerHistoryOpportunity | null, app: CareerApplicationProgress | null = null) =>
  getProgressRowStatus({ item, application: app, now: NOW });

test("an application waiting on the person leads, with the action its record names", () => {
  const form = status(
    opportunity(),
    application({ status: "needs_you", action: { kind: "answer_form", formId: 7 } }, ["done", "current", "todo"])
  );
  assert.deepEqual(form, {
    section: "needs_you",
    status: "application",
    tone: "attention",
    next: { kind: "answer_form", formId: 7 },
    at: null,
    step: { key: "confirm", number: 2 },
  });

  assert.deepEqual(
    status(opportunity(), application({ status: "needs_you", action: { kind: "open_browser", sessionId: "s1" } }))?.next,
    { kind: "open_browser", sessionId: "s1" }
  );
  // A closed login browser, a stopped run and a turn on hold all continue in the chat.
  for (const action of [
    { kind: "reopen_browser", sessionId: "s1" },
    { kind: "continue" },
    { kind: "reply_in_chat" },
    undefined,
  ] as const) {
    assert.deepEqual(status(opportunity(), application({ status: "needs_you", action }))?.next, {
      kind: "reply_in_chat",
    });
  }
  // It shows even when the opportunity itself was archived meanwhile.
  assert.equal(
    status(opportunity({ savedStage: "hidden" }), application({ status: "needs_you" }))?.section,
    "needs_you"
  );
});

test("an application Harper is working on is in preparation, at its step out of three", () => {
  assert.deepEqual(status(opportunity(), application()), {
    section: "preparing",
    status: "application",
    tone: "working",
    next: null,
    at: null,
    step: { key: "fill", number: 1 },
  });
  assert.deepEqual(
    status(opportunity(), application({ status: "waiting" }, ["done", "skipped", "current"]))?.step,
    { key: "submit", number: 3 }
  );
  // No opportunity loaded beside it: the application still has its row.
  assert.equal(status(null, application())?.section, "preparing");
});

test("a submission Harper could not make asks for a look; a stop the person asked for does not", () => {
  const failed = application({ status: "failed", failure: { reason: "error" } });
  assert.deepEqual(status(opportunity(), failed), {
    section: "needs_you",
    status: "application",
    tone: "attention",
    next: { kind: "see_chat" },
    at: null,
    step: null,
  });
  // The person applied since: the stage they set is what the row says.
  assert.equal(status(opportunity({ savedStage: "applied" }), failed)?.status, "applied");

  for (const reason of ["stopped", "closed"] as const) {
    const stopped = application({ status: "failed", failure: { reason } });
    assert.equal(status(opportunity(), stopped)?.section, "saved");
    assert.equal(status(null, stopped), null);
  }
});

test("지원했어요 says who sent it only when a record does", () => {
  // Harper's own submission record, while the work poll still has it.
  assert.deepEqual(
    status(
      opportunity({ savedStage: "applied" }),
      application({ status: "submitted", submittedAt: at(-1) }, ["done", "done", "done"])
    ),
    { section: "applied", status: "harper_submitted", tone: "positive", next: null, at: at(-1), step: null }
  );
  // The stage write has not reached the list yet: the submission record already says it.
  assert.equal(
    status(opportunity(), application({ status: "submitted", submittedAt: at(0) }))?.status,
    "harper_submitted"
  );

  const moved = (actor?: string) => ({
    id: "activity-1",
    kind: "saved_stage_changed",
    content: null,
    createdAt: at(-2),
    previousStage: "saved" as const,
    savedStage: "applied" as const,
    ...(actor ? { actor } : {}),
  });
  // The stage record names its actor once the server sends it.
  assert.deepEqual(status(opportunity({ savedStage: "applied", talentRoleActivities: [moved("harper_submission")] })), {
    section: "applied",
    status: "harper_submitted",
    tone: "positive",
    next: null,
    at: at(-2),
    step: null,
  });
  assert.equal(
    status(opportunity({ savedStage: "applied", talentRoleActivities: [moved("user")] }))?.status,
    "marked_applied"
  );
  // Harper recording what the person said is neither Harper's submission nor the person's own mark.
  assert.equal(
    status(opportunity({ savedStage: "applied", talentRoleActivities: [moved("harper")] }))?.status,
    "applied"
  );
  // Without the actor the row gives the date and no more; without any record, only the stage.
  assert.deepEqual(status(opportunity({ savedStage: "applied", talentRoleActivities: [moved()] })), {
    section: "applied",
    status: "applied",
    tone: "positive",
    next: null,
    at: at(-2),
    step: null,
  });
  assert.equal(status(opportunity({ savedStage: "applied" }))?.at, null);

  assert.equal(status(opportunity({ savedStage: "connected" }))?.status, "in_progress");
  assert.equal(status(opportunity({ savedStage: "offer" }))?.status, "offer");
  // An older submission record does not override a stage that moved on.
  assert.equal(
    status(opportunity({ savedStage: "connected" }), application({ status: "submitted", submittedAt: at(-1) }))?.status,
    "in_progress"
  );
});

test("a meeting ahead and a saved posting about to close wait on the person", () => {
  assert.deepEqual(
    status(
      opportunity({
        savedStage: "connected",
        upcomingMeeting: { startAt: at(2), endAt: null, title: "1차 인터뷰" },
      })
    ),
    { section: "needs_you", status: "meeting", tone: "attention", next: null, at: at(2), step: null }
  );
  // A meeting that is over leaves the row where its stage puts it.
  assert.equal(
    status(
      opportunity({ savedStage: "connected", upcomingMeeting: { startAt: at(-1), endAt: at(-0.9), title: null } })
    )?.status,
    "in_progress"
  );
  // A meeting set for a day, with no time, counts through that day.
  assert.equal(
    status(
      opportunity({
        savedStage: "connected",
        upcomingMeeting: { startAt: at(-0.5), endAt: null, calendarDate: "2026-12-12", title: null },
      })
    )?.status,
    "meeting"
  );

  assert.deepEqual(status(opportunity({ expiresAt: at(3) })), {
    section: "needs_you",
    status: "closing",
    tone: "attention",
    next: { kind: "apply" },
    at: at(3),
    step: null,
  });
  assert.deepEqual(status(opportunity({ expiresAt: at(20) })), {
    section: "saved",
    status: "saved",
    tone: "idle",
    next: { kind: "apply" },
    at: null,
    step: null,
  });
  // A closed posting stays saved, with nothing left to press.
  assert.equal(status(opportunity({ expiresAt: at(-1) }))?.next, null);
  assert.equal(status(opportunity({ status: "closed" }))?.section, "saved");
});

test("ended opportunities say they ended and nothing about why", () => {
  assert.deepEqual(status(opportunity({ savedStage: "closed" })), {
    section: "ended",
    status: "closed",
    tone: "ended",
    next: null,
    at: null,
    step: null,
  });
  assert.equal(status(opportunity({ savedStage: "hidden", feedback: null }))?.status, "kept");
});

test("an internal opportunity kept for later is saved; an accepted one is in progress", () => {
  const internal = {
    isInternal: true,
    sourceType: "internal" as const,
    opportunityType: OpportunityType.InternalRecommendation,
  };
  assert.deepEqual(status(opportunity({ ...internal, feedback: "keep", savedStage: "saved" }))?.next, {
    kind: "apply",
  });
  assert.equal(status(opportunity({ ...internal, savedStage: null }))?.status, "in_progress");
});

test("sections hold each opportunity once, in the order that needs the person first", () => {
  const sections = buildProgressSections({
    now: NOW,
    items: [
      opportunity({ id: "closing-late", roleId: "r-late", expiresAt: at(6) }),
      opportunity({ id: "saved", roleId: "r-saved" }),
      opportunity({ id: "closing-soon", roleId: "r-soon", expiresAt: at(1) }),
      opportunity({ id: "asked", roleId: "r-asked" }),
      opportunity({
        id: "meeting",
        roleId: "r-meeting",
        savedStage: "connected",
        upcomingMeeting: { startAt: at(1), endAt: null, title: null },
      }),
      opportunity({ id: "working", roleId: "r-working" }),
      opportunity({ id: "applied", roleId: "r-applied", savedStage: "applied" }),
      opportunity({ id: "interviewing", roleId: "r-interviewing", savedStage: "connected" }),
      opportunity({ id: "applied-earlier", roleId: "r-applied-earlier", savedStage: "applied" }),
      opportunity({ id: "offer", roleId: "r-offer", savedStage: "offer" }),
      // The same opportunity from another list page.
      opportunity({ id: "saved", roleId: "r-saved" }),
      opportunity({ id: "ended", roleId: "r-ended", savedStage: "closed" }),
    ],
    applications: [
      application({ id: "r-working", updatedAt: at(-1) }),
      application({ id: "r-asked", status: "needs_you", action: { kind: "reply_in_chat" } }),
      // Its opportunity is on a page not loaded yet.
      application({ id: "r-elsewhere", companyName: "Elsewhere", updatedAt: at(0) }),
      application({ id: "r-gone", status: "closed" }),
    ],
  });
  assert.deepEqual(
    Object.fromEntries(Object.entries(sections).map(([section, rows]) => [section, rows.map((row) => row.key)])),
    {
      needs_you: ["asked", "meeting", "closing-soon", "closing-late"],
      preparing: ["application:r-elsewhere", "working"],
      saved: ["saved"],
      // What has gone furthest leads; the rest keep the order their list gave.
      applied: ["offer", "interviewing", "applied", "applied-earlier"],
    }
  );
  assert.equal(sections.preparing[0].item, null);
  assert.equal(sections.preparing[1].application?.id, "r-working");
});
