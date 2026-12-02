import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { isAshleyInboxMail, mailStartedHarperToolNames, mailStartedToolNames } from "../mailStartedTurn";

/** Exercise the actual orchestration with isolated DB/provider boundaries.
 * SQL locking and idempotency are exercised separately in database.test.ts. */
function fixture(options: { busy?: boolean; fail?: boolean | "first"; successor?: boolean; failure?: any; waitUntil?: string; ashleyMail?: boolean; harper?: boolean; feedbackTurn?: Record<string, unknown> } = {}) {
  const calls: Array<{ name: string; args: any }> = [];
  const reads: string[] = [];
  const turns: any[] = [];
  const invocations = ["first", "second"].map((id, index) => ({ id, user_id: "owner", conversation_id: "conversation",
    kind: "career_invocation", parent_id: null, status: "ready", request: { source_message_id: index + 1, input_message_ids: [index + 1] },
    provider_refs: options.waitUntil ? { failures: { count: 1, nextAttemptAt: options.waitUntil } } : {} }));
  const failureNotices: any[] = [];
  const completionEmails: string[] = [];
  const sources = [1, 2].map(id => ({ id, user_id: "owner", conversation_id: "conversation", role: "user", content: `Input ${id}`,
    ...(options.ashleyMail ? { message_type: "mail", payload: { via: "ashley_inbox" } } : {}) }));
  const admin = {
    from(table: string) {
      reads.push(table);
      let id: unknown;
      const query: any = { select: () => query, eq: (key: string, value: unknown) => { if (key === "id") id = value; return query; },
        maybeSingle: async () => ({ error: null, data: table === "talent_messages" ? sources.find(source => source.id === id) : invocations.find(invocation => invocation.id === id) }) };
      return query;
    },
    async rpc(name: string, args: any) {
      calls.push({ name, args });
      if (name === "claim_career_inbox") return { data: { accepted: !options.busy, state: { handbooks: [], completedReplyIds: {} } }, error: null };
      if (name === "finish_career_invocation") return { data: options.successor && args.p_invocation_id === "first" ? "second" : null, error: null };
      if (name === "claim_career_invocations") throw new Error("Unexpected queue publication while the immediate executor can continue");
      if (name === "record_career_invocation_failure") return { data: options.failure ?? { state: "retry", count: 1, retryAfterSeconds: 15 }, error: null };
      return { data: true, error: null };
    },
  };
  class ControlError extends Error {}
  const dependencies: Record<string, unknown> = {
    ownsCareerExecution: () => true,
    readCareerInbox: async () => ({ messages: [], deliveredIds: [], completed: false }),
    claimCareerChatInputs: async () => undefined,
    readCareerInboxContext: async (_scope: unknown, id: string) => ({
      inbox: { messages: [], deliveredIds: [], completed: false },
      context: { setting: { is_onboarding_done: true, invocationId: id }, conversation: { id: "conversation" }, gmail: null, summary: null, messages: [] },
    }),
    readBrowserControlReturns: async () => "",
    isAshleyInboxMail, mailStartedToolNames, mailStartedHarperToolNames,
    opportunityFeedbackTurnOptions: async () => options.feedbackTurn ?? null,
    scheduleCareerCompletionEmail: async (_scope: unknown, id: string, trigger: string) => { completionEmails.push(`${id}:${trigger}`); },
    inheritWorkCompletionEmail: async () => false,
    isHarperRuntime: () => options.harper === true,
    resolveHarperTools: () => ({ names: ["read", "write", "message", "contact_company", "browser", "send_as_user", "delegate", "upsert_opportunities", "schedule"] }),
    careerChatToolNames: () => ["read_profile", "suggest_form", "contact_company", "apply_to_internal_role", "use_browser", "write_email", "manage_work"],
    TALENT_TOOL_NAMES: { CONTACT_COMPANY: "contact_company", APPLY_TO_INTERNAL_ROLE: "apply_to_internal_role", USE_BROWSER: "use_browser", WRITE_EMAIL: "write_email", MANAGE_WORK: "manage_work" },
    careerCheckpointIsReady: async () => true,
    createCareerInvocationActivity: () => ({ start: async () => {}, record() {}, checkpoint: async () => {}, flush: async () => {} }),
    CareerReplyContinuation: ControlError, CareerTurnCancelled: class extends Error {}, CareerAgentReplyUnavailable: class extends Error {},
    CareerInvocationRetryLater: class extends Error {
      constructor(readonly retryAfterSeconds: number, cause?: unknown) { super(cause instanceof Error ? cause.message : "retry later"); }
    },
    recordCareerTurnFailure: async (_scope: unknown, failure: unknown) => { failureNotices.push(failure); },
    runCareerChatTurn: async () => { throw new Error("Durable invocation must not build an unused HTTP response"); },
    executeCareerChatTurn: async (args: any) => {
      turns.push(args);
      if (options.fail === true || options.fail === args.inboxId) throw new Error("Preparation unavailable");
      await args.onAgentTurnStarted(args.claimedInbox.claimId);
      args.onInvocationCompleted(options.successor && args.inboxId === "first" ? "second" : null);
    },
  };
  const compiledModule = { exports: {} as typeof import("./invocations") };
  vm.runInNewContext(ts.transpileModule(readFileSync("src/lib/career/work/invocations.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: compiledModule, exports: compiledModule.exports, crypto: globalThis.crypto, Date, console,
    require: () => new Proxy({}, { get: (_, key) => dependencies[String(key)] }),
  });
  const scope = { admin: admin as any, userId: "owner", conversationId: "conversation" };
  return { ...compiledModule.exports, scope, calls, reads, turns, failureNotices, completionEmails, retryLater: dependencies.CareerInvocationRetryLater as any,
    delivery: { initialInvocation: invocations[0] as any, initialSourceMessage: sources[0] as any,
      initialSetting: { is_onboarding_done: true } as any, initialConversation: { id: "conversation" } as any } };
}

test("idle input reuses admission reads, obtains one claim and runs without publishing a queue job", async () => {
  const f = fixture();
  await f.processCareerInvocation(f.scope, "first", f.delivery);
  assert.equal(f.turns.length, 1);
  assert.deepEqual(f.reads, [], "neither the invocation nor source is read again");
  assert.equal(f.calls.filter(call => call.name === "claim_career_inbox").length, 1);
  assert.equal(f.calls.filter(call => call.name === "finish_career_invocation").length, 0);
  assert.equal(f.calls.filter(call => call.name === "release_career_agent_turn").length, 0);
  assert.ok(!f.calls.some(call => call.name === "claim_career_invocations"));
  assert.deepEqual(f.completionEmails, ["first:completed"]);
});

test("a busy conversation does not enter preparation or start another model", async () => {
  const f = fixture({ busy: true });
  assert.equal(await f.processCareerInvocation(f.scope, "first", f.delivery), false);
  assert.equal(f.turns.length, 0);
  assert.deepEqual(f.calls.map(call => call.name), ["claim_career_inbox"]);
});

test("the completion/admission race continues the successor directly without a competing queue executor", async () => {
  const f = fixture({ successor: true });
  await f.processCareerInvocation(f.scope, "first", f.delivery);
  assert.deepEqual(f.turns.map(turn => turn.existingSourceMessage.id), [1, 2]);
  assert.equal(f.turns[0].initialSetting.invocationId, "first");
  assert.equal(f.turns[1].initialSetting.invocationId, "second", "successors refresh server facts");
  assert.deepEqual(f.reads, ["talent_external_operations", "talent_messages"]);
  assert.equal(f.calls.filter(call => call.name === "release_career_agent_turn").length, 0);
});

test("a failed preparation releases its own claim without completing the admitted input", async () => {
  const f = fixture({ fail: true });
  await assert.rejects(f.processCareerInvocation(f.scope, "first", f.delivery), /Preparation unavailable/);
  const claim = f.calls.find(call => call.name === "claim_career_inbox")!.args.p_claim_id;
  assert.equal(f.calls.find(call => call.name === "release_career_agent_turn")!.args.p_claim_id, claim);
  assert.ok(!f.calls.some(call => call.name === "finish_career_invocation"));
});

test("a failed attempt is counted on the invocation and retried after its wait", async () => {
  const f = fixture({ fail: true, failure: { state: "retry", count: 2, retryAfterSeconds: 60 } });
  const error: any = await f.processCareerInvocation(f.scope, "first", f.delivery).catch(caught => caught);
  assert.ok(error instanceof f.retryLater);
  assert.equal(error.retryAfterSeconds, 60);
  assert.match(error.message, /Preparation unavailable/);
  const record = f.calls.find(call => call.name === "record_career_invocation_failure")!;
  const { p_attempt_started_at, ...identity } = record.args;
  assert.ok(Number.isFinite(Date.parse(p_attempt_started_at)));
  assert.deepEqual(JSON.parse(JSON.stringify(identity)), { p_user_id: "owner", p_conversation_id: "conversation", p_invocation_id: "first", p_error: "Preparation unavailable" });
  assert.equal(f.failureNotices.length, 0);
});

test("a duplicate failure defers delivery and a saved reply continues the next inbox", async () => {
  const deferred = fixture({ fail: true, failure: { state: "deferred", retryAfterSeconds: 7 } });
  const error: any = await deferred.processCareerInvocation(deferred.scope, "first", deferred.delivery).catch(caught => caught);
  assert.ok(error instanceof deferred.retryLater);
  assert.equal(error.retryAfterSeconds, 7);
  assert.equal(deferred.failureNotices.length, 0);

  const recovered = fixture({ fail: "first", failure: { state: "recovered", nextInvocationId: "second" } });
  await recovered.processCareerInvocation(recovered.scope, "first", recovered.delivery);
  assert.deepEqual(recovered.turns.map(turn => turn.inboxId), ["first", "second"]);
  assert.equal(recovered.failureNotices.length, 0);
});

test("the last allowed failure ends the invocation without another retry and tells the team", async () => {
  const f = fixture({ fail: true, failure: { state: "failed", count: 5 } });
  assert.equal(await f.processCareerInvocation(f.scope, "first", f.delivery), undefined);
  assert.equal(f.failureNotices.length, 1);
  assert.equal(f.failureNotices[0].attempts, 5);
  assert.equal(f.failureNotices[0].error, "Preparation unavailable");
});

test("a delivery before the next attempt time waits without running or counting a failure", async () => {
  const f = fixture({ waitUntil: new Date(Date.now() + 30_000).toISOString() });
  const error: any = await f.processCareerInvocation(f.scope, "first", f.delivery).catch(caught => caught);
  assert.ok(error instanceof f.retryLater);
  assert.ok(error.retryAfterSeconds > 0 && error.retryAfterSeconds <= 30);
  assert.equal(f.turns.length, 0);
  assert.ok(!f.calls.some(call => call.name === "record_career_invocation_failure"));
});

test("Harper runtime: a turn started only by a member's mail to Ashley keeps the Harper tools that act toward no one", async () => {
  const mail = fixture({ ashleyMail: true, harper: true });
  await mail.processCareerInvocation(mail.scope, "first", mail.delivery);
  assert.deepEqual(mail.turns[0].allowedToolNames, ["read", "write", "message", "schedule"]);
});

test("a turn started only by a member's mail to Ashley gets every chat tool but those that act toward others; a person's input gets all", async () => {
  const mail = fixture({ ashleyMail: true });
  await mail.processCareerInvocation(mail.scope, "first", mail.delivery);
  assert.deepEqual(mail.turns[0].allowedToolNames, ["read_profile", "suggest_form"]);
  const chat = fixture();
  await chat.processCareerInvocation(chat.scope, "first", chat.delivery);
  assert.equal(chat.turns[0].allowedToolNames, undefined);
});

test("a turn started only by recommendation buttons runs in the same claimed execution with the feedback options", async () => {
  const feedback = fixture({ feedbackTurn: { noMessageMarker: "[[CAREER_FEEDBACK_SILENT]]", assistantModel: "claude-haiku-5-5" } });
  await feedback.processCareerInvocation(feedback.scope, "first", feedback.delivery);
  assert.equal(feedback.turns.length, 1);
  assert.equal(feedback.turns[0].inboxId, "first");
  assert.equal(feedback.turns[0].noMessageMarker, "[[CAREER_FEEDBACK_SILENT]]");
  assert.equal(feedback.turns[0].assistantModel, "claude-haiku-5-5");
  assert.equal(feedback.calls.filter(call => call.name === "claim_career_inbox").length, 1);
  const chat = fixture();
  await chat.processCareerInvocation(chat.scope, "first", chat.delivery);
  assert.equal(chat.turns[0].noMessageMarker, undefined);
});
