import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { installCheckInMigrations, installDailyProcessing } from "./dailyTestSupport";
import { localAdmin, owner, setup } from "./testSupport";
import { collectCareerProcessing } from "./daily";
import { formatSignupContact } from "../background/prompt";

const MIGRATIONS = [
  "supabase/migrations/20261202200000_career_signup_two_default_runs.sql",
  "supabase/migrations/20261202211500_career_signup_second_run_stays_current.sql",
];
const DAY = 86400000;

async function fixture(beforeMigration?: (db: Awaited<ReturnType<typeof setup>>) => Promise<void>, migrations = MIGRATIONS) {
  const db = await setup();
  await installDailyProcessing(db);
  await installCheckInMigrations(db);
  if (beforeMigration) await beforeMigration(db);
  for (const migration of migrations) await db.exec(await readFile(migration, "utf8"));
  return db;
}
type Db = Awaited<ReturnType<typeof fixture>>;
const schedule = async (db: Db, id = owner) =>
  (await db.query<any>("select * from talent_agent_schedules where talent_id=$1 and schedule_key='career_check_in'", [id])).rows[0];
const collect = async (db: Db, now: Date) => (await collectCareerProcessing({ admin: localAdmin(db), now, contactHours: null })).runIds;
const run = async (db: Db, id: string) => (await db.query<any>("select * from opportunity_discovery_run where id=$1", [id])).rows[0];
const finish = (db: Db) => db.exec("update opportunity_discovery_run set status='completed'");
let messageId = 1;
const message = (db: Db, type: string, id = owner) =>
  db.query("insert into talent_messages(id,user_id,role,content,message_type) values($1,$2,'user','hi',$3)", [messageId++, id, type]);

test("two default runs before signup, then the reservation pauses; their own message brings it back", async () => {
  const db = await fixture();
  try {
    await db.query("select ensure_career_check_in($1)", [owner]);
    const first = await collect(db, new Date(Date.now() + 4 * 3600000));
    assert.equal(first.length, 1);
    const contact1 = (await run(db, first[0])).trigger_payload.sourceEvents[0].signupContact;
    assert.equal(contact1.run, 1);
    assert.equal(contact1.of, 2);
    assert.ok(Math.abs(Date.parse(contact1.nextAt) - Date.parse((await schedule(db)).next_run_at)) < 1000);
    await finish(db);

    const second = await collect(db, new Date(Date.parse((await schedule(db)).next_run_at) + 3600000));
    assert.equal(second.length, 1);
    const secondEvent = (await run(db, second[0])).trigger_payload.sourceEvents[0];
    assert.deepEqual(secondEvent.signupContact, { run: 2, of: 2, nextAt: null });
    // The run checks at start that its reservation's directive revision is the one it was made from.
    let s = await schedule(db);
    assert.equal(Number(s.directive_revision), Number(secondEvent.revision), "the second run's source stays current");
    assert.equal(s.status, "active");
    await finish(db);

    // Its next occurrence pauses the reservation without a run.
    assert.deepEqual(await collect(db, new Date(Date.parse(s.next_run_at) + 3600000)), []);
    s = await schedule(db);
    assert.equal(s.status, "paused");
    assert.equal(s.target_refs.signupContactsDone, true);
    assert.equal((await db.query<any>("select count(*)::int n from opportunity_discovery_run")).rows[0].n, 2);
    assert.deepEqual(await collect(db, new Date(Date.now() + 30 * DAY)), []);

    // Stopping a reply or an onboarding status row is not theirs to count.
    await message(db, "career_turn_stop");
    await message(db, "onboarding_status");
    assert.equal((await schedule(db)).status, "paused");

    await message(db, "mail");
    s = await schedule(db);
    assert.equal(s.status, "active");
    assert.equal(s.target_refs.signupContactsDone, undefined);
    assert.ok(Math.abs(Date.parse(s.next_run_at) - Date.now() - 3 * DAY) < 60000);
    const third = await collect(db, new Date(Date.now() + 3 * DAY + 3600000));
    assert.equal(third.length, 1);
    assert.equal((await run(db, third[0])).trigger_payload.sourceEvents[0].signupContact, undefined);
    assert.equal((await schedule(db)).status, "active", "after they wrote, the reservation keeps its interval");
  } finally { await db.close(); }
});

test("someone who writes before the second run keeps the reservation going", async () => {
  const db = await fixture();
  try {
    await db.query("select ensure_career_check_in($1)", [owner]);
    assert.equal((await collect(db, new Date(Date.now() + 4 * 3600000))).length, 1);
    await finish(db);
    await message(db, "chat");
    const second = await collect(db, new Date(Date.parse((await schedule(db)).next_run_at) + 3600000));
    assert.equal(second.length, 1);
    assert.equal((await run(db, second[0])).trigger_payload.sourceEvents[0].signupContact, undefined);
    assert.equal((await schedule(db)).status, "active");
  } finally { await db.close(); }
});

test("finishing signup turns the paused reservation into the periodic run a day later", async () => {
  const db = await fixture();
  try {
    await db.query("select ensure_career_check_in($1)", [owner]);
    await collect(db, new Date(Date.now() + 4 * 3600000));
    await finish(db);
    await collect(db, new Date(Date.parse((await schedule(db)).next_run_at) + 3600000));
    await finish(db);
    await collect(db, new Date(Date.parse((await schedule(db)).next_run_at) + 3600000));
    assert.equal((await schedule(db)).status, "paused");
    await db.query("update talent_setting set is_onboarding_done=true where user_id=$1", [owner]);
    const s = await schedule(db);
    assert.equal(s.status, "active");
    assert.equal(s.title, "Harper periodic run");
    assert.equal(s.target_refs.signupContactsDone, undefined);
    assert.equal(s.target_refs.flexibleTiming, true);
    assert.ok(Math.abs(Date.parse(s.next_run_at) - Date.now() - DAY) < 60000);
  } finally { await db.close(); }
});

