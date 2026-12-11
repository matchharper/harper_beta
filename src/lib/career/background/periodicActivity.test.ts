import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

process.env.OPENAI_API_KEY ??= "synthetic-no-network";

const owner = "11111111-1111-4111-8111-111111111111";
const run = "33333333-3333-4333-8333-333333333333";
const earlier = "44444444-4444-4444-8444-444444444444";
const profile = "55555555-5555-4555-8555-555555555555";
const now = new Date("2026-12-10T03:00:00.000Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create table talent_users(user_id uuid primary key,created_at timestamptz,resume_links text[]);
    create table logs(id bigserial primary key,user_id uuid,type text,created_at timestamptz);
    create table talent_messages(id bigserial primary key,user_id uuid,role text,message_type text,created_at timestamptz);
    create table career_email_messages(id bigserial primary key,talent_id uuid,direction text,status text,mail_type text,occurred_at timestamptz);
    create table talent_opportunity_recommendation(id bigserial primary key,talent_id uuid,feedback_at timestamptz);
    create table talent_profiles(id uuid primary key,talent_id uuid);
    create table talent_profile_revisions(profile_id uuid,revision bigint,created_at timestamptz);
    create table opportunity_discovery_run(id uuid primary key,talent_id uuid,coverage jsonb,created_at timestamptz);`);
  await db.query("insert into talent_users values($1,$2,$3)", [owner, ago(60), ["https://github.com/someone", "https://www.linkedin.com/in/someone"]]);
  await db.query("insert into talent_profiles values($1,$2)", [profile, owner]);
  await db.query("insert into talent_profile_revisions values($1,1,$2)", [profile, ago(59)]);
  await db.query("insert into opportunity_discovery_run values($1,$2,'{}',$3)", [run, owner, now.toISOString()]);
  return db;
}

function admin(db: PGlite): any {
  return {
    async rpc(_name: string, args: Record<string, any>) {
      try {
        return { data: (await db.query(String(args.sql_query))).rows, error: null };
      } catch (error: any) {
        return { data: null, error: { message: error.message } };
      }
    },
  };
}

test("the activity facts give the signup day, each last action and Harper's emails since the latest one", async () => {
  const db = await fixture();
  try {
    const { readActivity } = await import("./periodicInput");
    await db.exec(`
      insert into logs(user_id,type,created_at) values
        ('${owner}','career_chat_opened','${ago(40)}'),('${owner}','career_tool_call:search','${ago(1)}'),('${owner}','career_provider_usage','${ago(1)}');
      insert into talent_messages(user_id,role,message_type,created_at) values
        ('${owner}','user','chat','${ago(45)}'),('${owner}','assistant','chat','${ago(2)}'),('${owner}','user','profile_submit','${ago(3)}');
      insert into career_email_messages(talent_id,direction,status,mail_type,occurred_at) values
        ('${owner}','outbound','sent','career_agent','${ago(50)}'),('${owner}','outbound','sent','career_agent','${ago(30)}'),
        ('${owner}','outbound','sent','career_agent','${ago(10)}'),('${owner}','outbound','failed','career_agent','${ago(5)}'),
        ('${owner}','outbound','sent','crm_broadcast','${ago(4)}');`);
    const lines = await readActivity(admin(db), owner, now);
    assert.match(lines[0], /^Signed up 2026-10-11 \(/);
    // Harper's own logs are not a visit, and a profile save is not a chat message.
    assert.match(lines[1], /^Last visit to Harper 2026-10-31 \(.*\); last chat message 2026-10-26 \(.*\); no reply to an email yet; no reaction to a recommendation yet\.$/);
    assert.equal(lines[2], "Emails Harper has sent them since the latest of these: 2.");

    // Read as of an earlier moment, later rows are not there yet.
    const before = await readActivity(admin(db), owner, new Date(ago(42)));
    assert.match(before[1], /^No visit to Harper in the last 90 days; last chat message/);
    assert.equal(before[2], "Emails Harper has sent them since the latest of these: 0.");
  } finally { await db.close(); }
});

test("a table that cannot be read is reported, not shown as silence", async () => {
  const db = await fixture();
  try {
    const { readActivity } = await import("./periodicInput");
    await db.exec("drop table logs");
    assert.deepEqual(await readActivity(admin(db), owner, now), ["When they signed up and when they last acted could not be read."]);
  } finally { await db.close(); }
});

test("LinkedIn is read about once a month, only when the saved profile has not changed", async () => {
  const db = await fixture();
  try {
    const { readLinkedinRecheck } = await import("./linkedinRecheck");
    const { recordPeriodicCoverage } = await import("./periodicInput");
    const reads: string[] = [];
    const deps = { read: async (url: string) => { reads.push(url); return "Someone\nHead of Product at NewCo\nStarted November 2026"; } };
    const args = { admin: admin(db), userId: owner, runId: run, now };

    const found = await readLinkedinRecheck(args, deps);
    assert.equal(found?.url, "https://www.linkedin.com/in/someone");
    assert.match(found!.section, /^## Their LinkedIn profile as it reads today \(https:\/\/www\.linkedin\.com\/in\/someone\)/);
    assert.match(found!.section, /saved profile for them last changed 2026-10-12 \(/);
    assert.match(found!.section, /Head of Product at NewCo/);

    // Kept on the run: the same run still carries it after it updated the profile, and later runs wait a month.
    const coverageDb = {
      from: () => ({
        select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: (await db.query<any>("select coverage from opportunity_discovery_run where id=$1", [id])).rows[0] ?? null, error: null }) }) }),
        update: (values: any) => ({ eq: (_: string, id: string) => {
          const done = { select: async () => ({ data: (await db.query<any>("update opportunity_discovery_run set coverage=$2 where id=$1 returning id", [id, JSON.stringify(values.coverage)])).rows, error: null }) };
          const chain: any = { is: () => done, contains: () => chain, containedBy: () => done };
          return chain;
        } }),
      }),
    } as any;
    await recordPeriodicCoverage(coverageDb, run, [], null, found!.readAt);
    await db.query("insert into talent_profile_revisions values($1,2,$2)", [profile, now.toISOString()]);
    assert.ok(await readLinkedinRecheck(args, deps));
    const nextRun = "66666666-6666-4666-8666-666666666666";
    const week = new Date(now.getTime() + 7 * 86_400_000);
    await db.query("insert into opportunity_discovery_run values($1,$2,'{}',$3)", [nextRun, owner, week.toISOString()]);
    assert.equal(await readLinkedinRecheck({ ...args, runId: nextRun, now: week }, deps), null);
    assert.equal(reads.length, 2);
  } finally { await db.close(); }
});

test("no LinkedIn read for a profile that changed this month, a recent read, or no LinkedIn URL", async () => {
  const db = await fixture();
  try {
    const { readLinkedinRecheck } = await import("./linkedinRecheck");
    const deps = { read: async () => { throw new Error("must not read"); } };
    const args = { admin: admin(db), userId: owner, runId: run, now };

    await db.query("insert into talent_profile_revisions values($1,2,$2)", [profile, ago(5)]);
    assert.equal(await readLinkedinRecheck(args, deps), null);

    await db.query("delete from talent_profile_revisions where revision=2");
    await db.query("insert into opportunity_discovery_run values($1,$2,$3,$4)", [earlier, owner, JSON.stringify({ periodic: { linkedinReadAt: ago(12) } }), ago(12)]);
    assert.equal(await readLinkedinRecheck(args, deps), null);

    await db.query("delete from opportunity_discovery_run where id=$1", [earlier]);
    await db.query("update talent_users set resume_links=$2 where user_id=$1", [owner, ["https://github.com/someone"]]);
    assert.equal(await readLinkedinRecheck(args, deps), null);
  } finally { await db.close(); }
});

test("a LinkedIn read that returns nothing brings no section", async () => {
  const db = await fixture();
  try {
    const { readLinkedinRecheck } = await import("./linkedinRecheck");
    assert.equal(await readLinkedinRecheck({ admin: admin(db), userId: owner, runId: run, now }, { read: async () => null }), null);
  } finally { await db.close(); }
});
