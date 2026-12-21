import assert from "node:assert/strict";
import test from "node:test";
import { buildHarperChatTurnRequest, harperChannelForTurn, type HarperChatTurnFacts } from "./chatTurnRequest";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import type { CareerBackgroundRun } from "@/lib/career/background/types";
import { CAREER_DEV_SKILL } from "../devSkill";
import { prepareHarperInput } from "./input";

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

test("the dev button loads its skill into actual model input only for the selected web request", async () => {
  const selected = row({ payload: { careerDevSkill: CAREER_DEV_SKILL } });
  const makeInput = async (overrides: Partial<HarperChatTurnFacts>) => {
    const request = await buildHarperChatTurnRequest(facts({ userChatTurnCount: 20, ...overrides }));
    const input = await prepareHarperInput({ ...request, admin: {} as HarperChatTurnFacts["admin"],
      userId: "u1", conversationId: "c1", workspaceText: "Synthetic user context." });
    return { request, input, text: input.blocks.map(block => block.text).join("\n") };
  };
  const ordinary = await makeInput({ sourceMessage: row({ content: `Use ${CAREER_DEV_SKILL}` }) });
  assert.ok(!ordinary.input.skills.includes(CAREER_DEV_SKILL));
  assert.ok(!ordinary.text.includes(`<skill name="${CAREER_DEV_SKILL}"`));
  const pressed = await makeInput({ sourceMessage: selected });
  assert.ok(pressed.input.skills.includes(CAREER_DEV_SKILL));
  assert.ok(pressed.text.includes(`<skill name="${CAREER_DEV_SKILL}"`));
  assert.ok(!pressed.input.blocks.find(block => block.key === "skills_index")?.text.includes(CAREER_DEV_SKILL));
  const resumed = await makeInput({ sourceMessage: selected, event: pressed.request.event });
  assert.ok(resumed.input.skills.includes(CAREER_DEV_SKILL));
  const batched = await makeInput({ sourceMessage: row({}), inboxMessages: [row({}), selected] });
  assert.ok(batched.input.skills.includes(CAREER_DEV_SKILL));
  const next = await makeInput({ sourceMessage: row({ id: 102, content: "다른 질문이 있어" }) });
  assert.ok(!next.input.skills.includes(CAREER_DEV_SKILL));
  for (const overrides of [{ requestChannel: "voice" as const }, { adapter: { channel: "email" as const } }, { workId: "w1" }]) {
    assert.ok(!(await makeInput({ sourceMessage: selected, ...overrides })).input.skills.includes(CAREER_DEV_SKILL));
  }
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

test("a queued chat message reads the message it replies to and the open document from its stored payload", async () => {
  const request = await buildHarperChatTurnRequest(facts({
    sourceMessage: row({ payload: {
      viewedDocument: { documentId: "doc-7", revision: 3, title: "김하퍼 이력서", kind: "resume", origin: "harper_generated_resume" },
      replyTo: { messageId: 8, role: "assistant", excerpt: "다음 주 화요일 오후 2시에 통화 어떠세요?" },
      aboutBrief: true,
    } }),
  }));
  const text = request.event.facts.join("\n");
  assert.match(text, /They wrote it from a button that asks you to change their criteria: the search brief in USER\.md/);
  assert.match(text, /Open on their screen when they sent it: the document "김하퍼 이력서" \(document doc-7@3, kind resume, origin harper_generated_resume\)\./);
  assert.match(text, /They sent it as a reply to your earlier message 8: "다음 주 화요일 오후 2시에 통화 어떠세요\?"\./);
  assert.ok(request.event.refs?.includes("document doc-7@3"));
  assert.equal(request.event.scenario, "chat");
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

test("an answer to an application's form brings the application skill; another form's answer doesn't", async () => {
  const ROLE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const answer = (items: unknown[], relatedRefs: unknown[]) => row({ message_type: "career_form_response", payload: {
    formId: 100, revision: 2, actionId: "approve", requestId: "r-100-2", values: { apply_postings: [ROLE] },
    formSnapshot: { formId: 100, revision: 2, kind: "form", title: "Acme — application review", relatedRefs, items },
  } as unknown as TalentMessageRow["payload"] });
  const postings = { id: "apply_postings", label: "Postings", type: "multiselect", content: { options: [{ id: ROLE, label: "Acme — Engineer" }], value: [ROLE] } };
  const approval = await buildHarperChatTurnRequest(facts({ sourceMessage: answer([postings], [{ type: "role", id: ROLE }]) }));
  assert.equal(approval.event.kind, "form_answer");
  assert.ok(approval.skillExtras?.includes("application"));
  const other = await buildHarperChatTurnRequest(facts({ sourceMessage: answer([{ id: "q", label: "Anything else?", type: "text", content: { value: "" } }], []) }));
  assert.equal(other.event.kind, "form_answer");
  assert.ok(!other.skillExtras?.includes("application"));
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

test("a default run for someone who left the signup form knows the posting they came for", async () => {
  const run: CareerBackgroundRun = {
    id: "run-2", talent_id: "u1", conversation_id: "c1", status: "handed_off", trigger: "career_schedule_due",
    created_at: "2026-12-10T23:30:00.000Z",
    trigger_payload: { sourceEvents: [{ sourceKind: "schedule", scheduleKey: "career_check_in", sourceId: "s1", intervalDays: 3,
      signupContact: { run: 1, of: 2 } }] },
  };
  const entry = { opportunityContext: { entryOpportunity: { companyName: "Acme", roleTitle: "Backend Engineer", verifiedActiveRoleId: null, hasLinkedRole: false } } };
  const unfinished = await buildHarperChatTurnRequest(facts({
    sourceMessage: null, userChatTurnCount: 0, signupFinished: false, entry,
    backgroundInvocation: { runId: "run-2", sourceMessageCursor: 0, scheduledWork: true }, backgroundRun: run,
  }));
  const text = unfinished.event.facts.join("\n");
  assert.match(text, /They signed up from the Harper \/jobs posting Backend Engineer at Acme\. No Harper role is behind this posting/);
  assert.match(text, /this is run 1/);
  const finished = await buildHarperChatTurnRequest(facts({
    sourceMessage: null, entry, backgroundInvocation: { runId: "run-2", sourceMessageCursor: 0, scheduledWork: true }, backgroundRun: run,
  }));
  assert.doesNotMatch(finished.event.facts.join("\n"), /\/jobs posting/);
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
