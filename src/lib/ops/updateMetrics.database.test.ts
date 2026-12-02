import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  UPDATE_METRICS_APPLY_REQUESTS_SQL,
  UPDATE_METRICS_JOBS_SQL,
  UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL,
  UPDATE_METRICS_RECOMMENDATION_TURNS_SQL,
} from "./updateMetrics.sql";
import type { UpdateMetricsJobRoleRow } from "./updateMetrics";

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
      create table talent_external_operations(id uuid default gen_random_uuid(), user_id uuid, kind text,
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
