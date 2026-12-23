import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { CareerCapabilityRuntime } from "./runtime";

/** A Stop check and an inbox that each take a database round trip, recording what overlapped. */
function slowReads(options: { stop?: boolean } = {}) {
  const log: string[] = [];
  const step = async (name: string) => {
    log.push(`start ${name}`);
    await delay(15);
    log.push(`end ${name}`);
  };
  const runtime = new CareerCapabilityRuntime({
    mode: "progressive",
    eligibleTools: [],
    promptArgs: () => ({ channel: "chat", isOnboardingDone: true, profile: null, structuredProfileText: "",
      talentContextSection: "", currentPreferences: { preferredLocale: "ko" }, gmailCapability: "available" }) as never,
    checkCancellation: async () => {
      await step("stop check");
      if (options.stop) throw new Error("stopped");
    },
    inputInbox: {
      hasPending: async () => { await step("pending input"); return true; },
      append: async () => { await step("new input"); },
      save: async () => { log.push("saved"); },
      messageIds: () => [],
    } as never,
  });
  return { runtime, log };
}
const together = (log: string[], other: string) => log.indexOf(`start ${other}`) < log.indexOf("end stop check");
const noStep = { systemBlocks: [], tools: [], handbooks: [] } as never;

test("before a tool, the Stop check and the new-input read run together and Stop still wins", async () => {
  const { runtime, log } = slowReads();
  assert.equal(await runtime.shouldDeferToolCall(), true);
  assert.ok(together(log, "pending input"), log.join(", "));
  await assert.rejects(slowReads({ stop: true }).runtime.shouldDeferToolCall(), /stopped/);
});

test("before a model call, the Stop check and new input run together; the transcript is saved after both", async () => {
  const { runtime, log } = slowReads();
  await runtime.beforeCompletion(noStep, { transport: "openai" as never, messages: [] });
  assert.ok(together(log, "new input"), log.join(", "));
  assert.equal(log.at(-1), "saved");
  assert.ok(log.indexOf("saved") > log.indexOf("end new input"));
  const stopped = slowReads({ stop: true });
  await assert.rejects(stopped.runtime.beforeCompletion(noStep, { transport: "openai" as never, messages: [] }), /stopped/);
  assert.equal(stopped.log.includes("saved"), false);
});

test("a reply that something more urgent waits on is saved for its continuation before its next step", async () => {
  let waits = false;
  const saved: unknown[] = [];
  const runtime = new CareerCapabilityRuntime({
    mode: "progressive", eligibleTools: [],
    promptArgs: () => ({ channel: "chat", isOnboardingDone: true, profile: null, structuredProfileText: "",
      talentContextSection: "", currentPreferences: { preferredLocale: "ko" }, gmailCapability: "available" }) as never,
    yieldWhen: async () => waits,
    checkpoint: async checkpoint => { saved.push(checkpoint); },
  });
  await runtime.beforeCompletion(noStep, { transport: "openai" as never, messages: [] });
  assert.equal(saved.length, 0);
  waits = true;
  await assert.rejects(runtime.beforeCompletion(noStep, { transport: "openai" as never, messages: ["so far"] as never }), /saved for continuation/);
  assert.deepEqual((saved[0] as { messages: unknown }).messages, ["so far"]);
});
