import assert from "node:assert/strict";
import test from "node:test";
import { OffloadStore } from "../workspace/offloads";
import { careerSystemCacheBreakpoints } from "../prompts/promptCaching";
import { HarperRuntime, isHarperRuntime, renderResumedWork } from "./runtime";
import { filterHarperTools, orderHarperBlocks, type HarperInput } from "./input";
import type { HarperBlock } from "./types";
import type { CareerReplyCheckpoint } from "../capabilities/runtime";
import { CareerKeptReplyEnd } from "../keptReply";

const tool = (name: string) => ({
  type: "function" as const,
  function: { name, description: name, parameters: { type: "object", properties: {} } },
});

const blocks: HarperBlock[] = [
  { key: "harper", text: "You are Harper.", cacheable: true },
  { key: "skills_index", text: "## Skills\n- first-conversation — first contact", cacheable: true },
  { key: "event_channel", text: "Web chat display rules", cacheable: true },
  { key: "workspace", text: "### USER.md\n[m1] Prefers remote work", cacheable: true },
  { key: "event", text: "What woke you: a message\nNow: 2026-11-24 21:05 (Asia/Seoul)", cacheable: false, placement: "turn_start" },
  { key: "work_bundle", text: "## Skill: opportunity-search", cacheable: false, placement: "turn_start" },
];

function harperInput(overrides: Partial<HarperInput> = {}): HarperInput {
  const offloads = new OffloadStore("message:1");
  return {
    blocks,
    tools: ["read", "write", "edit", "search", "message", "web_search"].map(tool),
    toolNames: ["read", "write", "edit", "search", "message", "web_search"],
    workspace: { ledger: () => ({ "USER.md": "r3" }) } as unknown as HarperInput["workspace"],
    offloads,
    skills: ["opportunity-search"],
    metrics: { systemChars: 0, toolChars: 0, coreTokens: 0 },
    liveChat: true,
    ...overrides,
  };
}

const promptArgs = (extra: Record<string, unknown> = {}) => () => ({
  channel: "chat" as const, isOnboardingDone: true, profile: null,
  structuredProfileText: "", talentContextSection: "", currentPreferences: { preferredLocale: "ko" },
  ...extra,
});

function make(options: Partial<ConstructorParameters<typeof HarperRuntime>[0]> = {}) {
  const harper = options.harper ?? harperInput();
  return new HarperRuntime({ mode: "progressive", eligibleTools: harper.tools, promptArgs: promptArgs(), harper, ...options });
}

test("the runtime switch defaults to Harper and `legacy` reverts", () => {
  assert.equal(isHarperRuntime({}), true);
  assert.equal(isHarperRuntime({ CAREER_AGENT_RUNTIME: "harper" }), true);
  assert.equal(isHarperRuntime({ CAREER_AGENT_RUNTIME: " Legacy " }), false);
});

test("every step offers the same tools and blocks; nothing is loaded or selected", () => {
  const runtime = make();
  const first = runtime.resolveStep(false);
  assert.deepEqual(first.tools.map(t => t.function.name), ["read", "write", "edit", "search", "message", "web_search"]);
  assert.deepEqual(first.systemBlocks.map(b => b.key), blocks.map(b => b.key));
  assert.equal(runtime.isInternalTool("load_career_capabilities"), false);
  assert.equal(runtime.claimCall("load_career_capabilities", first), "tool_not_offered");
  assert.equal(runtime.claimCall("read", first), null);
  assert.equal(runtime.load().ok, false);
  const second = runtime.resolveStep(false);
  assert.deepEqual(second.tools, first.tools);
  assert.deepEqual(second.systemBlocks, first.systemBlocks);
  assert.deepEqual(runtime.completedRecord().handbooks, []);
});

test("a reply's text ends the reply with a publish and file edits only while the person waits for it", () => {
  const publish = { name: "upsert_opportunities", input: { items: [{ target: "3", explanation: "why" }] } };
  const edit = { name: "edit", input: { path: "goals/a/GOAL.md" } };
  assert.equal(make().closesReply([publish, edit]), true);
  // Recording without publishing, a hide or stage change, or anything that finds more is not the end of a reply.
  assert.equal(make().closesReply([edit]), false);
  assert.equal(make().closesReply([{ name: "upsert_opportunities", input: { items: [{ target: "3", stage: "applied" }] } }]), false);
  assert.equal(make().closesReply([publish, { name: "search_opportunities", input: {} }]), false);
  // A run without them goes on to reach them by email after publishing.
  assert.equal(make({ promptArgs: promptArgs({ scheduledWork: true, backgroundInvocation: true }) }).closesReply([publish]), false);
});

