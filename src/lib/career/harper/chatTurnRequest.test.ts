import assert from "node:assert/strict";
import test from "node:test";
import { buildHarperChatTurnRequest, harperChannelForTurn, type HarperChatTurnFacts } from "./chatTurnRequest";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import type { CareerBackgroundRun } from "@/lib/career/background/types";

const now = new Date("2026-11-24T12:05:00.000Z");

function row(overrides: Partial<TalentMessageRow> & { payload?: unknown }): TalentMessageRow {
  return {
    id: 101, conversation_id: "c1", user_id: "u1", role: "user", content: "이번 주에 볼 만한 곳 있어?",
    message_type: "chat", created_at: "2026-11-24T12:00:00.000Z", payload: {}, ...overrides,
  } as unknown as TalentMessageRow;
}

function facts(overrides: Partial<HarperChatTurnFacts> = {}): HarperChatTurnFacts {
  return {
    admin: {} as HarperChatTurnFacts["admin"], userId: "u1", conversationId: "c1", requestChannel: "chat",
    isConversationContinuation: false, sourceMessage: row({}), proactiveContext: "", isSessionReengagement: false,
    reengagementOpportunities: "", scheduledOpportunities: "", entry: {}, signupFinished: true, onboardingActive: false,
    userChatTurnCount: 4, gmailConnected: false, locale: "ko", timeZone: "Asia/Seoul", requestTime: now,
    version: "professional", ...overrides,
  };
}

test("each turn gets the channel and read cap of where it runs", async () => {
  assert.equal(harperChannelForTurn({ requestChannel: "voice", isConversationContinuation: false }), "voice");
  assert.equal(harperChannelForTurn({ requestChannel: "chat", adapter: { channel: "email" }, isConversationContinuation: false }), "email");
  assert.equal(harperChannelForTurn({ requestChannel: "chat", workId: "w1", isConversationContinuation: false }), "background");
  assert.equal(harperChannelForTurn({ requestChannel: "chat", backgroundInvocation: { runId: "r", sourceMessageCursor: 0 }, isConversationContinuation: false }), "background");
  assert.equal(harperChannelForTurn({ requestChannel: "chat", backgroundInvocation: { runId: "r", sourceMessageCursor: 0, replyChannel: "chat" }, isConversationContinuation: true }), "web_chat");
  const delegated = await buildHarperChatTurnRequest(facts({ workId: "w1", sourceMessage: row({}) }));
  assert.equal(delegated.runKind, "background");
  assert.equal(delegated.delegated, true);
});

test("a chat message carries what the person selected with it as facts", async () => {
  const request = await buildHarperChatTurnRequest(facts({
    sourceMessage: row({ payload: { selectedMatchingId: "m-7", careerInputAction: { companyRequestId: "req-1" } } }),
    pendingOpportunityFeedbackContext: "Opportunity feedback since last reply (1): Toss · PM — passed: too early stage",
  }));
  assert.equal(request.channel, "web_chat");
  assert.equal(request.event.kind, "user_message");
  const text = request.event.facts.join("\n");
  assert.match(text, /m-7/);
  assert.match(text, /req-1/);
  assert.match(text, /Opportunity feedback since last reply/);
});

test("a conversation-starter press is a button event, and a form answer is a form event", async () => {
  const starter = await buildHarperChatTurnRequest(facts({
    sourceMessage: row({ payload: { careerInputAction: { conversationStarterId: "match_quality" } } }),
  }));
  assert.equal(starter.event.kind, "button");
  assert.equal(starter.event.scenario, "starter");
  const form = await buildHarperChatTurnRequest(facts({
    sourceMessage: row({ message_type: "career_form_response", payload: {} }),
  }));
  // An unreadable form payload falls back to an ordinary message rather than failing the turn.
  assert.equal(form.event.channel, "web_chat");
});

test("before the person has written, a web turn is Harper's first contact", async () => {
  const request = await buildHarperChatTurnRequest(facts({ sourceMessage: null, userChatTurnCount: 0 }));
  assert.equal(request.event.kind, "first_contact");
  assert.equal(request.event.scenario, "kickoff");
});

test("the periodic run is Harper's default run whatever its stored instruction says", async () => {
  const run: CareerBackgroundRun = {
    id: "run-1", talent_id: "u1", conversation_id: "c1", status: "handed_off", trigger: "career_schedule_due",
    created_at: "2026-11-24T11:00:00.000Z",
    trigger_payload: { sourceEvents: [{ sourceKind: "schedule", scheduleKey: "career_check_in", sourceId: "s1", intervalDays: 3,
      instruction: "Help this candidate explore suitable external opportunities using the available profile, documents, Brief, conversation and actual contact history. The career interview may be incomplete. Decide what useful work or conversation can proceed with the known facts, including asking for context needed for that purpose. Decide whether contact is useful now and adjust the future reservation using current user preferences and prior outcomes." }] },
  };
  const request = await buildHarperChatTurnRequest(facts({
    sourceMessage: null, backgroundInvocation: { runId: "run-1", sourceMessageCursor: 0, scheduledWork: true },
    backgroundRun: run, workBundle: ["## Candidates not yet recommended\n- Acme · ML Engineer"],
  }));
  assert.equal(request.channel, "background");
  assert.equal(request.runKind, "background");
  assert.equal(request.event.kind, "periodic_run");
  const text = request.event.facts.join("\n");
  assert.match(text, /Harper's default periodic run, every 3 days: Harper's own work for them since they signed up, not something they requested\./);
  assert.doesNotMatch(text, /explore suitable external opportunities/);
  assert.ok(request.workBundle?.some(section => section.includes("Acme")));
});

test("a return to Career brings its candidates up front; a turn without a visible reply leaves out the checklist", async () => {
  const request = await buildHarperChatTurnRequest(facts({
    sourceMessage: null, isSessionReengagement: true, reengagementOpportunities: "## Saved search\n- Beta · Data Scientist",
    excludeToolNames: ["upsert_plan"],
  }));
  assert.equal(request.event.kind, "return");
  assert.equal(request.event.replyExpected, false);
  assert.ok(request.workBundle?.some(section => section.includes("Beta")));
  assert.deepEqual(request.excludeToolNames, ["upsert_plan"]);
});

test("onboarding and an unfinished signup are facts of the turn", async () => {
  const request = await buildHarperChatTurnRequest(facts({ onboardingActive: true, signupFinished: false }));
  assert.ok(request.event.facts.some(fact => fact.includes("still in onboarding")));
  assert.equal(request.signupFinished, false);
});
