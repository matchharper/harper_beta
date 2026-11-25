import assert from "node:assert/strict";
import test from "node:test";
import {
  HARPER_TOOL_ORDER,
  TOOL_NAME_ALIASES,
  executeHarperTool,
  foldHarperPlan,
  harperToolDefinition,
  harperToolLegacyNames,
  harperToolName,
  resolveHarperTools,
} from "./registry";
import { OFFLOAD_THRESHOLD_CHARS } from "@/lib/career/workspace/offloads";
import { recordLegacyCalls, toolContext } from "./testSupport";
import { setHarperToolDeps } from "./shared";

const props = (tool: { function: { parameters: Record<string, unknown> } }) => tool.function.parameters.properties as Record<string, unknown>;

test("web chat gets the whole fixed list in the fixed order", () => {
  const { names } = resolveHarperTools({ channel: "web_chat", delegated: false });
  assert.deepEqual(names, [...HARPER_TOOL_ORDER]);
});

test("channels leave out only what they cannot use, keeping everyone else's place", () => {
  const without = (...removed: string[]) => HARPER_TOOL_ORDER.filter(name => !removed.includes(name));
  assert.deepEqual(resolveHarperTools({ channel: "email", delegated: false }).names, without("upsert_plan"));
  assert.deepEqual(resolveHarperTools({ channel: "background", delegated: false }).names, without("upsert_plan"));
  const voice = resolveHarperTools({ channel: "voice", delegated: false });
  assert.deepEqual(voice.names, without("browser", "upsert_plan"));
  const message = voice.tools.find(tool => tool.function.name === "message")!;
  for (const field of ["form_title", "form_items", "form_approve", "form_decline", "related"])
    assert.equal(field in props(message), false, `voice message has no ${field}`);
  const chatMessage = resolveHarperTools({ channel: "web_chat", delegated: false }).tools.find(tool => tool.function.name === "message")!;
  assert.ok("form_items" in props(chatMessage));
});

test("a delegated run sees the same list, and the list is identical every time it is resolved", () => {
  for (const channel of ["web_chat", "email", "voice", "background"] as const) {
    const first = JSON.stringify(resolveHarperTools({ channel, delegated: false }));
    assert.equal(JSON.stringify(resolveHarperTools({ channel, delegated: true })), first, channel);
    assert.equal(JSON.stringify(resolveHarperTools({ channel, delegated: false })), first, channel);
  }
});

