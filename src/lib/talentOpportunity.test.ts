import assert from "node:assert/strict";
import test from "node:test";
import { OpportunityType } from "./opportunityType";
import {
  buildInternalRecommendationProgress,
  canAnnounceInternalCompanyClosure,
  resolveHistorySavedStage,
  fetchTalentOpportunityHistory,
  fetchTalentOpportunityHistoryPage,
  fetchTalentOpportunitySavedStageHistoryPages,
  formatRecentRecommendedOpportunitiesForPrompt,
  formatRecommendationTimeForPrompt,
  formatTalentRoleActivitiesForPrompt,
  formatUpcomingHarperMeetingForPrompt,
  getOpportunityCompanyName,
  shouldHydrateTalentPostingCard,
  toCandidateOpportunityResponse,
  type TalentInternalRecommendationProgressEvent,
  type TalentOpportunityHistoryItem,
  type TalentRecentRecommendationPromptItem,
  type TalentRoleActivityItem,
} from "./talentOpportunity";

test("prefers the workspace company name for internal opportunities", () => {
  assert.equal(
    getOpportunityCompanyName({
      workspace: {
        company_name: "Workspace Company",
      },
    }),
    "Workspace Company"
  );
});

test("does not use a separate alias when the workspace company name is blank", () => {
  assert.equal(
    getOpportunityCompanyName({
      workspace: {
        company_name: "   ",
      },
    }),
    "Unknown company"
  );
});

test("does not hydrate a posting card for an unpresented internal role", () => {
  assert.equal(
    shouldHydrateTalentPostingCard({
      hasFormalRecommendation: false,
      sourceType: "internal",
    }),
    false
  );
  assert.equal(
    shouldHydrateTalentPostingCard({
      hasFormalRecommendation: true,
      sourceType: "internal",
    }),
    true
  );
  assert.equal(
    shouldHydrateTalentPostingCard({
      hasFormalRecommendation: false,
      sourceType: "external",
    }),
    true
  );
});

const baseItem = {
  feedback: "positive",
  feedbackAt: "2026-07-10T05:12:01.000Z",
  isInternal: true,
  recommendedAt: "2026-07-08T01:28:25.000Z",
  status: "active",
} as TalentOpportunityHistoryItem;

test("agent introductions distinguish inbox acceptance from company presentation without time-based closure", () => {
  const received=buildInternalRecommendationProgress({item:baseItem,tags:[],agentIntroductionRootId:'intro-root'});
  assert.equal(received?.code,'agent_request_received');
  const published=buildInternalRecommendationProgress({item:baseItem,tags:[{opportunity_id:'role-1',tag:'내부:연결대기',updated_at:'2026-07-11T05:42:24.000Z'}],agentIntroductionRootId:'intro-root'});
  assert.equal(published?.code,'company_presentation_saved');
});

const processStoppedTags = [
  {
    opportunity_id: "role-1",
    tag: "내부:프로세스중단",
    updated_at: "2026-07-11T05:42:24.000Z",
  },
];

test("Request Intro does not use Harper-first 7/21 progress copy", () => {
  const progress = buildInternalRecommendationProgress({
    item: {
      ...baseItem,
      opportunityType: OpportunityType.IntroRequest,
    },
    tags: [],
  });

  assert.equal(progress, null);
});

test("an acceptance with no introduction on record says it has not reached the company, however old", () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  for (const acceptedAt of [daysAgo(0), daysAgo(8), daysAgo(24)]) {
    const progress = buildInternalRecommendationProgress({
      item: { ...baseItem, feedbackAt: acceptedAt, recommendedAt: acceptedAt },
      tags: [{ opportunity_id: "role-1", tag: "내부:수락", updated_at: acceptedAt }],
      events: [
        // An old outbox row the role review cancelled is not a delivery.
        { createdAt: acceptedAt, metadata: { deliveryStatus: "canceled", slackSent: false }, text: "" },
      ],
    });

    assert.equal(progress?.code, "not_shared_with_company");
    assert.equal(progress?.stage, "accepted");
    assert.match(progress?.message ?? "", /아직 회사에 전달되지 않았습니다/);
    assert.doesNotMatch(progress?.message ?? "", /회사에게 전달되었|응답이 없습니다|진행 중입니다/);
  }
});

