import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { PeriodicInputDeps } from "./periodicInput";
import { readPeriodicConclusion } from "./conclusions";

// The candidate and signal readers import the shared LLM clients, which need a key at load.
process.env.OPENAI_API_KEY ??= "synthetic-no-network";
const load = () => import("./periodicInput");

// The tables as the hosted schema has them before migration 20261125100000; the
// periodic input reads them directly, so it does not need that migration.
const owner = "11111111-1111-4111-8111-111111111111";
const schedule = "22222222-2222-4222-8222-222222222222";
const run = "33333333-3333-4333-8333-333333333333";
const previous = "44444444-4444-4444-8444-444444444444";
const ws = (n: number) => `5555555${n}-5555-4555-8555-555555555555`;
const role = (n: number) => `66666666-6666-4666-8666-6666666666${String(n).padStart(2, "0")}`;
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    do $$begin create role anon; exception when duplicate_object then null; end$$;
    do $$begin create role authenticated; exception when duplicate_object then null; end$$;
    do $$begin create role service_role; exception when duplicate_object then null; end$$;
    create table talent_setting(user_id uuid primary key,status text,profile_visibility text,engagement_types text[],blocked_companies text[]);
    create table talent_agent_schedules(id uuid primary key,talent_id uuid,schedule_key text,interval_days double precision,status text);
    create table opportunity_discovery_run(id uuid primary key,talent_id uuid,status text,trigger text,trigger_payload jsonb default '{}',
      coverage jsonb default '{}',created_at timestamptz default now(),completed_at timestamptz);
    create table company_db(id bigint primary key,name text);
    create table company_workspace(company_workspace_id uuid primary key,company_db_id bigint,company_name text,published_name text,private_to_talent_id uuid);
    create table company_roles(role_id uuid primary key,company_workspace_id uuid,name text,source_type text default 'external',source_provider text,
      status text default 'active',is_expired boolean default false,expires_at timestamptz,expired_at timestamptz,posted_at timestamptz,
      created_at timestamptz default now(),updated_at timestamptz default now(),information jsonb default '{}');
    create table talent_company_follow(id uuid primary key default gen_random_uuid(),talent_id uuid,company_db_id bigint,company_workspace_id uuid,
      scope text,instruction text not null default '',unfollowed_at timestamptz);
    create table talent_opportunity_recommendation(id uuid primary key default gen_random_uuid(),talent_id uuid,role_id uuid,company_workspace_id uuid,
      feedback text,feedback_at timestamptz,saved_stage text,processed_stage text,recommended_at timestamptz default now(),dismissed_at timestamptz,created_at timestamptz default now(),
      opportunity_type text not null default 'recommendation',viewed_at timestamptz,clicked_at timestamptz);
    create table company_intro_candidates(id uuid primary key default gen_random_uuid(),recommendation_id uuid,status text);
    create table talent_progress(id uuid primary key default gen_random_uuid(),talent_id uuid,recommendation_id uuid,kind text,created_at timestamptz default now());
    create table talent_external_operations(id uuid primary key default gen_random_uuid(),user_id uuid,kind text,status text,request jsonb default '{}',
      result jsonb default '{}',created_at timestamptz default now(),updated_at timestamptz default now());`);
  await db.exec(await readFile("supabase/migrations/20261119220000_career_run_conclusions.sql", "utf8"));
  await db.query(`insert into talent_setting values($1,'active','open_to_matches','{full_time}','{Blocked Co}')`, [owner]);
  await db.query("insert into talent_agent_schedules values($1,$2,'career_check_in',3,'active')", [schedule, owner]);
  await db.query(`insert into opportunity_discovery_run(id,talent_id,status,trigger,trigger_payload,coverage,created_at) values
    ($1,$3,'completed','career_schedule_due',$4,$5,$6),($2,$3,'handed_off','career_schedule_due',$4,'{}',now())`, [
    previous, run, owner,
    JSON.stringify({ runContract: "career_agent_v1", sourceEvents: [{ sourceKind: "schedule", sourceId: schedule, scheduleKey: "career_check_in" }] }),
    JSON.stringify({ conclusion: { text: "Read the saved search; nothing new was worth a message. Next: the design roles.", at: ago(2) } }),
    ago(2),
  ]);
  await db.exec(`
    insert into company_db values(1,'Followed'),(2,'Blocked Co'),(3,'Other');
    insert into company_workspace values('${ws(1)}',1,'Followed',null),('${ws(2)}',2,'Blocked Co',null),('${ws(3)}',3,'Other',null);
    insert into talent_company_follow(talent_id,company_db_id,company_workspace_id,scope,instruction) values
      ('${owner}',null,'${ws(1)}','workspace','백엔드 공고가 열리면 알려 주세요'),('${owner}',2,null,'company','');
    insert into company_roles(role_id,company_workspace_id,name,source_type,status,created_at,posted_at,updated_at,information) values
      ('${role(1)}','${ws(1)}','New platform role','external','active','${ago(1)}','${ago(1)}','${ago(1)}','{}'),
      ('${role(2)}','${ws(1)}','Closed data role','external','ended','${ago(20)}','${ago(20)}','${ago(1)}','{}'),
      ('${role(3)}','${ws(1)}','Old open role','external','active','${ago(20)}','${ago(20)}','${ago(20)}','{}'),
      ('${role(4)}','${ws(1)}','Harper-connected role','internal','active','${ago(1)}','${ago(1)}','${ago(1)}','{}'),
      ('${role(5)}','${ws(1)}','Test role','external','active','${ago(1)}','${ago(1)}','${ago(1)}','{"testOnly":"true"}'),
      ('${role(6)}','${ws(2)}','Blocked new role','external','active','${ago(1)}','${ago(1)}','${ago(1)}','{}'),
      ('${role(10)}','${ws(3)}','Liked role','external','active','${ago(30)}','${ago(30)}','${ago(30)}','{}'),
      ('${role(11)}','${ws(3)}','Seen liked role','external','active','${ago(30)}','${ago(30)}','${ago(30)}','{}'),
      ('${role(12)}','${ws(3)}','Applied role','external','active','${ago(30)}','${ago(30)}','${ago(30)}','{}'),
      ('${role(13)}','${ws(3)}','Recommended closed role','external','closed','${ago(30)}','${ago(30)}','${ago(1)}','{}'),
      ('${role(14)}','${ws(3)}','Disliked closed role','external','closed','${ago(30)}','${ago(30)}','${ago(1)}','{}'),
      ('${role(15)}','${ws(3)}','Fresh like','external','active','${ago(30)}','${ago(30)}','${ago(30)}','{}'),
      ('${role(16)}','${ws(3)}','Prepared role','external','active','${ago(30)}','${ago(30)}','${ago(30)}','{}'),
      ('${role(17)}','${ws(3)}','Submitted role','external','active','${ago(30)}','${ago(30)}','${ago(30)}','{}');
    insert into talent_opportunity_recommendation(talent_id,role_id,feedback,feedback_at,saved_stage,recommended_at) values
      ('${owner}','${role(10)}','like','${ago(5)}','saved','${ago(6)}'),
      ('${owner}','${role(11)}','like','${ago(10)}','saved','${ago(11)}'),
      ('${owner}','${role(12)}','like','${ago(9)}','applied','${ago(12)}'),
      ('${owner}','${role(13)}','like','${ago(4)}','saved','${ago(5)}'),
      ('${owner}','${role(14)}','dislike','${ago(4)}',null,'${ago(5)}'),
      ('${owner}','${role(15)}','like','${ago(1)}','saved','${ago(2)}');
    insert into company_roles(role_id,company_workspace_id,name,source_type,status,created_at,posted_at,updated_at) values
      ('${role(18)}','${ws(3)}','Harper-connected role in process','internal','active','${ago(30)}','${ago(30)}','${ago(30)}');
    insert into talent_opportunity_recommendation(talent_id,role_id,feedback,feedback_at,saved_stage,processed_stage,recommended_at) values
      ('${owner}','${role(18)}','like','${ago(10)}','saved','pending_connection','${ago(11)}');
    -- Harper-connected opportunities they haven't answered: Harper's proposal they opened, a company's request
    -- with one follow-up already sent, one shown only yesterday, and a request the company has since closed.
    insert into company_roles(role_id,company_workspace_id,name,source_type,status,created_at,posted_at,updated_at) values
      ('${role(19)}','${ws(3)}','Proposed connected role','internal','active','${ago(30)}','${ago(30)}','${ago(30)}'),
      ('${role(20)}','${ws(3)}','Requested connected role','internal','paused','${ago(30)}','${ago(30)}','${ago(30)}'),
      ('${role(21)}','${ws(3)}','Fresh connected role','internal','active','${ago(30)}','${ago(30)}','${ago(30)}'),
      ('${role(22)}','${ws(3)}','Withdrawn request role','internal','active','${ago(30)}','${ago(30)}','${ago(30)}');
    insert into talent_opportunity_recommendation(id,talent_id,role_id,opportunity_type,recommended_at,viewed_at) values
      ('77777777-7777-4777-8777-777777777719','${owner}','${role(19)}','recommendation','${ago(5)}','${ago(4)}'),
      ('77777777-7777-4777-8777-777777777720','${owner}','${role(20)}','intro_request','${ago(8)}',null),
      ('77777777-7777-4777-8777-777777777721','${owner}','${role(21)}','recommendation','${ago(1)}',null),
      ('77777777-7777-4777-8777-777777777722','${owner}','${role(22)}','intro_request','${ago(8)}',null);
    insert into company_intro_candidates(recommendation_id,status) values
      ('77777777-7777-4777-8777-777777777720','awaiting_talent'),('77777777-7777-4777-8777-777777777722','closed');
    insert into talent_progress(talent_id,recommendation_id,kind,created_at) values
      ('${owner}','77777777-7777-4777-8777-777777777720','company_request_followup_sent','${ago(4)}');
    insert into talent_external_operations(user_id,kind,status,request,created_at,updated_at) values
      ('${owner}','browser_run','completed','{"mode":"prepare","role_refs":["${role(16)}"]}','${ago(3)}','${ago(3)}'),
      ('${owner}','browser_run','completed','{"mode":"prepare","role_refs":["${role(17)}"]}','${ago(5)}','${ago(5)}'),
      ('${owner}','browser_run','completed','{"mode":"execute","role_refs":["${role(17)}"]}','${ago(4)}','${ago(4)}');`);
  return db;
}

function admin(db: PGlite): any {
  return {
    async rpc(name: string, args: Record<string, any>) {
      try {
        if (name === "set_timeout_and_execute_raw_sql") return { data: (await db.query(String(args.sql_query))).rows, error: null };
        const keys = Object.keys(args);
        const result = await db.query<any>(`select * from public.${name}(${keys.map((key, i) => `${key}=>$${i + 1}`).join(",")})`,
          keys.map(key => typeof args[key] === "object" ? JSON.stringify(args[key]) : args[key]));
        return { data: result.rows, error: null };
      } catch (error: any) {
        return { data: null, error: { message: error.message } };
      }
    },
  };
}

const deps = (overrides: Partial<PeriodicInputDeps> = {}): PeriodicInputDeps => ({
  candidates: async () => "## Candidates not yet recommended (times: Asia/Seoul)\n- roleId: candidate; Followed card text",
  signals: async () => new Map([[ws(1), { companyId: ws(1), name: "Followed", website: null, linkedinUrl: null, checkedAt: ago(1), total: 2,
    items: [{ date: ago(1).slice(0, 10), content: "Opened a Seoul office and is hiring engineers.", url: "https://news.example.test/a" },
      { date: ago(30).slice(0, 10), content: "Raised a round.", url: null }] }]]),
  cards: async (_admin, ids) => new Map(ids.map(id => [id, id === ws(1) ? "Followed card text" : `Card for ${id}`])),
  conclusion: readPeriodicConclusion,
  feed: async () => [],
  ...overrides,
});

const input = async (db: PGlite, runId = run, extra: Partial<PeriodicInputDeps> = {}) => (await load()).buildPeriodicRunInput({
  admin: admin(db), userId: owner, scheduleId: null, now: new Date(),
  run: { id: runId, talent_id: owner, conversation_id: null, status: "handed_off", trigger: "career_schedule_due", created_at: new Date().toISOString(),
    trigger_payload: { sourceEvents: [{ sourceKind: "schedule", sourceId: schedule, scheduleKey: "career_check_in", intervalDays: 3 }] } },
}, deps(extra));

test("the periodic input gathers changes since the last run, stalled steps and settings as facts", async () => {
  const db = await fixture();
  try {
    const { renderPeriodicRunFacts } = await load();
    // Liked and closing in three days is listed; applied, or closing after two weeks, is not.
    await db.exec(`update company_roles set expires_at=now()+interval '3 days' where role_id in ('${role(10)}','${role(12)}');
      update company_roles set expires_at=now()+interval '20 days' where role_id='${role(15)}';`);
    const facts = await input(db);
    assert.equal(facts.closingSoon.length, 1);
    assert.match(facts.closingSoon[0], new RegExp(`^Liked role at Other \\(role ${role(10)}\\): liked, closes \\d{4}-\\d\\d-\\d\\d \\(in 3 days\\)$`));
    assert.ok(facts.since && Math.abs(Date.parse(facts.since) - Date.parse(ago(2))) < 60_000);
    assert.equal(facts.everyDays, 3);
    assert.match(facts.followChanges.join("\n"), /Opened at Followed: New platform role/);
    // What they asked for when following travels with the company's new role.
    assert.match(facts.followChanges.join("\n"), /New platform role[^\n]*when following they asked: "백엔드 공고가 열리면 알려 주세요"/);
    assert.match(facts.followChanges.join("\n"), /Closed at Followed: Closed data role/);
    assert.doesNotMatch(facts.followChanges.join("\n"), /Old open role|Harper-connected|Test role|Blocked new role/);
    assert.equal(facts.hiringSignals.length, 1);
    assert.match(facts.hiringSignals[0], /Seoul office/);
    assert.deepEqual(facts.stalled.map(step => [step.kind, step.target]).sort(), [
      ["applied_no_reply", `role:${role(12)}`],
      ["connected_no_answer", `role:${role(19)}`],
      ["connected_no_answer", `role:${role(20)}`],
      ["interested_no_next_step", `role:${role(10)}`],
      ["interested_no_next_step", `role:${role(11)}`],
      ["prepared_not_approved", `role:${role(16)}`],
    ]);
    for (const step of facts.stalled) assert.equal(step.key, `${step.kind}:${step.target}:${step.lastChangeAt}`);
    // Who is waiting is stated: Harper's own proposal reaches the company only through the introduction.
    const connected = (id: string) => facts.stalled.find(step => step.target === `role:${id}`)!.facts.join(" ");
    assert.match(connected(role(19)), /^Harper proposed Proposed connected role at Other \(role [^)]+\), a Harper-connected opportunity, on \d{4}-\d\d-\d\d \(5 days ago\); they haven't answered\. The company hasn't been told about them; it hears of them only if they accept the introduction\. They opened it \d{4}-\d\d-\d\d \(4 days ago\)\.$/);
    assert.match(connected(role(20)), /^Other asked to meet them about Requested connected role \(role [^)]+\) on \d{4}-\d\d-\d\d \(8 days ago\); they haven't answered, and the company is waiting for their answer\. No view of it is recorded\. 1 follow-up about it already went to them, the latest \d{4}-\d\d-\d\d \(4 days ago\)\.$/);
    assert.equal(facts.unchangedStalledCount, 0);
    assert.match(facts.previousConclusion, /Next: the design roles/);
    assert.ok(facts.settings.includes("Profile sharing with companies hiring through Harper: open_to_matches."));
    assert.ok(facts.settings.includes("Companies they blocked: Blocked Co."));
    assert.ok(!facts.companyCards.includes("Followed card text"), "a card the candidates already carry is not repeated");
    assert.ok(facts.companyCards.includes(`Card for ${ws(3)}`));
    const text = renderPeriodicRunFacts(facts);
    assert.match(text, /default periodic run, every 3 days; the person did not ask for it/);
    assert.match(text, /Liked or saved, not applied, closing soon:\n- Liked role at Other/);
    assert.doesNotMatch(text, /Candidates not yet recommended/);
    assert.doesNotMatch(text, /Next: the design roles/);
    assert.match(renderPeriodicRunFacts(facts, { candidates: true, previousConclusion: true }), /Candidates not yet recommended[\s\S]*/);
  } finally { await db.close(); }
});

test("the run opens with a search of recent postings", async () => {
  const db = await fixture();
  try {
    const { periodicWorkBundle } = await load();
    const searches: any[] = [];
    const reading = (seen: any[]): Partial<PeriodicInputDeps> => ({
      candidates: async (args) => {
        seen.push(args.recent);
        await args.recent?.("matching-1");
        args.onFacts?.({ source: "matching", shown: 10, remaining: 40, topFit: 80, ...(args.recent ? { recentShown: 5 } : {}) });
        return "## Candidates not yet recommended (times: Asia/Seoul)\nEvaluations: showing 10 of 40, highest fit first.";
      },
      recentPostings: async (args) => { searches.push([args.userId, args.matchingId, args.backgroundRunId]); return { runId: "search-1", days: 14, finished: true }; },
    });
    // A default run that runs is Harper's to make (a paused one never starts), so it always opens with the search.
    const facts = await input(db, run, reading([]));
    assert.deepEqual(searches, [[owner, "matching-1", run]]);
    assert.equal(facts.candidateFacts?.recentShown, 5);
    assert.match(periodicWorkBundle(facts)[0], /^This run brings: 10 candidates not yet recommended \(of 40 evaluated\); 5 more roles posted in the last two weeks, scored as the run began/);
  } finally { await db.close(); }
});

test("for someone with connections the run also starts from found work, right after its candidates; nobody else's run reads it", async () => {
  const [{ mkdtempSync }, { tmpdir }, { join }, { LocalConnectionStore }, { setConnectionStore, turnConnectionsOn }] = await Promise.all([
    import("node:fs"), import("node:os"), import("node:path"), import("@/lib/connections/localStore"), import("@/lib/connections/store"),
  ]);
  const db = await fixture();
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "periodic-found-")));
  setConnectionStore(store);
  try {
    const { periodicWorkBundle, renderPeriodicRunFacts } = await load();
    const asked: any[] = [];
    const section = "## Paid work found on job boards that is not a full-time job (dates: Asia/Seoul)\n\nnote\n\n### found/aaaaaaaaaaaa.md · Dashboard work\n- Kind: freelance project\n\n### found/bbbbbbbbbbbb.md · Manual translation\n- Kind: freelance project";
    const found: PeriodicInputDeps["found"] = async (person, args) => { asked.push([person.userId, args.runId, args.limit]); return section; };
    // Connections are not on for them: found work is theirs to see only on that page, so it is not read at all.
    const plain = await input(db, run, { found });
    assert.equal(plain.foundWork, undefined);
    assert.deepEqual(asked, []);
    await turnConnectionsOn(store, owner);
    const facts = await input(db, run, { found });
    assert.deepEqual(asked, [[owner, run, 5]]);
    const bundle = periodicWorkBundle(facts);
    assert.match(bundle[0], /^This run brings: 2 pieces of paid work from job boards that is not a full-time job/);
    assert.equal(bundle[1], facts.candidates);
    assert.equal(bundle[2], section);
    assert.equal(bundle.filter(part => part.includes("found/aaaaaaaaaaaa.md")).length, 1);      // once, not again among the other facts
    assert.match(renderPeriodicRunFacts(facts, { candidates: true }), /Candidates not yet recommended[\s\S]*found\/aaaaaaaaaaaa\.md/);
    // A read that fails leaves the run as it would have been.
    const failed = await input(db, run, { found: async () => { throw new Error("down"); } });
    assert.equal(failed.foundWork, undefined);
    assert.doesNotMatch(periodicWorkBundle(failed).join("\n"), /found\//);
  } finally { setConnectionStore(null); await db.close(); }
});

test("a stalled step already shown by a completed periodic run is only counted until it changes", async () => {
  const db = await fixture();
  try {
    const { recordPeriodicCoverage, STALL_AFTER_DAYS } = await load();
    const first = await input(db);
    const seen = first.stalled.find(step => step.target === `role:${role(11)}`)!;
    await recordPeriodicCoverage(localCoverageAdmin(db), previous, [seen.key]);
    const again = await input(db);
    assert.equal(again.unchangedStalledCount, 1);
    assert.ok(!again.stalled.some(step => step.key === seen.key));
    // A new fact about the same step is a new stall.
    await db.query("insert into talent_progress(talent_id,recommendation_id,kind,created_at) select talent_id,id,'memo',$2 from talent_opportunity_recommendation where role_id=$1",
      [role(11), ago(STALL_AFTER_DAYS.interested_no_next_step + 1)]);
    const changed = await input(db);
    assert.equal(changed.unchangedStalledCount, 0);
    assert.ok(changed.stalled.some(step => step.target === `role:${role(11)}` && step.key !== seen.key));
  } finally { await db.close(); }
});

test("an unreadable source is reported as unknown, never as empty", async () => {
  const db = await fixture();
  try {
    const facts = await input(db, run, {
      candidates: async () => { throw new Error("search unavailable"); },
      signals: async () => { throw new Error("signals unavailable"); },
    });
    assert.match(facts.candidates, /could not be read/);
    assert.match(facts.hiringSignals.join("\n"), /could not be read; whether there are new ones is unknown/);
  } finally { await db.close(); }
});

/** recordPeriodicCoverage's PostgREST calls, executed against PGlite. */
function localCoverageAdmin(db: PGlite): any {
  return {
    from(table: string) {
      const filters: string[] = [];
      const values: unknown[] = [];
      let patch: Record<string, unknown> | null = null;
      const where = () => filters.length ? ` where ${filters.join(" and ")}` : "";
      const query: any = {
        select() { return this; },
        update(value: Record<string, unknown>) { patch = value; return this; },
        eq(key: string, value: unknown) { values.push(value); filters.push(`${key}=$${values.length}`); return this; },
        is(key: string) { filters.push(`${key} is null`); return this; },
        contains(key: string, value: unknown) { values.push(JSON.stringify(value)); filters.push(`${key} @> $${values.length}::jsonb`); return this; },
        containedBy(key: string, value: unknown) { values.push(JSON.stringify(value)); filters.push(`${key} <@ $${values.length}::jsonb`); return this; },
        async maybeSingle() {
          const rows = (await db.query<any>(`select coverage from ${table}${where()}`, values)).rows;
          return { data: rows[0] ?? null, error: null };
        },
        then(resolve: any, reject: any) {
          const sets = Object.keys(patch ?? {});
          const params = [...values, ...sets.map(key => JSON.stringify((patch as any)[key]))];
          const sql = `update ${table} set ${sets.map((key, i) => `${key}=$${values.length + i + 1}::jsonb`).join(",")}${where()} returning id`;
          return db.query<any>(sql, params).then(result => ({ data: result.rows, error: null })).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

test("coverage merges into the run's own record and keeps other writers' keys", async () => {
  const db = await fixture();
  try {
    const { recordPeriodicCoverage } = await load();
    const coverageAdmin = localCoverageAdmin(db);
    await recordPeriodicCoverage(coverageAdmin, run, ["a"]);
    await db.query(`update opportunity_discovery_run set coverage=coverage||'{"conclusion":{"text":"done"}}' where id=$1`, [run]);
    await recordPeriodicCoverage(coverageAdmin, run, ["b", "a"]);
    const coverage = (await db.query<any>("select coverage from opportunity_discovery_run where id=$1", [run])).rows[0].coverage;
    assert.deepEqual(coverage.periodic.stallKeys, ["a", "b"]);
    assert.ok(coverage.periodic.builtAt);
    assert.equal(coverage.conclusion.text, "done");
    // Only completed runs are read back as seen.
    const facts = await input(db, "77777777-7777-4777-8777-777777777777");
    assert.equal(facts.unchangedStalledCount, 0);
  } finally { await db.close(); }
});