test("saving a form ends a live chat reply; the form shows at its end", () => {
  const form = { name: "message", input: { form_items: [{ label: "Notice period" }] } };
  const edit = { name: "edit", input: { path: "goals/a/GOAL.md" } };
  assert.equal(make().closesReply([form]), true);
  assert.equal(make().closesReply([form, edit]), true);
  // A body is not sent in a live chat, so the form still ends the reply (12/5: 4 of 6 form saves carried one).
  assert.equal(make().closesReply([{ name: "message", input: { body: "Hi", form_items: [{ label: "x" }] } }]), true);
  // Coaching, a note to Harper's team, or anything that finds more needs its receipt.
  assert.equal(make().closesReply([{ name: "message", input: { form_items: [{ label: "x" }], coaching_topic: "interview" } }]), false);
  assert.equal(make().closesReply([{ name: "message", input: { to: "harper_team", body: "x", form_items: [{ label: "x" }] } }]), false);
  assert.equal(make().closesReply([form, { name: "search_opportunities", input: {} }]), false);
  // A delegated run's form is shown by the conversation that delegated it, not at the end of this run's text.
  assert.equal(make({ harper: harperInput({ liveChat: false }) }).closesReply([form]), false);
});

test("the text stays the reply when only saving files failed, not when the publish failed or a call never ran", async () => {
  const runtime = make();
  const step = runtime.resolveStep(false);
  await runtime.recordResult("upsert_opportunities", { ok: true, modelOutput: "Item 1 (3)\nList operation add." }, step, {}, "publish");
  await runtime.recordResult("write", { ok: false, modelOutput: "goals/a/GOAL.md exists at revision 1." }, step, {}, "write");
  await runtime.recordResult("upsert_opportunities", { ok: false, modelOutput: "Item 1 (4)\nNot done: the role closed." }, step, {}, "closed");
  assert.equal(runtime.keepsReply(["publish", "write"]), true);
  assert.equal(runtime.keepsReply(["closed", "write"]), false);
  // A call held back for the person's new message has no receipt.
  assert.equal(runtime.keepsReply(["publish", "held"]), false);
});

test("once its words are kept, the reply takes no new input and ends where some is waiting", async () => {
  const appended: unknown[] = [];
  let pending = false;
  const inputInbox = { append: async (messages: unknown[]) => { appended.push(messages); return false; },
    messageIds: () => [], hasPending: async () => pending, save: async () => {} };
  const runtime = make({ inputInbox });
  const step = runtime.resolveStep(false);
  const input = { transport: "anthropic" as const, messages: [] };
  assert.equal(await runtime.runCompletion(step, input, async () => "first"), "first");
  assert.equal(appended.length, 1, "before: new input joins the reply");
  runtime.markReplyKept();
  assert.equal(await runtime.runCompletion(step, input, async () => "repair"), "repair");
  assert.equal(appended.length, 1, "after: nothing joins a repair no one sees");
  pending = true;
  await assert.rejects(runtime.runCompletion(step, input, async () => "unseen"), CareerKeptReplyEnd);
  assert.equal(appended.length, 1, "the waiting input is left for the next reply");
});

test("scheduled role reads load no handbook in a Harper run", async () => {
  const runtime = make({ promptArgs: promptArgs({ scheduledWork: true, backgroundInvocation: true }) });
  const step = runtime.resolveStep(false);
  await runtime.recordResult("get_role_context", { ok: true, roles: [{ role: { sourceType: "external" } }] }, step);
  assert.deepEqual(runtime.handbooks.snapshot(), []);
  assert.equal(runtime.resolveStep(false).systemBlocks.some(b => b.key.startsWith("handbook:")), false);
});

test("the checkpoint carries the read ledger and offloaded results", async () => {
  const harper = harperInput();
  harper.offloads.maybeOffload({ tool: "web_search", callId: "call_1", text: "x".repeat(31_000) });
  let saved: CareerReplyCheckpoint | undefined;
  const runtime = make({
    harper,
    inputInbox: {
      append: async () => false,
      messageIds: () => [1],
      save: async checkpoint => { saved = checkpoint; },
    },
  });
  const step = runtime.resolveStep(false);
  await runtime.beforeCompletion(step, { transport: "anthropic", messages: [{ role: "user", content: "hi" }] });
  assert.equal(saved?.harper?.contract, "harper_v1");
  assert.deepEqual(saved?.harper?.readLedger, { "USER.md": "r3" });
  assert.equal(saved?.systemBlocks.find(block => block.key === "workspace")?.text, blocks.find(block => block.key === "workspace")?.text);
  assert.equal(saved?.harper?.workspace, undefined);
  assert.equal(saved?.harper?.offloads[0]?.path, "tool-results/call_1.txt");
  assert.deepEqual(saved?.capabilityIds, []);
});

