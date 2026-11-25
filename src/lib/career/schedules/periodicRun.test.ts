import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { CHECK_IN_MIGRATIONS, installCheckInMigrations, installDailyProcessing } from "./dailyTestSupport";
import { localAdmin, other, owner, setup } from "./testSupport";
import { collectCareerProcessing } from "./daily";

const PERIODIC = "Harper's default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.";
const OLD_DEFAULT = "Review suitable external opportunities using the current Brief, saved evaluations and contact history. Respect external recommendation settings; no generic Career check-in is requested.";
const third = "88888888-8888-4888-8888-888888888888";
const tester = "99999999-9999-4999-8999-999999999999";
const PERIODIC_MIGRATION = CHECK_IN_MIGRATIONS[CHECK_IN_MIGRATIONS.length - 1];

type Db = Awaited<ReturnType<typeof setup>>;
/** The deployed state before this migration, then `before`, then the migration. */
async function fixture(before?: (db: Db) => Promise<void>) {
  const db = await setup();
  await installDailyProcessing(db);
  await installCheckInMigrations(db, undefined, CHECK_IN_MIGRATIONS.slice(0, -1));
  await db.exec(`
    create schema if not exists auth;
    create table auth.users(id uuid primary key,email text);
    create table logs(user_id uuid,type text,meta_data jsonb);
    create table career_persona_test_runs(talent_user_id uuid);
    insert into auth.users values('${tester}','persona@example.test');
    insert into talent_users(user_id) values('${third}'),('${tester}');
    insert into talent_setting(user_id,profile_visibility,get_external_recommendation,get_internal_recommendation,blocked_companies,status)
      values('${third}','open_to_matches',true,true,'{}','active'),('${tester}','open_to_matches',true,true,'{}','active');`);
  await db.exec(await readFile("supabase/migrations/20261119150000_talent_test_accounts.sql", "utf8"));
  if (before) await before(db);
  await db.exec(await readFile(PERIODIC_MIGRATION, "utf8"));
  return db;
}
const ensure = async (db: Db, id = owner) => (await db.query<any>("select ensure_career_check_in($1) s", [id])).rows[0].s;
const schedule = async (db: Db, id: string) =>
  (await db.query<any>("select * from talent_agent_schedules where talent_id=$1 and schedule_key='career_check_in'", [id])).rows[0];
const onboard = (db: Db, ...ids: string[]) =>
  db.query("update talent_setting set is_onboarding_done=true where user_id=any($1::uuid[])", [`{${ids.join(",")}}`]);

test("a finished signup gets Harper's periodic run; recommendation settings do not pause it, stopped contact does", async () => {
  const db = await fixture();
  try {
    await db.exec(`update talent_setting set get_external_recommendation=false,get_internal_recommendation=false,profile_visibility='dont_share' where user_id='${owner}'`);
    await onboard(db, owner, other);
    const s = await ensure(db);
    assert.equal(s.title, "Harper periodic run");
    assert.equal(s.instruction, PERIODIC);
    assert.equal(s.status, "active");
    assert.deepEqual(s.target_refs, { periodicMandate: true, flexibleTiming: true });
    const stopped = await ensure(db, other);
    assert.equal(stopped.status, "paused");
    assert.equal(stopped.target_refs.externalPolicyPaused, true);
  } finally { await db.close(); }
});

test("the setting trigger reacts only to stopped contact", async () => {
  const db = await fixture();
  try {
    await onboard(db, owner);
    const first = await schedule(db, owner);
    await db.exec(`update talent_setting set get_external_recommendation=false where user_id='${owner}'`);
    await db.exec(`update talent_setting set get_external_recommendation=true,get_internal_recommendation=false where user_id='${owner}'`);
    const unchanged = await schedule(db, owner);
    assert.equal(unchanged.status, "active");
    assert.equal(Number(unchanged.revision), Number(first.revision));
    await db.exec(`update talent_setting set status='stopped' where user_id='${owner}'`);
    assert.equal((await schedule(db, owner)).status, "paused");
    await db.exec(`update talent_setting set status='passive' where user_id='${owner}'`);
    const resumed = await schedule(db, owner);
    assert.equal(resumed.status, "active");
    assert.equal(resumed.target_refs.externalPolicyPaused, undefined);
  } finally { await db.close(); }
});

