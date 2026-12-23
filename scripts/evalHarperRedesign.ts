/**
 * Harper redesign comparison runner (docs/evaluation/harper-redesign-comparison/README.md).
 * One process runs one arm: `--arm legacy` sets CAREER_AGENT_RUNTIME=legacy before any app module loads,
 * `--arm harper` leaves the default Harper runtime. Each case goes through the production turn
 * (`runCareerChatTurn`) against an in-memory copy of the case's rows. Only model providers are called;
 * search, pages and delivery answer from the frozen market or with receipts.
 *
 *   NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalHarperRedesign.ts \
 *     --arm harper --run 2026-11-25-a --env-file ../harper_beta/.env.local [--only c01,c02] [--concurrency 3]
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import dotenv from "dotenv";

const option = (name: string, fallback = "") => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const arm = option("--arm");
assert.ok(arm === "legacy" || arm === "harper", "--arm legacy|harper");
const runName = option("--run");
assert.match(runName, /^[\w.-]+$/, "--run <name> shared by both arms");
const datasetVersion = option("--dataset", "v1");
const only = option("--only").split(",").filter(Boolean);
const concurrency = Number(option("--concurrency", "3"));
const repeat = Number(option("--repeat", "1"));

// --- environment: provider keys only; nothing else from the env file reaches the app ---
const PROVIDER_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"];
const source = option("--env-file") ? dotenv.parse(readFileSync(option("--env-file"))) : {};
for (const key of Object.keys(process.env))
  if (/SUPABASE|DATABASE|POSTGRES|RESEND|SLACK|GOOGLE|GMAIL|EXA|APIFY|TWILIO|STRIPE|NOTION|SENTRY|AWS|R2_|S3_|COMPOSIO|OPENAI|ANTHROPIC|OPENROUTER|SECRET|TOKEN/i.test(key))
    delete process.env[key];
for (const key of PROVIDER_KEYS) if (source[key]) process.env[key] = source[key];
assert.ok(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY, "No provider key: pass --env-file with OPENAI_API_KEY/ANTHROPIC_API_KEY");
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://evaluation.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic", SUPABASE_SERVICE_ROLE_KEY: "synthetic",
  EXA_API_KEY: "evaluation-fixture", RESEND_API_KEY: "evaluation-fixture", EMAIL_REPLY_TOKEN_SECRET: "evaluation-fixture-secret",
  INTERNAL_WORKER_API_SECRET: "evaluation-fixture-secret", APP_BASE_URL: "https://harper.evaluation.invalid",
  NEXT_PUBLIC_APP_URL: "https://harper.evaluation.invalid", NEXT_PUBLIC_SITE_URL: "https://harper.evaluation.invalid",
  // Gmail, Calendar (Composio) and the application browser answer from each case's fixtures (network.ts, providers.ts).
  COMPOSIO_API_KEY: "evaluation-fixture", COMPOSIO_GMAIL_AUTH_CONFIG_ID: "ac_evaluation_gmail",
  COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID: "ac_evaluation_calendar", BROWSER_USE_API_KEY: "evaluation-fixture",
});
// Direct Postgres clients look for these names and, when none is set, read ../worker.env. A placeholder keeps them
// from finding a real database URL there; the `postgres` package itself answers from the case's SQL side below.
for (const key of ["DATABASE_URL", "POSTGRES_URL", "SUPABASE_DB_URL", "CAREER_ROLE_SEARCH_DATABASE_URL", "CAREER_DEV_SQL_DATABASE_URL",
  "CAREER_COMPANY_LEADERSHIP_DATABASE_URL"]) process.env[key] = "postgres://evaluation:evaluation@evaluation.invalid:5432/fixture";
if (arm === "legacy") process.env.CAREER_AGENT_RUNTIME = "legacy";
else delete process.env.CAREER_AGENT_RUNTIME;
// Tables older than the migrations folder come from a schema-only dump (sql.ts); without it those reads fail alike in both arms.
if (option("--schema-sql")) process.env.HARPER_EVAL_SCHEMA_SQL = option("--schema-sql");
// The legacy arm runs on the database production has today: without the redesign's migration.
export const REDESIGN_MIGRATIONS = ["20261125100000_harper_periodic_run.sql"];
if (arm === "legacy") process.env.HARPER_EVAL_SKIP_MIGRATIONS = REDESIGN_MIGRATIONS.join(",");

const task = "docs/evaluation/harper-redesign-comparison";
const datasetFile = datasetVersion.startsWith("scenarios-") ? `${task}/${datasetVersion}.json` : `${task}/cases-${datasetVersion}.json`;
// The people's addresses are reserved names under .test, which the mailer refuses (lib/email/send.ts). Under example.com,
// reserved as well, a mail goes the whole way: to the receipt network.ts returns, and into the conversation a later run reads.
const readDataset = (file: string) => JSON.parse(readFileSync(file, "utf8").replace(/@example\.test\b/g, "@example.com"));
const dataset = readDataset(datasetFile);
// A scenario set builds on a case set's people, companies, roles and pages, and adds its own.
if (dataset.base) {
  const base = readDataset(`${task}/${dataset.base}`);
  for (const key of ["companies", "roles", "market"]) dataset[key] = [...(base[key] ?? []), ...(dataset[key] ?? [])];
  dataset.personas = { ...base.personas, ...(dataset.personas ?? {}) };
}
// A world (evaluation/harperComparison/world.ts) brings its own people, companies, postings and web pages on top of the
// dataset's, and may share a market with other worlds (`include`). They are added here, before postings and companies
// are indexed, so that Harper's searches find them like the rest.
if (option("--world")) {
  const worldFile = option("--world");
  const world = readDataset(worldFile);
  for (const part of [...((world.include ?? []) as string[]).map(file => readDataset(`${worldFile.slice(0, worldFile.lastIndexOf("/") + 1)}${file}`)), world]) {
    for (const key of ["companies", "roles", "market"]) dataset[key] = [...(dataset[key] ?? []), ...(part[key] ?? [])];
    dataset.personas = { ...dataset.personas, ...(part.personas ?? {}) };
  }
}
const outDir = `${task}/runs/${runName}/${arm}`;
mkdirSync(outDir, { recursive: true, mode: 0o700 });
const save = (name: string, value: unknown) => writeFileSync(`${outDir}/${name}.json`, JSON.stringify(value, null, 2), { mode: 0o600 });

// --- console: kept per case, quiet on the terminal ---
type Line = { level: string; text: string };
const consoleScope = new AsyncLocalStorage<Line[]>();
const terminal = { log: console.log.bind(console), error: console.error.bind(console) };
for (const level of ["log", "info", "warn", "error", "debug"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    const lines = consoleScope.getStore();
    if (!lines) return original(...args);
    if (process.env.HARPER_EVAL_ECHO) original(...args);
    lines.push({ level, text: args.map(arg => typeof arg === "string" ? arg : (() => { try { return JSON.stringify(arg); } catch { return String(arg); } })()).join(" ").slice(0, 4000) });
  };
}

// Next's after() needs a request scope this script does not have; the case's own task list takes the work.
const afterScope = new AsyncLocalStorage<(task: () => unknown) => void>();
// The direct Postgres client (agent contacts, internal scoring) runs against the case's SQL side.
const sqlScope = new AsyncLocalStorage<{ admin: any; side: any }>();

/**
 * The `postgres` package (internal role search, company pages, call answers) answers from the case's SQL side too,
 * with that driver's value parsing. It supports what those modules use: tagged-template queries with nested
 * fragments, `unsafe`, and `begin`.
 */
