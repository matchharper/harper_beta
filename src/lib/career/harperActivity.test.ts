import test from "node:test";
import assert from "node:assert/strict";
import {
  buildHarperActivity,
  groupHarperActivityByDay,
  harperActivityDay,
  type HarperActivityApplication,
  type HarperActivityOpportunity,
  type HarperActivitySources,
} from "./harperActivity";

const SEOUL = { timeZone: "Asia/Seoul" };

const opportunity = (
  id: string,
  recommendedAt: string,
  extra: Partial<HarperActivityOpportunity> = {}
): HarperActivityOpportunity => ({
  id,
  roleId: `role-${id}`,
  companyName: `회사 ${id}`,
  title: `역할 ${id}`,
  recommendedAt,
  ...extra,
});

const application = (
  id: string,
  extra: Partial<HarperActivityApplication> = {}
): HarperActivityApplication => ({
  id,
  kind: "role",
  companyName: "토스",
  title: "백엔드 엔지니어",
  status: "running",
  steps: [
    { key: "fill", state: "current" },
    { key: "confirm", state: "todo" },
    { key: "submit", state: "todo" },
  ],
  ...extra,
});

test("a day's recommendations become one entry that names the companies, newest first", () => {
  const items = buildHarperActivity(
    {
      opportunities: [
        opportunity("a", "2026-12-13T01:00:00.000Z"),
        opportunity("b", "2026-12-13T03:00:00.000Z", { companyName: "당근" }),
        opportunity("c", "2026-12-13T02:00:00.000Z", { companyName: " 당근 " }),
        opportunity("d", "2026-12-12T03:00:00.000Z"),
      ],
    },
    SEOUL
  );
  assert.deepEqual(
    items.map((item) => item.id),
    ["recommended:2026-12-13", "recommended:2026-12-12"]
  );
  const [today, yesterday] = items;
  assert.equal(today.kind, "recommended");
  if (today.kind !== "recommended" || yesterday.kind !== "recommended") return;
  assert.equal(today.count, 3);
  assert.equal(today.at, "2026-12-13T03:00:00.000Z");
  assert.deepEqual(today.companies, ["당근", "회사 a"]);
  assert.equal(today.opportunity, null);
  // A day with one opportunity names it, so the row can open it.
  assert.equal(yesterday.count, 1);
  assert.deepEqual(yesterday.opportunity, {
    opportunityId: "d",
    roleId: "role-d",
    companyName: "회사 d",
    title: "역할 d",
  });
});

test("the day of a recommendation follows the time zone, and the person's own additions are not recommendations", () => {
  const sources: HarperActivitySources = {
    opportunities: [
      // 23:30 on the 12th in Seoul, 00:30 on the 13th in Seoul.
      opportunity("late", "2026-12-12T14:30:00.000Z"),
      opportunity("early", "2026-12-12T15:30:00.000Z"),
      opportunity("mine", "2026-12-12T15:40:00.000Z", { isUserAdded: true }),
    ],
  };
  assert.deepEqual(
    buildHarperActivity(sources, SEOUL).map((item) => item.id),
    ["recommended:2026-12-13", "recommended:2026-12-12"]
  );
  assert.deepEqual(
    buildHarperActivity(sources, { timeZone: "UTC" }).map((item) => [
      item.id,
      item.kind === "recommended" ? item.count : null,
    ]),
    [["recommended:2026-12-12", 2]]
  );
});

test("every kind is listed newest first, with ties in a fixed order", () => {
  const items = buildHarperActivity(
    {
      opportunities: [
        opportunity("o1", "2026-12-10T00:00:00.000Z", {
          internalProgress: {
            acceptedAt: "2026-12-11T05:00:00.000Z",
            code: "awaiting_company_response",
            daysSinceAccepted: 2,
            daysSinceStageChanged: 1,
            message: "",
            stage: "connected",
            stageChangedAt: "2026-12-12T05:00:00.000Z",
            stageTag: null,
          },
        }),
        opportunity("o2", "2026-12-09T00:00:00.000Z", {
          companyRequestIntroProgress: {
            canRelayToCompany: true,
            connectedAt: "2026-12-12T06:00:00.000Z",
            connectionId: "recommendation:o2",
            latestCandidateRelayAt: "2026-12-12T07:00:00.000Z",
            latestCandidateRelayStatus: "sent",
            latestCompanyContactAt: null,
            origin: "company_request_intro",
            requestedAt: "2026-12-09T00:00:00.000Z",
            status: "connected",
            talentAcceptedAt: "2026-12-10T00:00:00.000Z",
          },
        }),
      ],
      applications: [
        application("app", {
          status: "submitted",
          submittedAt: "2026-12-13T02:00:00.000Z",
          steps: [
            { key: "fill", state: "done", at: "2026-12-13T01:00:00.000Z" },
            { key: "confirm", state: "done", at: "2026-12-13T01:30:00.000Z" },
            { key: "submit", state: "done", at: "2026-12-13T02:00:00.000Z" },
          ],
        }),
      ],
      backgroundWorks: [
        { id: "bg", title: " 지원 3곳 ", status: "done", finishedAt: "2026-12-13T02:00:00.000Z" },
        { id: "bg-stopped", title: "", status: "stopped", finishedAt: "2026-12-13T02:10:00.000Z" },
        { id: "bg-running", title: "", status: "running" },
      ],
      actionItems: [{ id: "todo", title: "이력서 확인", createdAt: "2026-12-12T08:00:00.000Z" }],
      contentSuggestions: [
        {
          id: "read",
          kind: "article",
          title: "글",
          url: "https://example.com/a",
          createdAt: "2026-12-12T09:00:00.000Z",
        },
      ],
      documents: [
        {
          id: "doc",
          kind: "resume",
          fileName: "이력서.pdf",
          originType: "harper_generated_resume",
          createdAt: "2026-12-12T10:00:00.000Z",
        },
        {
          id: "uploaded",
          kind: "resume",
          fileName: "내 이력서.pdf",
          originType: null,
          createdAt: "2026-12-12T11:00:00.000Z",
        },
      ],
    },
    SEOUL
  );
  assert.deepEqual(
    items.map((item) => item.id),
    [
      // Same time: the id decides, so the order never flips between renders.
      "application_submitted:app",
      "background_finished:bg",
      "application_prepared:app",
      "document_written:doc",
      "content_suggested:read",
      "todo_suggested:todo",
      "message_relayed:o2",
      "connected:o2",
      "connected:o1",
      "connection_requested:o1",
      "recommended:2026-12-10",
      "recommended:2026-12-09",
    ]
  );
  const finished = items.find((item) => item.kind === "background_finished");
  assert.equal(finished?.kind === "background_finished" ? finished.title : null, "지원 3곳");
});

