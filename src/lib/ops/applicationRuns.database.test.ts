import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { TALENT_HEALTH_APPLICATIONS_SQL } from "./talentHealth.sql";
import { OVERVIEW_APPLICATIONS_SQL } from "./talentMetricsOverview.sql";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const TABLES = `
  create table talent_users(user_id uuid primary key, created_at timestamptz, email text, deleted_at timestamptz);
  create table company_roles(role_id uuid primary key, information jsonb, external_jd_url text);
  create table talent_external_operations(id uuid primary key, user_id uuid, kind text, parent_id uuid,
    request jsonb, result jsonb, status text, created_at timestamptz, updated_at timestamptz);
  create table talent_share_links(talent_id uuid, token text);
  create table agent_contact_messages(id uuid, talent_id uuid, role_id uuid, direction text, root_id uuid, source jsonb,
    created_at timestamptz);
  create table logs(type text, user_id uuid, created_at timestamptz);
  insert into talent_users
    select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '2026-11-01 00:00+09', 'p' || n || '@example.com', null
    from generate_series(1, 9) n;
  insert into company_roles
    select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '{}', 'https://r' || n || '.example/jobs'
    from generate_series(101, 109) n;
`;

/** A browser (its session) and its runs: [id, mode, roles, receipt, verification, minutes after the browser opened]. */
function browser(user: number, session: number, sessionRoles: number[], start: string,
  runs: [number, "execute" | "prepare", number[], string, string, number][]) {
  const roles = (list: number[]) => JSON.stringify(list.map(id));
  const at = (minutes: number) => `(${start}::timestamptz + interval '${minutes} minutes')`;
  return [
    `('${id(session)}', '${id(user)}', 'browser_session', null, '{"role_refs":${roles(sessionRoles)}}', '{}', 'idle', ${at(0)}, ${at(0)})`,
    ...runs.map(([run, mode, list, receipt, verification, minutes]) =>
      `('${id(run)}', '${id(user)}', 'browser_run', '${id(session)}', '{"mode":"${mode}","role_refs":${roles(list)}}',` +
      ` '{"submitted":"${receipt}","verificationCode":"${verification}","summary":"Report."}', 'completed', ${at(minutes)}, ${at(minutes + 1)})`),
  ].join(",\n");
}

test("a run that goes on in a browser counts for the posting it is on, and any run's confirmed receipt submits it", async () => {
  const db = new PGlite();
  try {
    const day = "'2026-11-20 10:00+09'";
    await db.exec(`
      ${TABLES}
      insert into talent_external_operations values
        -- 1: the code went into the screen by a submit that named no role.
        ${browser(1, 201, [101], day, [[301, "execute", [101], "no", "email", 1], [302, "execute", [], "yes", "none", 5]])},
        -- 2: a look at the page after the person finished it there saw the confirmation; it is no attempt.
        ${browser(2, 202, [], day, [[303, "execute", [102], "unclear", "email", 1], [304, "prepare", [], "yes", "none", 9]])},
        -- 3: the only submit named no role; the browser opened for 103.
        ${browser(3, 203, [103], day, [[305, "prepare", [], "no", "none", 1], [306, "execute", [], "no", "none", 5]])},
        -- 4: a preparation that reports a submission, without any attempt, is no application.
        ${browser(4, 204, [104], day, [[307, "prepare", [104], "yes", "none", 1]])},
        -- 5: a browser that never named a role (a page edit) holds no application.
        ${browser(5, 205, [], day, [[308, "execute", [], "yes", "none", 1]])},
        -- 6: one browser for two postings: a run that names none is for the latest one named before it.
        ${browser(6, 206, [106], day, [
          [309, "execute", [106], "yes", "none", 1], [310, "execute", [107], "no", "none", 10], [311, "execute", [], "yes", "none", 20],
        ])};
    `);
    const { rows } = await db.query<{ host: string; submitted: boolean; attempts: number; status: string }>(
      OVERVIEW_APPLICATIONS_SQL, ["2026-11-20", "2026-11-20", "day", "{}", "submitted", "not submitted"]);
    assert.deepEqual(
      rows.map((row) => [row.host, row.submitted, row.attempts]).sort(),
      [["r101.example", true, 2], ["r102.example", true, 1], ["r103.example", false, 1], ["r106.example", true, 1], ["r107.example", true, 2]],
    );
  } finally {
    await db.close();
  }
});

test("the health card needs a code only for a verification screen left open, and counts a later confirmed receipt", async () => {
  const db = new PGlite();
  try {
    const recent = "(now() - interval '2 days')";
    await db.exec(`
      ${TABLES}
      insert into talent_external_operations values
        -- Every run reports verificationCode; "none" is no screen.
        ${browser(7, 207, [107], recent, [[312, "execute", [107], "no", "none", 1]])},
        ${browser(8, 208, [108], recent, [[313, "execute", [108], "no", "email", 1]])},
        ${browser(9, 209, [109], recent, [[314, "execute", [109], "unclear", "email_link", 1], [315, "prepare", [], "yes", "none", 30]])};
    `);
    const { rows } = await db.query<Record<string, unknown>>(TALENT_HEALTH_APPLICATIONS_SQL, ["{}"]);
    assert.deepEqual(rows.map((row) => [row.submitted, row.latestSubmitted, row.latestNeedsCode]).sort(), [
      [false, "no", false],
      [false, "no", true],
      [true, "unclear", true],
    ]);
  } finally {
    await db.close();
  }
});
