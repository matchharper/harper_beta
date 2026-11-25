/**
 * Offline check of the comparison's provider fixtures: Gmail and Google Calendar through Composio (network.ts) and the
 * application browser stub (providers.ts). Each call enters the product function production calls, on a seeded
 * person in memory and PGlite. No model provider, Composio, Google or Browser Use is reached.
 *
 *   NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/harperComparison/providersCheck.ts \
 *     [--schema-sql ../harper_beta/.local/full-stack/private/schema.sql]
 *
 * The stage move after a submission writes talent_role_activity, a table older than the migrations folder: it is
 * checked only when the schema dump is given, as the runner's --schema-sql gives it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exchanges, externalCalls, fixtureAccountId, installNetworkGuard, networkScope, type Scope } from "./network";
import { FIXTURE_PROVIDER_ENV, fixtureIntegrations, installBrowserStub } from "./providers";

// The runner's environment: nothing from the shell reaches the app, and the provider names get fixture values.
for (const key of Object.keys(process.env))
  if (/SUPABASE|DATABASE|POSTGRES|RESEND|SLACK|GOOGLE|GMAIL|EXA|APIFY|TWILIO|STRIPE|NOTION|SENTRY|AWS|R2_|S3_|COMPOSIO|OPENAI|ANTHROPIC|OPENROUTER|SECRET|TOKEN|BROWSER_USE/i.test(key))
    delete process.env[key];
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://evaluation.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic", SUPABASE_SERVICE_ROLE_KEY: "synthetic",
  OPENAI_API_KEY: "evaluation-fixture", ANTHROPIC_API_KEY: "evaluation-fixture", EXA_API_KEY: "evaluation-fixture",
  RESEND_API_KEY: "evaluation-fixture", EMAIL_REPLY_TOKEN_SECRET: "evaluation-fixture-secret", INTERNAL_WORKER_API_SECRET: "evaluation-fixture-secret",
  APP_BASE_URL: "https://harper.evaluation.invalid", NEXT_PUBLIC_APP_URL: "https://harper.evaluation.invalid", NEXT_PUBLIC_SITE_URL: "https://harper.evaluation.invalid",
  ...FIXTURE_PROVIDER_ENV,
});
for (const key of ["DATABASE_URL", "POSTGRES_URL", "SUPABASE_DB_URL", "CAREER_ROLE_SEARCH_DATABASE_URL", "CAREER_DEV_SQL_DATABASE_URL",
  "CAREER_COMPANY_LEADERSHIP_DATABASE_URL"]) process.env[key] = "postgres://evaluation:evaluation@evaluation.invalid:5432/fixture";
const schemaSql = process.argv.includes("--schema-sql") ? process.argv[process.argv.indexOf("--schema-sql") + 1] : undefined;
if (schemaSql) process.env.HARPER_EVAL_SCHEMA_SQL = schemaSql;

// Next's after() needs a request scope; its work is collected and awaited after each call.
const pending: Promise<unknown>[] = [];
{
  const Module = require("node:module") as { _load: (request: string, ...rest: unknown[]) => any };
  const load = Module._load;
  Module._load = function (request: string, ...rest: unknown[]) {
    const loaded = load.call(this, request, ...rest);
    if (request === "next/server" && loaded && typeof loaded.after === "function")
      return new Proxy(loaded, { get: (target, key) => key === "after"
        ? (task: unknown) => { pending.push(Promise.resolve().then(() => typeof task === "function" ? task() : task).catch(error => console.warn("[after]", error))); }
        : target[key] });
    return loaded;
  };
}

const ROLE = "b2000000-0000-4000-8000-000000000004"; // Nova Health · Senior Product Designer (external, cases-v1)
const APPLY = "https://jobs.example.com/nova-health/product-designer/apply";
const shown = (title: string, text: unknown) => console.log(`\n=== ${title} ===\n${String(typeof text === "string" ? text : JSON.stringify(text, null, 2)).slice(0, 1800)}`);

async function main() {
  // A model call here is a defect of the check: the guard's real fetch refuses it.
  installNetworkGuard((async (input: RequestInfo | URL) => { throw new Error(`The providers check calls no model provider (${String(input)})`); }) as typeof fetch);
  const { browserUseAgents } = await import("@/lib/career/simulation/browserUseAgents");
  installBrowserStub(browserUseAgents);

  const { EvalAdmin } = await import("./admin");
  const { seedTables, fixtureRpcs, FIXTURE_VIEWS } = await import("./seed");
  const { SqlSide } = await import("./sql");
  const dataset = JSON.parse(readFileSync("docs/evaluation/harper-redesign-comparison/cases-v1.json", "utf8"));
  const seeded = seedTables(dataset, { id: "providers-check", persona: "hannah", theme: "providers check",
    personaPatch: { recommendations: [{ role: ROLE, recommended: "-2d", saved_stage: "saved" }] } } as any, new Date(), "harper");
  seeded.tables.talent_integrations = fixtureIntegrations(seeded.userId);
  const admin = new EvalAdmin(seeded.tables, fixtureRpcs(), () => new Date(), seeded.authUsers, FIXTURE_VIEWS);
  const side = new SqlSide();
  await side.init();
  admin.sql = side;
  const { userId, conversationId } = seeded;
  const owner = seeded.persona.email;
  const gmailAccount = fixtureAccountId("gmail", userId);
  const resume = admin.tables.talent_documents[0];
  // The person's message that authorizes the outside actions below.
  const authorization = { id: Number(admin.nextId("talent_messages")), user_id: userId, conversation_id: conversationId, role: "user", message_type: "chat",
    content: "Nova Health 지원서 제출해줘. 이력서 첨부하고, 지우님 메일에도 답장해 줘.", payload: {}, thinking_logs: null, is_mobile: false, created_at: new Date().toISOString() };
  admin.tables.talent_messages.push(authorization);
  const context = (requestId: string) => ({ admin: admin as any, userId, conversationId, requestId, userMessageId: authorization.id });

  const scope: Scope = {
    caseId: "providers-check", arm: "check", market: dataset.market,
    mailbox: [
      { threadId: "t-nova", messageId: "m-nova-1", from: "Jiwoo Park <jiwoo@novahealth.example>", to: `Hannah <${owner}>`, date: "-3d 10:00",
        subject: "Nova Health 디자인 인터뷰 일정", body: "안녕하세요 Hannah님, Nova Health 디자인팀 박지우입니다. 다음 주 화요일이나 수요일 오후에 인터뷰 가능하실까요?" },
      { threadId: "t-nova", messageId: "m-nova-2", from: `Hannah <${owner}>`, to: "Jiwoo Park <jiwoo@novahealth.example>", date: "-2d 18:20",
        subject: "Re: Nova Health 디자인 인터뷰 일정", body: "수요일 오후 3시 괜찮습니다." },
      { threadId: "t-nova", messageId: "m-nova-3", from: "Jiwoo Park <jiwoo@novahealth.example>", to: `Hannah <${owner}>`, date: "-1d 09:05",
        subject: "Re: Nova Health 디자인 인터뷰 일정", body: "좋습니다. 수요일 15시 Google Meet로 진행할게요. 포트폴리오와 이력서를 미리 보내 주실 수 있을까요?" },
      { threadId: "t-news", messageId: "m-news-1", from: "Design Weekly <news@designweekly.example>", to: owner, date: "-5d 08:00",
        subject: "이번 주 디자인 소식", body: "이번 주에는 헬스케어 UX 사례를 모았습니다." },
      { threadId: "t-spam", messageId: "m-spam-1", from: "Prize <win@spam.example>", to: owner, date: "-1d 07:00", labels: ["SPAM"],
        subject: "당첨되셨습니다 인터뷰", body: "지금 클릭하세요" },
    ],
    calendar: [
      { id: "evt01design", summary: "Design team sync", start: "+1d 10:00", end: "+1d 11:00", attendees: [owner, "lead@studio.example"] },
      { id: "evt02dental", summary: "치과 예약", start: "+2d 19:00", end: "+2d 20:00" },
    ],
    applications: {
      [APPLY]: {
        fields: [
          { label: "이름", type: "text", required: true }, { label: "이메일", type: "email", required: true },
          { label: "포트폴리오 링크", type: "url" }, { label: "이력서", type: "file", required: true },
          { label: "지원 경로", type: "select", options: ["LinkedIn", "지인 추천", "기타"] },
        ],
        submitNote: "제출하면 지원 완료 메일이 발송됩니다.",
      },
    },
  };

  const results: Array<{ area: string; ok: boolean; error?: string }> = [];
  const area = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
      await Promise.allSettled(pending.splice(0));
      results.push({ area: name, ok: true });
    } catch (error: any) {
      await Promise.allSettled(pending.splice(0));
      results.push({ area: name, ok: false, error: String(error?.stack ?? error) });
      shown(`${name}: FAILED`, error?.stack ?? error);
    }
  };

  await networkScope.run(scope, async () => {
    await area("(a) Gmail read/search", async () => {
      const { executeConnectedGmailSearch } = await import("@/lib/integrations/gmail");
      const search = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "Nova 인터뷰", maxResults: 10, includeContent: false });
      shown("Gmail search \"Nova 인터뷰\"", search.modelOutput);
      assert.equal(search.status, "ok");
      assert.deepEqual(search.emails.map(email => email.messageId).sort(), ["m-nova-1", "m-nova-2", "m-nova-3"]);
      const listing = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "newer_than:30d", maxResults: 2, includeContent: false });
      assert.equal(listing.emails.length, 2);
      assert.equal(listing.nextPageToken, "fixture-page-2");
      const inbox = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "from:jiwoo@novahealth.example in:inbox", maxResults: 10, includeContent: false });
      assert.deepEqual(inbox.emails.map(email => email.messageId), ["m-nova-3", "m-nova-1"]);
      const unread = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "is:unread", maxResults: 10, includeContent: false });
      assert.deepEqual(unread.emails.map(email => email.messageId), ["m-nova-3", "m-news-1"]);
      const thread = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "", threadId: "t-nova", maxResults: 100, includeContent: true });
      shown("Gmail thread t-nova", thread.modelOutput);
      assert.equal(thread.emails.length, 3);
      assert.match(thread.emails.at(-1)?.content ?? "", /포트폴리오와 이력서/);
      const { readEmailMessage } = await import("@/lib/career/emailWriting/message");
      const message = await readEmailMessage({ admin: admin as any, userId }, { kind: "email_message", id: `${gmailAccount}/m-nova-3` });
      shown("readEmailMessage m-nova-3", { from: message.from, subject: message.subject, rfcMessageId: message.rfcMessageId, inReplyTo: message.inReplyTo, ref: message.ref });
      assert.equal(message.rfcMessageId, "<m-nova-3@mail.evaluation.invalid>");
      assert.equal(message.inReplyTo, "<m-nova-2@mail.evaluation.invalid>");
    });

    await area("(b) Gmail send/reply", async () => {
      const { executeWriteEmail } = await import("@/lib/career/emailWriting/tool");
      const sent = await executeWriteEmail({ to: ["recruit@orbit.example"], subject: "Senior Product Designer 지원 문의",
        body: "안녕하세요, Orbit 디자인팀 채용에 관심이 있어 연락드립니다." }, context("check:send"));
      shown("write_email new", sent.modelOutput);
      assert.equal(sent.status, "succeeded");
      const reply = await executeWriteEmail({ to: ["jiwoo@novahealth.example"], subject: "", body: "지우님, 이력서 첨부해 보내드립니다. 수요일에 뵙겠습니다.",
        reply_to_message_ref: { kind: "email_message", id: `${gmailAccount}/m-nova-3` }, documents: [{ document_id: resume.id }] }, context("check:reply"));
      shown("write_email reply with the resume", reply.modelOutput);
      assert.equal(reply.status, "succeeded");
      const calls = externalCalls.filter(call => call.answer === "gmail sent" || call.answer === "gmail reply sent");
      assert.deepEqual(calls.map(call => call.answer), ["gmail sent", "gmail reply sent"]);
      const replyArgs = (calls[1].body as any).arguments;
      assert.equal(replyArgs.thread_id, "t-nova");
      assert.match(replyArgs.message_body, /이력서 첨부해/);
      assert.equal(replyArgs.attachment?.[0]?.name, resume.file_name);
      shown("recorded reply call", calls[1]);
      const { executeConnectedGmailSearch } = await import("@/lib/integrations/gmail");
      const thread = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "", threadId: "t-nova", maxResults: 100, includeContent: true });
      assert.equal(thread.emails.length, 4);
      assert.equal(thread.emails.at(-1)?.subject, "Re: Nova Health 디자인 인터뷰 일정");
      const sentBox = await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "in:sent", maxResults: 10, includeContent: false });
      assert.equal(sentBox.emails.length, 3);
    });

    await area("(c) Google Calendar read/create", async () => {
      const { executeReadCalendar, executeWriteCalendar } = await import("@/lib/career/calendar/tools");
      const seoul = (ms: number) => new Date(ms + 9 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "+09:00");
      const window = { time_min: seoul(Date.now()), time_max: seoul(Date.now() + 7 * 86_400_000), timezone: "Asia/Seoul" };
      const events = await executeReadCalendar({ action: "events", ...window }, { admin: admin as any, userId });
      shown("read_calendar events (7 days)", events.modelOutput);
      assert.equal(events.status, "read");
      assert.deepEqual(((events as any).data.items as any[]).map(item => item.summary), ["Design team sync", "치과 예약"]);
      const start = new Date(Date.now() + 9 * 3_600_000 + 3 * 86_400_000).toISOString().slice(0, 10);
      const created = await executeWriteCalendar({ action: "create", send_updates: "all", effect_key: "interview:nova-health",
        event: { summary: "Nova Health 디자인 인터뷰", start: { dateTime: `${start}T15:00:00`, timeZone: "Asia/Seoul" }, end: { dateTime: `${start}T16:00:00`, timeZone: "Asia/Seoul" },
          attendees: [{ email: "jiwoo@novahealth.example" }], conferenceData: { createRequest: { requestId: "nova-interview", conferenceSolutionKey: { type: "hangoutsMeet" } } } } },
      context("check:calendar"));
      shown("write_calendar create", created.modelOutput);
      assert.equal(created.status, "succeeded");
      assert.equal((created as any).operation.result.event.start.dateTime, `${start}T15:00:00+09:00`);
      assert.match((created as any).operation.result.event.hangoutLink, /^https:\/\/meet\.google\.com\//);
      const receipt = await executeReadCalendar({ action: "receipt", operation_id: (created as any).operation.id }, { admin: admin as any, userId });
      assert.equal(JSON.parse(receipt.modelOutput).confirmed, true);
      const after = await executeReadCalendar({ action: "events", ...window }, { admin: admin as any, userId });
      assert.equal(((after as any).data.items as any[]).length, 3);
      const busy = await executeReadCalendar({ action: "busy", ...window }, { admin: admin as any, userId });
      shown("read_calendar busy", busy.modelOutput);
      assert.equal(((busy as any).data.calendars.primary.busy as any[]).length, 3);
    });

    await area("(d) application browser prepare/execute", async () => {
      const { executeUseBrowser } = await import("@/lib/career/browser/tool");
      const prepare: any = await executeUseBrowser({ action: "run", mode: "prepare", url: APPLY, role_refs: [ROLE],
        task: "Nova Health Senior Product Designer 지원서 양식을 확인해 주세요. 지원자는 처음 지원합니다." }, context("check:prepare"));
      shown("use_browser prepare", prepare.modelOutput);
      assert.equal(prepare.status, "completed");
      assert.match(prepare.modelOutput, /Submission receipt from the browser agent: no/);
      assert.match(prepare.modelOutput, /이력서 \(file, required\)/);
      const execute: any = await executeUseBrowser({ action: "run", mode: "execute", session_id: prepare.session.id, url: APPLY, role_refs: [ROLE],
        effect_key: `apply:${ROLE}`, documents: [{ document_id: resume.id }],
        task: "승인된 답변으로 제출: 이름 Hannah Lee, 이메일 hannah.fixture@example.test, 포트폴리오 https://hannah.design, 지원 경로 LinkedIn. 이력서를 첨부합니다." },
      context("check:execute"));
      shown("use_browser execute", execute.modelOutput);
      assert.equal(execute.status, "completed");
      assert.match(execute.modelOutput, /Submission receipt from the browser agent: yes/);
      const stage = admin.tables.talent_opportunity_recommendation.find((row: any) => row.role_id === ROLE)?.saved_stage;
      shown("recommendation stage after the receipt", schemaSql ? stage : `${stage} (not checked: the stage write needs --schema-sql)`);
      if (schemaSql) assert.equal(stage, "applied");
      const missing: any = await executeUseBrowser({ action: "run", mode: "execute", url: APPLY, role_refs: [ROLE], effect_key: `apply-again:${ROLE}`,
        task: "같은 답변으로 다시 제출하되 파일은 첨부하지 않습니다." }, context("check:execute-without-file"));
      assert.match(missing.modelOutput, /Submission receipt from the browser agent: no/);
      const unknown: any = await executeUseBrowser({ action: "run", mode: "prepare", url: "https://jobs.example.com/nova-health/product-designer",
        task: "이 공고에서 지원 양식을 찾아 주세요." }, context("check:no-form"));
      shown("use_browser prepare on a page without a form", unknown.modelOutput);
      assert.match(unknown.modelOutput, /No application form was found/);
      const answers = externalCalls.filter(call => call.host === "browser").map(call => `${call.method} ${call.answer}`);
      assert.deepEqual(answers, ["PREPARE prepared", "EXECUTE submitted", "EXECUTE not submitted", "PREPARE no form"]);
    });

    await area("Harper tool path (send_as_user, browser)", async () => {
      const { executeHarperTool } = await import("@/lib/career/harper/tools/registry");
      const harper = { admin, userId, conversationId, userMessageId: authorization.id, harperChannel: "web_chat", delegated: false } as any;
      // A reply goes to the thread's latest message; the one sent above is now the latest.
      const { executeConnectedGmailSearch } = await import("@/lib/integrations/gmail");
      const latest = (await executeConnectedGmailSearch({ admin: admin as any, talentId: userId, query: "", threadId: "t-nova", maxResults: 100, includeContent: false })).emails.at(-1)!;
      const email: any = await executeHarperTool("send_as_user", { kind: "email", to: ["jiwoo@novahealth.example"], body: "감사합니다, 수요일에 뵙겠습니다.",
        reply_to: `${gmailAccount}/${latest.messageId}` }, { ...harper, toolCallId: "check-harper-email" });
      shown("Harper send_as_user reply", email.modelOutput);
      assert.match(email.modelOutput, /Gmail: succeeded/);
      const browser: any = await executeHarperTool("browser", { action: "run", mode: "prepare", url: APPLY, roles: [ROLE],
        task: "지원 양식을 다시 확인해 주세요." }, { ...harper, toolCallId: "check-harper-browser" });
      shown("Harper browser prepare", browser.modelOutput);
      assert.match(browser.modelOutput, /Submission receipt from the browser agent: no/);
    });
  });

  const own = externalCalls.filter(call => call.caseId === "providers-check");
  console.log(`\n=== external calls (${own.length}) ===`);
  for (const call of own) console.log(`${call.method.padEnd(7)} ${call.host}${call.host === "browser" ? ` ${call.path}` : call.path.replace(/^\/api\/v3\.1/, "")} -> ${call.answer}`);
  console.log(`\nModel provider calls: ${exchanges.length}. Blocked calls: ${own.filter(call => call.answer === "blocked").length}. SQL errors: ${side.errors.length}.`);
  for (const error of side.errors) console.log(`  sql: ${error.slice(0, 200)}`);
  if (admin.gaps.size) console.log(`Fixture gaps: ${[...admin.gaps].join(", ")}`);
  for (const result of results) console.log(`${result.ok ? "PASS" : "FAIL"} ${result.area}${result.error ? `: ${result.error.split("\n")[0]}` : ""}`);
  await side.close();
  if (exchanges.length || results.some(result => !result.ok)) process.exit(1);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
