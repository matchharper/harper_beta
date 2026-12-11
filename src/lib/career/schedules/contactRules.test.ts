import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { installCheckInMigrations, installDailyProcessing, rec } from "./dailyTestSupport";
import { localAdmin, owner, role, setup } from "./testSupport";
import { collectCareerProcessing, planCareerProcessing, type ProcessingCandidate } from "./daily";
import { contactTime, contactTimeZone, inContactHours } from "./contactHours";
import type { CareerSchedule } from "./server";

const at = (value: string) => new Date(value);
const defaultRun = (nextRunAt: string, extra: Partial<CareerSchedule> = {}) => ({
  id: "run", revision: 1, schedule_key: "career_check_in", next_run_at: at(nextRunAt).toISOString(),
  recurrence: null, interval_days: 3, timezone: "Asia/Seoul", target_refs: {}, ...extra,
}) as CareerSchedule;
const source = { id: "source", available_at: "2030-01-10T00:00:00Z", event: { sourceKind: "process_closure" } };
const candidate = (schedules: CareerSchedule[], sources = [] as typeof source[]): ProcessingCandidate =>
  ({ talentId: owner, schedules, sources });

test("contact hours are 08:00 up to 20:00 in the person's zone; a night time moves 12 hours on", () => {
  assert.equal(inContactHours(at("2030-01-10T08:00:00+09:00"), "Asia/Seoul"), true);
  assert.equal(inContactHours(at("2030-01-10T19:59:00+09:00"), "Asia/Seoul"), true);
  assert.equal(inContactHours(at("2030-01-10T20:00:00+09:00"), "Asia/Seoul"), false);
  assert.equal(inContactHours(at("2030-01-10T07:59:00+09:00"), "Asia/Seoul"), false);
  // 10:00 in Seoul is 20:00 the day before in New York.
  assert.equal(inContactHours(at("2030-01-10T10:00:00+09:00"), "America/New_York"), false);
  assert.equal(contactTime(at("2030-01-10T22:00:00+09:00"), "Asia/Seoul").toISOString(), at("2030-01-11T10:00:00+09:00").toISOString());
  assert.equal(contactTime(at("2030-01-10T03:00:00+09:00"), "Asia/Seoul").toISOString(), at("2030-01-10T15:00:00+09:00").toISOString());
  assert.equal(contactTime(at("2030-01-10T12:00:00+09:00"), "Asia/Seoul").toISOString(), at("2030-01-10T12:00:00+09:00").toISOString());
});

test("the person's zone comes from their browser, then their profile's place, then the reservation", () => {
  assert.equal(contactTimeZone({ time_zone: "Europe/Berlin", location: "Seoul, South Korea" }, "Asia/Seoul"), "Europe/Berlin");
  assert.equal(contactTimeZone({ time_zone: "not/a-zone", location: "London, England, United Kingdom" }, "Asia/Seoul"), "Europe/London");
  assert.equal(contactTimeZone(null, "Asia/Seoul"), "Asia/Seoul");
});

test("a default run due at night waits for the person's day, and its next occurrence stays inside it", () => {
  const run = defaultRun("2030-01-10T02:00:00+09:00");
  // Due by the clock, but it is 03:00 for them.
  assert.equal(planCareerProcessing(candidate([run]), at("2030-01-10T03:00:00+09:00")), null);
  // 08:30 is inside the hours, yet the 02:00 occurrence stands for 14:00: the night spreads over the day.
  assert.equal(planCareerProcessing(candidate([run]), at("2030-01-10T08:30:00+09:00")), null);
  const plan = planCareerProcessing(candidate([run]), at("2030-01-10T14:05:00+09:00"));
  assert.equal(plan?.schedules.length, 1);
  assert.equal(plan?.schedules[0].nextAt, at("2030-01-13T14:05:00+09:00").toISOString());
  // The same reservation for someone in Berlin (02:00 Seoul is 18:00 there): due at once.
  assert.equal(planCareerProcessing(candidate([run]), at("2030-01-10T02:10:00+09:00"), "Europe/Berlin")?.schedules.length, 1);
  // A reservation they asked for keeps its time.
  const asked = defaultRun("2030-01-10T02:00:00+09:00", { schedule_key: null });
  assert.equal(planCareerProcessing(candidate([asked]), at("2030-01-10T03:00:00+09:00"))?.schedules.length, 1);
});

test("a default run due within a day joins the daily check going out now", () => {
  const now = at("2030-01-10T09:00:00+09:00");
  const soon = defaultRun("2030-01-11T08:30:00+09:00");
  const plan = planCareerProcessing(candidate([soon], [source]), now);
  assert.deepEqual(plan?.sources, ["source"]);
  assert.equal(plan?.schedules.length, 1);
  assert.equal((plan?.schedules[0] as { joinedAhead?: boolean }).joinedAhead, true);
  // Later than a day, or with nothing to send today, it keeps its own time.
  assert.equal(planCareerProcessing(candidate([defaultRun("2030-01-11T10:00:00+09:00")], [source]), now)?.schedules.length, 0);
  assert.equal(planCareerProcessing(candidate([soon]), now), null);
});

