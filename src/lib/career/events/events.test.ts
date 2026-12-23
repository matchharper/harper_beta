import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  HARPER_EVENT_SCENARIOS,
  HARPER_NO_REPLY_MARKER,
  buildBackgroundRunEvent,
  buildButtonEvent,
  buildCallEndedEvent,
  buildChatMessageEvent,
  buildDelegatedResultEvent,
  buildDelegatedTaskEvent,
  buildEmailReplyEvent,
  buildFirstContactEvent,
  buildFormAnswerEvent,
  buildOnboardingDeferredEvent,
  buildOpportunityFeedbackEvent,
  buildSessionReturnEvent,
  buildVoiceTurnEvent,
  renderChannelRules,
  renderEvent,
} from "@/lib/career/events";
import type { HarperEvent } from "@/lib/career/harper/types";
import { CAREER_FIRST_RECOMMENDATIONS_TRIGGER, type CareerBackgroundRun } from "@/lib/career/background/types";
import type { ExternalOperation } from "@/lib/career/externalOperations/store";
import type { TalentOpportunityHistoryItem } from "@/lib/talentOpportunity";
import type { CareerFormResponse } from "@/lib/career/forms/schema";
import { CAREER_SCHEDULED_WORK } from "@/lib/career/prompts/scheduledWork";
import { CAREER_BACKGROUND_INSTRUCTION, renderCareerBackgroundInvocation } from "@/lib/career/background/prompt";
import { CAREER_CHAT_CORE_SYSTEM_PROMPT } from "@/lib/career/prompts/rawPrompts";
import type { CompanyIntroContext } from "@/lib/career/background/companyIntro";

const introContext: CompanyIntroContext = {
  intro: { id: "intro-1", role_id: "role-1", recommendation_id: "rec-1", requested_at: "2026-11-06T01:02:03Z", company_appeal: "배포 자동화 경험을 바탕으로 플랫폼의 설계부터 운영까지 맡아주실 수 있을 것 같아 만나고 싶습니다.", candidate_sent_at: null },
  role: { roleId: "role-1", name: "Platform Engineer", description: "서비스 배포 플랫폼을 설계하고 운영합니다.", companyName: "Cedar", companyDescription: "Cedar는 개발팀의 배포 업무를 줄이는 제품을 만듭니다.", location: "서울", workMode: "hybrid", compensation: "협의" },
  history: [{ id: "old-rec", created_at: "2026-09-02T01:02:03Z", opportunity_type: "internal_recommendation", feedback: "dislike", feedback_reason: "당시에는 온콜이 어려웠어요." }],
};

const redesign = JSON.parse(readFileSync(new URL("../../ops/careerLlmMap/redesign.json", import.meta.url), "utf8")) as {
  scenarios: Record<string, unknown>;
};

const NOW = new Date("2026-11-24T12:05:00Z");

function run(trigger: string, payload: Record<string, unknown>): CareerBackgroundRun {
  return { id: "run-1", talent_id: "talent-1", conversation_id: "conversation-1", status: "handed_off", trigger, trigger_payload: payload, created_at: "2026-11-24T11:00:00Z" };
}

function work(request: Record<string, unknown>, result: Record<string, unknown> = {}): ExternalOperation {
  return {
    id: "00000000-0000-4000-8000-000000000011", user_id: "00000000-0000-4000-8000-000000000001",
    conversation_id: "00000000-0000-4000-8000-000000000002", kind: "delegated_work", parent_id: null,
    idempotency_key: "work-1", status: "running", revision: 3, request, result, provider_refs: {},
    created_at: "2026-11-24T10:00:00Z", updated_at: "2026-11-24T11:30:00Z",
  };
}

const opportunity = {
  id: "rec-1", roleId: "role-1", companyName: "Cedar", title: "Platform Engineer", sourceType: "internal",
  opportunityType: "internal_recommendation", feedback: "positive", feedbackAt: "2026-11-24T11:50:00Z",
  feedbackReason: JSON.stringify({ selectedOptions: ["팀이 좋아 보여요"], customReason: "온콜은 걱정돼요" }),
  recommendedAt: "2026-11-20T01:00:00Z", recommendationSummary: "배포 플랫폼을 처음부터 맡는 자리", recommendationReasons: [],
  internalProgress: { message: "회사 답변을 기다리는 중", code: "awaiting_company_response", candidateNotice: null },
  savedStage: "connected", isExpired: false, targetKind: "role",
} as unknown as TalentOpportunityHistoryItem;

const formResponse = {
  formId: 7, revision: 2, requestId: "req-1", values: { stack: "Kubernetes", salary: "" }, actionId: "approve",
  formSnapshot: {
    formId: 7, revision: 2, kind: "form", title: "지원 검토",
    items: [{ id: "stack", label: "Stack", type: "text", content: "" }, { id: "salary", label: "Salary", type: "text", content: "" }],
    positive: { id: "approve", label: "모두 승인", message: "모두 승인해요" },
  },
  selectedFiles: [{ itemId: "resume", documentId: "00000000-0000-4000-8000-000000000003", revision: 1, snapshotId: "00000000-0000-4000-8000-000000000004", fileName: "resume.pdf" }],
} as unknown as CareerFormResponse;