test("email wording replaces chat-only display markers", () => {
  const email = resolveHarperTools({ channel: "email", delegated: false }).tools;
  const browser = email.find(tool => tool.function.name === "browser")!;
  assert.doesNotMatch(browser.function.description, /\[\[browser:/);
  assert.match(browser.function.description, /link/);
  const message = email.find(tool => tool.function.name === "message")!;
  assert.doesNotMatch(message.function.description, /\[\[form:/);
});

test("every tool but the reply checklist lets the model write its work-log line", () => {
  for (const tool of resolveHarperTools({ channel: "web_chat", delegated: false }).tools)
    assert.equal("_uiStatusMessage" in props(tool), tool.function.name !== "upsert_plan", tool.function.name);
});

test("the checklist rides on other calls: no upsert_plan is sent, every tool takes _plan", () => {
  const folded = foldHarperPlan(resolveHarperTools({ channel: "web_chat", delegated: false }).tools);
  assert.ok(!folded.some(tool => tool.function.name === "upsert_plan"));
  for (const tool of folded) assert.ok("_plan" in props(tool), tool.function.name);
  // Where the checklist is not offered (email, or a request that excluded it), nothing changes.
  const email = resolveHarperTools({ channel: "email", delegated: false }).tools;
  assert.deepEqual(foldHarperPlan(email), email);
});

test("_plan changes the checklist through its executor, then the call runs; the result shows both", async () => {
  const { calls } = recordLegacyCalls({
    upsert_plan: () => ({ modelOutput: "Current checklist:\n1. [in_progress] Search postings" }),
    web_search: () => ({ modelOutput: "3 results" }),
  });
  try {
    const result = await executeHarperTool("web_search", { query: "AI PM", _plan: [{ text: "Search postings", status: "in_progress" }] }, toolContext()) as Record<string, unknown>;
    assert.deepEqual(calls.map(call => call.name), ["upsert_plan", "web_search"]);
    assert.deepEqual(calls[0].input, { changes: [{ text: "Search postings", status: "in_progress" }] });
    assert.ok(!("_plan" in calls[1].input));
    assert.match(String(result.modelOutput), /3 results[\s\S]*1\. \[in_progress\] Search postings/);
  } finally {
    setHarperToolDeps();
  }
});

test("message refuses in a delegated run without calling any executor", async () => {
  const { calls } = recordLegacyCalls();
  const result = await executeHarperTool("message", { to: "user", body: "Found three teams." }, toolContext({ delegated: true, background: true })) as Record<string, unknown>;
  assert.equal(result.ok, false);
  assert.match(String(result.modelOutput), /delegated run/);
  assert.equal(calls.length, 0);
  setHarperToolDeps();
});

test("old and unknown names run through today's executor, as old transcripts need", async () => {
  const { calls } = recordLegacyCalls({ contact_user: () => ({ status: "saved", modelOutput: "Message 9 saved." }) });
  const result = await executeHarperTool("contact_user", { channel: "chat", body: "Hello", _uiStatusMessage: "x" }, toolContext({ background: true }));
  assert.deepEqual(calls, [{ name: "contact_user", input: { channel: "chat", body: "Hello" } }]);
  assert.equal((result as Record<string, unknown>).modelOutput, "Message 9 saved.");
  setHarperToolDeps();
});

test("a large non-read result is saved for the run and previewed; read results are never offloaded", async () => {
  const big = "x".repeat(OFFLOAD_THRESHOLD_CHARS + 10);
  recordLegacyCalls({ open_url: () => ({ ok: true, modelOutput: big }) });
  const context = toolContext();
  const shown = await executeHarperTool("open_url", { url: "https://example.com/a" }, context) as Record<string, unknown>;
  assert.match(String(shown.modelOutput), /^Saved as tool-results\/call_1\.txt/);
  assert.equal(context.offloads.read("tool-results/call_1.txt")?.text, big);
  const read = harperToolDefinition("read");
  if (read) {
    const original = read.execute;
    read.execute = async () => ({ ok: true, modelOutput: big });
    const result = await executeHarperTool("read", { path: "USER.md" }, toolContext()) as Record<string, unknown>;
    assert.equal(result.modelOutput, big);
    read.execute = original;
  }
  // A search's page of options stays in full: it is what the choice is made from.
  recordLegacyCalls({ search_opportunities: () => ({ ok: true, modelOutput: big }) });
  const search = await executeHarperTool("search_opportunities", { titles: ["PM"], countries: ["KR"] }, toolContext({ researchMatchingId: "m-1" })) as Record<string, unknown>;
  assert.equal(String(search.modelOutput).startsWith("x"), true);
  setHarperToolDeps();
});

// Plan B6: every tool it replaces maps to its new name.
const PLAN_B6: Record<string, string[]> = {
  read: ["read_talent_context", "read_notes", "read_recommended_opportunities", "read_talent_activity_events", "read_agent_messages",
    "read_company_connections", "read_profile", "list_profiles", "read_document", "list_documents", "read_talent_schedules",
    "list_schedules", "read_schedule", "list_matchings", "read_matching", "read_career_coaching_list", "read_calendar"],
  write: ["upsert_note"],
  edit: ["write_talent_context", "upsert_talent_schedules", "manage_content_suggestions"],
  search: ["search_connected_gmail"],
  web_search: ["web_search"], open_url: ["open_url"], browser: ["use_browser"],
  message: ["contact_user", "deliver_career_email", "suggest_form", "contact_harper_team", "manage_career_coaching_activity"],
  contact_company: ["contact_company", "assign_to_role"],
  send_as_user: ["write_email", "write_calendar"],
  schedule: ["upsert_schedule"], delegate: ["manage_work"], upsert_plan: ["upsert_plan"],
  get_role_context: ["get_role_context", "get_internal_roles"],
  search_opportunities: ["search_opportunities"],
  upsert_opportunities: ["upsert_opportunities", "update_recommended_opportunity_feedback", "apply_to_internal_role"],
  read_companies: ["read_companies"], upsert_company: ["upsert_company"], save_job_posting: ["save_job_posting"],
  update_profile: ["update_talent_profile"], upsert_document: ["upsert_document"],
  update_settings: ["update_setting", "update_language_setting"],
  follow_company: ["follow_company"], manage_action_items: ["manage_action_items"],
};

test("every legacy name in plan B6 has its alias", () => {
  for (const [name, olds] of Object.entries(PLAN_B6))
    for (const old of olds) {
      assert.equal(TOOL_NAME_ALIASES[old], name, old);
      assert.equal(harperToolName(old), name, old);
    }
  assert.equal(harperToolName("browser"), "browser");
});

test("each definition's legacy list and the alias table agree", () => {
  for (const name of HARPER_TOOL_ORDER) {
    const legacy = harperToolLegacyNames(name);
    for (const old of PLAN_B6[name]) assert.ok(legacy.includes(old), `${name} replaces ${old}`);
    for (const old of legacy) assert.equal(TOOL_NAME_ALIASES[old], name, `${old} → ${name}`);
  }
});

test("logs, costs, batching and work-log labels recognize the new names beside the old ones", async () => {
  const { taskGroupForSource } = await import("@/lib/ops/taskCosts");
  assert.equal(taskGroupForSource("career_tool:update_talent_profile"), "profile");
  assert.equal(taskGroupForSource("career_tool:update_profile"), "profile");
  assert.equal(taskGroupForSource("career_tool:upsert_opportunities"), "recommendation");
  assert.equal(taskGroupForSource("career_tool:update_settings"), "career-chat");
  assert.equal(taskGroupForSource("career_tool:read"), "career-chat", "reads of several kinds count as conversation work");
  assert.equal(taskGroupForSource("career_tool:web_search"), "research");
  assert.equal(taskGroupForSource("career_tool:message"), "other");
  const { careerToolCallGroups } = await import("@/lib/career/browser/concurrentPreparation");
  assert.deepEqual(careerToolCallGroups([
    { name: "browser", input: { action: "run", task: "a", roles: ["r1"] } },
    { name: "browser", input: { action: "run", task: "b", roles: ["r2"] } },
    { name: "browser", input: { action: "run", task: "c", roles: ["r2"] } },
    { name: "browser", input: { action: "run", mode: "execute", task: "d" } },
  ]), [[0, 1], [2], [3]]);
  const { isCareerApplicationCheckTool, getCareerToolStartThinkingLog } = await import("@/lib/career/toolThinkingLog");
  assert.equal(isCareerApplicationCheckTool("browser", { action: "run" }), true);
  assert.equal(isCareerApplicationCheckTool("browser", { action: "run", mode: "execute" }), false);
  assert.notEqual(getCareerToolStartThinkingLog("update_profile", "ko"), "");
  assert.equal(getCareerToolStartThinkingLog("update_settings", "en", { language: "en" }), "Changing your language to English.");
});

test("tool sizes: each tool's JSON and the total stay within the plan's budget", () => {
  // What web chat sends: the checklist folded into every tool as _plan.
  const tools = foldHarperPlan(resolveHarperTools({ channel: "web_chat", delegated: false }).tools);
  const sizes = tools.map(tool => [tool.function.name, JSON.stringify(tool).length] as const);
  const total = sizes.reduce((sum, [, size]) => sum + size, 0);
  console.log(["Harper tool JSON size (web_chat):", ...sizes.map(([name, size]) => `${String(size).padStart(6)}  ${name}`), `${String(total).padStart(6)}  total (${tools.length} tools)`].join("\n"));
  // 31,000 until 2026-11-25; the checklist then moved onto every tool as _plan (about 50 chars each)
  // and open_url says not to reopen postings Harper returned.
  assert.ok(total <= 31_500, `total ${total} chars`);
});