type SqlRun = (text: string, params: unknown[]) => Promise<any[]>;
const POSTGRES_PARSERS = {
  1082: (value: string) => new Date(value), 1114: (value: string) => new Date(value), 1184: (value: string) => new Date(value),
  114: (value: string) => JSON.parse(value), 3802: (value: string) => JSON.parse(value),
};
class EvalQuery implements PromiseLike<any[]> {
  constructor(readonly text: string, readonly params: unknown[], private readonly run: SqlRun) {}
  then<A = any[], B = never>(done?: ((rows: any[]) => A | PromiseLike<A>) | null, failed?: ((error: unknown) => B | PromiseLike<B>) | null) {
    return this.run(this.text, this.params).then(done, failed);
  }
  catch<B = never>(failed?: ((error: unknown) => B | PromiseLike<B>) | null) { return this.then(undefined, failed); }
  finally(after?: (() => void) | null) { return this.run(this.text, this.params).finally(after); }
}
function evalSql(run: SqlRun) {
  const sql: any = (strings: unknown, ...values: unknown[]) => {
    if (!Array.isArray(strings) || !("raw" in strings)) throw new Error("The evaluation postgres client supports tagged-template queries only");
    let text = strings[0] as string;
    const params: unknown[] = [];
    values.forEach((value, index) => {
      if (value instanceof EvalQuery) {
        const offset = params.length;
        text += value.text.replace(/\$(\d+)/g, (_, number) => `$${Number(number) + offset}`);
        params.push(...value.params);
      } else {
        params.push(value);
        text += `$${params.length}`;
      }
      text += strings[index + 1];
    });
    return new EvalQuery(text, params, run);
  };
  sql.unsafe = (text: string, params: unknown[] = []) => new EvalQuery(text, params, run);
  return sql;
}
function evalPostgres() {
  const scoped = <T>(transactional: boolean, work: (query: SqlRun) => Promise<T>): Promise<T> => {
    const scope = sqlScope.getStore();
    if (!scope) return Promise.reject(new Error("The evaluation database is unavailable outside a case"));
    return scope.side.direct(scope.admin, (query: any) => work((text, params) => query(text, params)), transactional, POSTGRES_PARSERS);
  };
  const client = evalSql((text, params) => scoped(false, query => query(text, params)));
  client.begin = (work: (tx: any) => unknown) => scoped(true, async query => work(evalSql(query)));
  client.end = async () => {};
  return client;
}
{
  const Module = require("node:module") as { _load: (request: string, ...rest: unknown[]) => any };
  const load = Module._load;
  Module._load = function (request: string, ...rest: unknown[]) {
    // Next resolves this marker itself; outside Next it only has to load.
    if (request === "server-only") return {};
    const loaded = load.call(this, request, ...rest);
    if (request === "postgres" && typeof loaded === "function") {
      const factory: any = () => evalPostgres();
      return Object.assign(factory, loaded, { default: factory });
    }
    if (request === "next/server" && loaded && typeof loaded.after === "function")
      return new Proxy(loaded, { get: (target, key) => key === "after"
        ? (task: unknown) => { const take = afterScope.getStore(); if (!take) return target.after(task); take(typeof task === "function" ? task as () => unknown : () => task); }
        : target[key] });
    if (/internalScoring\/database$/.test(request) && loaded && typeof loaded.internalScoringDatabase === "function") {
      const database = {
        query: (text: string, params?: unknown[]) => {
          const scope = sqlScope.getStore();
          if (!scope) throw new Error("Internal evaluation database is unavailable");
          return scope.side.direct(scope.admin, (query: any) => query(text, params), false);
        },
        transaction: (work: (query: any) => Promise<unknown>) => {
          const scope = sqlScope.getStore();
          if (!scope) throw new Error("Internal evaluation database is unavailable");
          return scope.side.direct(scope.admin, work, true);
        },
      };
      return new Proxy(loaded, { get: (target, key) => key === "internalScoringDatabase" ? () => database : target[key] });
    }
    return loaded;
  };
}