/** One event per builder branch the runtime uses. */
function sampleEvents(): HarperEvent[] {
  return [
    buildChatMessageEvent({ messageId: 10, uploads: [{ documentId: "doc-1", fileName: "cv.pdf", contentType: "application/pdf", sizeBytes: 1200 }], viewedOpportunity: { roleId: "role-9", label: "Cedar · Platform" } }),
    buildChatMessageEvent({ selectedMatchingId: "matching-1" }),
    buildChatMessageEvent({
      messageId: 11,
      viewedDocument: { documentId: "doc-7", revision: 3, title: "김하퍼 이력서", kind: "resume", origin: "harper_generated_resume" },
      replyTo: { messageId: 8, role: "assistant", excerpt: "다음 주 화요일 오후 2시에 통화 어떠세요?" },
    }),
    buildChatMessageEvent({ internalOpportunity: { roleId: "role-1", companyName: "Cedar", title: "Platform Engineer" } }),
    buildChatMessageEvent({ arrivedWhileWorking: true }),
    buildChatMessageEvent({ applyRequest: true, mentionedOpportunities: [{ roleId: "role-2", label: "Cedar · Data" }] }),
    buildButtonEvent({ button: { kind: "conversation_starter", starterId: "career_coaching", mode: "chat" }, sentMessage: "커리어에 관해 이야기해보고 싶어요." }),
    buildButtonEvent({ button: { kind: "conversation_starter", starterId: "match_quality", mode: "call" } }),
    buildButtonEvent({ button: { kind: "more_opportunities" } }),
    buildButtonEvent({ button: { kind: "follow_company", companyName: "Cedar", companyRef: 42 } }),
    buildFormAnswerEvent({ responses: [formResponse] }),
    buildOpportunityFeedbackEvent({ trigger: "immediate_internal_feedback", opportunity, timeZone: "Asia/Seoul" }),
    buildOpportunityFeedbackEvent({ trigger: "delayed_external_feedback", reactions: [{ action: "negative", createdAt: "2026-11-24T10:00:00Z", eventId: "e-1", summary: "User disliked external opportunity \"Data\" at \"Acme\". Feedback reason: 이미 지원했던 회사/역할입니다.." }] }),
    buildOpportunityFeedbackEvent({ trigger: "all_recommended_opportunities_cleared" }),
    buildSessionReturnEvent({ previousMessageAt: "2026-11-20T05:03:00Z", now: NOW, onboardingDone: true, newRecommendations: [], openItems: [{ actionKey: "a1", kind: "meeting_schedule", companyName: "Cedar", roleTitle: "Platform" }] }),
    buildSessionReturnEvent({ previousMessageAt: null, onboardingDone: false }),
    buildFirstContactEvent({ channel: "web_chat", signupFinished: true, materials: { resume: true, links: 1 } }),
    buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: true }),
    buildFirstContactEvent({ channel: "email", signupFinished: false, unansweredContacts: { count: 2, lastAt: "2026-11-21T00:00:00Z" } }),
    buildVoiceTurnEvent({ phase: "opening" }),
    buildVoiceTurnEvent({ onboardingActive: true }),
    buildVoiceTurnEvent({ conversationStarterId: "career_check_in" }),
    buildVoiceTurnEvent({ mockInterview: { companyName: "Cedar", roleTitle: "Platform Engineer", jd: "Kubernetes 운영", companyDescription: null, location: "서울" }, preferredLocale: "ko" }),
    buildVoiceTurnEvent({ resumedCallNote: { documentId: "doc-2", title: "지난 통화" } }),
    buildCallEndedEvent({ durationSeconds: 192, transcript: [{ role: "assistant", text: "요즘 어떠세요?" }, { role: "user", text: "이직을 고민해요." }], onboardingDone: true, endedAt: "2026-11-24T12:00:00Z" }),
    buildCallEndedEvent({ durationSeconds: 60, transcript: [], onboardingDone: false }),
    buildEmailReplyEvent({ subject: "Re: 제안", attachments: [{ filename: "cv.pdf", contentType: "application/pdf", size: 1200 }], thread: "> 지난 메일" }),
    buildEmailReplyEvent({ subject: "Re: 가입", attachments: [], signupReply: true }),
    buildBackgroundRunEvent(run("career_schedule_due", { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", revision: 2, scheduleKey: "career_check_in", intervalDays: 3, instruction: "Review suitable external opportunities using the current Brief, saved evaluations and contact history. Respect external recommendation settings; no generic Career check-in is requested." }] })),
    buildBackgroundRunEvent(run("career_schedule_due", { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-2", revision: 1, scheduleRevision: 4, title: "면접 준비", occurredAt: "2026-11-24T00:00:00Z", instruction: "Prepare the Cedar interview notes", targetRefs: { roleId: "role-1" } }] }), { schedules: { "s-2": { originalText: "다음 주 화요일에 면접 준비 도와줘", changedBy: "user" } } }),
    buildBackgroundRunEvent(run("career_schedule_due", { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-3", intervalDays: 7, title: "매주 정리" }] })),
    buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [{ sourceKind: "talent_selection", sourceId: "sel-1", dailySourceId: "d-1", roleIds: ["role-1"] }] })),
    buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [{ sourceKind: "role_closure", sourceId: "c-1", dailySourceId: "d-2", summary: "Acme Data role closed" }] })),
    buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [{ sourceKind: "appointment", sourceId: "a-1", dailySourceId: "d-3", summary: "Interview today 15:00" }, { sourceKind: "company_followup", sourceId: "f-1", dailySourceId: "d-4" }] })),
    buildBackgroundRunEvent(run("agent_contact_received", { sourceEvents: [{ sourceKind: "agent_contact", sourceId: "m-1", rootId: "m-1", roleId: "role-1" }] })),
    buildBackgroundRunEvent(run("agent_contact_received", { sourceEvents: [{ sourceKind: "agent_contact", sourceId: "m-2", rootId: "m-1", roleId: "role-1" }] })),
    buildBackgroundRunEvent(run("immediate_opportunity_requested", { companyIntroCandidateId: "intro-1", sourceEvents: [{ sourceKind: "company_intro", sourceId: "intro-1" }] }), { companyIntro: introContext }),
    buildBackgroundRunEvent(run("career_company_follow_changed", { sourceEvents: [{ sourceKind: "company_follow", sourceId: "follow-1", summary: "Cedar opened a role" }] })),
    buildBackgroundRunEvent(run("career_reply_unseen", { unseenReply: { messageId: 55, sourceMessageId: 54, completedAt: "2026-11-24T10:30:00Z" } })),
    buildBackgroundRunEvent(run("gmail_connected", { gmailConnectionGeneration: "g-1" })),
    buildBackgroundRunEvent(run("conversation_completed", {}), { neverWrote: true }),
    buildBackgroundRunEvent(run(CAREER_FIRST_RECOMMENDATIONS_TRIGGER, { firstMessageRunId: "run-0" }), { neverWrote: true }),
    buildDelegatedTaskEvent({ work: work({ instruction: "Cedar 팀 구성 조사", source_refs: [5] }), sourceMessages: [{ id: 5, text: "Cedar 팀이 어떤지 알아봐 줘" }] }),
    buildDelegatedResultEvent({ work: work({ instruction: "Cedar 팀 구성 조사" }, { note: "done" }), output: "엔지니어 12명, CTO는 전 Toss 리드" }),
    buildDelegatedResultEvent({ dependency: { kind: "browser_run", id: "b-1" }, outcomeFacts: ["The application page is waiting for a login."] }),
    buildOnboardingDeferredEvent({ selectedOptions: ["open_to_good_opportunities"] }),
  ];
}