test("an introduction that was sent keeps the existing waiting copy", () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const sent = (at: string): TalentInternalRecommendationProgressEvent => ({
    createdAt: at, metadata: { deliveryStatus: "sent", slackSent: true }, text: "",
  });
  const recent = buildInternalRecommendationProgress({
    item: { ...baseItem, feedbackAt: daysAgo(1), recommendedAt: daysAgo(1) },
    tags: [],
    events: [sent(daysAgo(1))],
  });
  assert.equal(recent?.code, "waiting_to_share");

  const week = buildInternalRecommendationProgress({
    item: { ...baseItem, feedbackAt: daysAgo(8), recommendedAt: daysAgo(8) },
    tags: [],
    events: [sent(daysAgo(8))],
  });
  assert.equal(week?.code, "awaiting_company_response");
});

function buildStopEvent(
  stopReason?: "candidate" | "company" | "internal"
): TalentInternalRecommendationProgressEvent {
  return {
    createdAt: "2026-07-11T05:42:24.300Z",
    metadata: {
      stage: "process_stopped",
      ...(stopReason ? { stopReason } : {}),
      tag: "내부:프로세스중단",
    },
    text: "연결 수락할 후보에서 프로세스 중단으로 옮겼습니다.",
  };
}

test("uses the candidate-stop message only for an explicit candidate stop", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildStopEvent("candidate")],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "stopped_by_candidate");
  assert.equal(progress?.stopReason, "candidate");
  assert.equal(
    progress?.message,
    "요청하신 대로 이 포지션의 진행을 종료했습니다."
  );
});

test("uses the existing company-closure message for an explicit company stop", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildStopEvent("company")],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "closed_by_company");
  assert.equal(progress?.stopReason, "company");
  assert.match(progress?.message ?? "", /^회사 측에서/);
});

test("uses the company-closure message for an internal Ops stop", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildStopEvent("internal")],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "closed_by_company");
  assert.equal(progress?.stopReason, "internal");
  assert.match(progress?.message ?? "", /^회사 측에서/);
});

test("treats legacy un-attributed process stops as internal/company closures", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildStopEvent()],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "closed_by_company");
  assert.equal(progress?.stopReason, "internal");
  assert.match(progress?.message ?? "", /^회사 측에서/);
  assert.equal(progress?.stageChangedAt, "2026-07-11T05:42:24.000Z");
});

function buildCompanyStopEvent(
  notifyCandidateOnClosure: boolean | undefined
): TalentInternalRecommendationProgressEvent {
  const event = buildStopEvent("company");
  return {
    ...event,
    metadata: {
      ...(event.metadata as Record<string, unknown>),
      ...(notifyCandidateOnClosure === undefined ? {} : { notifyCandidateOnClosure }),
    } as TalentInternalRecommendationProgressEvent["metadata"],
  };
}

test("a company stop without a separate notice stays withheld from Harper's announcements", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildCompanyStopEvent(false)],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "closed_by_company");
  assert.equal(progress?.candidateNotice, "withheld");
  assert.equal(canAnnounceInternalCompanyClosure(progress), false);
});

test("candidate API copies drop the company's closing-notice choice", () => {
  const internalProgress = buildInternalRecommendationProgress({
    events: [buildCompanyStopEvent(false)],
    item: baseItem,
    tags: processStoppedTags,
  });
  const item = { id: "rec-1", internalProgress };
  const response = toCandidateOpportunityResponse(item);

  assert.equal(response.internalProgress?.candidateNotice, null);
  assert.equal(response.internalProgress?.code, "closed_by_company");
  assert.equal(item.internalProgress?.candidateNotice, "withheld");
  assert.doesNotMatch(JSON.stringify(response), /withheld/);
  assert.equal(toCandidateOpportunityResponse({ id: "rec-2", internalProgress: null }).internalProgress, null);
});

test("a company stop with a notice, or a record without the choice, can be announced", () => {
  for (const notify of [true, undefined]) {
    const progress = buildInternalRecommendationProgress({
      events: [buildCompanyStopEvent(notify)],
      item: baseItem,
      tags: processStoppedTags,
    });

    assert.equal(progress?.code, "closed_by_company");
    assert.equal(progress?.candidateNotice, "allowed");
    assert.equal(canAnnounceInternalCompanyClosure(progress), true);
  }
});