async function main() {
  const network = await import("./evaluation/harperComparison/network");
  network.installNetworkGuard(globalThis.fetch.bind(globalThis));
  const { installBrowserStub, fixtureIntegrations } = await import("./evaluation/harperComparison/providers");
  const { browserUseAgents } = await import("@/lib/career/simulation/browserUseAgents");
  installBrowserStub(browserUseAgents as any);
  /** The connections a case's person has: Gmail when it has a mailbox or says so, Calendar likewise. */
  const connections = (testCase: any) => [
    ...(testCase.gmail === true || Array.isArray(testCase.mailbox) ? ["gmail" as const] : []),
    ...(testCase.calendar === true || Array.isArray(testCase.calendar) ? ["google_calendar" as const] : []),
  ];
  const { EvalAdmin } = await import("./evaluation/harperComparison/admin");
  const { seedTables, fixtureRpcs, FIXTURE_VIEWS } = await import("./evaluation/harperComparison/seed");
  const { SqlSide } = await import("./evaluation/harperComparison/sql");
  const { runCareerChatTurn } = await import("@/lib/career/chatTurn");
  const { isHarperRuntime } = await import("@/lib/career/harper/runtimeSwitch");
  assert.equal(isHarperRuntime(), arm === "harper");

  // Posting search finds roles by title vector (company_roles.title_embedding) and company search companies by
  // their description vector (career_company_search), as the index workers store them.
  // Postings one scenario adds as its own rows are indexed like the shared ones.
  const caseRoles = (dataset.cases as any[]).flatMap(item => item.tables?.company_roles ?? []).filter(role => role.name && role.source_type !== "internal");
  const titles = [...new Set([...(dataset.roles as any[]).filter(role => role.source !== "internal").map(role => role.name as string),
    ...caseRoles.map(role => role.name as string),
    ...(dataset.companies as any[]).map(company => company.description as string)])];
  const embedded = await network.networkScope.run({ caseId: "setup", arm, market: [] }, async () => {
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: "text-embedding-3-small", input: titles }),
    });
    if (!response.ok) throw new Error(`Title embeddings failed: ${response.status}`);
    const body = await response.json() as { data: Array<{ embedding: number[] }> };
    return new Map(titles.map((title, index) => [title, body.data[index].embedding]));
  });
  // Every posting's own page opens, as it does on the web; the dataset writes out only the pages a case needs verbatim.
  const won = (amount: number) => `${Number((amount / 1e8).toFixed(2))}억`;
  const rolePages = (dataset.roles as any[]).filter(role => role.url && !(dataset.market as any[]).some(page => page.url === role.url)).map(role => {
    const company = (dataset.companies as any[]).find(item => item.id === role.company)?.name ?? "";
    return { url: role.url, title: `${company} · ${role.name}`, company,
      text: [role.description, `근무: ${role.location}`, role.salary ? `연봉: ${won(role.salary[0])}~${won(role.salary[1])} 원` : ""].filter(Boolean).join("\n") };
  });
  // Company homepages open too, with what the company says about itself.
  for (const company of dataset.companies as any[])
    if (company.homepage && !(dataset.market as any[]).some(page => page.url.replace(/\/$/, "") === company.homepage.replace(/\/$/, "")))
      rolePages.push({ url: company.homepage, title: company.name, company: company.name, text: company.description });
  // A world (evaluation/harperComparison/world.ts): several people on one clock, served on a local port until stopped.
  if (option("--world")) {
    const { serveWorld } = await import("./evaluation/harperComparison/world");
    return serveWorld({ dataset, arm, outDir, option, terminal, network, embedded, rolePages,
      inCase: (scope, admin, side, lines, take, work) => network.networkScope.run({ caseId: scope.caseId, arm, market: scope.market, ...(scope.services ?? {}) } as any, () =>
        sqlScope.run({ admin, side }, () => afterScope.run(task => take(async () => { await task(); }), () => consoleScope.run(lines, work)))) });
  }
  const cases = (dataset.cases as any[]).filter(item => !only.length || only.includes(item.id));
  const jobs = cases.flatMap(testCase => Array.from({ length: repeat }, (_, iteration) => ({ testCase, iteration: iteration + 1 })));
  terminal.log(`[${arm}] ${jobs.length} job(s) → ${outDir}`);
  let cursor = 0;
  const summary: any[] = [];

  /** A scenario: its steps in order on one account, each recorded with what it added. */
  const runScenario = async ({ testCase, iteration }: { testCase: any; iteration: number }) => {
    const now = new Date();
    const seeded = seedTables(dataset, testCase, now, arm as "legacy" | "harper");
    // A case that connects Gmail as a step starts without it (steps.ts gmail_connected).
    const connectsLater = (testCase.steps as any[]).some(step => step.type === "gmail_connected");
    const linked = connections(testCase).filter(provider => !(connectsLater && provider === "gmail"));
    if (linked.length) (seeded.tables.talent_integrations ??= []).push(...fixtureIntegrations(seeded.userId, linked));
    for (const role of seeded.tables.company_roles)
      if (embedded.has(role.name) && role.source_type === "external") Object.assign(role, { title_embedding: embedded.get(role.name), title_embedding_text: role.name });
    for (const row of seeded.tables.career_company_search)
      Object.assign(row, { embedding: embedded.get(row.body) ?? null, embedding_model: "text-embedding-3-small" });
    const admin = new EvalAdmin(seeded.tables, fixtureRpcs(), () => new Date(), seeded.authUsers, FIXTURE_VIEWS);
    const sqlSide = new SqlSide();
    await sqlSide.init();
    admin.sql = sqlSide;
    const caseId = `${testCase.id}-${iteration}`;
    const lines: Line[] = [];
    let pending: Promise<unknown>[] = [];
    const scheduleAfter = (work: () => Promise<void>) => {
      pending.push(Promise.resolve().then(work).catch(cause => lines.push({ level: "after-error", text: String(cause?.stack ?? cause) })));
    };
    const { checkInSchedule } = await import("./evaluation/harperComparison/seed");
    // connectionState comes through the same module as runStep, so both see the same per-case state.
    const { runStep, connectionState } = await import("./evaluation/harperComparison/steps");
    const ctx = { admin, userId: seeded.userId, conversationId: seeded.conversationId, persona: seeded.persona, caseId, scheduleAfter, dataset,
      checkIn: () => checkInSchedule(arm as "legacy" | "harper", seeded.userId, seeded.conversationId, 3, (offset: string) => new Date(Date.now() + (offset.startsWith("-") ? -1 : 1) * Number(offset.slice(1, -1)) * 86_400_000).toISOString()) };
    const began = performance.now();
    const steps: any[] = [];
    // Outside services a case has: the person's mailbox and calendar, and application forms at posting addresses.
    const services = { mailbox: Array.isArray(testCase.mailbox) ? testCase.mailbox : undefined,
      calendar: Array.isArray(testCase.calendar) ? testCase.calendar : undefined, applications: testCase.applications };
    await network.networkScope.run({ caseId, arm, market: [...dataset.market, ...rolePages, ...(testCase.extraMarket ?? [])], ...services } as any, () =>
      sqlScope.run({ admin, side: sqlSide }, () =>
      afterScope.run(task => scheduleAfter(async () => { await task(); }), () => consoleScope.run(lines, async () => {
        for (const [index, step] of (testCase.steps as any[]).entries()) {
          const mark = { messages: new Set(admin.tables.talent_messages.map((row: any) => row.id)), exchanges: network.exchanges.length,
            log: admin.log.length, external: network.externalCalls.length, rpc: admin.rpcCalls.length, lines: lines.length,
            // Elapsed time by a clock a scenario cannot move (connectionSteps.ts time_passes); startedAt is the scenario's own date.
            at: performance.now(), startedAt: new Date().toISOString() };
          let result: any, error: string | undefined;
          // A step that never settles (a turn has its own 7-minute deadline) is recorded as such and the case goes on.
          let timer: NodeJS.Timeout | undefined;
          const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Step did not finish within 15 minutes")), 15 * 60_000); });
          try { result = await Promise.race([runStep(ctx, step), limit]); }
          catch (cause: any) { error = cause?.stack ?? (cause && typeof cause === "object" ? JSON.stringify(cause) : String(cause)); }
          finally { clearTimeout(timer); }
          // Work production runs after the response finishes before the person's next action.
          await Promise.race([Promise.allSettled(pending), new Promise(resolve => setTimeout(resolve, 120_000))]);
          pending = [];
          await new Promise(resolve => setTimeout(resolve, 300));
          steps.push({
            index, step, error, startedAt: mark.startedAt, elapsedMs: Math.round(performance.now() - mark.at),
            messages: admin.tables.talent_messages.filter((row: any) => !mark.messages.has(row.id))
              .map((row: any) => ({ id: row.id, role: row.role, type: row.message_type, content: row.content, payload: row.payload })),
            resultMessage: result?.assistantMessage?.content ?? null, noMessage: result?.noMessage ?? null,
            // A connections step (connectionSteps.ts): what the other people did, who it would wake, a room's reply.
            connection: ["connections_on", "other", "connection_wakes", "room_chat", "time_passes"].includes(step.type) ? result : undefined,
            writes: admin.log.slice(mark.log).filter(entry => !["logs"].includes(entry.table)),
            rpcCalls: admin.rpcCalls.slice(mark.rpc),
            external: network.externalCalls.slice(mark.external).filter(item => item.caseId === caseId && item.arm === arm),
            exchanges: network.exchanges.slice(mark.exchanges).filter(item => item.caseId === caseId && item.arm === arm),
            console: lines.slice(mark.lines),
          });
        }
      }))));
    const record = { caseId: testCase.id, iteration, arm, theme: testCase.theme, title: testCase.title, persona: testCase.persona,
      elapsedMs: Math.round(performance.now() - began), steps, sqlErrors: sqlSide.errors, gaps: [...admin.gaps], connections: await connectionState(ctx),
      finalTables: Object.fromEntries(["talent_opportunity_recommendation", "company_datas", "talent_notes", "talent_matchings", "meeting_schedules",
        "talent_contexts", "talent_agent_schedules", "career_action_items", "agent_contact_messages", "talent_external_operations", "talent_company_follow"]
        .map(table => [table, admin.tables[table] ?? []])) };
    save(caseId, record);
    await sqlSide.close();
    const exchanges = steps.flatMap(step => step.exchanges);
    const line = { caseId, arm, elapsedMs: record.elapsedMs, steps: steps.length, calls: exchanges.length,
      stepErrors: steps.filter(step => step.error).map(step => `${step.index}:${String(step.error).split("\n")[0].slice(0, 120)}`),
      errors: lines.filter(item => item.level === "error" || item.level === "after-error").length };
    summary.push(line);
    terminal.log(JSON.stringify(line));
  };

  const runOne = async ({ testCase, iteration }: { testCase: any; iteration: number }) => {
    if (testCase.steps) return runScenario({ testCase, iteration });
    const now = new Date();
    const seeded = seedTables(dataset, testCase, now, arm as "legacy" | "harper");
    for (const role of seeded.tables.company_roles)
      if (embedded.has(role.name) && role.source_type === "external") Object.assign(role, { title_embedding: embedded.get(role.name), title_embedding_text: role.name });
    for (const row of seeded.tables.career_company_search)
      Object.assign(row, { embedding: embedded.get(row.body) ?? null, embedding_model: "text-embedding-3-small" });
    const admin = new EvalAdmin(seeded.tables, fixtureRpcs(), () => new Date(), seeded.authUsers, FIXTURE_VIEWS);
    const sqlSide = new SqlSide();
    await sqlSide.init();
    admin.sql = sqlSide;
    const lines: Line[] = [];
    const pending: Promise<unknown>[] = [];
    const began = Date.now();
    const exchangeStart = network.exchanges.length;
    let error: string | undefined;
    let prepared: { label: string; ms: number; exchanges: number } | null = null;
    let result: any;
    const userRow = testCase.kind === "chat" ? {
      id: 900, user_id: seeded.userId, conversation_id: seeded.conversationId, role: "user", content: testCase.message,
      // --chat-model picks the model the way the Career model picker does: on the person's message.
      message_type: "chat", payload: option("--chat-model") ? { careerTextChatModel: option("--chat-model"), careerTextChatModelPicked: true } : {},
      thinking_logs: null, is_mobile: false, created_at: now.toISOString(),
    } : undefined;
    if (userRow) admin.tables.talent_messages.push(userRow);
    const seededMessageIds = new Set(admin.tables.talent_messages.map(row => row.id));
    const caseId = `${testCase.id}-${iteration}`;
    const scheduleAfter = (work: () => Promise<void>) => {
      pending.push(Promise.resolve().then(work).catch(cause => lines.push({ level: "after-error", text: String(cause?.stack ?? cause) })));
    };
    // Each kind enters through the function production calls for it.
    const drive = async (): Promise<any> => {
      const scope = { admin: admin as any, userId: seeded.userId, conversationId: seeded.conversationId };
      if (testCase.kind === "chat")
        return runCareerChatTurn({
          ...scope, userMessage: null, existingSourceMessage: userRow as any, agentReplyId: `eval:${caseId}`,
          timeZone: "Asia/Seoul", deadlineAt: Date.now() + 420_000, abortSignal: AbortSignal.timeout(450_000),
          usageLabel: `eval/harper-redesign/${testCase.id}`, scheduleAfter,
        });
      // Periodic-input design test (research_notes/harper-agent-redesign/periodic-run-input-design.md): a saved search
      // run through the production search code, either once to build the earlier state or by code before the run.
      const savedSearch = async (plan: any, label: string) => {
        const { requestExternalMatchingSearch } = await import("@/lib/career/matching/externalSearch");
        const matching = (admin.tables.talent_matchings ?? []).find((row: any) => row.talent_id === seeded.userId && !row.archived_at);
        if (!matching) throw new Error("A saved-search step needs the persona's matching");
        const began = Date.now(), from = network.exchanges.length;
        await requestExternalMatchingSearch({ admin: admin as any, userId: seeded.userId, operationId: crypto.randomUUID(), matchingId: matching.id,
          plan, kinds: ["postings"], evaluationLimit: testCase.evaluationLimit ?? 40, targetSalaryKrw: testCase.targetSalaryKrw });
        prepared = { label, ms: Date.now() - began, exchanges: network.exchanges.length - from };
      };
      if (testCase.kind === "search_setup") {
        await savedSearch(testCase.plan, "setup");
        return { setup: { external_recommendation_runs: admin.tables.external_recommendation_runs ?? [],
          talent_external_evaluations: admin.tables.talent_external_evaluations ?? [] } };
      }
      if (testCase.kind === "periodic") {
        const { processCareerBackgroundRun } = await import("@/lib/career/background/server");
        if (testCase.prepare === "rerun") {
          const runs = (admin.tables.external_recommendation_runs ?? []).filter((row: any) => row.request?.plan)
            .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)));
          const plan = runs[0]?.request?.plan;
          if (!plan) throw new Error("No saved search plan to run again");
          await savedSearch({ ...plan, postingRecency: { maxAgeDays: testCase.recencyDays ?? 4, recentDays: null, recentWeight: null, olderWeight: null } }, "rerun");
        }
        const runId = seedPeriodicRun(admin, seeded, arm, now);
        return processCareerBackgroundRun({ ...scope, runId });
      }
      if (testCase.kind === "session_return") {
        // The session route's greeting (src/app/api/talent/session/route.ts generateSessionStartGreeting).
        const { buildCareerSessionStartTurnInstruction, CAREER_SESSION_START_NO_MESSAGE_MARKER } = await import("@/lib/career/prompts");
        const { CAREER_REENGAGEMENT_MESSAGE_PAYLOAD, fetchCareerReengagementHistory } = await import("@/lib/career/reengagementHistory.server");
        const { resolveCareerReengagementActionKeys } = await import("@/lib/career/reengagementActions");
        const { buildSessionReturnEvent } = await import("@/lib/career/events/builders");
        const { CLAUDE_HAIKU_MODEL } = await import("@/lib/llm/modelConfig");
        const previousChatAt = [...admin.tables.talent_messages].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]?.created_at ?? null;
        const currentAccessAt = now.toISOString();
        const idleMs = previousChatAt ? now.getTime() - Date.parse(previousChatAt) : 0;
        const history = await fetchCareerReengagementHistory(scope);
        const event = isHarperRuntime() ? buildSessionReturnEvent({ timeZone: "Asia/Seoul", previousMessageAt: previousChatAt, now,
          onboardingDone: true, earlierReturnMessages: history.slice(-3) }) : undefined;
        return runCareerChatTurn({
          ...scope, assistantModel: CLAUDE_HAIKU_MODEL, assistantMessagePayload: CAREER_REENGAGEMENT_MESSAGE_PAYLOAD,
          ...(event ? { harper: { event } } : {}), noMessageMarker: CAREER_SESSION_START_NO_MESSAGE_MARKER,
          proactiveContext: buildCareerSessionStartTurnInstruction({ currentAccessAt, idleMs, isOnboardingDone: true, preferredLocale: "ko",
            previousChatAt, recentReengagementHistory: history, timeZone: "Asia/Seoul" }),
          transformAssistantTextBeforeInsert: content => resolveCareerReengagementActionKeys({ content, resolvePendingActionRef: () => null }),
          usageLabel: "career/chat:session_start_greeting", timeZone: "Asia/Seoul", scheduleAfter,
        });
      }
      if (testCase.kind === "email_reply") {
        // The ops email test: the real reply runtime with deliveries and outside effects off.
        const { processEmailReply } = await import("@/lib/email/runtime/reply");
        const job = seedEmailReply(admin, seeded, testCase, now);
        return processEmailReply(admin as any, job, "evaluation");
      }
      throw new Error(`Unknown case kind ${testCase.kind}`);
    };
    await network.networkScope.run({ caseId, arm, market: [...dataset.market, ...rolePages, ...(testCase.extraMarket ?? [])] }, () =>
      sqlScope.run({ admin, side: sqlSide }, () =>
      afterScope.run(task => scheduleAfter(async () => { await task(); }), () => consoleScope.run(lines, async () => {
        try {
          result = await drive();
        } catch (cause: any) {
          error = cause?.stack ?? (cause && typeof cause === "object" ? JSON.stringify(cause) : String(cause));
        }
        await Promise.race([Promise.allSettled(pending), new Promise(resolve => setTimeout(resolve, 120_000))]);
      }))));
    // Streams finish copying a moment after the caller reads them.
    await new Promise(resolve => setTimeout(resolve, 300));
    const exchanges = network.exchanges.slice(exchangeStart).filter(item => item.caseId === caseId && item.arm === arm);
    const record = {
      caseId: testCase.id, iteration, arm, theme: testCase.theme, persona: testCase.persona, message: testCase.message ?? null,
      elapsedMs: Date.now() - began, error,
      replies: admin.tables.talent_messages.filter(row => !seededMessageIds.has(row.id))
        .map(row => ({ id: row.id, role: row.role, type: row.message_type, content: row.content, payload: row.payload })),
      resultMessage: result?.assistantMessage?.content ?? null, noMessage: result?.noMessage ?? null,
      prepared, setup: result?.setup ?? null,
      writes: admin.log.filter(entry => !["logs"].includes(entry.table)),
      rpcCalls: admin.rpcCalls, gaps: [...admin.gaps], sqlErrors: sqlSide.errors, tablesUsed: Object.fromEntries([...admin.tablesUsed].map(([table, ops]) => [table, [...ops]])),
      external: network.externalCalls.filter(item => item.caseId === caseId && item.arm === arm),
      exchanges, console: lines,
    };
    save(caseId, record);
    await sqlSide.close();
    const usage = exchanges.reduce((sum, item) => {
      const u = item.usage ?? {};
      sum.input += u.input_tokens ?? u.prompt_tokens ?? 0;
      sum.output += u.output_tokens ?? u.completion_tokens ?? 0;
      sum.cached += u["input_tokens_details.cached_tokens"] ?? u.cache_read_input_tokens ?? u["prompt_tokens_details.cached_tokens"] ?? 0;
      return sum;
    }, { input: 0, output: 0, cached: 0 });
    const line = { caseId, arm, elapsedMs: record.elapsedMs, calls: exchanges.length, ...usage, replies: record.replies.filter(row => row.role === "assistant").length,
      error: error ? error.split("\n")[0].slice(0, 200) : undefined, gaps: record.gaps.length ? record.gaps : undefined,
      errors: lines.filter(item => item.level === "error" || item.level === "after-error").length };
    summary.push(line);
    terminal.log(JSON.stringify(line));
  };

  // The connection store is one per process (setConnectionStore), so scenarios with connection steps run one at a time.
  const shared = (dataset.cases as any[]).some(item => (item.steps ?? []).some((step: any) => step.type === "connections_on"));
  if (shared && concurrency > 1) terminal.log("connection scenarios share one store per process: running one at a time");
  await Promise.all(Array.from({ length: shared ? 1 : Math.max(1, concurrency) }, async () => {
    while (cursor < jobs.length) await runOne(jobs[cursor++]);
  }));
  save("_summary", summary);
}