const MIGRATIONS = [
  "supabase/migrations/20261202200000_career_signup_two_default_runs.sql",
  "supabase/migrations/20261202211500_career_signup_second_run_stays_current.sql",
  "supabase/migrations/20261210220000_career_default_run_contact_rules.sql",
];
async function fixture() {
  const db = await setup();
  await installDailyProcessing(db);
  await installCheckInMigrations(db);
  await db.exec("alter table talent_setting add column career_email_unsubscribed_at timestamptz");
  for (const migration of MIGRATIONS) await db.exec(await readFile(migration, "utf8"));
  // A finished signup, so the two-run limit for unfinished signups stays out of these cases.
  await db.exec(`update talent_setting set is_onboarding_done=true where user_id='${owner}'`);
  await db.query("select ensure_career_check_in($1)", [owner]);
  return db;
}
type Db = Awaited<ReturnType<typeof fixture>>;
const collect = (db: Db, now: Date) => {
  const admin = localAdmin(db);
  const rpc = admin.rpc;
  admin.rpc = (name: string, args: Record<string, any>) =>
    rpc(name, { ...args, ...(args.p_sources ? { p_sources: `{${args.p_sources.join(",")}}` } : {}) });
  return collectCareerProcessing({ admin, now }).then(result => result.runIds);
};
const setNext = (db: Db, next: string) =>
  db.query("update talent_agent_schedules set next_run_at=$1 where talent_id=$2 and schedule_key='career_check_in'", [next, owner]);

test("no default run for someone who unsubscribed; it comes back when they subscribe again", async () => {
  const db = await fixture();
  try {
    await setNext(db, "2030-01-10T10:00:00+09:00");
    await db.exec(`update talent_setting set career_email_unsubscribed_at='2030-01-01' where user_id='${owner}'`);
    assert.deepEqual(await collect(db, at("2030-01-10T11:00:00+09:00")), []);
    await db.exec(`update talent_setting set career_email_unsubscribed_at=null where user_id='${owner}'`);
    assert.equal((await collect(db, at("2030-01-12T11:00:00+09:00"))).length, 1);
  } finally { await db.close(); }
});

test("the daily check and a default run due within a day go out as one run", async () => {
  const db = await fixture();
  try {
    await setNext(db, "2030-01-11T08:30:00+09:00");
    await db.exec(`insert into talent_progress(talent_id,role_id,recommendation_id,kind,metadata) values('${owner}','${role}','${rec}','org_stage_change','{"stage":"process_stopped","notifyCandidateOnClosure":true}');`);
    const runs = await collect(db, at("2030-01-10T09:00:00+09:00"));
    assert.equal(runs.length, 1);
    const run = (await db.query<any>("select * from opportunity_discovery_run where id=$1", [runs[0]])).rows[0];
    const kinds = run.trigger_payload.sourceEvents.map((event: any) => event.scheduleKey ?? event.sourceKind).sort();
    assert.deepEqual(kinds, ["career_check_in", "process_closure"]);
    const next = (await db.query<any>("select next_run_at from talent_agent_schedules where talent_id=$1 and schedule_key='career_check_in'", [owner])).rows[0].next_run_at;
    // It ran now, so the three days count from now.
    assert.equal(new Date(next).toISOString(), at("2030-01-13T09:00:00+09:00").toISOString());
  } finally { await db.close(); }
});

test("a default run due in their night is moved once and saved, so it is not listed as due until then", async () => {
  const db = await fixture();
  const next = async () => new Date((await db.query<any>(
    "select next_run_at from talent_agent_schedules where talent_id=$1 and schedule_key='career_check_in'", [owner])).rows[0].next_run_at).toISOString();
  const listed = async (now: string) => (await db.query<any>(
    "select public.list_career_processing_candidates($1::timestamptz,100,null) value", [now])).rows[0].value.length;
  try {
    await setNext(db, "2030-01-10T02:00:00+09:00");
    assert.deepEqual(await collect(db, at("2030-01-10T03:00:00+09:00")), []);
    assert.equal(await next(), at("2030-01-10T14:00:00+09:00").toISOString());
    assert.equal(await listed("2030-01-10T03:05:00+09:00"), 0);
    assert.equal((await collect(db, at("2030-01-10T14:05:00+09:00"))).length, 1);
    await db.exec("update opportunity_discovery_run set status='completed'");
    // Due inside their day but not picked up before their night: half a day on from the pickup.
    await setNext(db, "2030-01-20T19:50:00+09:00");
    assert.deepEqual(await collect(db, at("2030-01-20T21:00:00+09:00")), []);
    assert.equal(await next(), at("2030-01-21T09:00:00+09:00").toISOString());
  } finally { await db.close(); }
});

test("the daily check waits for the person's day, unless a meeting is among its news", () => {
  const night = at("2030-01-10T21:00:00+09:00");
  assert.equal(planCareerProcessing(candidate([], [source]), night), null);
  assert.deepEqual(planCareerProcessing(candidate([], [source]), at("2030-01-10T10:00:00+09:00"))?.sources, ["source"]);
  // 10:00 in Seoul is their evening in New York: the check waits there too.
  assert.equal(planCareerProcessing(candidate([], [source]), at("2030-01-10T10:00:00+09:00"), "America/New_York"), null);
  const meeting = { id: "meeting", available_at: "2030-01-10T00:00:00Z", event: { sourceKind: "appointment", startsAt: "2030-01-10T23:00:00+09:00" } };
  assert.deepEqual(planCareerProcessing(candidate([], [meeting]), night)?.sources, ["meeting"]);
  // A reservation they asked for still goes at its time and takes the day's news with it.
  const asked = defaultRun("2030-01-10T20:30:00+09:00", { schedule_key: null });
  assert.deepEqual(planCareerProcessing(candidate([asked], [source]), night)?.sources, ["source"]);
});