test("renderEvent: what woke you, facts, references, and Now as the last line", () => {
  const event: HarperEvent = {
    kind: "periodic_run", scenario: "checkin", channel: "background", summary: "A run   came due.",
    facts: ["First fact.", "Transcript:\nPerson: 안녕하세요\nHarper: 반가워요"], refs: ["schedule s-1@2", "schedule s-1@2"],
    observedAt: "2026-11-24T11:00:00Z", replyExpected: false,
  };
  const lines = renderEvent(event, NOW, "Asia/Seoul").split("\n");
  assert.deepEqual(lines, [
    "What woke you: A run came due.",
    "Facts:",
    "- When: 2026-11-24 20:00",
    "- First fact.",
    "- Transcript:",
    "  Person: 안녕하세요",
    "  Harper: 반가워요",
    "References:",
    "- schedule s-1@2",
    "Now: Tuesday 2026-11-24 21:05 (Asia/Seoul)",
  ]);
  // In chat a turn may end silently; a background run's channel rules already say its reply isn't delivered.
  assert.match(renderEvent({ ...event, channel: "web_chat" }, NOW, "Asia/Seoul"), /\n- No reply is required\.\n/);
  const plain = renderEvent({ ...event, facts: [], refs: [], observedAt: undefined, replyExpected: true }, NOW, "America/New_York");
  assert.equal(plain, "What woke you: A run came due.\nNow: Tuesday 2026-11-24 07:05 (America/New_York)");
  assert.match(renderEvent(event, NOW, "Not/AZone").split("\n").at(-1)!, /^Now: Tuesday 2026-11-24 21:05 \(Asia\/Seoul\)$/);
});

test("every builder's scenario is a redesign.json scenario key", () => {
  for (const scenario of HARPER_EVENT_SCENARIOS) assert.ok(scenario in redesign.scenarios, scenario);
  for (const event of sampleEvents()) {
    assert.ok(event.scenario in redesign.scenarios, `${event.kind}: ${event.scenario}`);
    assert.ok(event.summary.trim() && !event.summary.includes("\n"), event.summary);
    assert.ok(renderEvent(event, NOW, "Asia/Seoul").endsWith("Now: Tuesday 2026-11-24 21:05 (Asia/Seoul)"));
  }
});