test("stopped contact stays paused after their message", async () => {
  const db = await fixture();
  try {
    await db.query("select ensure_career_check_in($1)", [owner]);
    await db.query(`update talent_agent_schedules set status='paused',target_refs=target_refs||'{"signupContactsDone":true}'`);
    await db.query("update talent_setting set status='stopped' where user_id=$1", [owner]);
    await message(db, "mail");
    assert.equal((await schedule(db)).status, "paused");
  } finally { await db.close(); }
});

test("the Worker, which cannot update reservations, still writes messages and resumes one", async () => {
  const db = await fixture();
  try {
    await db.query("select ensure_career_check_in($1)", [owner]);
    await db.query(`update talent_agent_schedules set status='paused',target_refs=target_refs||'{"signupContactsDone":true}'`);
    await db.exec("grant usage on schema public to harper_worker; grant insert on talent_messages to harper_worker;");
    await db.exec("set role harper_worker");
    await db.query("insert into talent_messages(id,user_id,role,content,message_type) values(900,$1,'user','hi','mail')", [owner]);
    await db.exec("reset role");
    assert.equal((await schedule(db)).status, "active");
  } finally { await db.close(); }
});

test("cutover: runs behind them or a signup over a week old pause; recent, written or finished accounts keep theirs", async () => {
  const ids = {
    old: "a1111111-1111-4111-8111-111111111111",
    fresh: "a2222222-2222-4222-8222-222222222222",
    twice: "a3333333-3333-4333-8333-333333333333",
    wrote: "a4444444-4444-4444-8444-444444444444",
    finished: "a5555555-5555-4555-8555-555555555555",
    submitted: "a6666666-6666-4666-8666-666666666666",
  };
  const db = await fixture(async db => {
    await db.exec("delete from talent_agent_schedules");
    for (const [name, id] of Object.entries(ids)) {
      const age = ["fresh", "twice"].includes(name) ? "2 days" : "30 days";
      await db.query("insert into talent_users(user_id) values($1)", [id]);
      await db.query(`insert into talent_setting(user_id,status,created_at,is_onboarding_done) values($1,'active',now()-$2::interval,$3)`,
        [id, age, name === "finished"]);
      // The setting's insert made the account's reservation; give it a due time a day ahead.
      await db.query(`update talent_agent_schedules set status='active',next_run_at=now()+interval '1 day' where talent_id=$1`, [id]);
      const runs = name === "twice" ? 2 : 1;
      for (let i = 0; i < runs; i++)
        await db.query(`insert into opportunity_discovery_run(talent_id,trigger,run_mode,status,dedupe_key,trigger_payload)
          values($1,'career_schedule_due','refresh','completed',$2,'{"sourceEvents":[{"sourceKind":"schedule","scheduleKey":"career_check_in"}]}')`, [id, `${name}-${i}`]);
    }
    await message(db, "mail", ids.wrote);
    await message(db, "profile_submit", ids.submitted);
  });
  try {
    const status = async (id: string) => (await schedule(db, id)).status;
    assert.equal(await status(ids.old), "paused");
    assert.equal((await schedule(db, ids.old)).target_refs.signupContactsDone, true);
    assert.equal(await status(ids.twice), "paused");
    assert.equal(await status(ids.fresh), "active");
    assert.equal(await status(ids.wrote), "active");
    assert.equal(await status(ids.finished), "active");
    assert.equal(await status(ids.submitted), "active");
  } finally { await db.close(); }
});

test("each run is told which of the two it is", () => {
  assert.match(formatSignupContact({ run: 1, of: 2, nextAt: "2030-01-04T03:00:00Z" }),
    /reaches them 2 times; this is run 1, and the next is due .+\. After the last one/);
  assert.match(formatSignupContact({ run: 2, of: 2, nextAt: null }), /This is the last of Harper's default runs for them/);
});

test("the fix brings back a reservation paused right after a second run that was then cancelled", async () => {
  const db = await fixture(undefined, MIGRATIONS.slice(0, 1));
  try {
    await db.query("select ensure_career_check_in($1)", [owner]);
    await collect(db, new Date(Date.now() + 4 * 3600000));
    await finish(db);
    const second = await collect(db, new Date(Date.parse((await schedule(db)).next_run_at) + 3600000));
    assert.equal((await schedule(db)).status, "paused", "the first version paused right away");
    await db.query("update opportunity_discovery_run set status='cancelled' where id=$1", [second[0]]);
    const savedAt = (await schedule(db)).next_run_at;
    await db.exec(await readFile(MIGRATIONS[1], "utf8"));
    const s = await schedule(db);
    assert.equal(s.status, "active");
    assert.equal(s.target_refs.signupContactsDone, undefined);
    assert.equal(Date.parse(s.next_run_at), Date.parse(savedAt));
    const again = await collect(db, new Date(Date.parse(s.next_run_at) + 3600000));
    assert.equal((await run(db, again[0])).trigger_payload.sourceEvents[0].signupContact.run, 2);
  } finally { await db.close(); }
});
