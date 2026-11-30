import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  UPDATE_METRICS_JOBS_SQL,
  UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL,
} from "./updateMetrics.sql";
import type { UpdateMetricsJobRoleRow } from "./updateMetrics";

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