test("converted guides keep facts, not instructions", () => {
  const imperative = /^(Read|Use|Do not|Don't|Never|Ask|Write|Explain|Call|Decide|Tell|Keep|Acknowledge|Answer|Present|Save|Record|Reserve|Mention|Respond|Say|Treat|Continue|Start|Help)\b/;
  const banned = /read them first|corresponding read tools|proactive_career handbook|only external discovery|external recommendations off|is disabled by|handbook|load a guide|manage_work|contact_user|deliver_career_email|search_opportunities|update_setting|write_talent_context/i;
  for (const event of sampleEvents()) {
    for (const line of [event.summary, ...event.facts]) {
      assert.doesNotMatch(line.split("\n")[0], imperative, `${event.scenario}: ${line}`);
      assert.doesNotMatch(line, banned, `${event.scenario}: ${line}`);
    }
  }
});

test("the periodic run is Harper's own open run whatever the reservation row says", () => {
  const due = (instruction: string, extra = {}) => buildBackgroundRunEvent(run("career_schedule_due", {
    instruction, sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", revision: 2, scheduleKey: "career_check_in", intervalDays: 6, instruction, targetRefs: { externalRecommendations: true, flexibleTiming: false } }],
  }), extra);
  const legacy = due("Review suitable external opportunities using the current Brief, saved evaluations and contact history. Respect external recommendation settings; no generic Career check-in is requested.");
  assert.equal(legacy.kind, "periodic_run");
  assert.equal(legacy.scenario, "checkin");
  assert.equal(legacy.replyExpected, false);
  const text = renderEvent(legacy, NOW, "Asia/Seoul");
  assert.match(text, /Harper's default periodic run, every 6 days: Harper's own work for them since they signed up, not something they requested\./);
  assert.match(text, /This reservation was made before they finished signing up\./);
  assert.doesNotMatch(text, /external opportunities|externalRecommendations|Note saved/);
  const rewritten = renderEvent(due("Check back on the Cedar application after their interview.", { signupFinished: true, neverWrote: true }), NOW, "Asia/Seoul");
  assert.match(rewritten, /Note saved on this reservation: Check back on the Cedar application after their interview\./);
  assert.match(rewritten, /They have not written to Harper yet\./);
  assert.doesNotMatch(rewritten, /before they finished signing up/);
});

test("a default run for an unfinished signup says which of its two runs it is and how they came", () => {
  const signupRun = (signupContact: Record<string, unknown>) => run("career_schedule_due", {
    sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", scheduleKey: "career_check_in", intervalDays: 3, signupContact }],
  });
  const entry = { opportunity: { companyName: "Acme", roleTitle: "Backend Engineer", verifiedActiveRoleId: "role-9", hasLinkedRole: true, postingPath: "/jobs/acme-backend" } };
  const first = renderEvent(buildBackgroundRunEvent(signupRun({ run: 1, of: 2, nextAt: "2026-12-14T23:30:00Z" }),
    { signupFinished: false, neverWrote: true, timeZone: "Asia/Seoul", entry }), NOW, "Asia/Seoul");
  assert.match(first, /Harper's default run reaches them 2 times; this is run 1, and the next is due 2026-12-15 08:30\./);
  assert.match(first, /They signed up from the Harper \/jobs posting Backend Engineer at Acme\. It is a Harper-connected role \(role role-9\)\./);
  assert.match(first, /Public posting: \/jobs\/acme-backend/);
  const last = renderEvent(buildBackgroundRunEvent(signupRun({ run: 2, of: 2 }), { signupFinished: false, entry }), NOW, "Asia/Seoul");
  assert.match(last, /This is the last of the default runs that reach them/);
  // After signup the posting belongs to the first message, not to every run.
  const finished = renderEvent(buildBackgroundRunEvent(signupRun({ run: 1, of: 2 }), { signupFinished: true, entry }), NOW, "Asia/Seoul");
  assert.doesNotMatch(finished, /\/jobs posting/);
});

test("a person's schedule carries their own words, its targets and who changed it", () => {
  const event = sampleEvents().find(item => item.scenario === "schedule_once")!;
  const text = renderEvent(event, NOW, "Asia/Seoul");
  assert.match(text, /The person's message behind it:\n  다음 주 화요일에 면접 준비 도와줘/);
  assert.match(text, /Last changed by: the person\./);
  assert.match(text, /Target roleId: role-1/);
  assert.deepEqual(event.targets, [{ kind: "schedule", id: "s-2" }]);
  assert.equal(sampleEvents().find(item => item.scenario === "schedule_repeat")?.kind, "user_schedule");
});

test("company messages, introductions and daily items become facts with their references", () => {
  const events = sampleEvents();
  assert.equal(events.find(event => event.facts.some(fact => fact.includes("message m-1 in introduction")))?.scenario, "company_contact");
  assert.equal(events.find(event => event.facts.some(fact => fact.includes("message m-2 in introduction")))?.scenario, "company_reply");
  const intro = events.find(event => event.scenario === "company_intro")!;
  const introText = renderEvent(intro, NOW, "Asia/Seoul");
  assert.match(introText, /Cedar asked Harper to introduce them for Platform Engineer/);
  assert.match(introText, /배포 자동화 경험을 바탕으로/);
  assert.match(introText, /서비스 배포 플랫폼을 설계하고 운영합니다/);
  assert.match(introText, /historyTab=new&id=role-1/);
  assert.match(introText, /Harper has not contacted them about this request yet\./);
  assert.doesNotMatch(introText, /Read delivery history|Use the normal Career contact tools/);
  assert.deepEqual(new Set(events.filter(event => event.kind === "daily_review").map(event => event.scenario)),
    new Set(["talent_selection", "closures", "daily", "prepared_follow"]));
  const selection = events.find(event => event.scenario === "talent_selection")!;
  assert.ok(selection.refs?.some(ref => ref.startsWith("daily source d-1")));
});

test("feedback, return and first contact state what happened and what is waiting", () => {
  const [internal] = sampleEvents().filter(event => event.scenario === "feedback_internal");
  const text = renderEvent(internal, NOW, "Asia/Seoul");
  assert.match(text, /They accepted the introduction/);
  assert.match(text, /Their reason, in their words:\n  팀이 좋아 보여요 \/ 온콜은 걱정돼요/);
  assert.match(text, /Introduction progress: Their introduction went to the company, which has not replied\./);
  assert.equal(internal.replyExpected, true);
  assert.equal(sampleEvents().find(event => event.scenario === "feedback_external")?.replyExpected, false);
  const back = renderEvent(sampleEvents().find(event => event.scenario === "return")!, NOW, "Asia/Seoul");
  assert.match(back, /Last message in this conversation: 2026-11-20 14:03 \(4 days ago\)\./);
  assert.match(back, /No new recommendations since then\./);
  assert.match(back, /A company waits for them to pick meeting times: Cedar · Platform\./);
  assert.doesNotMatch(back, /actionKey/);
  const email = renderEvent(sampleEvents().find(event => event.scenario === "email_profile")!, NOW, "Asia/Seoul");
  assert.match(email, /Their signup form is not finished/);
  assert.match(email, /\/career\/onboarding/);
  assert.match(email, /Harper has written to them 2 times without an answer, last on 2026-11-21 09:00\./);
  assert.doesNotMatch(email, /agreed|asked for regular/i);
});

test("a finished call carries its transcript, duration and outcome as one event", () => {
  const ended = buildCallEndedEvent({
    callId: "call-1", callSessionId: "session-1", durationSeconds: 192, onboardingDone: true,
    transcript: [{ role: "assistant", text: "남은 질문 하나만요." }, { role: "user", text: "  재택이   좋아요 " }, { role: "user", text: " " }],
    internalCall: { id: "icr-1", companyName: "Cedar", roleTitle: "Platform Engineer", roleId: "role-1", questions: ["온콜 가능?", "시작일?"], questionAnswers: { "1": "가능" }, reason: null, opportunityId: "rec-1", status: "pending", companyLogoUrl: null, createdAt: "", updatedAt: "", resumePromptNeeded: false },
    internalQuestionsComplete: false,
  });
  assert.equal(ended.scenario, "voice_end_internal");
  assert.equal(ended.channel, "web_chat");
  const text = renderEvent(ended, NOW, "Asia/Seoul");
  assert.match(text, /Duration: 3 min 12 s\./);
  assert.match(text, /Transcript:\n  Harper: 남은 질문 하나만요\.\n  Person: 재택이 좋아요\n/);
  assert.match(text, /Question 2: 시작일\?\n  Response not recorded\./);
  assert.match(text, /Some planned questions have no recorded response/);
  assert.match(text, /- call call-1\n- call session session-1/);
  assert.doesNotMatch(text, /call note|record_call_answers|Do not call/i);
  const mock = buildCallEndedEvent({ durationSeconds: 30, onboardingDone: true, transcript: [], mockInterview: { companyName: "Cedar", roleTitle: "Platform", jd: null, companyDescription: null } });
  assert.equal(mock.scenario, "voice_end");
  assert.ok(mock.facts.some(fact => fact.includes("nothing from it goes to the company")));
});

test("delegated work tells the run where its result goes, without the old manage_work steps", () => {
  const task = buildDelegatedTaskEvent({ work: work({ instruction: "Cedar 팀 구성 조사", expected_result: "리더 배경", source_refs: [5] }), sourceMessages: [{ id: 5, text: "Cedar 팀이 어떤지 알아봐 줘" }], otherWork: [work({ target: "Acme 지원" })] });
  assert.equal(task.channel, "background");
  assert.equal(task.replyExpected, false);
  const text = renderEvent(task, NOW, "Asia/Seoul");
  assert.match(text, /returns to the conversation that handed it over/);
  assert.doesNotMatch(text, /nothing from this run reaches the person/, "what it saves or publishes does reach them");
  assert.match(text, /This run ends with your final text\. That text is the whole report/);
  assert.match(text, /The person's message 5 behind it:\n  Cedar 팀이 어떤지 알아봐 줘/);
  assert.match(text, /Expected result: 리더 배경/);
  assert.doesNotMatch(text, /manage_work|Use manage_work|Do not start another delegate/);
  const origin = buildDelegatedTaskEvent({ work: work({ instruction: "x", execution_route: "origin" }) });
  assert.match(origin.facts[0], /carries the work itself/);
  assert.ok(!origin.facts.some(fact => /final text/.test(fact)), "work this conversation carries has no separate report");
});

test("channel rules: fixed text per channel, display syntax kept, delivery facts stated", () => {
  const base = { locale: "ko", version: "professional" as const };
  const web = renderChannelRules("web_chat", base);
  for (const kept of ["[[form:formId]]", "[posting](role:<roleId>)", "(role:<roleId>)", "[[career_ui:{\"type\":\"card\"", "[[CAREER_CHOICE_BUTTONS]]", "[[integration:gmail-read]]", "[[CALL]]", HARPER_NO_REPLY_MARKER])
    assert.ok(web.includes(kept), kept);
  assert.doesNotMatch(web, /folded into the work log|While Gmail is not connected|Gmail lets Harper work from|upsert_opportunities|HARPER_ONBOARDING_DONE/);
  assert.match(renderChannelRules("web_chat", { ...base, onboardingActive: true }), /\[\[HARPER_ONBOARDING_DONE\]\]/);
  assert.match(renderChannelRules("web_chat", { ...base, version: "friendly" }), /\[\[bubble\]\]/);
  assert.equal(renderChannelRules("web_chat", base), web);

  const email = renderChannelRules("email", base);
  assert.match(email, /opens the person's reply to this email/);
  assert.doesNotMatch(email, /suggest_form|apply_to_internal_role|contact_company|\[\[career_ui/);
  const outbound = renderChannelRules("email", { ...base, emailMode: "outbound" });
  assert.match(outbound, /standalone email/);
  assert.doesNotMatch(outbound, /The latest inbound body/);

  const background = renderChannelRules("background", base);
  assert.match(background, /What reaches them is an email you send with the message tool/);
  assert.match(background, /Your final text never reaches them/);
  // A run reaches them only by email, so chat display syntax and the no-reply marker are not part of it.
  assert.doesNotMatch(background, /contact_user|deliver_career_email|proactive_career|read tools|\[\[NO_REPLY\]\]|\[posting\]\(roleId\)/);
  // A delegated run reports to the conversation that handed it the work: no email, and what it saves still reaches them.
  const delegated = renderChannelRules("background", { ...base, delegated: true });
  assert.match(delegated, /Your final text is your report to that conversation/);
  assert.match(delegated, /What it saves or publishes still reaches them/);
  assert.doesNotMatch(delegated, /message tool|email you send/);

  const voice = renderChannelRules("voice", base);
  const focused = renderChannelRules("voice", { ...base, voiceMode: "focused" });
  const mock = renderChannelRules("voice", { ...base, voiceMode: "mock" });
  const onboarding = renderChannelRules("voice", { ...base, voiceMode: "focused", onboardingActive: true });
  assert.match(voice, /During the call/);
  assert.doesNotMatch(focused, /During the call/);
  assert.doesNotMatch(mock, /What a call can do/);
  assert.match(onboarding, /complete_onboarding=true/);
  assert.doesNotMatch(voice, /complete_onboarding|profile gap|장려할 질문/);

  // Size snapshot: these blocks are cached; review any change in size.
  const sizes = {
    web_chat: web.length, email: email.length, email_outbound: outbound.length, background: background.length,
    voice: voice.length, voice_focused: focused.length, voice_mock: mock.length,
  };
  // 2026-11-24: web_chat 5,452 · email 3,793 · email_outbound 1,424 · background 2,270 · voice 1,689 · focused 1,294 · mock 1,060.
  // 2026-11-25: background 5,850 (a message a run sends to chat renders as a chat reply, so the chat display rules come with it).
  // 2026-11-25 evening: background 6,346 (what a run without the person may do in their name, harper/tools/authority.ts).
  // 2026-11-26: background 2,778 (a run reaches them only by email, so the chat display rules left it).
  // 2026-11-26: web_chat 6,143 (the card says it is how a proposed next step gets its yes or no).
  // 2026-11-26: web_chat 4,466 (where each setting lives stays in docs/product.md; repeated sentences merged).
  // 2026-12-02: email_outbound 1,797 (a Role's title links to its page: background runs recommended Roles without it).
  const bounds: Record<keyof typeof sizes, [number, number]> = {
    web_chat: [4_000, 5_000], email: [3_400, 4_300], email_outbound: [1_300, 1_900], background: [2_500, 3_100],
    voice: [1_500, 1_900], voice_focused: [1_150, 1_450], voice_mock: [950, 1_200],
  };
  for (const [key, size] of Object.entries(sizes) as Array<[keyof typeof sizes, number]>)
    assert.ok(size >= bounds[key][0] && size <= bounds[key][1], `${key}: ${size} chars`);
});

test("legacy texts lose only the sentences that sent the model to read or called the periodic run external discovery", () => {
  assert.doesNotMatch(CAREER_SCHEDULED_WORK, /Use the proactive_career handbook|Read the actual role facts/);
  assert.match(CAREER_SCHEDULED_WORK, /The handbook catalog lets you load a guide/);
  assert.doesNotMatch(CAREER_BACKGROUND_INSTRUCTION, /read them first|external discovery schedule/);
  assert.match(CAREER_BACKGROUND_INSTRUCTION, /cheaper than fresh research; spend only on missing evidence/);
  const invocation = renderCareerBackgroundInvocation(run("career_daily_due", { sourceEvents: [{ sourceKind: "role_closure", sourceId: "c-1", dailySourceId: "d-2" }] }));
  assert.match(invocation, /The source records are facts and references\.$/);
  assert.doesNotMatch(invocation, /corresponding read tools/);
  assert.doesNotMatch(CAREER_CHAT_CORE_SYSTEM_PROMPT, /only external discovery|external recommendations off disables/);
});

test("form answers and onboarding deferral are facts about what was chosen", () => {
  const form = renderEvent(buildFormAnswerEvent({ responses: [formResponse], messageId: 30 }), NOW, "Asia/Seoul");
  assert.match(form, /"지원 검토" \(form 7, revision 2\): 1 of 2 items answered; they pressed "모두 승인"\./);
  assert.match(form, /Files they chose for form 7: resume\.pdf\./);
  const deferred = renderEvent(buildOnboardingDeferredEvent({ selectedOptions: ["open_to_good_opportunities", "part_time_or_coffee_chat"] }), NOW, "Asia/Seoul");
  assert.match(deferred, /이직 생각이 크지 않지만/);
  assert.match(deferred, /파트타임\/커피챗/);
});

test("daily sources are facts: closures without a reason to relay, appointments with their start, every kind's skills in a mixed batch", async () => {
  const { dailySourceScenarios } = await import("@/lib/career/events/builders");
  const closure = buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [{ sourceKind: "process_closure", sourceId: "p-1", dailySourceId: "d-1",
    roleIds: ["role-1"], occurredAt: "2026-11-24T05:00:00Z", summary: "The company ended this existing candidate process. Check its current state and communicate the outcome" }] }), { timeZone: "Asia/Seoul" });
  assert.match(closure.facts.join("\n"), /The company ended the process for role role-1 \(2026-11-24 14:00\) after the person had accepted the introduction\. It gave no reason addressed to them/);
  assert.doesNotMatch(closure.facts.join("\n"), /Check its current state|communicate the outcome/);
  const appointment = buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [{ sourceKind: "appointment", sourceId: "a-1", dailySourceId: "d-2",
    startsAt: "2026-11-26T01:00:00Z", occurredAt: "2026-11-24T15:00:00Z", targetRefs: { meetingScheduleIds: ["a-1"] } }] }), { timeZone: "Asia/Seoul" });
  assert.match(appointment.facts.join("\n"), /An appointment of theirs starts 2026-11-26 10:00/);
  assert.equal(appointment.scenario, "appointment");
  const mixed = run("career_daily_due", { sourceEvents: [{ sourceKind: "appointment", sourceId: "a-1" }, { sourceKind: "talent_selection", sourceId: "s-1", roleIds: ["role-2"] }] });
  assert.equal(buildBackgroundRunEvent(mixed).scenario, "daily");
  assert.deepEqual(dailySourceScenarios(mixed), ["appointment", "talent_selection"]);
  assert.doesNotMatch(renderEvent(closure, NOW, "Asia/Seoul"), /No reply is required/);
});

test("an introduction waiting on the company is a dated fact, and brings its own skills in a mixed batch", async () => {
  const { dailySourceScenarios } = await import("@/lib/career/events/builders");
  const waiting = { sourceKind: "introduction_waiting", sourceId: "rec-9", dailySourceId: "d-9", roleIds: ["role-9"],
    recommendationId: "rec-9", sentAt: "2026-11-21T01:00:00Z", waitingDays: 3, occurredAt: "2026-11-24T01:00:00Z" };
  const event = buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [waiting] }), { timeZone: "Asia/Seoul" });
  assert.equal(event.scenario, "introduction_waiting");
  assert.match(event.facts.join("\n"), /Their introduction for role role-9 reached the company on 2026-11-21 10:00, and as of the 3rd day after it \(Korean calendar days\) the company has made no decision on it\./);
  // Nothing about who looked or how often comes from the source itself.
  assert.doesNotMatch(event.facts.join("\n"), /viewed|opened|times/);
  // A catch-up (the first day after the migration, a missed day) says the days actually waited.
  const late = buildBackgroundRunEvent(run("career_daily_due", { sourceEvents: [{ ...waiting, waitingDays: 5 }] }), { timeZone: "Asia/Seoul" });
  assert.match(late.facts.join("\n"), /as of the 5th day after it \(Korean calendar days\)/);
  const mixed = run("career_daily_due", { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", scheduleKey: "career_check_in" }, waiting] });
  assert.ok(dailySourceScenarios(mixed).includes("introduction_waiting"));
});