test("existing rows: default text becomes the mandate, Harper's text stays, external-only pauses resume spread over one cadence", async () => {
  const db = await fixture(async db => {
    await db.exec(`update talent_setting set is_onboarding_done=true;
      update talent_setting set get_external_recommendation=false where user_id in ('${third}','${tester}');
      insert into talent_test_accounts(user_id,email) values('${tester}','persona@example.test');`);
    await db.exec("delete from talent_agent_schedules");
    const insert = (talent: string, instruction: string, refs: object, status: string) => db.query(
      `insert into talent_agent_schedules(talent_id,schedule_key,title,instruction,target_refs,timezone,interval_days,next_run_at,status)
       values($1,'career_check_in','External opportunity discovery',$2,$3,'Asia/Seoul',4,now()+interval '2 days','active')`,
      [talent, instruction, JSON.stringify(refs)]).then(() =>
      db.query("update talent_agent_schedules set status=$2 where talent_id=$1", [talent, status]));
    await insert(owner, OLD_DEFAULT, { externalRecommendations: true, flexibleTiming: true, externalPolicyPaused: false }, "active");
    // other is stopped: paused by the settings policy and stays so.
    await insert(other, "Only send material changes to my applications.", { externalRecommendations: true, flexibleTiming: true, externalPolicyPaused: true }, "paused");
    await insert(third, OLD_DEFAULT, { externalRecommendations: true, flexibleTiming: true, externalPolicyPaused: true }, "paused");
    await insert(tester, OLD_DEFAULT, { externalRecommendations: true, flexibleTiming: true, externalPolicyPaused: true }, "paused");
  });
  try {
    const [a, b, c, d] = await Promise.all([owner, other, third, tester].map(id => schedule(db, id)));
    assert.equal(a.instruction, PERIODIC);
    assert.deepEqual(a.target_refs, { flexibleTiming: true, periodicMandate: true });
    assert.equal(b.instruction, "Only send material changes to my applications.");
    assert.equal(b.status, "paused");
    assert.equal(b.target_refs.externalPolicyPaused, true);
    assert.equal(c.instruction, PERIODIC);
    assert.equal(c.status, "active");
    assert.equal(c.target_refs.externalPolicyPaused, undefined);
    const wait = Date.parse(c.next_run_at) - Date.now();
    assert.ok(wait > -5000 && wait <= 4 * 86400000, "spread within one cadence");
    assert.equal(d.status, "paused", "a test account stays paused");
    for (const row of [a, b, c, d]) {
      assert.equal(row.title, "Harper periodic run");
      assert.equal(row.target_refs.periodicMandate, true);
      assert.equal(row.target_refs.externalRecommendations, undefined);
    }
  } finally { await db.close(); }
});

test("the collector runs the periodic run with recommendations off and scopes its contact as career_periodic", async () => {
  const db = await fixture();
  try {
    await db.exec(`update talent_setting set get_external_recommendation=false,get_internal_recommendation=false where user_id='${owner}'`);
    await onboard(db, owner, other);
    await db.exec(`delete from talent_agent_schedules where talent_id not in ('${owner}','${other}');
      update talent_agent_schedules set next_run_at='2030-01-10T08:00:00+09:00'`);
    const now = new Date("2030-01-10T09:00:00+09:00");
    const { runIds } = await collectCareerProcessing({ admin: localAdmin(db), now });
    assert.equal(runIds.length, 1, "the stopped person is not woken");
    const run = (await db.query<any>("select * from opportunity_discovery_run where id=$1", [runIds[0]])).rows[0];
    assert.equal(run.talent_id, owner);
    assert.equal(run.trigger_payload.contactScope, "career_periodic");
    assert.equal(run.trigger_payload.sourceEvents[0].scheduleKey, "career_check_in");
    assert.equal(run.trigger_payload.sourceEvents[0].targetRefs.periodicMandate, true);
    assert.doesNotMatch(run.trigger_payload.instruction, /Do not start unrelated periodic discovery/);
    // The old web collector's entrypoint follows the same rule.
    const due = await db.query<any>(`update talent_agent_schedules set next_run_at=now()-interval '1 hour',last_run_id=null
      where talent_id='${owner}' returning *`);
    await db.query("update opportunity_discovery_run set status='completed'");
    const s = due.rows[0];
    const id = (await db.query<any>("select enqueue_career_schedule_occurrence($1,$2,$3,null) id", [s.id, s.revision, s.next_run_at])).rows[0].id;
    assert.ok(id);
    assert.equal((await db.query<any>("select trigger_payload->>'contactScope' scope from opportunity_discovery_run where id=$1", [id])).rows[0].scope, "career_periodic");
  } finally { await db.close(); }
});

test("a finished follow evaluation consumes its own follow source and starts no run", async () => {
  const db = await fixture();
  try {
    const follow = (await db.query<any>(`insert into talent_company_follow(talent_id,company_db_id,scope,revision,scan_state)
      values('${owner}',1,'company',2,'{"latestSourceKey":"k1"}') returning id`)).rows[0].id;
    const foreign = (await db.query<any>(`insert into talent_company_follow(talent_id,company_db_id,scope,revision,scan_state)
      values('${other}',1,'company',1,'{}') returning id`)).rows[0].id;
    const events = [
      { sourceKind: "company_follow", sourceId: follow, revision: 2, sourceKey: "k1", occurredAt: new Date().toISOString(), roleIds: [] },
      { sourceKind: "company_follow", sourceId: foreign, revision: 1, sourceKey: "k2", occurredAt: new Date().toISOString(), roleIds: [] },
    ];
    const result = await db.query<any>("select complete_career_follow_evaluation('evaluation',$1,null,$2,$3,'{}') id",
      [owner, JSON.stringify(events), JSON.stringify(["55555555-5555-4555-8555-555555555555"])]);
    assert.equal(result.rows[0].id, null);
    assert.equal((await db.query<any>("select count(*)::int n from opportunity_discovery_run")).rows[0].n, 0);
    const rows = (await db.query<any>("select id,scan_state from talent_company_follow")).rows;
    assert.equal(rows.find((row: any) => row.id === follow).scan_state.processedSourceKey, "k1");
    assert.equal(rows.find((row: any) => row.id === foreign).scan_state.processedSourceKey, undefined, "another person's follow is untouched");
  } finally { await db.close(); }
});
