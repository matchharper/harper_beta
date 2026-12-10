import assert from "node:assert/strict";
import test from "node:test";
import { executeHarperTool } from "./registry";
import { setHarperToolDeps } from "./shared";
import { USER, recordLegacyCalls, toolContext } from "./testSupport";

// Modules some wrappers load on demand build provider clients when imported; nothing calls them.
process.env.OPENAI_API_KEY ||= "test-openai-key";

const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const ROLE = id("a"), ROLE2 = id("b"), REC = id("c"), COMPANY = id("d"), DOC = id("e"), PROFILE = id("f"), MATCHING = id("1"), MEETING = id("2");

type Row = Record<string, any>;
async function run(name: string, input: Record<string, unknown>, options: { tables?: Record<string, Row[]>; background?: boolean; channel?: "web_chat" | "email" | "voice" | "background"; responses?: Record<string, (input: Row) => unknown>; testAccount?: boolean; testRoleSubmission?: (input: { roleRefs?: unknown; url?: unknown }) => boolean; researchMatchingId?: string; resolveCompanies?: Parameters<typeof recordLegacyCalls>[1] extends infer O ? O extends { resolveCompanies?: infer R } ? R : never : never } = {}) {
  const recorder = recordLegacyCalls(options.responses, { testAccount: options.testAccount, testRoleSubmission: options.testRoleSubmission, resolveCompanies: options.resolveCompanies });
  try {
    const context = toolContext({ tables: options.tables, background: options.background, channel: options.channel, researchMatchingId: options.researchMatchingId });
    const result = await executeHarperTool(name, input, context) as Row;
    return { result, context: context as unknown as Row, ...recorder };
  } finally {
    setHarperToolDeps();
  }
}

test("web_search and open_url take flat names and keep today's executors", async () => {
  const search = await run("web_search", { query: "Acme funding", since: "2026-01-01", until: "2026-11-01", domains: ["techcrunch.com"], category: "news", limit: 5, structured_text: "When and how much?" },
    { responses: { web_search: () => ({ assistantInstruction: "Explain it.", modelOutput: "1. Acme raises" }) } });
  assert.deepEqual(search.calls, [{ name: "web_search", input: {
    query: "Acme funding", structured_text: "When and how much?", maxResults: 5, startPublishedDate: "2026-01-01", endPublishedDate: "2026-11-01", includeDomains: ["techcrunch.com"], category: "news",
  } }]);
  assert.equal("assistantInstruction" in search.result, false, "results carry facts only");
  const pages = await run("open_url", { url: ["https://a.example", "https://b.example"], find: "salary|연봉" });
  assert.deepEqual(pages.calls[0], { name: "open_url", input: { url: ["https://a.example", "https://b.example"], find: "salary|연봉" } });
  assert.deepEqual(pages.context.workspace.externalReads, [{ type: "web", originId: "https://a.example" }, { type: "web", originId: "https://b.example" }],
    "facts written after reading these pages carry them as sources");
  // A posting Harper holds is answered from its copy; only the other page is fetched.
  const held = await run("open_url", { url: ["https://jobs.example/1", "https://b.example"] }, {
    tables: { company_roles: [{ role_id: ROLE2, external_jd_url: "https://jobs.example/1" }] },
    responses: { get_role_context: () => ({ modelOutput: "Role details" }), open_url: () => ({ modelOutput: "Page b" }) },
  });
  assert.deepEqual(held.calls.map(call => [call.name, call.input.roleIds ?? call.input.url]), [["get_role_context", [ROLE2]], ["open_url", ["https://b.example"]]]);
  assert.match(String(held.result.modelOutput), /Postings Harper holds[\s\S]*Role details[\s\S]*Page b/);
  const one = await run("open_url", { url: "https://a.example", offset: 2000 });
  assert.deepEqual(one.calls[0].input, { url: "https://a.example", offset: 2000 });
  await assert.rejects(run("web_search", {}), /query is needed/);
});

test("browser maps sessions, roles, attachments, key and the summary-link override", async () => {
  const SNAP = id("3"), RUN = id("4");
  const tables = {
    talent_external_operations: [
      { id: SNAP, user_id: USER, kind: "attachment_snapshot", request: { document_id: DOC, revision: 2 } },
      { id: RUN, user_id: USER, kind: "browser_run", request: {} },
    ],
    company_roles: [{ role_id: ROLE, name: "ML Engineer", external_jd_url: "https://jobs.example/ml", company_workspace: { company_name: "Acme" } }],
  };
  const prepare = await run("browser", { action: "run", task: "Read the form", roles: [ROLE], url: "https://jobs.example/ml" }, { tables });
  assert.deepEqual(prepare.calls[0], { name: "use_browser", input: { action: "run", task: "Read the form", url: "https://jobs.example/ml", role_refs: [ROLE] } });
  const submit = await run("browser", {
    action: "run", session: id("5"), submit: true, task: "Submit", roles: [ROLE], key: `apply:${ROLE}`, attachments: [`${DOC}@3`, SNAP], summary_link: true,
  }, { tables });
  assert.deepEqual(submit.calls[0].input, {
    action: "run", session_id: id("5"), task: "Submit", mode: "execute", role_refs: [ROLE], effect_key: `apply:${ROLE}`,
    documents: [{ document_id: DOC, revision: 3 }, { document_id: DOC, revision: 2, snapshot_id: SNAP }],
    profile_link: { company_name: "Acme", posting_title: "ML Engineer", posting_url: "https://jobs.example/ml" },
  });
  const read = await run("browser", { action: "read", session: RUN }, { tables });
  assert.deepEqual(read.calls[0].input, { action: "read", execution_id: RUN });
  const leaveOut = await run("browser", { action: "run", session: id("5"), mode: "execute", key: "k", summary_link: false }, { tables });
  assert.equal(leaveOut.calls[0].input.profile_link, false);
  const blocked = await run("browser", { action: "run", mode: "execute", key: "k" }, { tables, testAccount: true });
  assert.equal(blocked.calls.length, 0);
  assert.match(String(blocked.result.modelOutput), /test account/);
  // A test account submits only to a test-only fixture Role that lists it, and the check sees that Role and URL.
  const FIXTURE = "https://fixture.example.test/simple";
  const seen: Array<{ roleRefs?: unknown; url?: unknown }> = [];
  const fixture = await run("browser", { action: "run", mode: "execute", key: "k", roles: [id("6")], url: FIXTURE },
    { tables, testAccount: true, testRoleSubmission: input => { seen.push(input); return true; } });
  assert.deepEqual(seen, [{ roleRefs: [id("6")], url: FIXTURE }]);
  assert.equal(fixture.calls[0].name, "use_browser");
  const realRole = await run("browser", { action: "run", mode: "execute", key: "k", roles: [id("6")] },
    { tables, testAccount: true, testRoleSubmission: () => false });
  assert.equal(realRole.calls.length, 0);
});

test("message in a background run saves the form and emails the body", async () => {
  const { calls } = await run("message", {
    subject: "Two questions before I apply",
    body: "Two questions before I apply.",
    covers: ["daily-1"],
    form_title: "Application",
    form_items: [
      { label: "Expected salary", type: "text", value: "1억", required: true },
      { label: "Visa", type: "select", options: ["Yes", "No"] },
    ],
    form_approve: "Send",
    related: [ROLE],
  }, { background: true, tables: { company_roles: [{ role_id: ROLE }] }, responses: { suggest_form: () => ({ ok: true, formId: 12, revision: 1, modelOutput: "Saved" }) } });
  assert.deepEqual(calls, [
    { name: "suggest_form", input: { action: "create", form: {
      kind: "form", title: "Application",
      items: [
        { id: "item_1", label: "Expected salary", type: "text", content: { value: "1억" }, required: true },
        { id: "item_2", label: "Visa", type: "select", content: { options: [{ id: "Yes", label: "Yes" }, { id: "No", label: "No" }] } },
      ],
      positive: { id: "approve", label: "Send", message: "Send" },
      relatedRefs: [{ type: "role", id: ROLE }],
    } } },
    { name: "deliver_career_email", input: { action: "deliver", subject: "Two questions before I apply", body: "Two questions before I apply.", sourceIds: ["daily-1"] } },
  ]);
});