test("the notice choice comes from the stop that matches the current stage, not an older one", () => {
  const older = {
    ...buildCompanyStopEvent(false),
    createdAt: "2026-07-01T00:00:00.000Z",
  };
  const progress = buildInternalRecommendationProgress({
    events: [older, buildCompanyStopEvent(true)],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.candidateNotice, "allowed");
});

test("the company-closure message states only the closure, not a reason the company never gave", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildCompanyStopEvent(true)],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.doesNotMatch(progress?.message ?? "", /긍정적으로 검토|다른 후보|우선적으로/);
});

test("an archive closure follows the company's notice choice on the archive event", () => {
  const archivedTags = [
    { opportunity_id: "role-1", tag: "내부:아카이브", updated_at: "2026-07-11T05:42:24.000Z" },
  ];
  const archived = (metadata: Record<string, unknown>) => buildInternalRecommendationProgress({
    events: [{
      createdAt: "2026-07-11T05:42:24.600Z",
      metadata: { stage: "archived", tag: "내부:아카이브", ...metadata },
      text: "아카이브로 옮겼습니다.",
    }],
    item: baseItem,
    tags: archivedTags,
  });

  assert.equal(archived({ notifyCandidateOnClosure: false })?.candidateNotice, "withheld");
  assert.equal(archived({})?.candidateNotice, "allowed");
  assert.equal(
    buildInternalRecommendationProgress({ item: baseItem, tags: archivedTags })?.candidateNotice,
    "allowed"
  );
});

test("non-closure progress carries no closure notice choice", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildStopEvent("candidate")],
    item: baseItem,
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "stopped_by_candidate");
  assert.equal(progress?.candidateNotice, null);
  assert.equal(canAnnounceInternalCompanyClosure(progress), false);
});

test("treats rejected as a Talent-side rejection record, not company rejection", () => {
  const progress = buildInternalRecommendationProgress({
    item: { ...baseItem, status: "ended" },
    tags: [
      {
        opportunity_id: "role-1",
        tag: "내부:거절",
        updated_at: "2026-07-11T05:42:24.000Z",
      },
    ],
  });

  assert.equal(progress?.code, "rejected_by_talent");
  assert.equal(progress?.stage, "rejected");
  assert.equal(
    progress?.message,
    "현재 기록에는 회원님이 이 연결 제안을 거절한 것으로 표시되어 있습니다. 수락하신 것이 맞다면 기록이 서로 일치하지 않아 확인이 필요합니다."
  );
});

test("keeps archived in the existing company-closure flow after grace", () => {
  const progress = buildInternalRecommendationProgress({
    item: baseItem,
    tags: [
      {
        opportunity_id: "role-1",
        tag: "내부:아카이브",
        updated_at: "2026-07-11T05:42:24.000Z",
      },
    ],
  });

  assert.equal(progress?.code, "closed_by_company");
  assert.equal(progress?.stage, "archived");
  assert.match(progress?.message ?? "", /^회사 측에서/);
});

test("explains an archived source Position as a Role move", () => {
  const movedAt = "2026-07-11T05:42:24.000Z";
  const progress = buildInternalRecommendationProgress({
    events: [
      {
        createdAt: movedAt,
        metadata: {
          direction: "out",
          eventType: "candidate_role_moved",
          targetRoleName: "AI Engineer",
        },
        text: "Backend Engineer 역할에서 AI Engineer 역할로 이동되었습니다.",
      },
    ],
    item: baseItem,
    tags: [
      {
        opportunity_id: "role-1",
        tag: "내부:아카이브",
        updated_at: movedAt,
      },
    ],
  });

  assert.equal(progress?.code, "moved_to_another_role");
  assert.equal(progress?.stage, "archived");
  assert.match(progress?.message ?? "", /AI Engineer로 변경되었습니다/);
  assert.doesNotMatch(progress?.message ?? "", /더 이상 진행하지 않기로/);
});

test("keeps a recently archived opportunity in the existing grace period", () => {
  const now = new Date().toISOString();
  const progress = buildInternalRecommendationProgress({
    item: {
      ...baseItem,
      feedbackAt: now,
      recommendedAt: now,
    },
    tags: [
      {
        opportunity_id: "role-1",
        tag: "내부:아카이브",
        updated_at: now,
      },
    ],
  });

  assert.equal(progress?.code, "awaiting_company_response");
  assert.equal(progress?.stage, "archived");
  assert.equal(
    progress?.message,
    "회사에게 전달되었고, 회신을 기다리고 있습니다."
  );
});