test("a record without a usable time is left out", () => {
  const items = buildHarperActivity(
    {
      opportunities: [
        opportunity("no-time", ""),
        opportunity("bad-time", "not a date"),
        // Accepted, but the introduction never went out: nothing was asked of the company.
        opportunity("not-shared", "2026-12-10T00:00:00.000Z", {
          internalProgress: {
            acceptedAt: "2026-12-11T00:00:00.000Z",
            code: "not_shared_with_company",
            daysSinceAccepted: 2,
            daysSinceStageChanged: null,
            message: "",
            stage: null,
            stageChangedAt: null,
            stageTag: null,
          },
        }),
      ],
      applications: [
        // Prepared, with no time on the step.
        application("no-step-time", {
          steps: [
            { key: "fill", state: "done" },
            { key: "confirm", state: "current" },
            { key: "submit", state: "todo" },
          ],
        }),
        // Submitted, with no time recorded anywhere.
        application("no-submit-time", {
          status: "submitted",
          steps: [
            { key: "fill", state: "skipped" },
            { key: "confirm", state: "skipped" },
            { key: "submit", state: "done" },
          ],
        }),
      ],
      backgroundWorks: [{ id: "bg", title: "", status: "done" }],
      actionItems: [{ id: "todo", title: "할 일" }],
      contentSuggestions: [
        { id: "read", kind: "event", title: "행사", url: "https://example.com/e", createdAt: "" },
      ],
      documents: [
        {
          id: "doc",
          kind: "document",
          fileName: "문서",
          originType: "harper_authored_document",
          createdAt: "",
        },
      ],
    },
    SEOUL
  );
  assert.deepEqual(
    items.map((item) => item.id),
    ["recommended:2026-12-10"]
  );
});

test("a submission without submittedAt takes the submit step's time", () => {
  const items = buildHarperActivity({
    applications: [
      application("app", {
        kind: undefined,
        status: "submitted",
        steps: [
          { key: "fill", state: "skipped" },
          { key: "confirm", state: "skipped" },
          { key: "submit", state: "done", at: "2026-12-13T02:00:00.000Z" },
        ],
      }),
    ],
  });
  assert.deepEqual(items, [
    {
      id: "application_submitted:app",
      kind: "application_submitted",
      at: "2026-12-13T02:00:00.000Z",
      applicationId: "app",
      applicationKind: "role",
      companyName: "토스",
      title: "백엔드 엔지니어",
    },
  ]);
});

test("the list is cut into days in the given time zone, keeping its order", () => {
  const items = buildHarperActivity(
    {
      actionItems: [
        { id: "a", title: "A", createdAt: "2026-12-13T03:00:00.000Z" },
        { id: "b", title: "B", createdAt: "2026-12-12T16:00:00.000Z" },
        { id: "c", title: "C", createdAt: "2026-12-12T14:00:00.000Z" },
        { id: "d", title: "D", createdAt: "2026-11-30T15:00:00.000Z" },
      ],
    },
    SEOUL
  );
  assert.deepEqual(
    groupHarperActivityByDay(items, SEOUL).map((group) => [
      group.day,
      group.items.map((item) => item.id),
    ]),
    [
      ["2026-12-13", ["todo_suggested:a", "todo_suggested:b"]],
      ["2026-12-12", ["todo_suggested:c"]],
      ["2026-12-01", ["todo_suggested:d"]],
    ]
  );
  assert.equal(harperActivityDay("2026-12-12T15:00:00.000Z", "Asia/Seoul"), "2026-12-13");
  assert.equal(harperActivityDay("2026-12-12T15:00:00.000Z", "UTC"), "2026-12-12");
  assert.equal(harperActivityDay("not a date", "UTC"), "");
});
