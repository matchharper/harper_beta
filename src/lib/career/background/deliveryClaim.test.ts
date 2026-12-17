import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

// A run is owned by the delivery holding its reply's claim, from before it prepares the run until its turn ends
// (server.ts). A second delivery stops at the claim; recovery leaves a claimed run alone.

const replyId = "background:run-1";
const handedOff = {
  id: "run-1", talent_id: "user-1", conversation_id: "conversation-1", status: "handed_off",
  trigger: "career_schedule_due", coverage: {},
  trigger_payload: { runContract: "career_agent_v1", agentInvocation: { replyId } },
};

function loadServer(t: any, overrides: Record<string, unknown> = {}) {
  const modules = Module as any;
  const original = modules._load;
  t.mock.method(modules, "_load", function (this: unknown, name: string, parent: any, ...args: any[]) {
    if (parent?.filename?.endsWith("/career/background/server.ts")) {
      if (name in overrides) return overrides[name];
      if (name === "../executionEnvironment" || name === "./types") return original.call(this, name, parent, ...args);
      // Everything else is preparation or the turn: a delivery that reaches it fails the test.
      return {};
    }
    return original.call(this, name, parent, ...args);
  });
  delete require.cache[require.resolve("./server")];
  return require("./server");
}

function adminWith(options: { run?: any; rows?: any[]; runtime?: any; rpc?: (name: string, args: any) => unknown }) {
  const rpcCalls: Array<{ name: string; args: any }> = [];
  const admin = {
    from: () => {
      const query: any = {
        select: () => query, eq: () => query, in: () => query, is: () => query, order: () => query, update: () => query,
        single: async () => ({ data: options.run, error: null }),
        maybeSingle: async () => ({ data: options.runtime ?? null, error: null }),
        limit: async () => ({ data: options.rows ?? [], error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ error: null }),
      };
      return query;
    },
    rpc: async (name: string, args: any) => {
      rpcCalls.push({ name, args });
      return { data: options.rpc?.(name, args) ?? null, error: null };
    },
  };
  return { admin, rpcCalls };
}

test("a second delivery of a running run stops at the claim, before any preparation, and asks the queue to wait", async (t) => {
  const { processCareerBackgroundRun } = loadServer(t);
  const { admin, rpcCalls } = adminWith({
    run: handedOff,
    rpc: (name) => name === "claim_career_agent_turn" ? { accepted: false, completed: false } : null,
  });
  const result = await processCareerBackgroundRun({ admin, userId: "user-1", conversationId: "conversation-1", runId: "run-1" });
  assert.equal(result, false);
  assert.deepEqual(rpcCalls.map(call => call.name), ["claim_career_agent_turn"]);
  assert.equal(rpcCalls[0].args.p_reply_id, replyId);
});

test("a run that returns before its turn releases the claim it took", async (t) => {
  const { processCareerBackgroundRun } = loadServer(t, {
    "../harper/runtimeSwitch": { isHarperRuntime: () => false },
  });
  const { admin, rpcCalls } = adminWith({
    run: { ...handedOff, trigger: "career_first_recommendations" },
    rpc: (name) => name === "claim_career_agent_turn" ? { accepted: true, state: {} } : true,
  });
  await processCareerBackgroundRun({ admin, userId: "user-1", conversationId: "conversation-1", runId: "run-1" });
  assert.deepEqual(rpcCalls.map(call => call.name), ["claim_career_agent_turn", "cancel_career_background_run", "release_career_agent_turn"]);
  assert.equal(rpcCalls[2].args.p_claim_id, rpcCalls[0].args.p_claim_id);
});

test("recovery leaves a run whose reply is claimed and publishes it again once the claim has lapsed", async (t) => {
  const published: string[] = [];
  const resumed: string[] = [];
  const { recoverCareerBackgroundRuns } = loadServer(t, {
    "../agentReplyQueue": { enqueueCareerAgentReply: async (job: any) => { published.push(job.replyId); } },
    "../agentContinuation": { resumeCareerAgentAfterWork: async (args: any) => { resumed.push(args.replyId); } },
  });
  for (const [expiresAt, expected] of [
    [new Date(Date.now() + 60_000).toISOString(), []],
    [new Date(Date.now() - 1_000).toISOString(), [replyId]],
  ] as const) {
    published.length = 0;
    const { admin } = adminWith({
      rows: [handedOff],
      runtime: { state: { activeReply: { replyId, claimId: "running-delivery", expiresAt }, checkpoints: {}, completedReplyIds: {} } },
    });
    assert.deepEqual(await recoverCareerBackgroundRuns(admin), { inspected: 1 });
    assert.deepEqual(published, expected);
  }
  assert.deepEqual(resumed, []);
});
