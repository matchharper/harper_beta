import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  UPDATE_METRICS_EVENTS_SQL,
  UPDATE_METRICS_JOBS_SQL,
  UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL,
} from "./updateMetrics.sql";
import type { UpdateMetricsEventRow, UpdateMetricsJobRoleRow } from "./updateMetrics";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("linked jobs count actual recommendations and submitted requests for the entry Role within 3 days", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table talent_users(user_id uuid primary key, created_at timestamptz);
      create table company_roles(role_id uuid primary key, source_type text, information jsonb);
      create table official_jobs(slug text, role_id uuid);
      create table talent_opportunity_recommendation(talent_id uuid, role_id uuid,
        recommended_at timestamptz, feedback text, feedback_at timestamptz);
      create table talent_messages(user_id uuid, role text, message_type text, payload jsonb, created_at timestamptz);
      create table talent_progress(talent_id uuid, role_id uuid, kind text, metadata jsonb, created_at timestamptz);
      insert into company_roles values
        ('${id(101)}', 'internal', '{}'),
        ('${id(102)}', 'internal', '{}'),
        ('${id(103)}', 'internal', '{"testOnly":true}'),
        ('${id(104)}', 'external', '{}');
      insert into official_jobs values
        ('linked', '${id(101)}'), ('unlinked', null), ('test', '${id(103)}'), ('external', '${id(104)}');
      insert into talent_users
        select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
          '2026-11-20 00:00+09'::timestamptz
        from generate_series(1, 9) n;
      -- Duplicate recommendations still represent one recipient. A request can be waiting to be sent.
      insert into talent_opportunity_recommendation values
        ('${id(1)}', '${id(101)}', '2026-11-20 01:00+09', null, null),
        ('${id(1)}', '${id(101)}', '2026-11-21 01:00+09', null, null),
        -- Another Role must not convert the entry Role's funnel.
        ('${id(2)}', '${id(102)}', '2026-11-20 01:00+09', 'like', '2026-11-20 02:00+09'),
        -- Exactly 3 days, and before signup, are both outside the window.
        ('${id(3)}', '${id(101)}', '2026-11-23 00:00+09', 'positive', '2026-11-23 00:00+09'),
        ('${id(3)}', '${id(101)}', '2026-11-19 23:59+09', null, null),
        -- Legacy accepted recommendation.
        ('${id(4)}', '${id(101)}', '2026-11-20 01:00+09', 'positive', '2026-11-21 01:00+09'),
        -- A recommendation alone does not mean a request.
        ('${id(9)}', '${id(101)}', '2026-11-20 01:00+09', null, null);
      insert into talent_messages values
        ('${id(1)}', 'user', 'agent_introduction_action', '{"roleId":"${id(101)}"}', '2026-11-20 02:00+09'),
        ('${id(1)}', 'user', 'agent_introduction_action', '{"roleId":"${id(101)}"}', '2026-11-20 03:00+09'),
        ('${id(2)}', 'user', 'agent_introduction_action', '{"roleId":"${id(102)}"}', '2026-11-20 02:00+09'),
        ('${id(2)}', 'assistant', 'agent_introduction_action', '{"roleId":"${id(101)}"}', '2026-11-20 02:00+09'),
        ('${id(2)}', 'user', 'chat', '{"roleId":"${id(101)}"}', '2026-11-20 02:00+09'),
        ('${id(3)}', 'user', 'agent_introduction_action', '{"roleId":"${id(101)}"}', '2026-11-23 00:00+09'),
        ('${id(3)}', 'user', 'agent_introduction_action', '{"roleId":"${id(101)}"}', '2026-11-19 23:59+09');
      insert into talent_progress values
        ('${id(5)}', '${id(101)}', 'intro_to_company', '{"deliveryOwner":"agent_contact_v1"}', '2026-11-21 01:00+09'),
        ('${id(6)}', '${id(101)}', 'candidate_role_recommendation_accepted', '{}', '2026-11-21 01:00+09'),
        ('${id(2)}', '${id(102)}', 'candidate_role_recommendation_accepted', '{}', '2026-11-21 01:00+09'),
        ('${id(3)}', '${id(101)}', 'intro_to_company', '{"deliveryOwner":"agent_contact_v1"}', '2026-11-23 00:00+09');
    `);

    const jobs = await db.query<{ slug: string; roleId: string | null }>(UPDATE_METRICS_JOBS_SQL);
    assert.deepEqual(jobs.rows, [{ slug: "linked", roleId: id(101) }, { slug: "unlinked", roleId: null }]);
    const entries = Array.from({ length: 9 }, (_, i) => ({
      userId: id(i + 1),
      roleId: id(i === 6 ? 103 : i === 7 ? 104 : 101),
    }));
    const { rows } = await db.query<UpdateMetricsJobRoleRow>(UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL, [JSON.stringify(entries)]);
    const byUser = new Map(rows.map((row) => [row.userId, row]));
    for (const [user, recommended, requested] of [
      [1, true, true], [2, false, false], [3, false, false],
      [4, true, true], [5, false, true], [6, false, true], [9, true, false],
    ] as const) {
      assert.deepEqual(byUser.get(id(user)), {
        userId: id(user), recommended3d: recommended, connectionRequested3d: requested,
      });
    }
    assert.equal(byUser.has(id(7)), false, "test Role excluded");
    assert.equal(byUser.has(id(8)), false, "external Role excluded");
    assert.deepEqual((await db.query(UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL, ["[]"])).rows, []);
  } finally {
    await db.close();
  }
});

test("reply signups, introduction-waiting updates that reached the person, and profile views per KST day", async () => {
  const db = new PGlite();
  const run = (n: number) => `00000000-0000-4000-8000-0000000000a${n}`;
  const conversation = (n: number) => `00000000-0000-4000-8000-0000000000c${n}`;
  try {
    await db.exec(`
      create table talent_users(user_id uuid primary key, email text, deleted_at timestamptz, created_at timestamptz,
        resume_storage_path text, resume_file_name text, resume_links text[]);
      create table company_roles(role_id uuid primary key, information jsonb);
      create table logs(user_id uuid, type text, meta_data jsonb, created_at timestamptz);
      create table opportunity_discovery_run(id uuid primary key, talent_id uuid, conversation_id uuid,
        created_at timestamptz, trigger_payload jsonb);
      create table career_daily_sources(talent_id uuid, source_kind text, run_id uuid, available_at timestamptz);
      create table talent_messages(user_id uuid, conversation_id uuid, role text, message_type text, payload jsonb,
        created_at timestamptz);
      create table talent_progress(talent_id uuid, kind text, created_at timestamptz);
      create table career_email_messages(talent_id uuid, direction text, occurred_at timestamptz);
      create table talent_opportunity_recommendation(talent_id uuid, feedback_at timestamptz);
      insert into talent_users(user_id, email, created_at) values
        ('${id(1)}', 'a@example.com', '2026-11-01'), ('${id(2)}', 'b@example.com', '2026-11-01'),
        ('${id(3)}', 'staff@matchharper.com', '2026-11-01'), ('${id(4)}', 'd@example.com', '2026-11-01');
      -- Only a reply that finished the signup carries completedBy; staff and days outside the window do not count.
      insert into logs values
        ('${id(1)}', 'career_onboarding_submitted', '{"completedBy":"email"}', '2026-12-02 10:00+09'),
        ('${id(2)}', 'career_onboarding_submitted', '{"profileVisibility":"open_to_matches"}', '2026-12-02 11:00+09'),
        ('${id(3)}', 'career_onboarding_submitted', '{"completedBy":"chat"}', '2026-12-02 12:00+09'),
        ('${id(4)}', 'career_onboarding_submitted', '{"completedBy":"chat"}', '2026-11-20 12:00+09');
      insert into opportunity_discovery_run values
        ('${run(1)}', '${id(1)}', '${conversation(1)}', '2026-12-03 09:00+09', '{}'),
        ('${run(2)}', '${id(2)}', '${conversation(2)}', '2026-12-03 09:00+09', '{}'),
        ('${run(3)}', '${id(4)}', '${conversation(4)}', '2026-12-03 09:00+09',
          '{"agentInvocation":{"executionEnvironment":"development:local"}}'),
        ('${run(4)}', '${id(4)}', '${conversation(4)}', '2026-12-04 09:00+09',
          '{"agentInvocation":{"executionEnvironment":"production"}}'),
        ('${run(5)}', '${id(2)}', '${conversation(2)}', '2026-12-04 09:00+09', '{}'),
        ('${run(6)}', '${id(1)}', '${conversation(1)}', '2026-12-09 09:00+09', '{}');
      insert into career_daily_sources values
        ('${id(1)}', 'introduction_waiting', '${run(1)}', '2026-12-03 00:00+09'),
        ('${id(2)}', 'introduction_waiting', '${run(2)}', '2026-12-03 00:00+09'),
        ('${id(4)}', 'introduction_waiting', '${run(3)}', '2026-12-03 00:00+09'),
        ('${id(4)}', 'introduction_waiting', '${run(4)}', '2026-12-04 00:00+09'),
        -- Two waiting introductions and a closure in one run: one update.
        ('${id(2)}', 'introduction_waiting', '${run(5)}', '2026-12-04 00:00+09'),
        ('${id(2)}', 'introduction_waiting', '${run(5)}', '2026-12-04 00:00+09'),
        ('${id(2)}', 'process_closure', '${run(5)}', '2026-12-04 00:00+09'),
        ('${id(1)}', 'introduction_waiting', '${run(6)}', '2026-12-09 00:00+09');
      insert into talent_messages values
        -- A chat update the person answered 10 hours later.
        ('${id(1)}', '${conversation(1)}', 'assistant', null, '{"backgroundRunId":"${run(1)}"}', '2026-12-03 09:05+09'),
        ('${id(1)}', '${conversation(1)}', 'user', 'chat', '{}', '2026-12-03 19:00+09'),
        -- A mail not sent yet, a development run, a hidden message: none reached the person.
        ('${id(2)}', '${conversation(2)}', 'assistant', 'mail', '{"discoveryRunId":"${run(2)}"}', '2026-12-03 09:05+09'),
        ('${id(4)}', '${conversation(4)}', 'assistant', null, '{"backgroundRunId":"${run(3)}"}', '2026-12-03 09:05+09'),
        ('${id(4)}', '${conversation(4)}', 'assistant', null, '{"backgroundRunId":"${run(4)}","hidden":true}', '2026-12-04 09:05+09'),
        ('${id(2)}', '${conversation(2)}', 'assistant', 'mail',
          '{"discoveryRunId":"${run(5)}","sentAt":"2026-12-04T00:06:00Z"}', '2026-12-04 09:06+09'),
        -- After the window.
        ('${id(1)}', '${conversation(1)}', 'assistant', null, '{"backgroundRunId":"${run(6)}"}', '2026-12-09 09:05+09');
      insert into talent_progress values
        ('${id(2)}', 'company_profile_viewed', '2026-12-03 14:00+09'),
        ('${id(3)}', 'company_profile_viewed', '2026-12-03 14:00+09'),
        -- Acting after 72 hours does not count.
        ('${id(2)}', 'saved_stage_changed', '2026-12-10 14:00+09');
    `);
    const { rows } = await db.query<UpdateMetricsEventRow>(UPDATE_METRICS_EVENTS_SQL, [
      "2026-12-02 00:00+09",
      "2026-12-08 00:00+09",
      "{}",
    ]);
    assert.deepEqual(rows, [
      { day: "2026-12-02", replySignups: 1, waitingUpdates: 0, waitingActed: 0, profileViews: 0 },
      { day: "2026-12-03", replySignups: 0, waitingUpdates: 1, waitingActed: 1, profileViews: 1 },
      { day: "2026-12-04", replySignups: 0, waitingUpdates: 1, waitingActed: 0, profileViews: 0 },
    ]);
  } finally {
    await db.close();
  }
});
