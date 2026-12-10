import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  UPDATE_METRICS_APPLY_REQUESTS_SQL,
  UPDATE_METRICS_EVENTS_SQL,
  UPDATE_METRICS_GOOGLE_JOBS_SQL,
  UPDATE_METRICS_JOBS_IN_APP_SQL,
  UPDATE_METRICS_JOBS_PATH_SQL,
  UPDATE_METRICS_JOBS_SQL,
  UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL,
  UPDATE_METRICS_RECOMMENDATION_TURNS_SQL,
} from "./updateMetrics.sql";
import type { UpdateMetricsEventRow, UpdateMetricsJobRoleRow } from "./updateMetrics";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** 2026-11-20 at HH:MM:SS KST. */
const kst = (time: string) => `'2026-11-20 ${time}+09'`;
const window = ["2026-11-20 00:00+09", "2026-11-21 00:00+09", "{}"];

const PEOPLE_TABLES = `
  create table talent_users(user_id uuid primary key, created_at timestamptz, email text, deleted_at timestamptz,
    resume_storage_path text, resume_file_name text, resume_links text[]);
  create table company_roles(role_id uuid primary key, source_type text, information jsonb);
  create table talent_messages(id serial primary key, user_id uuid, conversation_id uuid, role text,
    message_type text, content text, payload jsonb, created_at timestamptz);
  insert into talent_users(user_id, created_at, email)
    select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '2026-11-01 00:00+09', 'p' || n || '@example.com'
    from generate_series(1, 9) n;
  insert into company_roles values
    ('${id(101)}', 'external', '{}'), ('${id(102)}', 'external', '{}'), ('${id(103)}', 'external', '{"testOnly":true}');
`;

test("recommendation replies run from the person's message to the reply that ended after their recommendations", async () => {
  const db = new PGlite();
  try {
    const say = (user: number, role: string, type: string, time: string, payload = "{}") =>
      `('${id(user)}', '${id(900 + user)}', '${role}', '${type}', '${payload}', ${kst(time)})`;
    await db.exec(`
      ${PEOPLE_TABLES}
      create table talent_opportunity_recommendation(talent_id uuid, role_id uuid, kind text,
        recommended_at timestamptz, feedback text, feedback_reason text);
      create table opportunity_discovery_run(talent_id uuid, created_at timestamptz, started_at timestamptz,
        completed_at timestamptz, updated_at timestamptz);
      insert into talent_messages(user_id, conversation_id, role, message_type, payload, created_at) values
        -- 1: asks, a preface before the tools, the reply after its recommendations.
        ${say(1, "user", "chat", "10:00:00")},
        ${say(1, "assistant", "chat", "10:00:20", '{"careerPrefaceReplyId":"r1"}')},
        ${say(1, "assistant", "chat", "10:02:30", '{"workCompletedAt":"x"}')},
        -- 1: the button, then a message sent while the reply was running; both parts end at one reply.
        ${say(1, "user", "open_position_recommendation_request", "11:00:00")},
        ${say(1, "user", "chat", "11:01:30")},
        ${say(1, "assistant", "chat", "11:03:00")},
        -- 2: a 3-day run recommended after the person's message; not a chat reply.
        ${say(2, "user", "chat", "11:50:00")},
        ${say(2, "assistant", "chat", "12:06:00")},
        -- 2: stopped, then asked again; the next reply is not the stopped one's.
        ${say(2, "user", "chat", "13:00:00")},
        ${say(2, "user", "career_turn_stop", "13:01:30")},
        ${say(2, "user", "chat", "13:02:00")},
        ${say(2, "assistant", "chat", "13:03:00")},
        -- 3: signing up is not asking in chat.
        ${say(3, "user", "profile_submit", "14:00:00")},
        ${say(3, "assistant", "chat", "14:02:00")},
        -- 3: no reply within 10 minutes of the recommendation.
        ${say(3, "user", "chat", "15:00:00")},
        ${say(3, "assistant", "chat", "15:20:00")};
      insert into opportunity_discovery_run values
        ('${id(2)}', ${kst("12:00:00")}, ${kst("12:00:00")}, ${kst("12:10:00")}, ${kst("12:10:00")});
      insert into talent_opportunity_recommendation values
        ('${id(1)}', '${id(101)}', 'career_agent', ${kst("10:02:00")}, 'like', null),
        ('${id(1)}', null, 'career_agent', ${kst("10:02:00")}, 'dislike', '이미 지원했던 회사/역할입니다.'),
        ('${id(1)}', '${id(102)}', 'worker', ${kst("10:01:00")}, 'like', null),
        ('${id(1)}', '${id(103)}', 'career_agent', ${kst("10:01:00")}, 'like', null),
        ('${id(1)}', '${id(101)}', 'career_agent', ${kst("11:01:00")}, null, null),
        ('${id(1)}', '${id(102)}', 'career_agent', ${kst("11:02:00")}, 'dislike', 'not now'),
        ('${id(2)}', '${id(101)}', 'career_agent', ${kst("12:05:00")}, 'like', null),
        ('${id(2)}', '${id(101)}', 'career_agent', ${kst("13:01:00")}, 'like', null),
        ('${id(3)}', '${id(101)}', 'career_agent', ${kst("14:01:00")}, 'like', null),
        ('${id(3)}', '${id(102)}', 'career_agent', ${kst("15:01:00")}, 'like', null);
    `);
    const { rows } = await db.query(UPDATE_METRICS_RECOMMENDATION_TURNS_SQL, window);
    assert.deepEqual(rows, [
      // The already-applied exclusion counts as a like; the worker and test-only Role recommendations do not count.
      { day: "2026-11-20", userId: id(1), minutes: 2.5, recommendations: 2, liked: 2 },
      { day: "2026-11-20", userId: id(1), minutes: 3, recommendations: 2, liked: 0 },
    ]);
  } finally {
    await db.close();
  }
});