test("a /jobs signup whose Harper role has closed says so instead of nothing", () => {
  const event = buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: false,
    entry: { opportunity: { roleTitle: "Backend Engineer", companyName: "Cedar", hasLinkedRole: true, verifiedActiveRoleId: null } as never } });
  assert.match(event.facts.join("\n"), /signed up from the Harper \/jobs posting Backend Engineer at Cedar\. The Harper role behind this posting is no longer open, so Harper cannot recommend them for it;/);
});

test("a /jobs signup from a posting that was taken down says the posting is closed", () => {
  const event = buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: false,
    entry: { opportunity: { roleTitle: "Backend Engineer", companyName: "Cedar", hasLinkedRole: false, postingClosed: true, verifiedActiveRoleId: null } as never } });
  assert.match(event.facts.join("\n"), /posting Backend Engineer at Cedar\..*The posting has been closed \(taken down from \/jobs\)\./);
});

test("a /jobs signup whose Harper role the company paused says it takes no new candidates now", () => {
  const event = buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: false,
    entry: { opportunity: { roleTitle: "Product Manager", companyName: "Mel", hasLinkedRole: true, linkedRoleState: "paused", verifiedActiveRoleId: null } as never } });
  const facts = event.facts.join("\n");
  assert.match(facts, /The company has paused hiring for the Harper role behind this posting, so it takes no new candidates now and Harper cannot recommend them for it; their coming is a request to find opportunities like it\./);
  assert.doesNotMatch(facts, /Harper-connected role \(role|no longer open/);
  assert.ok(!event.targets?.length, "no role to act on");
});

