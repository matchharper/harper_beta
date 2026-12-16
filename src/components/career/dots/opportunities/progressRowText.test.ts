import assert from "node:assert/strict";
import test from "node:test";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import { OpportunityType } from "@/lib/opportunityType";
import type { CareerHistoryOpportunity } from "../../types";
import { describeProgressRow } from "./progressRowText";
import { getProgressRowStatus, type ProgressRow } from "./progressStatus";

const NOW = Date.parse("2026-12-13T03:00:00.000Z");
const DAY_MS = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY_MS).toISOString();
const t = (_key: string, source: string, options?: { values?: Record<string, string | number | null | undefined> }) =>
  source.replace(/\{(\w+)\}/g, (_match, name: string) => String(options?.values?.[name] ?? ""));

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

const row = (item: CareerHistoryOpportunity | null, application: CareerApplicationProgress | null = null): ProgressRow => {
  const state = getProgressRowStatus({ item, application, now: NOW });
  assert.ok(state);
  return { key: item?.id ?? "application", item, application, state };
};
const describe = (item: CareerHistoryOpportunity | null, application: CareerApplicationProgress | null = null) =>
  describeProgressRow(row(item, application), { t, locale: "ko", now: NOW });

test("a row is named by its company and role, and a stage has one word everywhere", () => {
  // How long ago it was saved is told against the clock, so the fixture is three days before the test runs.
  const savedThreeDaysAgo = new Date(Date.now() - 3 * DAY_MS - 60_000).toISOString();
  assert.deepEqual(describe(opportunity({ feedbackAt: savedThreeDaysAgo })), {
    name: "Example · Engineer",
    status: "저장함",
    fact: "3일 전",
    factTone: null,
    critical: false,
    live: false,
  });
  assert.equal(describe(opportunity({ savedStage: "connected" })).status, "진행 중");
  assert.equal(describe(opportunity({ savedStage: "offer" })).status, "완료");
  assert.equal(describe(opportunity({ savedStage: "closed" })).status, "종료");
  assert.equal(describe(opportunity({ savedStage: "hidden" })).status, "종료");
});

test("a saved posting leads with its deadline once it is close, and says when it has closed", () => {
  const closing = describe(opportunity({ expiresAt: at(3) }));
  assert.equal(closing.fact, "저장함");
  assert.match(closing.status, /마감/);

  const closed = describe(opportunity({ status: "ended" }));
  assert.equal(closed.status, "저장함");
  assert.equal(closed.fact, "마감됨");
  assert.equal(closed.factTone, "critical");
});

test("지원했어요 names who sent it and the day only from a record", () => {
  const submitted = describe(opportunity(), {
    id: "role-1",
    kind: "role",
    companyName: "Example",
    title: "Engineer",
    status: "submitted",
    steps: [
      { key: "fill", state: "done" },
      { key: "confirm", state: "done" },
      { key: "submit", state: "done" },
    ],
    updatedAt: at(0),
    submittedAt: "2026-12-10T03:00:00.000Z",
  });
  assert.equal(submitted.status, "Harper가 제출");
  // The day is the reader's own calendar day, so the expectation is formatted the same way.
  assert.equal(
    submitted.fact,
    new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric" }).format(
      Date.parse("2026-12-10T03:00:00.000Z")
    )
  );
  assert.match(submitted.fact ?? "", /^12월 \d+일$/);

  const applied = describe(opportunity({ savedStage: "applied" }));
  assert.equal(applied.status, "지원함");
  assert.equal(applied.fact, null);
});

test("an application Harper is working on shows the chat's own line, its step, and that it is live", () => {
  const running = describe(opportunity(), {
    id: "role-1",
    kind: "role",
    companyName: "Example",
    title: "Engineer",
    status: "running",
    steps: [
      { key: "fill", state: "current" },
      { key: "confirm", state: "todo" },
      { key: "submit", state: "todo" },
    ],
    updatedAt: at(0),
  });
  assert.ok(running.status.length > 0);
  assert.equal(running.fact, "3단계 중 1단계");
  assert.equal(running.live, true);
  assert.equal(running.critical, false);
});