test("does not build accepted-connection progress for Talent rejection feedback", () => {
  const progress = buildInternalRecommendationProgress({
    item: { ...baseItem, feedback: "negative" },
    tags: [],
  });

  assert.equal(progress, null);
});

test("closes ended and deleted roles with the same post-acceptance guidance", () => {
  for (const status of ["ended", "deleted"]) {
    const progress = buildInternalRecommendationProgress({
      item: { ...baseItem, status },
      tags: [
        {
          opportunity_id: "role-1",
          tag: "내부:연결대기",
          updated_at: "2026-07-11T05:42:24.000Z",
        },
      ],
    });

    assert.equal(progress?.code, "closed_by_company");
    assert.equal(progress?.stage, "pending_connection");
    assert.equal(
      progress?.message,
      "회사가 이 역할의 채용을 종료했습니다."
    );
  }
});

test("closes an ended role at the accepted stage with limited-review guidance", () => {
  const progress = buildInternalRecommendationProgress({
    item: { ...baseItem, status: "ENDED" },
    tags: [],
  });

  assert.equal(progress?.code, "closed_by_company");
  assert.equal(progress?.stage, null);
  assert.equal(
    progress?.message,
    "회사에 전달했지만, 회사의 다음 진행 없이 이 역할의 채용이 종료되었습니다."
  );
});

test("final offer is the sole stage exception for every closed role", () => {
  for (const status of ["ended", "deleted"]) {
    const progress = buildInternalRecommendationProgress({
      item: { ...baseItem, status },
      tags: [
        {
          opportunity_id: "role-1",
          tag: "내부:최종오퍼",
          updated_at: "2026-07-11T05:42:24.000Z",
        },
      ],
    });

    assert.equal(progress?.code, "company_next_process");
    assert.equal(progress?.stage, "final_offer");
  }
});

test("keeps an explicit candidate stop authoritative when the role is ended", () => {
  const progress = buildInternalRecommendationProgress({
    events: [buildStopEvent("candidate")],
    item: { ...baseItem, status: "ended" },
    tags: processStoppedTags,
  });

  assert.equal(progress?.code, "stopped_by_candidate");
  assert.equal(progress?.stopReason, "candidate");
  assert.equal(
    progress?.message,
    "요청하신 대로 이 포지션의 진행을 종료했습니다."
  );
});

function buildPromptOpportunity(
  index: number,
  upcomingMeetingAt: string | null = null
): TalentRecentRecommendationPromptItem {
  return {
    companyName: `Company ${index}`,
    companySize: null,
    employmentTypes: [],
    feedback: null,
    feedbackReason: null,
    location: null,
    recommendedAt: new Date(Date.UTC(2026, 8, 1 + index, 1, 35)).toISOString(),
    recommendationId: `recommendation-${index}`,
    roleId: `role-${index}`,
    savedStage: null,
    sourceType: "external",
    title: `Role ${index}`,
    upcomingMeetingAt,
    workMode: null,
  };
}

test("adds upcoming-meeting roles outside the recent opportunity limit", () => {
  const opportunities = Array.from({ length: 11 }, (_, index) =>
    buildPromptOpportunity(
      index,
      index === 10 ? "2026-09-07T05:00:00.000Z" : null
    )
  );

  const text = formatRecentRecommendedOpportunitiesForPrompt(opportunities, 10);

  assert.match(text, /Role 9 at Company 9/);
  assert.match(text, /Role 10 at Company 10/);
  assert.match(text, /Upcoming Harper-connected meeting: Sep 7, 14:00 KST/);
});

test("formats upcoming meetings in compact English KST text", () => {
  assert.equal(formatUpcomingHarperMeetingForPrompt({ startAt: "2026-11-02T15:00:00Z", endAt: null, calendarDate: "2026-11-03", title: "Interview" }), "Upcoming appointment: 2026-11-03; time not specified.");
  assert.equal(
    formatUpcomingHarperMeetingForPrompt(
      "2026-09-07T05:00:00.000Z",
      new Date("2026-08-31T00:00:00.000Z")
    ),
    "Upcoming Harper-connected meeting: Sep 7, 14:00 KST"
  );
});