test("a /jobs signup whose Harper role closed asks for opportunities like it, never that role", () => {
  const event = buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: false,
    entry: { opportunity: { roleTitle: "Product Manager", companyName: "Mel", hasLinkedRole: true, linkedRoleState: "closed", verifiedActiveRoleId: null } as never } });
  const facts = event.facts.join("\n");
  assert.match(facts, /The Harper role behind this posting is no longer open, so Harper cannot recommend them for it; their coming is a request to find opportunities like it\./);
  assert.ok(!event.targets?.length, "no role to act on");
});

test("the message with the first search's results follows the first message in chat, with how they came", () => {
  const event = buildBackgroundRunEvent(run(CAREER_FIRST_RECOMMENDATIONS_TRIGGER, { firstMessageRunId: "run-0" }), {
    timeZone: "Asia/Seoul",
    firstContact: { entry: { opportunity: { roleTitle: "Backend Engineer", companyName: "Cedar", hasLinkedRole: true, verifiedActiveRoleId: "role-7" } as never } },
  });
  assert.equal(event.kind, "first_contact");
  assert.equal(event.scenario, "first_recommendations");
  assert.equal(event.channel, "web_chat");
  assert.equal(event.replyExpected, true);
  const text = renderEvent(event, NOW, "Asia/Seoul");
  assert.match(text, /would send what it found in a separate message\. This is that message\./);
  assert.match(text, /with the replies Harper already gave/);
  assert.match(text, /signed up from the Harper \/jobs posting Backend Engineer at Cedar\. It is a Harper-connected role \(role role-7\)\./);
  assert.doesNotMatch(text, /No reply is required/);
  assert.deepEqual(event.targets ?? [], [], "the posting is the first message's subject, not this one's");
});

