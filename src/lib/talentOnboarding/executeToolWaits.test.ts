import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

// A tool answers once it has run and its receipt is saved; nothing in the answer reads the usage log.
const never = () => new Promise<never>(() => {});

function database(options: { receiptError?: string; stoppedAfterRun?: boolean } = {}) {
  const log: string[] = [];
  let ran = false;
  const step = async <T,>(name: string, value: T) => {
    log.push(`start ${name}`);
    await delay(15);
    log.push(`end ${name}`);
    return value;
  };
  const admin = {
    from(table: string) {
      const builder: any = new Proxy({}, { get: (_target, key) => {
        if (key === "then") return (resolve: any, reject: any) => step(`${ran ? "after" : "before"} ${table}`, table === "talent_users"
          ? { data: { deleted_at: null }, error: null }
          : table === "talent_messages"
            ? { data: { payload: ran && options.stoppedAfterRun ? { careerTurnStopped: true } : {} }, error: null }
            : { data: [], error: null }).then(resolve, reject);
        if (key === "insert") return () => (table === "logs" ? never() : builder);
        return () => builder;
      } });
      return builder;
    },
    rpc: (name: string) => step(name, { data: null, error: options.receiptError ? { message: options.receiptError } : null }),
  };
  const context = { admin, userId: "11111111-1111-4111-8111-111111111111", conversationId: "22222222-2222-4222-8222-222222222222", userMessageId: 42 } as never;
  return { log, context, markRun: () => { ran = true; } };
}

let current: ReturnType<typeof database>;
const execute = async (t: test.TestContext) => {
  const modules = Module as any;
  const original = modules._load;
  t.mock.method(modules, "_load", function (this: unknown, name: string, ...args: any[]) {
    if (name !== "@/lib/agentTools/web") return original.call(this, name, ...args);
    return { ...original.call(this, name, ...args), executeSharedWebSearch: async () => { current.markRun(); return { ok: true, results: [] }; } };
  });
  return (await import("./tools")).executeTalentTool;
};

test("the usage log is not awaited, and the receipt is saved while Stop is checked", async (t) => {
  const executeTalentTool = await execute(t);
  current = database();
  const outcome = await Promise.race([
    executeTalentTool({ name: "web_search", channel: "chat", input: { query: "acme" }, context: current.context, logging: false }).then(() => "answered"),
    delay(1000).then(() => "still waiting"),
  ]);
  assert.equal(outcome, "answered");
  const { log } = current;
  const stopRead = log.indexOf("start after talent_users");
  assert.ok(stopRead !== -1 && stopRead < log.indexOf("end career_record_search_receipt_v1"), log.join(", "));
});

test("a Stop saved during the tool cancels its work even when the receipt cannot be saved", async (t) => {
  const executeTalentTool = await execute(t);
  current = database({ receiptError: "receipt refused", stoppedAfterRun: true });
  await assert.rejects(executeTalentTool({ name: "web_search", channel: "chat", input: { query: "acme" }, context: current.context,
    logging: false, persistTelemetry: false }), /receipt refused|Search history/);
  assert.ok(current.log.includes("end after external_recommendation_runs"), current.log.join(", "));
});
