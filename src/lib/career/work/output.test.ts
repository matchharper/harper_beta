import assert from "node:assert/strict";
import test from "node:test";
import { createDelegatedTurnAdapter } from "./output";

const workId = "00000000-0000-4000-8000-000000000001";

function scope(handedOver: string[]) {
  const workCalls: { action: string; input: Record<string, unknown> }[] = [];
  const admin: any = {
    rpc: async (name: string, args: any) => {
      if (name === "manage_career_work") workCalls.push({ action: args.p_action, input: args.p_input });
      return { data: null, error: null };
    },
    from: (table: string) => {
      assert.equal(table, "talent_external_operations");
      const filters: Record<string, unknown> = {};
      const chain: any = {
        select: () => chain,
        eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
        then: (resolve: (value: unknown) => void) => {
          assert.deepEqual(filters, { user_id: "user", conversation_id: "conversation", kind: "browser_session", "request->>work_id": workId, status: "human" });
          resolve({ data: handedOver.map(id => ({ id })), error: null });
        },
      };
      return chain;
    },
  };
  return { workCalls, scope: { admin, userId: "user", conversationId: "conversation" } };
}

test("a delegated run that left a browser with the person waits for it; otherwise it finishes", async () => {
  for (const handedOver of [[], ["session-1"]]) {
    const { workCalls, scope: workScope } = scope(handedOver);
    const adapter = createDelegatedTurnAdapter(workScope as any, "invocation", { id: 7 } as any, async () => {}, () => "claim",
      { id: workId, revision: 4 });
    await adapter.persistAssistant!({ content: "Signed in? Press Done and I'll continue.", agentTurn: {} } as any);
    assert.equal(workCalls.length, 1);
    const [{ action, input }] = workCalls;
    assert.equal(action, handedOver.length ? "wait" : "finish");
    assert.equal(input.expected_revision, 4);
    assert.equal(input.note, "Signed in? Press Done and I'll continue.");
    if (handedOver.length) assert.deepEqual(input.waiting_on, { kind: "browser_control", operation_ids: handedOver });
    else assert.equal("waiting_on" in input, false);
  }
});