test("apply requests: first click per posting, its form within 60 minutes, and whether it was submitted", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      ${PEOPLE_TABLES}
      create table logs(type text, user_id uuid, created_at timestamptz, meta_data jsonb);
      create table talent_external_operations(id uuid default gen_random_uuid(), user_id uuid, kind text, parent_id uuid,
        request jsonb, result jsonb, status text, created_at timestamptz, updated_at timestamptz);
      create table talent_share_links(talent_id uuid, token text);
      insert into logs values
        ('career_click_apply_with_harper', '${id(1)}', ${kst("10:00:00")}, '{"roleId":"${id(101)}"}'),
        ('career_click_apply_with_harper', '${id(1)}', ${kst("10:05:00")}, '{"roleId":"${id(101)}"}'),
        ('career_click_apply_with_harper', '${id(1)}', ${kst("10:10:00")}, '{"roleId":"${id(102)}"}'),
        ('career_click_apply_with_harper', '${id(2)}', ${kst("12:00:00")}, '{"roleId":"${id(101)}"}'),
        -- A company card (no Role) and a test-only Role are not posting requests.
        ('career_click_apply_with_harper', '${id(2)}', ${kst("12:00:00")}, '{"roleId":"${id(555)}"}'),
        ('career_click_apply_with_harper', '${id(3)}', ${kst("12:00:00")}, '{"roleId":"${id(103)}"}');
      insert into talent_messages(user_id, conversation_id, role, message_type, payload, created_at) values
        ('${id(1)}', '${id(901)}', 'assistant', 'career_form',
          '{"relatedRefs":[{"type":"role","id":"${id(101)}"}],"presentationDeferred":true}', ${kst("10:04:00")}),
        ('${id(1)}', '${id(901)}', 'assistant', 'chat', '{"workCompletedAt":"x"}', ${kst("10:05:00")}),
        -- 1: R2's form came after 60 minutes.
        ('${id(1)}', '${id(901)}', 'assistant', 'career_form',
          '{"relatedRefs":[{"type":"role","id":"${id(102)}"}]}', ${kst("11:30:00")}),
        ('${id(1)}', '${id(901)}', 'assistant', 'chat', '{"workCompletedAt":"x"}', ${kst("11:31:00")}),
        -- 2: a form for another posting, then a preface (not a final reply) and the reply.
        ('${id(2)}', '${id(902)}', 'assistant', 'career_form',
          '{"relatedRefs":[{"type":"role","id":"${id(102)}"}]}', ${kst("12:03:00")}),
        ('${id(2)}', '${id(902)}', 'assistant', 'chat', '{"workCompletedAt":"x"}', ${kst("12:04:00")});
      insert into talent_external_operations(user_id, kind, request, result, status, created_at, updated_at) values
        ('${id(1)}', 'browser_run', '{"mode":"execute","role_refs":["${id(101)}"]}', '{"submitted":"yes"}', 'completed',
          ${kst("10:20:00")}, ${kst("10:25:00")}),
        -- Preparing is not applying.
        ('${id(2)}', 'browser_run', '{"mode":"prepare","role_refs":["${id(101)}"]}', '{"submitted":"yes"}', 'completed',
          ${kst("12:01:00")}, ${kst("12:02:00")});
    `);
    // The runs here carry result.submitted, so the report sentences (server-only regexes) are not read.
    const { rows } = await db.query(UPDATE_METRICS_APPLY_REQUESTS_SQL, [...window, "submitted", "not submitted"]);
    assert.deepEqual(rows, [
      { day: "2026-11-20", userId: id(1), formMinutes: 5, submitted: true },
      { day: "2026-11-20", userId: id(1), formMinutes: null, submitted: false },
      { day: "2026-11-20", userId: id(2), formMinutes: null, submitted: false },
    ]);
  } finally {
    await db.close();
  }
});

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

test("Google job search visits: first visit per browser with the Google tag, and that browser's later signup", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table official_job_events(anonymous_id text, path text, created_at timestamptz);
      create table logs(user_id uuid, type text, meta_data jsonb, created_at timestamptz);
      insert into official_job_events values
        -- Browser a came twice from Google; its first visit counts.
        ('a', '/jobs/fde?utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic', ${kst("09:00:00")}),
        ('a', '/jobs/fde?utm_source=google_jobs_apply', ${kst("10:00:00")}),
        ('b', '/jobs/sre?utm_source=google_jobs_apply', ${kst("11:00:00")}),
        -- Other sources, a look-alike source, a missing browser and a visit outside the window do not count.
        ('c', '/jobs/fde?utm_source=linkedin', ${kst("09:00:00")}),
        ('d', '/jobs/fde?utm_source=google_jobs_apply_test', ${kst("09:00:00")}),
        (null, '/jobs/fde?utm_source=google_jobs_apply', ${kst("09:00:00")}),
        ('e', '/jobs/fde?utm_source=google_jobs_apply', '2026-11-21 09:00+09');
      insert into logs values
        ('${id(1)}', 'career_signup_completed', '{"landingLocalId":"a"}', ${kst("09:30:00")}),
        -- Signed up before the Google visit: not from it.
        ('${id(2)}', 'career_signup_completed', '{"landingLocalId":"b"}', ${kst("08:00:00")}),
        ('${id(3)}', 'career_onboarding_submitted', '{"landingLocalId":"b"}', ${kst("12:00:00")});
    `);
    const rows = (await db.query<{ at: Date; signedUpAt: Date | null }>(UPDATE_METRICS_GOOGLE_JOBS_SQL, window.slice(0, 2)))
      .rows;
    assert.deepEqual(
      rows.map((row) => [new Date(row.at).toISOString(), row.signedUpAt ? new Date(row.signedUpAt).toISOString() : null]),
      [
        ["2026-11-20T00:00:00.000Z", "2026-11-20T00:30:00.000Z"],
        ["2026-11-20T02:00:00.000Z", null],
      ]
    );
  } finally {
    await db.close();
  }
});