test("unanswered forms wake Harper with the forms themselves, not as a default run", () => {
  const form = { formId: 81, revision: 2, kind: "form", title: "Company A · Backend Engineer", relatedRefs: [{ type: "role", id: "role-a" }],
    items: [{ id: "salary", label: "What is your expected annual salary?", type: "text", content: { value: "" }, required: true }] };
  const event = buildBackgroundRunEvent({
    id: "run-forms", trigger: "career_form_unanswered", created_at: "2026-11-30T01:00:00Z",
    trigger_payload: { chatSeenAt: "2026-11-30T00:20:00Z", leftAt: "2026-11-30T00:25:00Z",
      unansweredForms: [{ formId: 81, revision: 2, createdAt: "2026-11-30T00:10:00Z", form }] },
  } as unknown as CareerBackgroundRun, { timeZone: "Asia/Seoul" });
  assert.equal(event.kind, "unanswered_forms");
  assert.equal(event.scenario, "delivery_retry");
  const text = renderEvent(event, new Date("2026-11-30T01:00:00Z"), "Asia/Seoul");
  assert.ok(text.includes("What is your expected annual salary?"));
  assert.ok(text.includes("closed 2026-11-30 09:25"));
  assert.ok(text.includes("form 81@2"));
});

test("roles prepared for a /jobs posting without a Harper role reach the first contact as facts", () => {
  const event = buildFirstContactEvent({ channel: "web_chat", signupFinished: true, timeZone: "Asia/Seoul", entry: { opportunity: {
    companyName: "Acme", roleTitle: "Backend Engineer", verifiedActiveRoleId: null, hasLinkedRole: false,
    preparedForPosting: { preparedAt: "2026-11-29T15:00:00Z",
      harperRoles: [{ roleId: "role-h", companyName: "Beta", roleTitle: "Platform Engineer", reason: "same platform work" }],
      publicPostings: [{ roleId: "role-p", companyName: "Gamma", roleTitle: "Server Engineer", location: "Seoul" }] },
  } } });
  const text = renderEvent(event, new Date("2026-11-30T01:00:00Z"), "Asia/Seoul");
  assert.ok(text.includes("chosen for the posting, not for this person"));
  assert.ok(text.includes("Harper-connected: Platform Engineer at Beta (role role-h)"));
  assert.ok(text.includes("Public posting: Server Engineer at Gamma, Seoul (role role-p)"));
});