/** The due run of the account's default reservation (seeded with the account in seed.ts). */
function seedPeriodicRun(admin: any, seeded: any, _runtime: string, now: Date) {
  const runId = "d3000002-0000-4000-8000-000000000002";
  const schedule = (admin.tables.talent_agent_schedules ?? []).find((row: any) => row.schedule_key === "career_check_in");
  if (!schedule) throw new Error("A periodic case needs an onboarded persona with its default reservation");
  const scheduleId = schedule.id, instruction = schedule.instruction;
  const lastMessage = Math.max(0, ...admin.tables.talent_messages.map((row: any) => Number(row.id) || 0));
  (admin.tables.opportunity_discovery_run ??= []).push({
    id: runId, talent_id: seeded.userId, conversation_id: seeded.conversationId, trigger: "career_schedule_due", status: "handed_off",
    run_mode: "career_agent", dedupe_key: `eval:${runId}`, created_at: now.toISOString(), updated_at: now.toISOString(),
    trigger_payload: { runContract: "career_agent_v1", agentInvocation: { replyId: `background:${runId}`, sourceMessageCursor: lastMessage },
      sourceEvents: [{ sourceKind: "schedule", scheduleKey: "career_check_in", sourceId: scheduleId, revision: 1, intervalDays: 3, instruction }] },
  });
  return runId;
}

/** An ops email test job carrying the person's mail (src/lib/email/runtime/opsTest.ts). */
function seedEmailReply(admin: any, seeded: any, testCase: any, now: Date) {
  const job = {
    id: "d4000001-0000-4000-8000-000000000001", inbound_event_id: "d4000002-0000-4000-8000-000000000002", kind: "ops_email_test",
    talent_id: seeded.userId, conversation_id: seeded.conversationId, worker_target: "vercel_queue", status: "processing", locked_by: "evaluation",
    created_at: now.toISOString(), updated_at: now.toISOString(),
    metadata: { opsEmailTest: { actorId: "evaluation", email: { from: seeded.persona.email, to: ["harper@reply.evaluation.invalid"],
      subject: testCase.subject ?? "Re: 이번 주 추천", text: testCase.message } } },
  };
  (admin.tables.email_reply_jobs ??= []).push(job);
  (admin.tables.email_inbound_events ??= []).push({ id: job.inbound_event_id, provider_email_id: "fixture-never-fetched", created_at: now.toISOString() });
  return job;
}

main().then(() => process.exit(0), error => { terminal.error(error); process.exit(1); });