test("message: action items mixed into a form no longer refuse its save", async () => {
  const saved = { responses: { suggest_form: () => ({ ok: true, formId: 5, revision: 1, modelOutput: "Saved" }) } };
  // With its own approve button, the form shows the action as text and the result says so.
  const withApprove = await run("message", { form_title: "Acme", form_approve: "Submit", form_items: [
    { id: "phone", label: "Phone", type: "text", value: "010" },
    { id: "direct", label: "Apply directly instead", description: "On their site", type: "action", button: "Go", value: "I'll apply myself" },
  ] }, saved);
  assert.deepEqual(withApprove.calls[0].input.form, { kind: "form", title: "Acme", items: [
    { id: "phone", label: "Phone", type: "text", content: { value: "010" } },
    { id: "direct", label: "Apply directly instead", description: "On their site", type: "markdown", content: {} },
  ], positive: { id: "approve", label: "Submit", message: "Submit" } });
  assert.match(String(withApprove.result.modelOutput), /Saved[\s\S]*Shown as text without their buttons: "Apply directly instead"/);
  // Without one, its single action's button becomes the form's and sends the answers.
  const single = await run("message", { form_items: [
    { id: "visa", label: "Visa", type: "select", options: ["Yes", "No"] },
    { id: "go", label: "Approve and submit", type: "action", value: "Submit it" },
  ] }, saved);
  assert.deepEqual(single.calls[0].input.form.items.map((item: Row) => item.id), ["visa"]);
  assert.deepEqual(single.calls[0].input.form.positive, { id: "approve", label: "Approve and submit", message: "Submit it" });
  assert.match(String(single.result.modelOutput), /"Approve and submit" became this form's approve button/);
  // Several actions and no approve button: which one sends the answers is not known, so it comes back in the tool's terms.
  await assert.rejects(run("message", { form_items: [{ label: "Phone", type: "text" }, { label: "A", type: "action" }, { label: "B", type: "action" }] }, saved),
    /no form_approve to send its answers/);
  // A list of action items alone keeps each item's button and drops the form's.
  const list = await run("message", { form_approve: "OK", form_items: [{ label: "Prepare Acme", type: "action", button: "Start" }] }, saved);
  assert.equal(list.calls[0].input.form.kind, "suggestion");
  assert.equal("positive" in list.calls[0].input.form, false);
  assert.match(String(list.result.modelOutput), /each item is its own button/);
  // A change that adds an action to an open form is settled the same way.
  const shown = { formId: 9, revision: 1, kind: "form", state: "open", positive: { id: "approve", label: "Submit", message: "Submit" },
    items: [{ id: "phone", label: "Phone", type: "text", content: {} }] };
  const revised = await run("message", { form: "9", form_items: [{ id: "later", label: "Do it later", type: "action" }] },
    { responses: { suggest_form: input => input.action === "read" ? { form: shown } : { formId: 9, revision: 2 } } });
  assert.deepEqual((revised.calls[1].input.form as Row).items.map((item: Row) => [item.id, item.type]), [["phone", "text"], ["later", "markdown"]]);
});

test("message: email delivery, the team, a live reply, task rows and coaching cards", async () => {
  const email = await run("message", { subject: "New roles", body: "Three teams", covers: ["d1"] }, { background: true });
  assert.deepEqual(email.calls, [{ name: "deliver_career_email", input: { action: "deliver", subject: "New roles", body: "Three teams", sourceIds: ["d1"] } }]);
  // A run without the person present has no chat message: even an old channel "chat" goes out as an email.
  await assert.rejects(run("message", { channel: "chat", body: "x" }, { background: true }), /subject is needed/);
  const team = await run("message", { to: "harper_team", body: "Please delete my account." });
  assert.deepEqual(team.calls, [{ name: "contact_harper_team", input: { message: "Please delete my account." } }]);
  const quietTeam = await run("message", { to: "harper_team", body: "x" }, { background: true });
  assert.equal(quietTeam.calls.length, 0);
  const live = await run("message", { body: "Hello" });
  assert.equal(live.calls.length, 0);
  assert.equal(live.result.ok, false);
  const tasks = await run("message", { form_items: [{ label: "Prepare Acme", type: "action", button: "Start", value: "Prepare my Acme application" }] },
    { responses: { suggest_form: () => ({ formId: 3 }) } });
  assert.deepEqual(tasks.calls[0].input.form, { kind: "suggestion", items: [
    { id: "item_1", label: "Prepare Acme", type: "action", content: {}, positive: { id: "start", label: "Start", message: "Prepare my Acme application" } },
  ] });
  const coaching = await run("message", { coaching_topic: "Stay or move", coaching_minutes: 10 }, { responses: {
    manage_career_coaching_activity: input => input.action === "suggest"
      ? { ok: false, status: "conflict", currentActivity: { messageId: 5, revision: 2, status: "suggested", topic: "Old" } }
      : { ok: true, status: "suggested", activityMessage: { coachingActivity: { messageId: 5, revision: 3, status: "suggested", topic: "Stay or move", suggestedMinutes: 10 } } },
  } });
  assert.deepEqual(coaching.calls.map(call => call.input), [
    { action: "suggest", topic: "Stay or move", suggestedMinutes: 10 },
    { action: "update", activityMessageId: 5, expectedRevision: 2, topic: "Stay or move", suggestedMinutes: 10 },
  ]);
  assert.match(String(coaching.result.modelOutput), /Coaching card suggested: "Stay or move"; 10 minutes/);
  await assert.rejects(run("message", { form_items: [{ label: "x", type: "text" }] }, { channel: "voice" }), /call/);
  // A change to an open form: the same card's next revision, its other items as they were.
  const shown = { formId: 547291, revision: 1, kind: "form", state: "open", title: "Furiosa 지원서", relatedRefs: [{ type: "role", id: ROLE }],
    items: [{ id: "phone", label: "Phone", type: "text", content: {} }, { id: "resume", label: "이력서", type: "markdown", content: { value: "없어요" } }] };
  const revised = await run("message", { form: "form:547291", form_items: [{ id: "resume", label: "이력서", type: "markdown", value: "새 이력서를 넣었어요" },
    { id: "note", label: "안내", type: "markdown", value: "확인해 주세요" }] }, { responses: { suggest_form: input => input.action === "read" ? { form: shown } : { formId: 547291, revision: 2 } } });
  assert.deepEqual(revised.calls.map(call => [call.input.action, call.input.formId, call.input.expectedRevision]), [["read", 547291, undefined], ["update", 547291, 1]]);
  assert.deepEqual((revised.calls[1].input.form as Row).items, [
    { id: "phone", label: "Phone", type: "text", content: {} },
    { id: "resume", label: "이력서", type: "markdown", content: { value: "새 이력서를 넣었어요" } },
    { id: "note", label: "안내", type: "markdown", content: { value: "확인해 주세요" } },
  ]);
  assert.deepEqual((revised.calls[1].input.form as Row).relatedRefs, [{ type: "role", id: ROLE }]);
  await assert.rejects(run("message", { form: "547291", form_items: [{ id: "phone", label: "Phone", type: "text" }] },
    { responses: { suggest_form: () => ({ form: { ...shown, state: "answered" } }) } }), /answered; show a new form/);
  // A resume item carries the changes for the posting, checked now against the resume they start from.
  const { parseResumeInput, structureResume } = await import("@/lib/resumes/schema");
  const resume = structureResume(parseResumeInput({ action: "create", document_name: "Kim",
    content: { language: "en", basics: { name: "Kim" }, experience: [{ title: "Engineer", organization: "A", bullets: ["Built models"] }] } }));
  const entry = resume.content.experience![0].id;
  const saved = [{ id: DOC, talent_id: USER, is_deleted: false, revision: 2, file_name: "Kim.pdf", origin_type: "harper_generated_resume", structured_content: resume }];
  const change = { op: "set", path: `/experience/${entry}/bullets/0`, value: "Built models for three customers", why: "Customer delivery" };
  const withResume = await run("message", { form_items: [{ id: "resume", label: "이력서", type: "resume", value: DOC, changes: [change] }],
    related: [`document:${DOC}`] }, { tables: { talent_documents: saved }, responses: { suggest_form: () => ({ formId: 4 }) } });
  assert.deepEqual((withResume.calls[0].input.form as Row).relatedRefs, [{ type: "document", id: DOC }], "a document is related as results print it");
  const resumeItem = (withResume.calls[0].input.form as Row).items[0];
  assert.deepEqual([resumeItem.content.documentId, resumeItem.content.revision, resumeItem.content.value], [DOC, 2, ["c1"]]);
  assert.deepEqual([resumeItem.content.records[0].before, resumeItem.content.records[0].after, resumeItem.content.records[0].why],
    ["Built models", "Built models for three customers", "Customer delivery"]);
  await assert.rejects(run("message", { form_items: [{ label: "이력서", type: "resume", value: DOC, changes: [{ op: "set", path: "/experience/nope/title", value: "Lead" }] }] },
    { tables: { talent_documents: saved } }), /changes/);
  await assert.rejects(run("message", { form_items: [{ label: "이력서", type: "resume", value: DOC, changes: [change] }] },
    { tables: { talent_documents: [{ ...saved[0], origin_type: "upload", structured_content: null }] } }), /uploaded file/);
});

test("contact_company resolves the target, sets the materials and starts the introduction", async () => {
  const tables = {
    talent_opportunity_recommendation: [{ id: REC, talent_id: USER, role_id: ROLE }],
    talent_profiles: [{ id: PROFILE, talent_id: USER, current_revision: 7 }],
    agent_contact_messages: [{ id: id("6"), root_id: id("7") }],
  };
  const intro = await run("contact_company", { to: REC, body: "They'd like to talk.", introduce: true, materials: [`${DOC}@4`, PROFILE] }, {
    tables,
    responses: {
      assign_to_role: input => input.action === "read" ? { latestRevision: 2 } : { selectionRef: "sel-1", modelOutput: "Role materials set" },
      contact_company: () => ({ status: "accepted", messageId: "m1", modelOutput: "Agent message m1." }),
    },
  });
  assert.deepEqual(intro.calls, [
    { name: "assign_to_role", input: { roleId: ROLE, action: "read" } },
    { name: "assign_to_role", input: { roleId: ROLE, action: "set", expectedRevision: 2, profileId: PROFILE, profileRevision: 7, documents: [{ documentId: DOC, revision: 4 }] } },
    { name: "contact_company", input: { relayContent: "They'd like to talk.", recommendationId: REC, acceptIntroduction: true, selectionRef: "sel-1" } },
  ]);
  const reply = await run("contact_company", { to: id("6"), body: "Thursday works." }, { tables });
  assert.deepEqual(reply.calls[0].input, { relayContent: "Thursday works.", replyToMessageId: id("6") });
  const ops = await run("contact_company", { to: "ops-contact:abc", body: "Yes, still interested", introduce: true }, {
    tables, responses: { contact_company: () => ({ ok: true, status: "recorded", idempotent: false, assistantInstruction: "Acknowledge.", modelOutput: "The user's response is recorded. Acknowledge naturally." }) },
  });
  assert.deepEqual(ops.calls[0].input, { relayContent: "Yes, still interested", connectionId: "ops-contact:abc", resumeConfirmed: true });
  assert.doesNotMatch(String(ops.result.modelOutput), /Acknowledge/);
});

test("send_as_user maps an email reply and a calendar change; test accounts send nothing", async () => {
  const tables = { company_roles: [{ role_id: ROLE, name: "ML Engineer", external_jd_url: null, company_workspace: { company_name: "Acme" } }] };
  const mail = await run("send_as_user", { kind: "email", to: ["hr@acme.ai"], body: "Attached.", reply_to: "acct/msg1", key: `apply:${ROLE}`, attachments: [`${DOC}@1`], summary_link: ROLE }, { tables });
  assert.deepEqual(mail.calls[0], { name: "write_email", input: {
    to: ["hr@acme.ai"], cc: [], bcc: [], subject: "", body: "Attached.", reply_to_message_ref: { kind: "email_message", id: "acct/msg1" },
    effect_key: `apply:${ROLE}`, documents: [{ document_id: DOC, revision: 1 }],
    profile_link: { company_name: "Acme", posting_title: "ML Engineer", posting_url: null },
  } });
  const calendar = await run("send_as_user", { kind: "calendar", key: "interview:acme", target: 'evt1@"3181"', event: { summary: "Acme interview" }, notify: "external_only" });
  assert.deepEqual(calendar.calls[0], { name: "write_calendar", input: {
    action: "update", event_id: "evt1", etag: '"3181"', event: { summary: "Acme interview" }, send_updates: "externalOnly", effect_key: "interview:acme",
  } });
  const cancel = await run("send_as_user", { kind: "calendar", key: "k", target: "evt1@e2", cancel: true, notify: "all" });
  assert.equal(cancel.calls[0].input.action, "cancel");
  await assert.rejects(run("send_as_user", { kind: "calendar", key: "k", event: {} }), /notify is needed/);
  await assert.rejects(run("send_as_user", { kind: "email", to: ["a@b.c"], body: "x" }), /subject is needed/);
  const blocked = await run("send_as_user", { kind: "email", to: ["a@b.c"], subject: "s", body: "x" }, { testAccount: true });
  assert.equal(blocked.calls.length, 0);
  assert.equal(blocked.result.ok, false);
});

test("schedule creates with a title from its instruction and changes status by revision", async () => {
  const tables = { talent_matchings: [{ id: MATCHING, talent_id: USER }], meeting_schedules: [{ id: MEETING, talent_id: USER }],
    talent_agent_schedules: [{ id: id("8"), talent_id: USER, revision: 5, status: "paused", target_refs: { flexibleTiming: true } }] };
  const created = await run("schedule", { instruction: "Check whether Acme opened an ML role. Tell them if it did.", when: "2026-12-01T09:00:00+09:00", targets: [MATCHING, MEETING] }, { tables });
  assert.deepEqual(created.calls[0], { name: "upsert_schedule", input: {
    action: "create", title: "Check whether Acme opened an ML role.", instruction: "Check whether Acme opened an ML role. Tell them if it did.",
    next_run_at: "2026-12-01T09:00:00+09:00", target_refs: { meetingScheduleIds: [MEETING], matchingId: MATCHING },
  } });
  const paused = await run("schedule", { id: `${id("8")}@5`, status: "paused" }, { tables });
  assert.deepEqual(paused.calls[0].input, { action: "pause", schedule_id: id("8"), expected_revision: 5 });
  const resumed = await run("schedule", { id: id("8"), status: "active", every_days: 7, targets: [MATCHING] }, { tables });
  assert.deepEqual(resumed.calls[0].input, { action: "resume", schedule_id: id("8"), expected_revision: 5, interval_days: 7,
    target_refs: { flexibleTiming: true, matchingId: MATCHING } });
  await assert.rejects(run("schedule", { when: "2026-12-01T09:00:00+09:00" }), /instruction is needed/);
  // The schedules/ file Harper reads names the same schedule.
  const byPath = await run("schedule", { id: `schedules/check-acme--${id("8").slice(0, 8)}.md`, status: "cancelled" }, { tables });
  assert.deepEqual(byPath.calls[0].input, { action: "cancel", schedule_id: id("8"), expected_revision: 5 });
  await assert.rejects(run("schedule", { id: "schedules/check-acme--99999999.md", status: "cancelled" }, { tables }), /No schedule/);
});

test("the memory review sets a one-time run but reaches no one and leaves saved and recurring schedules alone", async () => {
  const recorder = recordLegacyCalls();
  try {
    const context = toolContext({ background: true, tables: { talent_agent_schedules: [{ id: id("8"), talent_id: USER, revision: 5, status: "active" }] } });
    (context as unknown as Row).backgroundInvocation.trigger = "career_memory_review";
    const once = { instruction: "Find who leads Luminous Lab's design team and tell them, as promised.", when: "2026-11-26T10:00:00+09:00" };
    await executeHarperTool("schedule", once, context);
    await executeHarperTool("schedule", { ...once, every_days: null, status: "active" }, context);
    assert.deepEqual(recorder.calls.map(call => [call.name, call.input.action]), [["upsert_schedule", "create"], ["upsert_schedule", "create"]]);
    for (const [name, input] of [
      ["schedule", { ...once, every_days: 3 }],
      ["schedule", { id: id("8"), status: "paused" }],
      ["schedule", { id: id("8"), when: "2026-11-27T10:00:00+09:00" }],
      ["message", { body: "Hi" }],
      ["web_search", { query: "Luminous Lab design lead" }],
    ] as const) {
      const result = await executeHarperTool(name, input, context) as Row;
      assert.equal(result.status, "refused", `${name} ${JSON.stringify(input)}`);
    }
    assert.equal(recorder.calls.length, 2, "nothing refused reached an executor");
  } finally {
    setHarperToolDeps();
  }
});

test("something new in their name waits for them unless a message of theirs stands behind the run", async () => {
  const RUN = "33333333-3333-4333-8333-333333333333", SESSION = id("5"), EARLIER = id("6"), INTRO = id("7"), SCHEDULE = id("8");
  const tables = (scheduleMessage: number | null) => ({
    opportunity_discovery_run: [{ id: RUN, trigger_payload: { sourceEvents: [{ sourceKind: "schedule", sourceId: SCHEDULE }] } }],
    talent_agent_schedules: [{ id: SCHEDULE, talent_id: USER, source_message_id: scheduleMessage }],
    talent_external_operations: [{ id: EARLIER, user_id: USER, kind: "browser_run", parent_id: SESSION, request: { mode: "execute" } }],
    agent_contact_messages: [{ id: INTRO, root_id: INTRO, role_id: ROLE }],
    talent_opportunity_recommendation: [{ id: REC, talent_id: USER, role_id: ROLE }],
  });
  const attempt = async (name: string, input: Row, options: { scheduleMessage?: number | null; person?: boolean; theirThread?: boolean } = {}) => {
    const recorder = recordLegacyCalls();
    setHarperToolDeps({ runLegacy: async (legacyName, legacyInput) => { recorder.calls.push({ name: legacyName, input: legacyInput as Row }); return { ok: true, modelOutput: "done" }; },
      isTestAccount: async () => false, replyContinuesTheirThread: async () => options.theirThread === true });
    try {
      const context = toolContext({ background: true, tables: tables(options.scheduleMessage ?? null) }) as unknown as Row;
      if (!options.person) context.userMessageId = null;
      const result = await executeHarperTool(name, input, context as any) as Row;
      return { status: result.status, text: String(result.modelOutput ?? ""), calls: recorder.calls.map(call => call.name) };
    } finally {
      setHarperToolDeps();
    }
  };
  // Harper's own run: new things in their name are prepared and brought to them.
  for (const [name, input] of [
    ["browser", { action: "run", submit: true, task: "Submit", roles: [ROLE] }],
    ["contact_company", { to: REC, body: "Hello", introduce: true }],
    ["contact_company", { to: REC, body: "Hello" }],
    ["send_as_user", { kind: "email", to: ["lead@acme.example"], subject: "Hi", body: "Hello" }],
    ["send_as_user", { kind: "calendar", key: "intro:acme", notify: "all", event: { summary: "Chat" } }],
  ] as const) {
    const refused = await attempt(name, input);
    assert.equal(refused.status, "needs_their_decision", `${name} ${JSON.stringify(input)}`);
    assert.match(refused.text, /bring it to them with message/);
    assert.deepEqual(refused.calls, [], "nothing reached an executor");
  }
  // Continuing what they started goes ahead: a prepared form, a reply in an introduction, a submission under way,
  // and a reply where their account already wrote.
  assert.deepEqual((await attempt("browser", { action: "run", task: "Read the form", roles: [ROLE] })).calls, ["use_browser"]);
  assert.deepEqual((await attempt("contact_company", { to: INTRO, body: "Tuesday works." })).calls, ["contact_company"]);
  assert.deepEqual((await attempt("browser", { action: "run", session: SESSION, submit: true, task: "Enter the code" })).calls, ["use_browser"]);
  const reply = { kind: "email", reply_to: "acct/m1", body: "Thanks, Tuesday works." };
  assert.deepEqual((await attempt("send_as_user", reply, { theirThread: true })).calls, ["write_email"]);
  assert.equal((await attempt("send_as_user", reply, { theirThread: false })).status, "needs_their_decision");
  // A schedule they asked for, or their own message, stands behind the run.
  const email = { kind: "email", to: ["lead@acme.example"], subject: "Hi", body: "Hello" };
  assert.deepEqual((await attempt("send_as_user", email, { scheduleMessage: 41 })).calls, ["write_email"]);
  assert.deepEqual((await attempt("send_as_user", email, { person: true })).calls, ["write_email"]);
});

test("delegate starts an independent run, or changes the work it replaces", async () => {
  const started = await run("delegate", { task: "Research Acme's ML team", expected_result: "Leaders and hiring signals", constraints: "Public sources only" });
  const { identity, ...start } = started.calls[0].input;
  assert.deepEqual(start, {
    action: "start", mode: "independent", instruction: "Research Acme's ML team\n\nExpected result: Leaders and hiring signals\n\nConstraints: Public sources only",
  });
  // start_career_work refuses work without an identity ("Work identity, purpose and user source required").
  assert.match(String(identity), /^delegate:.+:[0-9a-f]{16}$/);
  const again = await run("delegate", { task: "Research Acme's ML team", expected_result: "Leaders and hiring signals", constraints: "Public sources only" });
  assert.equal(again.calls[0].input.identity, identity, "the same task in the same reply reuses its work");
  const tables = { talent_external_operations: [{ id: id("9"), user_id: USER, kind: "delegated_work", status: "running", revision: 4 }] };
  const replaced = await run("delegate", { task: "Also cover Beta", replaces: id("9") }, { tables });
  assert.deepEqual(replaced.calls[0].input, { action: "update", work_id: id("9"), expected_revision: 4, instruction: "Also cover Beta" });
});

test("a delegated run can't hand work on, neither new work nor a change to open work", async () => {
  const recorder = recordLegacyCalls();
  try {
    const tables = { talent_external_operations: [{ id: id("9"), user_id: USER, kind: "delegated_work", status: "running", revision: 4 }] };
    // Its context carries the person's message as its source, which alone would let it start more runs.
    const context = { ...toolContext({ tables }), delegated: true, userMessageId: 5 };
    await assert.rejects(executeHarperTool("delegate", { task: "Research Beta" }, context), /itself delegated work/);
    await assert.rejects(executeHarperTool("delegate", { task: "Also cover Beta", replaces: id("9") }, context), /itself delegated work/);
    assert.deepEqual(recorder.calls, []);
  } finally {
    setHarperToolDeps();
  }
});

test("a quick delegate is kept on the work, and a quick run only reads and saves company research", async () => {
  const quick = await run("delegate", { task: "Find Acme's latest funding", quick: true });
  assert.equal(quick.calls[0].input.pace, "quick");
  assert.equal((await run("delegate", { task: "Find Acme's latest funding" })).calls[0].input.pace, undefined);
  const recorder = recordLegacyCalls();
  try {
    const context = { ...toolContext(), delegated: true, delegatedQuick: true, userMessageId: 5 };
    for (const name of ["upsert_opportunities", "write", "search_opportunities", "schedule", "contact_company"]) {
      const result = await executeHarperTool(name, {}, context) as { status: string };
      assert.equal(result.status, "refused", name);
    }
    assert.deepEqual(recorder.calls, []);
  } finally {
    setHarperToolDeps();
  }
});

test("upsert_plan keeps its executor with flat changes", async () => {
  const plan = await run("upsert_plan", { changes: [{ text: "Search postings" }] });
  assert.deepEqual(plan.calls[0], { name: "upsert_plan", input: { changes: [{ text: "Search postings" }] } });
});

test("get_role_context reads numbers, IDs and posting URLs, and looks nothing up by name", async () => {
  const result = await run("get_role_context", { roles: ["[3]", ROLE, "https://jobs.example/1", "Toss ML Engineer"], full: true }, {
    tables: { company_roles: [{ role_id: ROLE2, external_jd_url: "https://jobs.example/1" }] },
    responses: { get_role_context: () => ({ roles: [], modelOutput: "Role details" }) },
  });
  assert.deepEqual(result.calls, [{ name: "get_role_context", input: { roleIds: [3, ROLE, ROLE2], jd: "full" } }]);
  assert.match(String(result.result.modelOutput), /"Toss ML Engineer": not a role ID, option number or posting URL/);
  assert.match(String(result.result.modelOutput), /Role details/);

  const named = await run("get_role_context", { roles: ["Toss ML Engineer"] });
  assert.deepEqual(named.calls, []);
  assert.match(String(named.result.modelOutput), /not a role ID, option number or posting URL/);
});

test("search_opportunities builds today's plan from flat arguments and the goal's search", async () => {
  const goal = "abcdef12-0000-4000-8000-000000000000";
  const result = await run("search_opportunities", {
    goal: "searches/ml-roles--abcdef12", titles: ["ML Engineer"], keywords: ["PyTorch|딥러닝"], countries: ["kr", "US"],
    about: "AI infrastructure", like: ["4"], named: ["https://acme.ai"], limit: 100,
  }, { tables: { talent_matchings: [{ id: goal, talent_id: USER }] } });
  assert.deepEqual(result.calls[0], { name: "search_opportunities", input: {
    action: "search", matchingId: goal,
    postings: { roleTitles: ["ML Engineer"], countries: { KR: { weight: 1 }, US: { weight: 1 } }, ftsKeywords: [{ terms: ["PyTorch", "딥러닝"], weight: 1 }] },
    companies: { about: "AI infrastructure", like: ["4"] },
    named: ["https://acme.ai"], evaluationLimit: 100,
  } });
  await assert.rejects(run("search_opportunities", { keywords: ["Rust"] }), /titles is needed/);
  await assert.rejects(run("search_opportunities", { titles: ["PM"] }), /countries is needed/);
  // Beside a company route, posting-only filters have nothing to narrow: the company search runs and says so.
  const aboutOnly = await run("search_opportunities", { goal: "searches/ml-roles--abcdef12", about: "logistics data", countries: ["KR"] },
    { tables: { talent_matchings: [{ id: goal, talent_id: USER }] } });
  assert.deepEqual(aboutOnly.calls[0].input, { action: "search", matchingId: goal, companies: { about: "logistics data" } });
  assert.match(String(aboutOnly.result.modelOutput), /countries narrow posting searches \(titles\) and were not used here/);
  // A search with no goal continues the search this request works on…
  const continued = await run("search_opportunities", { named: ["Acme"] }, { researchMatchingId: MATCHING });
  assert.deepEqual(continued.calls.map(call => call.name), ["search_opportunities"]);
  assert.deepEqual(continued.calls[0].input, { action: "search", named: ["Acme"] });
  // …and with none, it is kept as a search of its own, so its options stay numbered for later turns and runs.
  const named = await run("search_opportunities", { named: ["Acme"] }, { responses: {
    upsert_matching: () => ({ matching: { id: MATCHING }, listRevision: "1" }),
    search_opportunities: () => ({ ok: true, modelOutput: "1 evaluated.\nShowing 1 of 4 by weighted score. Next: cursor c-2." }),
  } });
  assert.deepEqual(named.calls.map(call => call.name), ["upsert_matching", "search_opportunities"]);
  assert.equal(named.calls[0].input.title, "Acme");
  assert.deepEqual(named.calls[1].input, { action: "search", matchingId: MATCHING, named: ["Acme"] });
  assert.match(String(named.result.modelOutput), /The rest are in the search's candidates\.md\./, "Harper has no cursor argument");
  assert.match(String(named.result.modelOutput), /saved as the search "Acme"/);
});

test("a goal's first search starts that goal's search and runs on it", async () => {
  const goalNote = "abcdef12-0000-4000-8000-0000000000aa";
  const tables = {
    talent_notes: [{ id: goalNote, talent_id: USER, kind: "think", title: "AI PM", content: "AI 제품 PM으로 옮긴다.", matching_id: null }],
    talent_contexts: [{ id: 7, talent_id: USER, ref: 1, collection: "brief", label: "Desired role", key: "desired_role", content: "AI 제품 PM", deleted_at: null,
      importance: null, revision: 1, source_refs: [], created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" }],
  };
  const first = await run("search_opportunities", { goal: "goals/ai-pm--abcdef12", titles: ["AI PM"], countries: ["KR"] }, { tables, responses: {
    upsert_matching: () => ({ matching: { id: MATCHING }, listRevision: "1" }),
    search_opportunities: () => ({ ok: true, modelOutput: "3 options evaluated" }),
  } });
  assert.deepEqual(first.calls[0], { name: "upsert_matching", input: { action: "create", title: "AI PM",
    criteria: { brief: [{ ref: 1, label: "Desired role", content: "AI 제품 PM" }], scope: "AI PM\nAI 제품 PM으로 옮긴다." } } });
  assert.deepEqual(first.context.admin.rpcCalls.map((call: Row) => [call.name, call.args.p_note, call.args.p_action, call.args.p_matching]),
    [["write_career_note_v1", goalNote, "update", MATCHING]]);
  assert.equal(first.calls[1].input.matchingId, MATCHING, "the search runs on the goal's new search");
  assert.match(String(first.result.modelOutput), /3 options evaluated\n\nThis was the goal's first search, so it became the goal's search/);
  // A goal that has its search keeps it.
  const later = await run("search_opportunities", { goal: "goals/ai-pm--abcdef12", titles: ["AI PM"], countries: ["KR"] },
    { tables: { ...tables, talent_notes: [{ ...tables.talent_notes[0], matching_id: MATCHING }] } });
  assert.deepEqual(later.calls.map(call => call.name), ["search_opportunities"]);
  assert.equal(later.calls[0].input.matchingId, MATCHING);
  assert.deepEqual(later.context.admin.rpcCalls, []);
});

test("upsert_opportunities splits each item into publishing, hiding, stage and decision calls", async () => {
  const tables = {
    talent_opportunity_recommendation: [{ id: REC, talent_id: USER }],
    company_roles: [{ role_id: ROLE, source_type: "external" }, { role_id: ROLE2, source_type: "external" }, { role_id: id("9"), source_type: "internal" }],
    company_workspace: [{ company_workspace_id: COMPANY }],
  };
  const { calls } = await run("upsert_opportunities", { items: [
    { target: REC, explanation: "Their infra team is growing", rank: 1 },
    { target: ROLE, visible: false },
    { target: COMPANY, stage: "applied" },
    { target: ROLE2, decision: "dislike", reason: "Too far" },
    { target: id("9"), decision: "keep" },
    { target: 7, explanation: "Small team, strong founders" },
  ] }, { tables });
  // Each kind of change is one call for every item that asks for it, items in their own order.
  assert.deepEqual(calls, [
    { name: "apply_to_internal_role", input: { roleId: id("9") } },
    { name: "upsert_opportunities", input: { action: "add", items: [
      { recommendationId: REC, explanation: "Their infra team is growing", rank: 1 },
      { candidate: 7, explanation: "Small team, strong founders" },
    ] } },
    { name: "upsert_opportunities", input: { action: "archive", items: [{ roleId: ROLE }] } },
    { name: "upsert_opportunities", input: { action: "set_stage", items: [{ companyWorkspaceId: COMPANY, savedStage: "applied" }] } },
    { name: "update_recommended_opportunity_feedback", input: { items: [
      { roleId: ROLE2, feedback: "dislike", feedbackReason: "Too far" },
      { roleId: id("9"), feedback: "keep" },
    ] } },
  ]);
  // A wrong target is that item's failure, not the call's.
  const mixed = await run("upsert_opportunities", { items: [{ target: "Acme", explanation: "x" }, { target: REC, explanation: "Strong team" }] }, { tables });
  assert.deepEqual(mixed.calls.map(call => call.name), ["upsert_opportunities"]);
  assert.match(String(mixed.result.modelOutput), /Item 1 \(Acme\)\nNot done: Acme: not in Harper's company directory/);
  await assert.rejects(run("upsert_opportunities", { items: [{ target: "Acme" }] }, { tables }), /official website or LinkedIn page/);
});

test("upsert_opportunities publishes whatever points at an opportunity, resolving and importing it first", async () => {
  const tables = {
    company_roles: [{ role_id: ROLE, source_type: "external", external_jd_url: "https://jobs.example/saved" }],
    company_workspace: [{ company_workspace_id: COMPANY }],
  };
  const NEW_ROLE = id("7"), EVERFUL = id("8");
  const resolved: string[][] = [];
  const resolveCompanies = (refs: string[]) => {
    resolved.push(refs);
    if (refs[0] === "https://www.everful.com") return { ids: [EVERFUL], registered: [EVERFUL], notes: ["https://www.everful.com: added to Harper's company directory as \"Everful\""] };
    if (refs[0] === "Toss") return { ids: [COMPANY], registered: [], notes: [] };
    if (refs[0] === "Tos") return { ids: [COMPANY, id("6")], registered: [], notes: ["Tos: no exact name; compared Toss, Tossplace"] };
    return { ids: [], registered: [], notes: [`${refs[0]}: not in Harper's company directory`] };
  };
  const responses = { save_job_posting: () => ({ ok: true, postingRoleIds: [NEW_ROLE], modelOutput: "Public posting indexed" }) };
  const published = await run("upsert_opportunities", { items: [
    { target: "https://www.everful.com", explanation: "Series A, building a global commerce team" },
    { target: "https://jobs.example/saved", explanation: "Saved posting" },
    { target: "https://jobs.example/new", kind: "posting", explanation: "New posting" },
    { target: `company_workspace:${COMPANY}`, explanation: "Printed reference" },
    { target: "Toss", explanation: "Known by name" },
  ] }, { tables, responses, resolveCompanies });
  // The posting is imported while targets resolve; then every item is published in one write.
  assert.deepEqual(published.calls, [
    { name: "save_job_posting", input: { postings: [{ url: "https://jobs.example/new", mode: "index" }] } },
    { name: "upsert_opportunities", input: { action: "add", items: [
      { companyWorkspaceId: EVERFUL, explanation: "Series A, building a global commerce team" },
      { roleId: ROLE, explanation: "Saved posting" },
      { roleId: NEW_ROLE, explanation: "New posting" },
      { companyWorkspaceId: COMPANY, explanation: "Printed reference" },
      { companyWorkspaceId: COMPANY, explanation: "Known by name" },
    ] } },
  ]);
  assert.deepEqual(resolved.map(refs => refs[0]).sort(), ["Toss", "https://www.everful.com"]);
  assert.match(String(published.result.modelOutput), /added to Harper's company directory as "Everful"/);
  assert.match(String(published.result.modelOutput), /https:\/\/jobs\.example\/new: imported into Harper's postings/);
  // An ambiguous name and a social post say what would work instead; nothing is published for them.
  const failed = await run("upsert_opportunities", { items: [
    { target: "Tos", explanation: "x" },
    { target: "https://www.linkedin.com/posts/someone_hiring-123", explanation: "x" },
  ] }, { tables, resolveCompanies });
  assert.deepEqual(failed.calls, []);
  assert.match(String(failed.result.modelOutput), /Item 1 \(Tos\)\nNot done: Tos: no exact name; compared Toss, Tossplace\. Give its official website/);
  assert.match(String(failed.result.modelOutput), /is a social post: save it with save_job_posting/);
});

test("upsert_opportunities publishes one opportunity per company in a reply, across its calls", async () => {
  const OTHER = id("9"), ROLE3 = id("3");
  const tables = {
    company_roles: [{ role_id: ROLE, company_workspace_id: COMPANY }, { role_id: ROLE2, company_workspace_id: COMPANY },
      { role_id: ROLE3, company_workspace_id: OTHER }],
    company_workspace: [{ company_workspace_id: COMPANY }, { company_workspace_id: OTHER }],
  };
  const recorder = recordLegacyCalls();
  try {
    // One reply's calls share its workspace session.
    const context = toolContext({ tables });
    const first = await executeHarperTool("upsert_opportunities", { items: [
      { target: `role:${ROLE}`, explanation: "Best of the three" },
      { target: `role:${ROLE2}`, explanation: "Same company" },
      { target: `role:${ROLE3}`, explanation: "Another company" },
    ] }, context) as Row;
    assert.deepEqual(recorder.calls.map(call => call.input.items), [[
      { roleId: ROLE, explanation: "Best of the three" }, { roleId: ROLE3, explanation: "Another company" }]]);
    assert.match(String(first.modelOutput), /Item 2 \(role:[^)]+\)\nNot done: Its company already has an opportunity in this reply \(item 1 of this call\)/);
    // A later call in the same reply: the company's other posting waits, the same one can be updated.
    const second = await executeHarperTool("upsert_opportunities", { items: [
      { target: `role:${ROLE2}`, explanation: "Trying again" },
      { target: `role:${ROLE}`, explanation: "Sharper reason" },
    ] }, context) as Row;
    assert.deepEqual(recorder.calls.at(-1)?.input.items, [{ roleId: ROLE, explanation: "Sharper reason" }]);
    assert.match(String(second.modelOutput), new RegExp(`Not done: Its company already has an opportunity in this reply \\(role:${ROLE}, published earlier in this reply\\)`));
    // The next reply starts fresh.
    await executeHarperTool("upsert_opportunities", { items: [{ target: `role:${ROLE2}`, explanation: "Next reply" }] }, toolContext({ tables }));
    assert.deepEqual(recorder.calls.at(-1)?.input.items, [{ roleId: ROLE2, explanation: "Next reply" }]);
  } finally {
    setHarperToolDeps();
  }
});

test("upsert_opportunities resolves a page Harper has no posting for only as kind says", async () => {
  const tables = { company_workspace: [{ company_workspace_id: COMPANY, company_name: "42dot", homepage_url: "https://42dot.ai/careers" }] };
  const page = "https://42dot.ai/en/company/about";
  const resolveCompanies = (refs: string[]) => refs[0] === page ? { ids: [COMPANY], registered: [], notes: [] } : { ids: [], registered: [], notes: [] };
  // Company: the company whose site it is; nothing is imported.
  const company = await run("upsert_opportunities", { items: [{ target: page, kind: "company", explanation: "Hyundai's software center" }] },
    { tables, resolveCompanies });
  assert.deepEqual(company.calls, [{ name: "upsert_opportunities", input: { action: "add", items: [{ companyWorkspaceId: COMPANY, explanation: "Hyundai's software center" }] } }]);
  // Without kind nothing is guessed: neither imported nor published.
  await assert.rejects(run("upsert_opportunities", { items: [{ target: page, explanation: "x" }] }, { tables, resolveCompanies }),
    /Harper has no posting at this address\. Say what it is: kind posting imports it/);
  // Posting: imported, and published as the role it became.
  const NEW_ROLE = id("7");
  const posting = await run("upsert_opportunities", { items: [{ target: "https://42dot.ai/careers/123", kind: "posting", explanation: "Robotics" }] },
    { tables, resolveCompanies, responses: { save_job_posting: () => ({ ok: true, postingRoleIds: [NEW_ROLE], modelOutput: "Public posting indexed" }) } });
  assert.deepEqual(posting.calls.map(call => call.name), ["save_job_posting", "upsert_opportunities"]);
  assert.deepEqual(posting.calls[1].input.items, [{ roleId: NEW_ROLE, explanation: "Robotics" }]);
  // A company's front page is not a posting; a name is never a posting.
  await assert.rejects(run("upsert_opportunities", { items: [{ target: "https://42dot.ai", kind: "posting", explanation: "x" }] }, { tables, resolveCompanies }),
    /not a posting\. Give the posting's own URL, or kind company/);
  await assert.rejects(run("upsert_opportunities", { items: [{ target: "42dot", kind: "posting", explanation: "x" }] }, { tables, resolveCompanies }),
    /a posting is named by its URL, ID or option number/);
});

test("upsert_opportunities writes several items once and keeps each item's receipt, retrying alone when the write fails", async () => {
  const CLOSED = id("4");
  const tables = {
    company_roles: [{ role_id: ROLE, source_type: "external" }, { role_id: ROLE2, source_type: "external" }, { role_id: CLOSED, source_type: "external" }],
    company_workspace: [{ company_workspace_id: COMPANY }],
  };
  const recOf = (row: Row) => `rec-${row.roleId ?? row.companyWorkspaceId}`;
  // The list write as the database runs it: one recommendation per item in order, or nothing when any item is refused.
  const responses = { upsert_opportunities: (input: Row) => {
    if (input.items.some((row: Row) => row.roleId === CLOSED)) throw new Error("Role is unavailable");
    const ids = input.items.map(recOf);
    return { action: "add", recommendationIds: ids, companyOverviews: `Employer cards not yet shown in this request:\n${input.items.length} employers`,
      searchWork: "Search work in this request so far: 1 search.", modelOutput: `List operation add; recommendations: ${ids.join(", ")}.` };
  } };
  const items = [
    { target: ROLE, explanation: "Strong infra team" },
    { target: COMPANY, explanation: "Series B, hiring in Seoul" },
    { target: ROLE2, explanation: "Owns the data platform" },
  ];
  const once = await run("upsert_opportunities", { items }, { tables, responses });
  assert.deepEqual(once.calls, [{ name: "upsert_opportunities", input: { action: "add", items: [
    { roleId: ROLE, explanation: "Strong infra team" },
    { companyWorkspaceId: COMPANY, explanation: "Series B, hiring in Seoul" },
    { roleId: ROLE2, explanation: "Owns the data platform" },
  ] } }]);
  const receipt = String(once.result.modelOutput);
  assert.equal(once.result.ok, true);
  assert.match(receipt, new RegExp(`^Item 1 \\(${ROLE}\\)\nList operation add; recommendations: rec-${ROLE}\\.\n\nItem 2 \\(${COMPANY}\\)\nList operation add; recommendations: rec-${COMPANY}\\.\n\nItem 3 \\(${ROLE2}\\)\nList operation add; recommendations: rec-${ROLE2}\\.\n\n`));
  // What belongs to the write as a whole is said once, after the items.
  assert.equal(receipt.split("Employer cards not yet shown").length, 2);
  assert.match(receipt, /3 employers\n\nSearch work in this request so far: 1 search\.$/);

  // A target that can't be resolved and a closed role fail alone; the others are still published, in input order.
  const mixed = await run("upsert_opportunities", { items: [
    { target: ROLE, explanation: "Strong infra team" },
    { target: "Acme", explanation: "x" },
    { target: CLOSED, explanation: "Closed last week" },
    { target: COMPANY, explanation: "Series B, hiring in Seoul" },
  ] }, { tables, responses });
  assert.deepEqual(mixed.calls.map(call => call.input.items.map((row: Row) => row.roleId ?? row.companyWorkspaceId)),
    [[ROLE, CLOSED, COMPANY], [ROLE], [CLOSED], [COMPANY]], "the refused write is retried item by item");
  const text = String(mixed.result.modelOutput);
  assert.equal(mixed.result.ok, false);
  const order = [`Item 1 (${ROLE})\nList operation add; recommendations: rec-${ROLE}.`, "Item 2 (Acme)\nNot done: Acme: not in Harper's company directory",
    `Item 3 (${CLOSED})\nNot done: Role is unavailable`, `Item 4 (${COMPANY})\nList operation add; recommendations: rec-${COMPANY}.`].map(part => text.indexOf(part));
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), text);
  assert.equal(text.split("Search work in this request so far").length, 2, "the request's search work once, at the end");
});

test("read_companies, upsert_company and follow_company resolve companies, sources and follows", async () => {
  const read = await run("read_companies", { companies: ["3", "Acme"], topics: ["funding"], check: true });
  assert.deepEqual(read.calls[0], { name: "read_companies", input: { companies: ["3", "Acme"], topics: ["funding"], check: true } });
  const page = id("5"), entry = id("6");
  const saved = await run("upsert_company", { entries: [{
    company: "Acme", label: "summary", content: "Acme builds ML infra.",
    sources: ["https://acme.ai/about", "web_resource:W1@obs2"], replaces: `company_datum:${entry} revision 3`,
  }] }, { tables: { documents: [{ id: page, url: "https://acme.ai/about", source_scope: "public", markdown: "About Acme", current_observation_id: "o1" }] } });
  assert.deepEqual(saved.calls[0], { name: "upsert_company", input: { entries: [{
    target: { name: "Acme" }, label: "summary", content: "Acme builds ML infra.",
    sourceRefs: [{ kind: "web_resource", id: page }, { kind: "web_resource", id: "W1", revision: "obs2" }],
    dataRef: { kind: "company_datum", id: entry, revision: "3" },
  }] } });
  // A URL with no saved page is captured as the URL alone, which claims no read.
  const cited = await run("upsert_company", { entries: [{ company: "Acme", label: "summary", content: "x", sources: ["https://unread.example"] }] });
  assert.deepEqual(cited.calls[0].input.entries[0].sourceRefs, [{ kind: "web_resource", id: "501", revision: "observation:https://unread.example/" }]);
  const capture = (cited.context.admin as Row).rpcCalls.find((call: Row) => call.name === "career_capture_public_source_v1");
  assert.equal(capture.args.p_provenance.contract, "cited-url-v1");
  // A Harper-connected company's own site names its public record (found or made by name and site): public research is
  // not written into the customer's workspace, and search's refusal of such companies does not apply here.
  const documents = [{ id: page, url: "https://acme.ai/about", source_scope: "public", markdown: "About", current_observation_id: "o1" }];
  const lumen = { company: "https://lumen.example/", label: "summary", content: "Lumen builds agents.", sources: ["https://acme.ai/about"] };
  const connected = await run("upsert_company", { entries: [lumen] },
    { tables: { company_workspace: [{ company_workspace_id: COMPANY, company_name: "Lumen", homepage_url: "https://lumen.example", is_internal: true }], documents } });
  assert.deepEqual(connected.calls[0].input.entries[0].target, { name: "Lumen", officialWebsite: "https://lumen.example" });
  const listed = await run("upsert_company", { entries: [lumen] }, { tables: { documents, company_workspace: [
    { company_workspace_id: COMPANY, company_name: "Lumen", homepage_url: "https://lumen.example", is_internal: true },
    { company_workspace_id: id("8"), company_name: "Lumen", homepage_url: "https://lumen.example", is_internal: false }] } });
  assert.deepEqual(listed.calls[0].input.entries[0].target, { kind: "company_workspace", id: id("8") });
  // Receipts print a company as "company_workspace:<id>"; passed back, it is that company, not a new one named so.
  const written = await run("upsert_company", { entries: [{ ...lumen, company: `company_workspace:${COMPANY} revision 2` }] },
    { tables: { documents, company_workspace: [{ company_workspace_id: COMPANY, company_name: "Lumen", is_internal: false }] } });
  assert.deepEqual(written.calls[0].input.entries[0].target, { kind: "company_workspace", id: COMPANY });
  const writtenFollow = await run("follow_company", { companies: [`company_workspace:${COMPANY}`] }, { tables: { company_workspace: [{ company_workspace_id: COMPANY }] } });
  assert.deepEqual(writtenFollow.calls[0].input.companies, [{ company_workspace_id: COMPANY }]);
  const follow = await run("follow_company", { companies: ["Beta", COMPANY], instruction: "ML roles" }, { tables: { company_workspace: [{ company_workspace_id: COMPANY }] } });
  assert.deepEqual(follow.calls[0].input, { action: "follow", companies: [{ company_name: "Beta", instruction: "ML roles" }, { company_workspace_id: COMPANY, instruction: "ML roles" }] });
  const unfollow = await run("follow_company", { action: "unfollow", companies: ["acme"] }, {
    tables: { talent_company_follow: [{ id: id("7"), talent_id: USER, revision: 2, company_name: "Acme", company_workspace_id: null, unfollowed_at: null }] },
  });
  assert.deepEqual(unfollow.calls[0].input, { action: "unfollow", companies: [{ follow_id: id("7"), expected_revision: 2 }] });
});

test("save_job_posting flattens hiring posts and makes them suggestions", async () => {
  const { calls } = await run("save_job_posting", { postings: [
    { url: "https://jobs.example/1", title: "ML Engineer", company: "Acme" },
    { url: "https://linkedin.com/posts/x", title: "ML Engineer", company: "Acme", contact: "email", poster: "Jane Kim", poster_title: "CTO", reach: "jobs@acme.ai", posted_at: "2026-11-20" },
  ] });
  assert.deepEqual(calls[0].input, { postings: [
    { url: "https://jobs.example/1", title: "ML Engineer", company_name: "Acme" },
    { url: "https://linkedin.com/posts/x", title: "ML Engineer", company_name: "Acme", mode: "suggest", hiring_post: {
      contact_method: "email", poster_name: "Jane Kim", poster_title: "CTO", contact_email: "jobs@acme.ai", posted_at: "2026-11-20",
    } },
  ] });
});

test("update_profile and upsert_document map rows, revisions and settings", async () => {
  const profile = await run("update_profile", { profile: `${PROFILE}@4`, links: ["https://github.com/me"], rows: [
    { section: "basics", headline: "ML Engineer" },
    { section: "experience", role: "Engineer", company_name: "Acme", start_date: "2020-01" },
    { section: "experience", row: "123", delete: true },
    { section: "education", row: 456, degree: "MS" },
  ] });
  assert.deepEqual(profile.calls[0], { name: "update_talent_profile", input: {
    action: "update", profileId: PROFILE, expectedRevision: 4,
    talentUser: { headline: "ML Engineer", resume_links: ["https://github.com/me"] },
    rows: [
      { type: "experience", operation: "add", fields: { role: "Engineer", company_name: "Acme", start_date: "2020-01" } },
      { type: "experience", operation: "delete", rowId: "123" },
      { type: "education", operation: "update", rowId: "456", fields: { degree: "MS" } },
    ],
  } });
  const tables = { talent_documents: [{ id: DOC, talent_id: USER, revision: 5, is_deleted: false }] };
  const created = await run("upsert_document", { type: "markdown", title: "Cover letter", markdown: "# Hi" }, { tables });
  assert.deepEqual(created.calls[0].input, { action: "create", type: "markdown", title: "Cover letter", markdown: "# Hi" });
  const edited = await run("upsert_document", { document: DOC, edits: [{ old: "a", new: "b" }], public: true }, { tables });
  assert.deepEqual(edited.calls[0].input, { action: "update", document_id: DOC, expected_revision: 5, edits: [{ old_text: "a", new_text: "b" }], is_public: true });
  await assert.rejects(run("upsert_document", { document: DOC, markdown: "# New" }, { tables }), /revision you read/);
  const copied = await run("upsert_document", { document: `${DOC}@5`, action: "copy", title: "Acme version", built_from: [DOC] }, { tables });
  assert.deepEqual(copied.calls[0].input, { action: "copy", document_id: DOC, expected_revision: 5, title: "Acme version", source_document_ids: [DOC] });
});

test("update_profile takes profile.md, a profiles/ path or an ID, and says where IDs are when the value is none of them", async () => {
  const COPY = "dddd2222-0000-4000-a000-000000000002";
  const tables = { talent_profiles: [{ id: PROFILE, talent_id: USER, current_revision: 7 }, { id: COPY, talent_id: USER, current_revision: 1 }] };
  const byFile = await run("update_profile", { profile: "profile.md", rows: [{ section: "basics", headline: "PM" }] }, { tables });
  assert.deepEqual(byFile.calls[0].input, { action: "update", talentUser: { headline: "PM" } });
  const byPath = await run("update_profile", { profile: "profiles/lumen-ai--dddd2222@1", rows: [{ section: "basics", headline: "PM" }] }, { tables });
  assert.deepEqual(byPath.calls[0].input, { action: "update", profileId: COPY, expectedRevision: 1, talentUser: { headline: "PM" } });
  // profile.md's content revision is not a profile.
  await assert.rejects(run("update_profile", { profile: "4716af8304", rows: [{ section: "basics", headline: "PM" }] }, { tables }),
    /No profile matches "4716af8304"\. Profile IDs are on profile\.md and in profiles\//);
});

test("update_settings changes scope, language and the default run's cadence as facts", async () => {
  const { calls, cadence, result } = await run("update_settings", { recommendations: "connected_only", language: "en", every_days: 7 }, { responses: {
    update_setting: () => ({ assistantInstruction: "Continue the conversation", settings: { getExternalRecommendation: false, profileVisibility: "exceptional_only" }, modelOutput: "Continue the conversation naturally." }),
    update_language_setting: () => ({ ok: true, language: "en" }),
  } });
  // connected_only: profile sharing on, public postings off, whatever the state was before.
  assert.deepEqual(calls, [
    { name: "update_setting", input: { action: "resume" } },
    { name: "update_setting", input: { action: "stop_external" } },
    { name: "update_language_setting", input: { language: "en" } },
  ]);
  assert.deepEqual(cadence, [7]);
  assert.doesNotMatch(String(result.modelOutput), /Continue the conversation/);
  assert.match(String(result.modelOutput), /public postings off/);
  assert.match(String(result.modelOutput), /every 7 days/);
  await assert.rejects(run("update_settings", {}), /is needed/);
  // none: both public postings and profile sharing off (stop_all alone only stops profile sharing).
  const none = await run("update_settings", { recommendations: "none" }, { responses: {
    update_setting: () => ({ settings: { getExternalRecommendation: false, profileVisibility: "dont_share" } }),
  } });
  assert.deepEqual(none.calls.map(call => call.input), [{ action: "stop_external" }, { action: "stop_all" }]);
  assert.match(String(none.result.modelOutput), /public postings off; profile sharing dont_share/);
});

test("role:<id> and recommendation:<id>, as search candidates and stalled steps print them, work as message and schedule targets", async () => {
  const tables = {
    company_roles: [{ role_id: ROLE }],
    talent_opportunity_recommendation: [{ id: REC, talent_id: USER, role_id: ROLE }],
    talent_matchings: [{ id: MATCHING, talent_id: USER }],
    talent_matching_candidates: [{ matching_id: MATCHING, talent_id: USER, role_id: ROLE, updated_at: "2026-11-30T00:00:00Z" }],
  };
  const sent = await run("message", { form_title: "Apply?", form_items: [{ label: "Apply", type: "checkbox" }], related: [`role:${ROLE}`] },
    { tables, responses: { suggest_form: () => ({ ok: true, formId: 3, revision: 1, modelOutput: "Saved" }) } });
  assert.deepEqual(sent.calls[0].input.form.relatedRefs, [{ type: "role", id: ROLE }]);
  for (const target of [`role:${ROLE}`, `recommendation:${REC}`]) {
    const scheduled = await run("schedule", { instruction: "Check back on this role.", when: "2026-12-02T09:00:00+09:00", targets: [target] }, { tables });
    assert.deepEqual(scheduled.calls[0].input.target_refs, { matchingId: MATCHING }, target);
  }
  await assert.rejects(run("schedule", { instruction: "Check back.", when: "2026-12-02T09:00:00+09:00", targets: [`role:${ROLE2}`] }, { tables }),
    /role .* is in none of their searches/);
});

test("#170: a postings option and browser roles written as role:<id> keep the role ID", async () => {
  const tables = { company_roles: [{ role_id: ROLE, name: "ML Engineer", external_jd_url: "https://jobs.example/ml", company_workspace: { company_name: "Acme" } }] };
  const form = await run("message", { form_title: "지원 시작", related: [`role:${ROLE}`], form_items: [
    { id: "apply_postings", label: "지원할 공고", type: "multiselect", options: [`role:${ROLE}`], value: [`role:${ROLE}`] },
  ] }, { tables, responses: { suggest_form: () => ({ ok: true, formId: 3, revision: 1, modelOutput: "Saved" }) } });
  assert.deepEqual(form.calls[0].input.form.items[0].content, { value: [ROLE], options: [{ id: ROLE, label: "ML Engineer · Acme" }] },
    "the approved list names the role as the submission does, and shows it");
  const submit = await run("browser", { action: "run", session: id("5"), submit: true, task: "Submit", roles: [`role:${ROLE}`], key: `apply:${ROLE}`, summary_link: true }, { tables });
  assert.deepEqual([submit.calls[0].input.role_refs, submit.calls[0].input.profile_link],
    [[ROLE], { company_name: "Acme", posting_title: "ML Engineer", posting_url: "https://jobs.example/ml" }]);
  const mail = await run("send_as_user", { kind: "email", to: ["hr@acme.ai"], subject: "Application", body: "Attached.", key: `apply:${ROLE}`, summary_link: `role:${ROLE}` }, { tables });
  assert.deepEqual(mail.calls[0].input.profile_link, { company_name: "Acme", posting_title: "ML Engineer", posting_url: "https://jobs.example/ml" });
  const notRole = await run("browser", { action: "run", task: "Read", roles: [`company:${COMPANY}`] }, { tables });
  assert.deepEqual(notRole.calls[0].input.role_refs, [`company:${COMPANY}`], "only a printed role becomes a role ID");
});