test("a resumed reply gets the dependencies it waited on as facts", () => {
  const runtime = make({
    resume: {
      version: 1, checkpointId: "c", replyId: "r", transport: "anthropic", messages: [],
      systemBlocks: [], tools: [], capabilityIds: [], handbooks: [],
      record: { version: 2, status: "in_progress", mode: "progressive", activated: [], used: [] },
      waitFor: [{ kind: "browser_run", id: "op_1" }],
    },
  });
  const resumed = runtime.resolveStep(false).systemBlocks.find(b => b.key === "resumed_work");
  assert.ok(resumed?.text.includes("browser_run: op_1"));
  assert.ok(!/read|continue|use the/i.test(renderResumedWork([{ kind: "email_delivery", id: "e" }], false).split("\n")[0].replace("receipts in the transcript are from before", "")));
});

test("a scheduled run ends after its email to the person was sent, in either tool shape", () => {
  const runtime = make({ promptArgs: promptArgs({ scheduledWork: true, backgroundInvocation: true }) });
  assert.equal(runtime.shouldFinishAfterTool("message", { to: "user", subject: "s", body: "x" }, { status: "sent" }), true);
  assert.equal(runtime.shouldFinishAfterTool("message", { to: "user", form_items: [{ label: "x", type: "text" }] }, { status: "sent" }), false);
  assert.equal(runtime.shouldFinishAfterTool("message", { to: "user", subject: "s", body: "x" }, { status: "draft" }), false);
  assert.equal(runtime.shouldFinishAfterTool("deliver_career_email", { action: "deliver" }, { status: "sent" }), true);
  assert.equal(make().shouldFinishAfterTool("message", { to: "user", subject: "s", body: "x" }, { status: "sent" }), false);
});

test("blocks keep the cache order and breakpoints fall after the channel rules and the workspace", () => {
  const shuffled = [blocks[4], blocks[3], blocks[0], blocks[5], blocks[2], blocks[1]];
  const ordered = orderHarperBlocks(shuffled);
  assert.deepEqual(ordered.map(b => b.key), ["harper", "skills_index", "event_channel", "workspace", "event", "work_bundle"]);
  assert.deepEqual([...careerSystemCacheBreakpoints(ordered)].sort(), [2, 3]);
});

test("a channel allow list admits a Harper tool by its own name or when every name it replaced is allowed", () => {
  const tools = ["read", "message", "browser", "send_as_user", "contact_company"].map(tool);
  const legacy: Record<string, string[]> = {
    read: ["read_document"], message: ["contact_user"], browser: ["use_browser"],
    send_as_user: ["write_email", "write_calendar"], contact_company: ["contact_company", "assign_to_role"],
  };
  const filtered = filterHarperTools(tools, {
    allowedToolNames: ["read_document", "contact_user", "write_email", "assign_to_role"],
    legacyNames: name => legacy[name] ?? [],
  });
  // send_as_user also writes calendars and contact_company also contacts companies: neither is fully allowed.
  assert.deepEqual(filtered.map(t => t.function.name), ["read", "message"]);
  assert.deepEqual(filterHarperTools(tools, { allowedToolNames: ["send_as_user"] }).map(t => t.function.name), ["send_as_user"]);
  assert.deepEqual(filterHarperTools(tools, { allowedToolNames: [] }), []);
  assert.deepEqual(filterHarperTools(tools, { excludeToolNames: ["browser"] }).map(t => t.function.name), ["read", "message", "send_as_user", "contact_company"]);
});

test("the first model can stream while the compact checkpoint is saved, but its result waits for the receipt", async () => {
  let finishSave!: () => void;
  let providerStarted!: () => void;
  const saveGate = new Promise<void>(resolve => { finishSave = resolve; });
  const provider = new Promise<void>(resolve => { providerStarted = resolve; });
  let checkpoint: CareerReplyCheckpoint | undefined;
  const runtime = make({ inputInbox: {
    append: async () => false,
    messageIds: () => [1],
    save: async value => { checkpoint = value; await saveGate; },
  } });
  const messages = [{ role: "system", content: "Full input" }, { role: "user", content: "hi" }];
  let returned = false;
  const result = runtime.runCompletion(runtime.resolveStep(false), { transport: "chat", messages }, async () => {
    providerStarted();
    return "hello";
  }).then(value => { returned = true; return value; });
  await provider;
  assert.equal(returned, false);
  assert.equal(messages[0].content, "Full input");
  assert.deepEqual(checkpoint?.messages[0], { role: "system", content: "" });
  assert.ok(checkpoint?.systemBlocks.some(block => block.key === "workspace"));
  finishSave();
  assert.equal(await result, "hello");
});