/**
 * /jobs browsers on 11/20: the posting card's way (an email code, a Safari hop out of LinkedIn, a Google sign-in), the
 * /jobs login page's way before it, and the ones the /jobs rows leave out.
 */
const JOBS_PATH_TABLES = `
  ${PEOPLE_TABLES}
  create table official_job_events(anonymous_id text, event_type text, created_at timestamptz, user_id text,
    user_agent text, metadata jsonb);
  create table landing_logs(local_id text, type text, created_at timestamptz);
  create table logs(user_id uuid, type text, meta_data jsonb, created_at timestamptz);
  insert into talent_users(user_id, created_at, email) values
    ('${id(11)}', ${kst("09:06:00")}, 'card@example.com'),
    ('${id(12)}', ${kst("10:05:00")}, 'hop@example.com'),
    ('${id(13)}', ${kst("11:02:00")}, 'login@example.com'),
    ('${id(14)}', ${kst("13:05:00")}, 'staff@matchharper.com'),
    ('${id(15)}', ${kst("16:05:00")}, 'left@example.com'),
    ('${id(16)}', ${kst("20:03:00")}, 'unlogged@example.com');
  insert into official_job_events values
    -- a: the card's email way: the box opened, a name and a résumé first, then the code on 가입하기; the account
    -- made at the code, the sign-up finished a minute later.
    ('a', 'job_detail_view', ${kst("09:00:00")}, null, 'Mozilla/5.0', '{}'),
    ('a', 'job_onescreen_step', ${kst("09:01:00")}, null, 'Mozilla/5.0', '{"step":"join_open"}'),
    ('a', 'job_onescreen_step', ${kst("09:02:00")}, null, 'Mozilla/5.0', '{"step":"name_done","source":"typed"}'),
    ('a', 'job_onescreen_step', ${kst("09:03:00")}, null, 'Mozilla/5.0', '{"step":"material_done","material":"resume"}'),
    ('a', 'job_onescreen_step', ${kst("09:04:00")}, null, 'Mozilla/5.0', '{"step":"email_code_sent"}'),
    ('a', 'job_onescreen_step', ${kst("09:06:00")}, '${id(11)}', 'Mozilla/5.0', '{"step":"email_verified"}'),
    -- b: LinkedIn's in-app browser; the card opened Safari (b2, fromVisitor b), which signed up with Google.
    ('b', 'job_detail_view', ${kst("10:00:00")}, null, 'LinkedInApp', '{}'),
    ('b', 'job_onescreen_step', ${kst("10:01:00")}, null, 'LinkedInApp', '{"step":"open","inApp":true}'),
    ('b', 'job_onescreen_step', ${kst("10:01:30")}, null, 'LinkedInApp', '{"step":"safari_click","inApp":true}'),
    ('b2', 'job_detail_view', ${kst("10:02:00")}, null, 'Safari', '{}'),
    ('b2', 'job_onescreen_step', ${kst("10:02:00")}, null, 'Safari', '{"step":"open","inApp":false,"fromVisitor":"b"}'),
    ('b2', 'job_onescreen_step', ${kst("10:03:00")}, null, 'Safari', '{"step":"google_click","fromVisitor":"b"}'),
    ('b2', 'job_onescreen_step', ${kst("10:04:00")}, null, 'Safari', '{"step":"name_done","source":"google","fromVisitor":"b"}'),
    ('b2', 'job_onescreen_step', ${kst("10:06:00")}, null, 'Safari', '{"step":"material_done","material":"linkedin","fromVisitor":"b"}'),
    -- c: the /jobs login page before the card, under a UTM landing id; it signed in there with a new address.
    ('c', 'job_detail_view', ${kst("11:00:00")}, null, 'Mozilla/5.0', '{}'),
    ('c', 'jobs_login_step', ${kst("11:01:00")}, null, 'Mozilla/5.0', '{"step":"view","lid":"L1"}'),
    -- d: a member, who signs in with the account made on 11/1.
    ('d', 'job_detail_view', ${kst("12:00:00")}, null, 'Mozilla/5.0', '{}'),
    -- e: signed in before its first view.
    ('e', 'job_detail_view', ${kst("12:30:00")}, null, 'Mozilla/5.0', '{}'),
    -- f: a staff account.
    ('f', 'job_detail_view', ${kst("13:00:00")}, null, 'Mozilla/5.0', '{}'),
    -- g: a crawler.
    ('g', 'job_detail_view', ${kst("14:00:00")}, null, 'Mozilla/5.0 (compatible; Googlebot/2.1)', '{}'),
    -- h: first came the day before.
    ('h', 'job_detail_view', '2026-11-19 20:00+09', null, 'Mozilla/5.0', '{}'),
    ('h', 'job_detail_view', ${kst("14:30:00")}, null, 'Mozilla/5.0', '{}'),
    -- i: only looked (its card page opened before the posting does not count). j: signed in with Google on the card
    -- and left before its sign-up.
    ('i', 'job_onescreen_step', ${kst("14:59:00")}, null, 'Mozilla/5.0', '{"step":"open"}'),
    ('i', 'job_detail_view', ${kst("15:00:00")}, null, 'Mozilla/5.0', '{}'),
    ('j', 'job_detail_view', ${kst("16:00:00")}, null, 'Mozilla/5.0', '{}'),
    ('j', 'job_onescreen_step', ${kst("16:02:00")}, null, 'Mozilla/5.0', '{"step":"google_click"}'),
    ('j', 'job_onescreen_step', ${kst("16:04:00")}, null, 'Mozilla/5.0', '{"step":"name_done","source":"google"}'),
    -- k: the login page's in-app notice, then the same login (lid L2) in Safari·Chrome (k2).
    ('k', 'jobs_login_step', ${kst("17:00:00")}, null, 'Instagram', '{"step":"view","inApp":true,"lid":"L2"}'),
    ('k2', 'jobs_login_step', ${kst("17:03:00")}, null, 'Safari', '{"step":"view","inApp":false,"lid":"L2"}'),
    -- m: the card in an in-app browser, never outside. n: first on a desktop card, in an app only later.
    ('m', 'job_onescreen_step', ${kst("18:00:00")}, null, 'LinkedInApp', '{"step":"open","inApp":true}'),
    ('n', 'job_onescreen_step', ${kst("18:30:00")}, null, 'Mozilla/5.0', '{"step":"view","inApp":false}'),
    ('n', 'job_onescreen_step', ${kst("18:40:00")}, null, 'LinkedInApp', '{"step":"open","inApp":true}'),
    -- p: a member's in-app card.
    ('p', 'job_onescreen_step', ${kst("19:00:00")}, null, 'LinkedInApp', '{"step":"open","inApp":true}'),
    -- q: started on the card with the email code; the card's email_verified went unlogged.
    ('q', 'job_detail_view', ${kst("20:00:00")}, null, 'Mozilla/5.0', '{}'),
    ('q', 'job_onescreen_step', ${kst("20:01:00")}, null, 'Mozilla/5.0', '{"step":"email_code_sent"}');
  insert into landing_logs values
    ('L1', 'login_email:login@example.com:google', ${kst("11:02:00")}),
    ('d', 'login_email:p1@example.com:google', ${kst("12:05:00")}),
    ('e', 'login_email:ghost@example.com:email', ${kst("08:00:00")}),
    ('p', 'login_email:p3@example.com:google', ${kst("19:01:00")});
  insert into logs values
    ('${id(11)}', 'career_signup_completed', '{"landingLocalId":"a"}', ${kst("09:06:00")}),
    ('${id(11)}', 'career_onboarding_submitted', '{}', ${kst("09:07:00")}),
    ('${id(12)}', 'career_signup_completed', '{"landingLocalId":"b2"}', ${kst("10:05:00")}),
    ('${id(12)}', 'career_onboarding_submitted', '{}', ${kst("10:11:00")}),
    ('${id(13)}', 'career_onboarding_submitted', '{}', ${kst("11:20:00")}),
    ('${id(14)}', 'career_signup_completed', '{"landingLocalId":"f"}', ${kst("13:05:00")}),
    ('${id(14)}', 'career_onboarding_submitted', '{}', ${kst("13:06:00")}),
    ('${id(15)}', 'career_signup_completed', '{"landingLocalId":"j"}', ${kst("16:05:00")}),
    ('${id(16)}', 'career_signup_completed', '{"landingLocalId":"q"}', ${kst("20:03:00")}),
    ('${id(16)}', 'career_onboarding_submitted', '{}', ${kst("20:04:00")});
  insert into talent_messages(user_id, role, message_type, created_at) values
    ('${id(12)}', 'user', 'profile_submit', ${kst("10:10:00")});
`;