test("Apply with Harper is an application from its first turn, even behind another message", async () => {
  const { skillsForEvent } = await import("@/lib/career/skills");
  const mention = [{ roleId: "role-2", label: "Cedar · Data" }];
  const none = { firstContact: false, earlyConversation: false };
  for (const event of [
    buildChatMessageEvent({ applyRequest: true, mentionedOpportunities: mention }),
    buildChatMessageEvent({ applyRequest: true, mentionedOpportunities: mention, arrivedWhileWorking: true }),
  ]) {
    assert.equal(event.scenario, "application_draft");
    assert.ok(skillsForEvent(event, none).includes("application"));
  }
  // Without a named opportunity there is nothing to apply to; it reads as the message it is.
  assert.equal(buildChatMessageEvent({ applyRequest: true }).scenario, "chat");
});

test("the button on a company recommended without a posting asks for the way in, with access, application and outreach up front", async () => {
  const { skillsForEvent } = await import("@/lib/career/skills");
  const none = { firstContact: false, earlyConversation: false };
  const company = [{ companyWorkspaceId: "ws-1", label: "Lumen" }];
  const event = buildChatMessageEvent({ applyRequest: true, mentionedCompanies: company });
  assert.equal(event.scenario, "join_company");
  assert.deepEqual(skillsForEvent(event, none), ["opportunity-access", "application", "outreach"]);
  assert.ok(event.facts.some(fact => fact.includes("no posting is chosen") && fact.includes("Lumen (company ws-1)")));
  assert.deepEqual(event.targets, [{ kind: "company", id: "ws-1" }]);
  // Named in a message they wrote, the company is what the message is about, not a request from its button.
  const written = buildChatMessageEvent({ mentionedCompanies: company });
  assert.equal(written.scenario, "chat");
  assert.ok(written.facts.some(fact => fact === "Companies they picked into the message: Lumen (company ws-1)."));
  // A posting named with it is an application.
  assert.equal(buildChatMessageEvent({ applyRequest: true, mentionedCompanies: company, mentionedOpportunities: [{ roleId: "role-2", label: "Lumen · Data" }] }).scenario, "application_draft");
});

test("a 둘러보기 card tells Harper what the card promised and whose words the message is", () => {
  const card = { id: "apply_link", title: "지원하려는 곳 준비", description: "공고 링크만 주세요.", steps: ["공고를 열어요", "맞는 점을 정리해요"], surface: "home" as const };
  const reply = buildChatMessageEvent({ messageId: 7, exploreCard: { ...card, action: "reply" } });
  assert.match(reply.summary, /replied to a 둘러보기 card/);
  assert.ok(reply.facts.some(fact => fact.includes("지원하려는 곳 준비") && fact.includes("2. 맞는 점을 정리해요")));
  assert.ok(reply.refs?.includes("explore card apply_link"));
  const message = buildChatMessageEvent({ exploreCard: { ...card, action: "message" } });
  assert.match(message.summary, /sent its request as their message/);
});

test("a reply and an open document reach Harper as facts beside the open opportunity, without changing what the work is", () => {
  const event = buildChatMessageEvent({
    messageId: 11,
    viewedDocument: { documentId: "doc-7", revision: 3, title: "김하퍼 이력서", kind: "resume", origin: "harper_generated_resume" },
    replyTo: { messageId: 8, role: "assistant", excerpt: "다음 주 화요일 오후 2시에 통화 어떠세요?" },
  });
  assert.equal(event.scenario, "chat");
  assert.deepEqual(event.facts, [
    'Open on their screen when they sent it: the document "김하퍼 이력서" (document doc-7@3, kind resume, origin harper_generated_resume).',
    'They sent it as a reply to your earlier message 8: "다음 주 화요일 오후 2시에 통화 어떠세요?".',
  ]);
  assert.deepEqual(event.refs, ["message 11", "document doc-7@3"]);
  assert.equal(event.targets, undefined);

  const own = buildChatMessageEvent({
    viewedDocument: { documentId: "doc-8", revision: 1, title: "portfolio.pdf", kind: "document", origin: null },
    replyTo: { messageId: 5, role: "user", excerpt: "" },
  });
  assert.deepEqual(own.facts, [
    'Open on their screen when they sent it: the document "portfolio.pdf" (document doc-8@1, kind document).',
    "They sent it as a reply to their own earlier message 5.",
  ]);

  // 수정 on 원하는 조건: the message is about their criteria.
  const brief = buildChatMessageEvent({ messageId: 12, aboutBrief: true });
  assert.equal(brief.scenario, "chat");
  assert.deepEqual(brief.facts, [
    "They wrote it from a button that asks you to change their criteria: the search brief in USER.md, which their 원하는 조건 page shows.",
  ]);
});
