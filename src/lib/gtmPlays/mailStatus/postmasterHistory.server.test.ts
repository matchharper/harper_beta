import assert from "node:assert/strict";
import Module from "node:module";
import { before, beforeEach, test } from "node:test";

// The Postmaster sync against fakes: Google, the database and the GTM settings. Nothing leaves the process.
type Query = { text: string; values: unknown[] };
const queries: Query[] = [];
let storedDomains: string[] | "missing" = [];
let storedRows: Array<Record<string, unknown>> = [];
let googleCalls: Array<{ domain: string; body: any }> = [];
let setupFor = new Set<string>();
let refuseLongRange = false;

const dayOf = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

function fakeSql(text: string, values: unknown[]) {
  queries.push({ text, values });
  if (text.includes("select distinct domain from public.gmail_postmaster_stats")) {
    if (storedDomains === "missing") return Promise.reject(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    return Promise.resolve(storedDomains.map((domain) => ({ domain })));
  }
  if (text.includes("from public.gmail_postmaster_stats") && text.includes("to_char(day")) return Promise.resolve(storedRows);
  return Promise.resolve([]);
}
const sql: any = (strings: TemplateStringsArray, ...values: unknown[]) => fakeSql(strings.join("?"), values);
sql.json = (value: unknown) => ({ json: value });

let syncPostmasterHistory: typeof import("./postmasterHistory.server").syncPostmasterHistory;
before(async () => {
  const mod = Module as any, original = mod._load;
  const mocks: Record<string, unknown> = {
    "server-only": {},
    "@/lib/email/send": { HARPER_EMAIL_FROM: "Harper <hello@matchharper.com>" },
    "../db.server": { gtmRead: (run: (s: unknown) => unknown) => run(sql), gtmWrite: (run: (s: unknown) => unknown) => run(sql) },
    "../agent/store.server": {
      readAgentSettings: async () => ({ senders: [
        { email: "ashley@matchharper.com", name: "Ashley", enabled: true, dailyCap: 150 },
        { email: "ashley@talentharper.com", name: "Ashley", enabled: true, dailyCap: 50 },
      ] }),
    },
    "../agent/senders.server": { recentSenderAddresses: async () => [] },
    "../agent/postmaster.server": {
      resolvePostmasterUser: (email: string | null) => (email ? { user: email, domain: email.split("@")[1] } : null),
      postmasterPoster: async (user: string, domain: string) => {
        if (setupFor.has(domain)) return { status: "setup", reason: "Postmaster Tools에 도메인이 아직 등록되지 않았어요" };
        return {
          post: async (body: any) => {
            googleCalls.push({ domain, body });
            const range = body.timeQuery.dateRanges.dateRanges[0];
            if (refuseLongRange && dayOf(range.start) < "2026-11-01") return { ok: false, status: 400, body: { error: { status: "INVALID_ARGUMENT" } } };
            const spam = body.metricDefinitions.findIndex((definition: any) => definition.baseMetric.standardMetric === "SPAM_RATE");
            return {
              ok: true,
              body: spam < 0 ? {} : { domainStats: [{ metric: `m${spam}`, date: { year: 2026, month: 12, day: 5 }, value: { doubleValue: 0.002 } }] },
            };
          },
        };
      },
    },
  };
  mod._load = function (name: string, ...rest: unknown[]) {
    if (name in mocks) return mocks[name];
    return original.call(this, name, ...rest);
  };
  ({ syncPostmasterHistory } = await import("./postmasterHistory.server"));
});

beforeEach(() => {
  queries.length = 0;
  googleCalls = [];
  storedDomains = [];
  storedRows = [];
  setupFor = new Set();
  refuseLongRange = false;
  process.env.GTM_PLAYS_WRITES = "on";
  delete process.env.EMAIL_FEEDBACK_ID_HEADER;
});

const now = new Date("2026-12-07T05:00:00Z");
const inserts = (table: string) => queries.filter((query) => query.text.includes(`insert into public.${table}`));

test("each sending domain is read once, a first read covers 120 days, and the numbers are kept", async () => {
  const result = await syncPostmasterHistory({ now });
  assert.deepEqual(result.domains.map((domain) => domain.domain).sort(), ["matchharper.com", "talentharper.com"]);
  assert.equal(result.written, true);
  const spamRanges = googleCalls.filter((call) => call.body.metricDefinitions[0].baseMetric.standardMetric === "SPAM_RATE")
    .map((call) => dayOf(call.body.timeQuery.dateRanges.dateRanges[0].start));
  assert.deepEqual([...new Set(spamRanges)], ["2026-08-09"]);
  const written = inserts("gmail_postmaster_stats").map((query) => (query.values.find((value: any) => value?.json) as any).json);
  const spamRows = written.flat().filter((row: any) => row.metric === "spam_rate");
  // One number (12/5) and a "no number" row for each of the other 119 days, per domain.
  assert.equal(spamRows.filter((row: any) => row.value === 0.002).length, 2);
  assert.equal(spamRows.filter((row: any) => row.value === null).length, 2 * 119);
  assert.equal(inserts("gmail_postmaster_syncs").length, 2);
  assert.ok(queries.some((query) => query.text.includes("pg_advisory_xact_lock")));
});

test("a domain read before is read back 14 days; ours Feedback-ID values only while the header is on", async () => {
  storedDomains = ["matchharper.com", "talentharper.com"];
  await syncPostmasterHistory({ now });
  const starts = new Set(googleCalls.map((call) => dayOf(call.body.timeQuery.dateRanges.dateRanges[0].start)));
  assert.deepEqual([...starts], ["2026-11-23"]);
  assert.ok(!googleCalls.some((call) => call.body.metricDefinitions.some((definition: any) => definition.baseMetric.standardMetric === "FEEDBACK_LOOP_SPAM_RATE")));

  googleCalls = [];
  process.env.EMAIL_FEEDBACK_ID_HEADER = "gmail";
  await syncPostmasterHistory({ now });
  const fbl = googleCalls.flatMap((call) => call.body.metricDefinitions).filter((definition: any) => definition.baseMetric.standardMetric === "FEEDBACK_LOOP_SPAM_RATE");
  assert.ok(fbl.some((definition: any) => definition.filter === 'feedback_loop_id = "gtm-first"'));
});

test("nothing is written where GTM writes are off, on a dry run, or before the migration", async () => {
  process.env.GTM_PLAYS_WRITES = "off";
  const off = await syncPostmasterHistory({ now });
  assert.equal(off.written, false);
  assert.equal(off.reason, "writes_off");
  assert.equal(inserts("gmail_postmaster_stats").length + inserts("gmail_postmaster_syncs").length, 0);
  assert.ok(googleCalls.length > 0);

  process.env.GTM_PLAYS_WRITES = "on";
  const dry = await syncPostmasterHistory({ now, dryRun: true });
  assert.equal(dry.reason, "dry_run");
  assert.equal(inserts("gmail_postmaster_stats").length + inserts("gmail_postmaster_syncs").length, 0);

  storedDomains = "missing";
  googleCalls = [];
  const missing = await syncPostmasterHistory({ now });
  assert.deepEqual(missing, { written: false, reason: "not_migrated", domains: [] });
  assert.equal(googleCalls.length, 0);
});

test("a missing setup step is kept in the sync log and asks Google nothing more", async () => {
  setupFor = new Set(["talentharper.com"]);
  const result = await syncPostmasterHistory({ now });
  const talent = result.domains.find((domain) => domain.domain === "talentharper.com");
  assert.equal(talent?.status, "setup");
  assert.equal(googleCalls.filter((call) => call.domain === "talentharper.com").length, 0);
  const logs = inserts("gmail_postmaster_syncs").map((query) => query.values);
  assert.ok(logs.some((values) => values.includes("talentharper.com") && values.includes("setup")));
});

test("a refused long first read falls back to the usual 14 days", async () => {
  refuseLongRange = true;
  const result = await syncPostmasterHistory({ now });
  for (const domain of result.domains) {
    assert.deepEqual(domain.range, { from: "2026-11-23", to: "2026-12-06" });
    assert.equal(domain.groups.spam?.status, "ok");
  }
});