test("formats recommendation time as readable KST text for LLM context", () => {
  assert.equal(
    formatRecommendationTimeForPrompt("2026-09-04T01:35:10.584998+00:00"),
    "Recommended at: Sep 4, 2026 at 10:35 KST"
  );

  const text = formatRecentRecommendedOpportunitiesForPrompt([
    {
      ...buildPromptOpportunity(0),
      sourceType: "internal",
      recommendedAt: "2026-09-04T01:35:10.584998+00:00",
    },
  ]);
  assert.match(text, /User feedback: none/);
  assert.match(text, /Recommended at: Sep 4, 2026 at 10:35 KST/);
  assert.doesNotMatch(text, /2026-09-04T01:35/);
});

test("formats only the latest 10 role activities as compact text", () => {
  const activities: TalentRoleActivityItem[] = Array.from(
    { length: 11 },
    (_, index) => ({
      content: `memo-${index}\nsecond line`,
      createdAt: new Date(Date.UTC(2026, 7, 31, 12 - index)).toISOString(),
      id: `activity-${index}`,
      kind: "memo",
      previousStage: null,
      savedStage: null,
    })
  );
  activities.push({
    content: null,
    createdAt: "2026-08-31T13:00:00.000Z",
    id: "stage-activity",
    kind: "saved_stage_changed",
    previousStage: "saved",
    savedStage: "connected",
  });

  const text = formatTalentRoleActivitiesForPrompt(activities, 10);
  const lines = text.split("\n");

  assert.equal(lines.length, 10);
  assert.equal(lines[0], "2026-08-31 22:00 KST stage: saved→connected");
  assert.match(text, /memo-0 second line/);
  assert.doesNotMatch(text, /memo-9|memo-10/);
  assert.doesNotMatch(text, /\{|\"kind\"|\"metadata\"/);
});

test("history fills legacy closure while preserving the user's selected progress", () => {
  const legacy = { ...baseItem, savedStage: null };
  assert.equal(resolveHistorySavedStage(legacy, processStoppedTags), "closed");
  for (const savedStage of ["saved", "applied", "connected", "offer", "closed"] as const) {
    assert.equal(resolveHistorySavedStage({ ...legacy, savedStage, status: "ended" }, processStoppedTags), savedStage);
  }
  assert.equal(resolveHistorySavedStage({ ...legacy, savedStage: "hidden" }, processStoppedTags), "hidden");
  assert.equal(resolveHistorySavedStage({ ...legacy, status: "ended" }, []), "closed");
  assert.equal(resolveHistorySavedStage({ ...legacy, status: "ended", savedStage: "connected" }, [{ opportunity_id: "role-1", tag: "내부:최종오퍼", updated_at: null }]), "connected");
  assert.equal(resolveHistorySavedStage(legacy, []), null, "elapsed time alone is not closure");
});


test("page reads hydrate only the selected page and do not count or archive", async () => {
  const calls: string[] = [];
  const selected = Array.from({ length: 11 }, (_, i) => ({ id: `rec-${i}`, role_id: `role-${i}`, list_position: "current", saved_stage: null }));
  const admin = {
    async rpc(name: string, args: { sql_query: string }) {
      calls.push(name);
      assert.equal(name, "set_timeout_and_execute_raw_sql");
      assert.match(args.sql_query, /LIMIT 11/);
      return { data: [[{ items: selected }]], error: null };
    },
    from(table: string) {
      assert.equal(table, "talent_opportunity_recommendation");
      return { select() { return this; }, eq() { return this; },
        async in(_column: string, ids: string[]) {
          assert.equal(ids.length, 10);
          return { data: [], error: null };
        } };
    },
  } as any;
  const page = await fetchTalentOpportunityHistoryPage({ admin, userId: "00000000-0000-4000-8000-000000000001", historyTab: "new", limit: 10, includeCounts: false });
  assert.equal(page.counts, null);
  assert.equal(page.nextOffset, 10);
  assert.equal(calls.length, 1);
});

test("a failed summary stays unknown, rather than returning zero counts", async () => {
  const admin = { rpc: async () => ({ data: null, error: { message: "unavailable" } }) } as any;
  const page = await fetchTalentOpportunityHistoryPage({ admin, userId: "owner", limit: 0 });
  assert.equal(page.counts, null);
});

test("saved stage batches share one index read and hydrate only each requested page", async () => {
  let rpcCalls = 0;
  const row = (id: string) => ({ id, role_id: id, list_position: "current", saved_stage: "saved" });
  const admin = {
    async rpc(name: string) {
      rpcCalls++;
      assert.equal(name, "set_timeout_and_execute_raw_sql");
      return { data: [[{ pages: { saved: [row("a"), row("b"), row("c")], connected: [row("d")] } }]], error: null };
    },
    from(table: string) {
      assert.equal(table, "talent_opportunity_recommendation");
      return { select() { return this; }, eq() { return this; },
        async in(_column: string, ids: string[]) {
          assert.deepEqual(ids, ["a", "b", "d"]);
          return { data: [], error: null };
        } };
    },
  } as any;
  const result = await fetchTalentOpportunitySavedStageHistoryPages({ admin, userId: "00000000-0000-4000-8000-000000000001", savedStages: ["saved", "connected"], limit: 2, includeCounts: false });
  assert.equal(rpcCalls, 1);
  assert.equal(result.counts, null);
  assert.equal(result.pages.saved?.nextOffset, 2);
  assert.equal(result.pages.connected?.nextOffset, null);
});

for (const currentStage of ["offer", null]) {
  test(`a concurrent progress change to ${currentStage} is not overwritten by the earlier page index`, async () => {
    const { fetchTalentOpportunitySearchItems } = await import("./talentOpportunity");
    const id = "00000000-0000-4000-8000-000000000001";
    const current = { id, role_id: id, created_at: "2026-11-01", opportunity_type: "external_jd", feedback: "like", saved_stage: currentStage,
      company_role: { name: "Engineer", source_type: "external", status: "active", company_workspace: { company_name: "Example" } } };
    const admin = {
      rpc: async () => ({ data: [[{ items: [{ id, role_id: id, list_position: "current", saved_stage: "saved" }] }]], error: null }),
      from(table: string) {
        const query: any = { select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; }, range() { return this; },
          then(resolve: (value: unknown) => unknown) { return Promise.resolve(resolve({ data: table === "talent_opportunity_recommendation" ? [current] : [], error: null })); } };
        return query;
      },
    } as any;
    const items = await fetchTalentOpportunitySearchItems({ admin, userId: id });
    assert.equal(items[0].savedStage, currentStage);
  });
}

test("a list of 600+ roles is read in parts, so its memo and meeting reads are not refused for a long address (#200)", async () => {
  const userId = "00000000-0000-4000-8000-000000000001";
  const ids = Array.from({ length: 650 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  const reads: { table: string; column: string; length: number }[] = [];
  const admin = {
    rpc: async () => ({
      data: [[{ items: ids.map((id) => ({ id, role_id: id, list_position: "current", list_explanation: null, saved_stage: null })) }]],
      error: null,
    }),
    from(table: string) {
      let columns = "";
      let requested: string[] = [];
      let length = 0;
      const query: any = new Proxy({}, {
        get(_target, prop) {
          if (prop === "select") return (value: string) => ((columns = value), query);
          if (prop === "in")
            return (column: string, values: string[]) => {
              requested = values;
              length = values.join(",").length;
              reads.push({ table, column, length });
              return query;
            };
          if (prop === "then")
            return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
              // The API refused 25,386+ character addresses and served 20,946 (#200).
              if (length > 20_000) return Promise.resolve({ data: null, error: { message: "Bad Request" } }).then(resolve, reject);
              const data =
                table === "talent_opportunity_recommendation"
                  ? requested.map((id) => ({ id, role_id: id, created_at: "2026-12-01", opportunity_type: "external_jd", feedback: null,
                      company_role: { name: "Engineer", source_type: "external", status: "active", company_workspace: { company_name: "Example" } } }))
                  : table === "talent_progress" && columns === "id,role_id,text"
                    ? requested.map((roleId) => ({ id: `memo-${roleId}`, role_id: roleId, text: `memo ${roleId}` }))
                    : [];
              return Promise.resolve({ data, error: null }).then(resolve, reject);
            };
          return () => query;
        },
      });
      return query;
    },
  } as any;

  const items = await fetchTalentOpportunityHistory({ admin, userId });

  assert.deepEqual(items.map((item) => item.id), ids);
  assert.equal(items[649].talentMemo, `memo ${ids[649]}`);
  assert.ok(reads.some((read) => read.table === "meeting_schedules" && read.column === "role_id"));
  assert.deepEqual(reads.filter((read) => read.length > 20_000), []);
});
