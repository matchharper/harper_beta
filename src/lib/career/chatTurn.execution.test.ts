import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";

// Execute the real turn, substituting external reads/provider/writer boundaries.
// A response hydration failure must not strand an already delivered invocation.
function fixture(reply = "Hello", options: { harper?: boolean; readMessageIds?: number[]; progress?: string[]; dependencies?: Record<string, any> } = {}) {
  const { readMessageIds } = options;
  const events: string[] = [];
  const harperRequests: any[] = [];
  const finished: Record<string, unknown>[] = [];
  const providerMessages: any[][] = [];
  const progressResults: unknown[] = [];
  let profileReads = 0;
  const source = { id: 1, user_id: "owner", conversation_id: "conversation", role: "user", content: "hi", message_type: "chat", payload: {} };
  const setting = { is_onboarding_done: true, preferred_locale: "ko" };
  const admin: any = { from: () => {
    const q: any = { update: () => { events.push("conversation-updated"); return q; }, eq: () => q,
      then: (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve) };
    return q;
  } };
  const identity = (value: unknown) => value;
  const empty = async () => null;
  const dependencies: Record<string, any> = {
    withCareerPromptReadCache: (_admin: unknown, _user: string, work: () => unknown) => work(),
    readCareerPromptValue: (_user: string, _key: string, load: () => unknown) => load(),
    stripPostgresUnsafeChars: identity, sanitizeSingleLineDbText: identity,
    readCareerSourceTextChatModel: () => undefined, recordsCareerRequestChoices: () => false,
    careerTextChatModelRecord: (model: string) => ({ careerTextChatModel: model }), resolveCareerTextChatModel: () => ({ model: "fixture" }),
    getLlmChatProviderForModel: () => "anthropic",
    // The source records no request choices, so the turn reads the conversation's last ones (none here).
    readCareerConversationChoicePayload: async () => undefined,
    fetchActiveTalentGmailIntegration: empty, fetchRecentMessagesWithSummary: async () => [source],
    getActiveOpportunityRun: empty, fetchTalentCompanyContactContext: empty, readCareerCapabilityCoaching: empty,
    isCareerCapabilityTurn: () => true,
    fetchTalentStructuredProfile: async () => { profileReads++; return { talentUser: {} }; },
    fetchTalentUserProfile: async () => ({}), fetchTalentContextPromptSnapshot: async () => ({ allBriefs: [], memories: [] }),
    buildTalentMemoryRetrievalQuery: () => "", fetchLatestTalentActivityEvent: empty,
    fetchCareerEntrySource: async () => ({ intentSummary: null, opportunityContext: null }), fetchPendingOpportunityFeedbackPromptContext: empty,
    fetchRecentTalentActivitySummaries: async () => [], fetchRecentRecommendedOpportunitiesForPrompt: async () => [],
    hasActiveConversationCompletedOpportunityRun: async () => false,
    buildTalentProfileContext: () => "unchanged profile", formatRecentRecommendedOpportunitiesForPrompt: () => "",
    projectBriefsToLegacyInsights: () => ({}), renderTalentContextPrompt: () => "unchanged memory",
    getCareerCapabilityMode: () => "progressive", TALENT_INTERVIEW_FINAL_STEP: 10,
    formatTalentMessageContentForLlmPrompt: (row: any) => row.content,
    formatTalentMessageContentForModel: (row: any) => row.content,
    fitCareerHistoryToModel: (input: any) => ({ messages: input.messages, omitted: 0 }),
    countUserChatTurns: async () => 0,
    formatTalentConversationReferencesForLlm: () => "",
    resolveCareerChatTools: () => ({ tools: [], toolNames: [], stopAfterToolNames: [] }),
    normalizeTalentEngagementTypes: () => [], normalizeTalentPeriodicIntervalDays: () => 7,
    normalizeTalentRecommendationBatchSize: () => 10, serializeOpportunityRun: () => null,
    buildCareerConversationPromptPlan: () => ({ isOnboardingActive: false, promptBlocks: [] }),
    prepareCareerAgentTurn: async (input: any) => (input.harperTurn && events.push("harper-turn-passed"), { claimId: "claim", replyId: "message:1",
      runtime: { abortSignal: undefined, options: readMessageIds ? { inputInbox: { messageIds: () => readMessageIds, eventIds: () => [] } } : {}, resolveStep: () => undefined,
      },
      getCompletionPayload: () => ({ replyId: "message:1" }),
      complete: async () => { events.push("completed"); }, release: async () => { events.push("released"); },
    }),
    createCareerAssistantMessageWriter: async () => ({ start: async () => null,
      finish: async (content: string, _logs: string[], payload: Record<string, unknown>) => { events.push("persisted"); finished.push(payload); return { id: 2, content }; },
      interrupt: async () => null, readPlan: () => [], readApplicationCheck: () => false,
      applicationCheck: async () => null, logs: async () => null, plan: async () => null,
      progress: async () => null, delta: async () => null, preface: async () => ({ message: null, activity: null }),
    }),
    runCareerChatAssistantStream: async () => reply,
    runCareerChatAssistant: async (input: any) => {
      providerMessages.push(input.messages);
      for (const text of options.progress ?? []) progressResults.push(await input.onAssistantMessage?.(text));
      return reply;
    },
    readCareerDelegatedEvents: async () => [], normalizeNoMessageContent: (text: string) => text,
    resolveTalentOnboardingCompletion: () => ({ completed: false }),
    stripTalentOnboardingCompletionMarker: identity, ensureStandalonePostingLinksInText: identity,
    stripOpportunityRunMarkers: identity, stripCareerReengagementActions: identity,
    toTalentMessageResponse: identity, toTalentContextResponse: identity,
    commitDeliveredProcessClosureNotices: async () => { events.push("notices-committed"); },
    fetchTalentSetting: async () => { events.push("response-setting-read"); return setting; },
    fetchAllTalentContexts: async () => { events.push("response-brief-read"); return []; },
    fetchTalentContextsUpdatedAt: async () => { events.push("response-updated-at-read"); return null; },
    hydrateMockInterviewOffers: async (args: any) => { events.push("response-preview-read"); return args.messages; },
    extractPostingRoleIdsFromText: () => [],
    readUnshownReviewFormIds: async () => [], withFormMarkers: identity,
    CareerReplyContinuation: class extends Error {},
    // Harper runtime boundaries (harper/*): these tests cover the previous runtime unless they ask for Harper.
    isHarperRuntime: () => options.harper === true,
    readCareerConversationVersion: () => "professional",
    readCareerRecommendationPace: () => "fast",
    readCareerDecisionsModel: () => undefined,
    readCareerPromptExperiment: () => undefined,
    harperChannelForTurn: () => "web_chat",
    HARPER_NO_REPLY_MARKER: "[[NO_REPLY]]",
    applyHarperCoachingCardAction: async () => [],
    buildHarperChatTurnRequest: async (facts: any) => {
      events.push("harper-request");
      harperRequests.push(facts);
      return { channel: "web_chat", runKind: "chat", event: { kind: "user_message", scenario: "chat", channel: "web_chat", summary: "s", facts: [], replyExpected: true },
        locale: facts.locale, timeZone: "Asia/Seoul", requestTime: new Date(), onboardingActive: false, userChatTurnCount: 1 };
    },
    prepareHarperInput: async () => { events.push("harper-input"); return { blocks: [{ key: "harper", text: "You are Harper.", cacheable: true }], tools: [], toolNames: [] }; },
    executeHarperTool: async (name: string) => { events.push(`harper-tool:${name}`); return {}; },
    rearmMailWaits: async () => { events.push("mail-waits-rearmed"); },
    HarperRuntime: class {},
    ...options.dependencies,
  };
  const compiledModule = { exports: {} as typeof import("./chatTurn") };
  vm.runInNewContext(ts.transpileModule(readFileSync("src/lib/career/chatTurn.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: compiledModule, exports: compiledModule.exports, crypto: globalThis.crypto, Date,
    process: { env: { NODE_ENV: "test" } },
    console: { ...console, info() {} }, require: () => new Proxy({}, { get: (_, key) => dependencies[String(key)] }),
  });
  const args: any = { admin, userId: "owner", conversationId: "conversation", existingSourceMessage: source,
    initialConversation: { id: "conversation" }, initialSetting: setting, onLiveMessage() {},
    onArtifactMessage: () => events.push("delivered"), scheduleAfter() {},
  };
  return { ...compiledModule.exports, args, events, finished, harperRequests, providerMessages, progressResults, source, profileReads: () => profileReads };
}

test("execution-only turn persists and delivers the original reply without hydrating an unused response", async () => {
  const f = fixture();
  assert.equal(await f.executeCareerChatTurn(f.args), undefined);
  for (const event of ["persisted", "delivered", "notices-committed", "conversation-updated", "completed", "released"])
    assert.ok(f.events.includes(event), event);
  assert.ok(!f.events.some(event => event.startsWith("response-")));
  assert.equal(f.profileReads(), 1);
});

test("HTTP callers still receive the fully hydrated response", async () => {
  const f = fixture();
  const result = await f.runCareerChatTurn(f.args);
  assert.equal(result.assistantMessage?.content, "Hello");
  assert.ok(result.talentProfile);
  assert.ok(f.events.includes("response-setting-read"));
  assert.ok(f.events.includes("response-preview-read"));
  assert.equal(f.profileReads(), 2);
});

test("artifact-only execution completes without a response profile read", async () => {
  const f = fixture("");
  assert.equal(await f.executeCareerChatTurn(f.args), undefined);
  assert.ok(f.events.includes("completed"));
  assert.ok(f.events.includes("released"));
  assert.ok(!f.events.some(event => event.startsWith("response-")));
});

for (const branch of ["no-message", "suppressed-delivery"]) test(`${branch} execution completes without hydrating a response`, async () => {
  const f = fixture(branch === "no-message" ? "" : "Hello");
  if (branch === "no-message") f.args.noMessageMarker = "NO_MESSAGE";
  else f.args.shouldInsertAssistantMessage = async () => false;
  assert.equal(await f.executeCareerChatTurn(f.args), undefined);
  assert.ok(f.events.includes("completed"));
  assert.ok(f.events.includes("released"));
  assert.ok(!f.events.some(event => event.startsWith("response-")));
});

test("images that arrived with an email are shown with that email only", async () => {
  const f = fixture();
  const image = { path: "owner/email-inbound/inbound/1-IMG.png", name: "IMG.png" };
  await f.executeCareerChatTurn({ ...f.args, onLiveMessage: undefined, adapter: {
    sourceMessage: f.source, sourceImages: [image],
    adaptPromptBlocks: (blocks: unknown) => blocks, adaptTools: (selection: unknown) => selection,
    executeTool: async () => ({}), persistAssistant: async ({ content }: any) => ({ id: 2, content }),
  } });
  const messages = f.providerMessages.at(-1)!;
  assert.equal(JSON.stringify(messages.filter(message => message.careerImages).map(message => [message.content, message.careerImages])),
    JSON.stringify([["hi", [image]]]));
});

test("an email reply sends the text it ends with; words written beside its tool calls are held back", async () => {
  const emailReply = async (reply: string, progress: string[]) => {
    const f = fixture(reply, { progress });
    const persisted: string[] = [];
    await f.executeCareerChatTurn({ ...f.args, onLiveMessage: undefined, adapter: {
      sourceMessage: f.source, adaptPromptBlocks: (blocks: unknown) => blocks, adaptTools: (selection: unknown) => selection,
      executeTool: async () => ({}), persistAssistant: async ({ content }: any) => { persisted.push(content); return { id: 2, content }; },
    } });
    return { persisted, held: f.progressResults };
  };
  // 2026-12-09: a note to itself and a chat-style progress line written beside calls went out at the top of emails.
  const held = await emailReply("제출 전에 확인해 주세요.", ["Key facts to keep before context clears: …"]);
  assert.deepEqual(held.persisted, ["제출 전에 확인해 주세요."]);
  // The loop tells the next step that those words were not sent (talentOnboarding/llm.ts HELD_TEXT_FACT).
  assert.deepEqual(held.held, ["held"]);
  assert.deepEqual((await emailReply("Hello", [])).persisted, ["Hello"]);
});

test("Harper runtime: the turn hands its request to the claimed reply and keeps the same persistence", async () => {
  const f = fixture("Hello", { harper: true });
  assert.equal(await f.executeCareerChatTurn(f.args), undefined);
  assert.ok(f.events.includes("harper-request"));
  assert.ok(f.events.includes("harper-turn-passed"), "the claimed reply builds its input from the Harper request");
  // A claimed reply builds its own Harper input after the claim; the turn does not build a second one.
  assert.ok(!f.events.includes("harper-input"));
  for (const event of ["persisted", "delivered", "notices-committed", "completed", "released"]) assert.ok(f.events.includes(event), event);
});

test("Harper runtime: an early chat reply judges Gmail from the sign-in address, though the legacy profile is not read", async () => {
  // 12/3-12/7: Harper turns stopped reading the legacy profile, the Gmail fact got no address, and every
  // gmail.com signup was told their mailbox could not connect. gmailOffer.test.ts injects the Google check.
  const gmailAddresses: unknown[] = [];
  const f = fixture("Hello", { harper: true, dependencies: {
    EARLY_USER_MESSAGE_COUNT: 3,
    fetchTalentUserProfile: async () => ({ email: "person@gmail.com" }),
    readGmailOfferFacts: async (args: { email?: string | null }) => {
      gmailAddresses.push(args.email);
      return ["Gmail is not connected. Their sign-in address is a Google mailbox."];
    },
  } });
  await f.executeCareerChatTurn(f.args);
  assert.deepEqual(gmailAddresses, ["person@gmail.com"]);
  assert.equal(f.harperRequests.length, 1);
  assert.ok(f.harperRequests[0].extraFacts.includes("Gmail is not connected. Their sign-in address is a Google mailbox."));
  assert.equal(f.profileReads(), 0, "the legacy structured profile stays unread on a Harper turn");
});

test("an empty reply is marked unprompted only when its turn read no message from the person", async () => {
  for (const [ids, unprompted] of [[[], true], [[1], false], [undefined, false]] as const) {
    const f = fixture("", { readMessageIds: ids as number[] | undefined });
    await f.executeCareerChatTurn(f.args);
    assert.equal(f.finished.length, 1);
    assert.equal(f.finished[0].workUnprompted, unprompted ? true : undefined, JSON.stringify(ids));
  }
  const spoken = fixture("Hello", { readMessageIds: [] });
  await spoken.executeCareerChatTurn(spoken.args);
  assert.equal(spoken.finished[0].workUnprompted, undefined, "a reply with text is never hidden");
});