const isoOrNull = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

test("/jobs path: new browsers' first posting view and when an account made from it finished signing up", async () => {
  const db = new PGlite();
  try {
    await db.exec(JOBS_PATH_TABLES);
    type Row = { at: Date; cardStartedAt: Date | null; finishedAt: Date | null; materialAt: Date | null; namedAt: Date | null; verifiedAt: Date | null };
    const rows = (await db.query<Row>(UPDATE_METRICS_JOBS_PATH_SQL, window)).rows;
    const time = (value: Date | null) => isoOrNull(value)?.slice(11, 16) ?? null;
    assert.deepEqual(
      rows.map((row) => [
        time(row.at),
        time(row.finishedAt),
        time(row.cardStartedAt),
        time(row.verifiedAt),
        time(row.namedAt),
        time(row.materialAt),
      ]),
      [
        // The card's email way: started at the box, verified by the code after the name and résumé, finished at its
        // sign-up (the submission log).
        ["00:00", "00:07", "00:01", "00:06", "00:02", "00:03"],
        // The Safari hop is the in-app browser's person, not a visitor of its own: its Google sign-in (the name taken
        // from Google, which the card did not ask) and LinkedIn count for the person; the earlier profile_submit counts.
        ["01:00", "01:10", "01:01", "01:04", null, "01:06"],
        // The login page's way, tied through the landing id it signed in under: no card step, and its account is none.
        ["02:00", "02:20", null, null, null, null],
        ["06:00", null, null, null, null, null],
        // Signed in with Google on the card and left.
        ["07:00", null, "07:02", "07:04", null, null],
        // Started on the card; its code step went unlogged, so the account made from the visit stands in.
        ["11:00", "11:04", "11:01", "11:03", null, null],
      ]
    );
  } finally {
    await db.close();
  }
});

test("/jobs in-app sign-up screens: the login page's notice or the card in an app, and the same person outside it", async () => {
  const db = new PGlite();
  try {
    await db.exec(JOBS_PATH_TABLES);
    const rows = (await db.query<{ at: Date; outsideAt: Date | null }>(UPDATE_METRICS_JOBS_IN_APP_SQL, window)).rows;
    assert.deepEqual(
      rows.map((row) => [isoOrNull(row.at), isoOrNull(row.outsideAt)]),
      [
        // The card's Safari button: the card opened from it (fromVisitor).
        ["2026-11-20T01:01:00.000Z", "2026-11-20T01:02:00.000Z"],
        // The login page's notice: the same login id in another browser.
        ["2026-11-20T08:00:00.000Z", "2026-11-20T08:03:00.000Z"],
        ["2026-11-20T09:00:00.000Z", null],
      ]
    );
  } finally {
    await db.close();
  }
});
