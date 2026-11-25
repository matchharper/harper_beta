import assert from "node:assert/strict";
import test from "node:test";
import { REPLIES_WATCHED, rearmMailWaits, watchSentThread } from "./mailWait";

type Call = { name: string; input: Record<string, any> };

const sentEmail = (status = "succeeded") => ({
  status,
  operation: { id: "op-1", provider_refs: { account_id: "acct", thread_id: "thread-9", message_id: "m-1" } },
});

function executor(handlers: Record<string, (input: Record<string, any>) => unknown> = {}) {
  const calls: Call[] = [];
  const execute = async (name: string, input: Record<string, unknown>) => {
    calls.push({ name, input: input as Record<string, any> });
    const handler = handlers[`${name}:${String(input.action)}`];
    return handler ? handler(input as Record<string, any>) : {};
  };
  return { calls, execute };
}

test("a sent company email waits on its thread from the sent message onward", async () => {
  const { calls, execute } = executor({ "manage_work:start": () => ({ work: { id: "w-1", revision: 1, status: "running" } }) });
  const fact = await watchSentThread({ execute, sent: sentEmail(), recipients: ["jiwon.han@ieumlab.example"], personEmail: "gaeun@example.test", subject: "물류센터 반품 예외 처리에 관해" });
  assert.equal(fact, REPLIES_WATCHED);
  assert.deepEqual(calls.map(call => `${call.name}:${call.input.action}`), ["manage_work:start", "manage_work:wait"]);
  assert.equal(calls[0].input.mode, "current");
  assert.equal(calls[0].input.identity, "mail-wait:acct:thread-9");
  assert.deepEqual(calls[1].input.waiting_on, { kind: "gmail_thread", account_id: "acct", thread_id: "thread-9", operation_ids: ["op-1"] });
  assert.equal(calls[1].input.expected_revision, 1);
});

test("nothing is watched for a failed send, a send to the person themself, or a send without a thread", async () => {
  for (const args of [
    { sent: sentEmail("failed"), recipients: ["hr@company.example"] },
    { sent: sentEmail(), recipients: ["Me@Example.test"] },
    { sent: { status: "succeeded", operation: { id: "op-2", provider_refs: { account_id: "acct" } } }, recipients: ["hr@company.example"] },
  ]) {
    const { calls, execute } = executor();
    assert.equal(await watchSentThread({ execute, personEmail: "me@example.test", ...args }), "");
    assert.equal(calls.length, 0);
  }
});

test("a wait that can't be registered closes its work instead of leaving it running", async () => {
  const { calls, execute } = executor({
    "manage_work:start": () => ({ work: { id: "w-2", revision: 1, status: "running" } }),
    "manage_work:wait": () => { throw new Error("Gmail event storage is not configured."); },
  });
  assert.equal(await watchSentThread({ execute, sent: sentEmail(), recipients: ["hr@company.example"] }), "");
  assert.deepEqual(calls.map(call => `${call.name}:${call.input.action}`), ["manage_work:start", "manage_work:wait", "manage_work:finish"]);
});

test("a woken thread wait waits again before the turn ends; one that can't is closed", async () => {
  const rows = [
    { id: "w-1", revision: 3, status: "ready", idempotency_key: "mail-wait:acct:thread-9", request: { execution_route: "origin", waiting_on: { kind: "gmail_thread", account_id: "acct", thread_id: "thread-9" } } },
    { id: "w-2", revision: 5, status: "ready", idempotency_key: "mail-wait:acct:thread-7", request: { execution_route: "origin", waiting_on: { kind: "gmail_thread", account_id: "acct", thread_id: "thread-7" } } },
  ];
  const filters: string[] = [];
  const query: any = {
    select: () => query,
    eq: (column: string, value: string) => { filters.push(`${column}=${value}`); return query; },
    like: (column: string, value: string) => { filters.push(`${column}~${value}`); return Promise.resolve({ data: rows, error: null }); },
  };
  const { calls, execute } = executor({ "manage_work:wait": input => { if (input.work_id === "w-2") throw new Error("Gmail disconnected"); return {}; } });
  await rearmMailWaits({ admin: { from: () => query }, userId: "u", conversationId: "c", execute });
  assert.ok(filters.includes("status=ready") && filters.includes("idempotency_key~mail-wait:%"));
  assert.deepEqual(calls.map(call => `${call.input.action}:${call.input.work_id}`), ["wait:w-1", "wait:w-2", "finish:w-2"]);
  assert.deepEqual(calls[0].input.waiting_on, { kind: "gmail_thread", account_id: "acct", thread_id: "thread-9" });
});
