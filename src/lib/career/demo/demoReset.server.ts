import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { getCareerDevSqlClient } from "@/lib/career/devSql";
import {
  assertWonderfulFdeResetIdle,
  deleteWonderfulFdeRows,
  prepareWonderfulFdeReset,
  readWonderfulFdeReset,
  type ResetQuery,
} from "@/lib/career/devWonderfulFdeReset";
import { cancelCalendar, deleteSlack } from "@/lib/career/devWonderfulFdeReset.server";
import { WONDERFUL_KOREA_FDE_ROLE_ID } from "@/lib/career/devWonderfulRoleResetTargets";
import type { CareerDemoAccount } from "./demoContract";

const WONDERFUL_WORKSPACE_ID = "f2e80aee-fee3-40f5-807f-5f8694c37eee";

// Career-owned rows of the demo account. Login, Gmail connection, company
// membership, cost/usage logs (llm_logs, logs) and legal acceptances stay.
const OWNED_TABLE_PREFIXES = ["talent_", "career_", "opportunity_", "email_reply_"];
const OWNED_TABLES = ["contact_queue", "external_recommendation_runs", "agent_contact_messages"];
const KEPT_TABLES = new Set([
  "talent_users",
  "talent_integrations",
  "talent_test_accounts",
  "talent_referral_payout_information",
]);

type Sql = ReturnType<typeof getCareerDevSqlClient>;

/** Stops every turn and background reply of the demo account the same way the
 * chat Stop button does, then lets the in-process executors notice it. */
export async function stopCareerDemoWork(account: CareerDemoAccount, sql: Sql = getCareerDevSqlClient()) {
  const { id } = account;
  const conversations = await sql`select id from public.talent_conversations where user_id = ${id}::uuid`;
  for (const conversation of conversations) {
    await sql`select public.stop_career_conversation(${id}::uuid, ${conversation.id}::uuid, '[]'::jsonb, null)`;
  }
  await sql`update public.opportunity_discovery_run set status = 'cancelled', completed_at = coalesce(completed_at, now()),
    updated_at = now(), error_message = 'Demo reset' where talent_id = ${id}::uuid and status in ('queued', 'handed_off', 'running')`;
  await sql`update public.talent_external_operations set status = 'cancelled', updated_at = now()
    where user_id = ${id}::uuid and kind in ('delegated_work', 'browser_run', 'career_dependency', 'career_event')
      and status not in ('completed', 'cancelled', 'failed')`;
  // The executors poll the stop mark every 2 seconds.
  if (conversations.length) await delay(3500);
  return conversations.map((row) => String(row.id));
}

async function deleteOwnedRows(q: ResetQuery, userId: string) {
  const tables = await q(
    `select c.table_name, c.column_name, c.udt_name from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name in ('talent_id', 'user_id') and c.udt_name in ('uuid', 'text')
       and (c.table_name like any($1::text[]) or c.table_name = any($2::text[]))
     order by c.table_name`,
    [OWNED_TABLE_PREFIXES.map((prefix) => `${prefix}%`), OWNED_TABLES]
  );
  const owner = (row: Record<string, any>) =>
    `${quoteIdentifier(row.column_name)} = $1::${row.udt_name === "uuid" ? "uuid" : "text"}`;
  const candidates = tables.filter((row) => !KEPT_TABLES.has(row.table_name));
  // One round trip finds the tables that hold rows of this account.
  const present = await q(
    candidates
      .map((row, index) => `select ${index} as i where exists(select 1 from public.${quoteIdentifier(row.table_name)} where ${owner(row)})`)
      .join(" union all "),
    [userId]
  );
  let pending = present.map((row) => candidates[Number(row.i)]);
  // FK cascades remove dependent rows; NO ACTION references are retried after
  // the rows that point at them are gone.
  for (let round = 0; pending.length && round < 8; round += 1) {
    const blocked: typeof pending = [];
    for (const row of pending) {
      await q("savepoint demo_reset_table");
      try {
        await q(`delete from public.${quoteIdentifier(row.table_name)} where ${owner(row)}`, [userId]);
        await q("release savepoint demo_reset_table");
      } catch (error) {
        await q("rollback to savepoint demo_reset_table");
        if ((error as { code?: string }).code !== "23503") throw error;
        blocked.push(row);
      }
    }
    if (blocked.length === pending.length) {
      throw new Error(`다른 기록이 연결돼 있어 초기화하지 못했습니다: ${blocked.map((row) => row.table_name).join(", ")}`);
    }
    pending = blocked;
  }
}

const quoteIdentifier = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** Returns the demo account to the moment before sign-up, with Wonderful Korea
 * FDE already recommended (the internal role the demo requests a connection to). */
export async function resetCareerDemo(account: CareerDemoAccount) {
  const sql = getCareerDevSqlClient();
  const { id, email } = account;
  await stopCareerDemoWork(account, sql);
  return sql.begin(async (tx) => {
    const q: ResetQuery = async (text, params = []) => {
      const started = Date.now();
      try {
        return await tx.unsafe(text, params);
      } finally {
        if (process.env.CAREER_DEMO_TRACE) console.log(`[demo-reset] ${Date.now() - started}ms ${text.replace(/\s+/g, " ").slice(0, 120)}`);
      }
    };
    await q("set local statement_timeout = '60s'");
    await q("set local lock_timeout = '10s'");
    await q("select pg_advisory_xact_lock(hashtextextended('career-demo-reset:' || $1, 0))", [id]);
    const [login] = await q("select lower(email) email from auth.users where id = $1::uuid", [id]);
    if (login?.email !== email) throw new Error("데모 계정을 확인할 수 없습니다.");
    await q("select pg_advisory_xact_lock(hashtextextended('talent-role-recommendation-change:' || $1, 0))", [id]);
    await q("select pg_advisory_xact_lock(hashtextextended('company_talent_route:' || $1 || ':' || $2, 0))", [WONDERFUL_WORKSPACE_ID, id]);

    // Company side of the Wonderful connection: Harper's Slack posts, calendar
    // holds and company conversation rows made for this account only.
    await prepareWonderfulFdeReset(q, [account]);
    await assertWonderfulFdeResetIdle(q);
    const plan = await readWonderfulFdeReset(q);
    for (const meeting of plan.meetings) await cancelCalendar(meeting.schedule, meeting.delivery);
    await deleteSlack(q, plan.slack);
    await deleteWonderfulFdeRows(q);

    await deleteOwnedRows(q, id);
    // Sign-up fills these again from the LinkedIn profile.
    await q(
      `update public.talent_users set headline = null, bio = null, location = null, current_location = null,
         resume_links = '{}', resume_text = null, resume_file_name = null, resume_storage_path = null, updated_at = now()
       where user_id = $1::uuid`,
      [id]
    );
    const [role] = await q(
      "select role_id from public.company_roles where role_id = $1::uuid and source_type = 'internal' and status = 'active'",
      [WONDERFUL_KOREA_FDE_ROLE_ID]
    );
    if (!role) throw new Error("Wonderful Korea FDE 역할이 채용 중이 아닙니다.");
    // The insert trigger adds it to the person's current opportunity list.
    const [recommendation] = await q(
      `insert into public.talent_opportunity_recommendation (talent_id, role_id, kind, opportunity_type)
       values ($1::uuid, $2::uuid, 'recommendation', 'internal_recommendation') returning id`,
      [id, WONDERFUL_KOREA_FDE_ROLE_ID]
    );
    return { recommendationId: String(recommendation.id), slackDeleted: plan.slack.length };
  });
}
