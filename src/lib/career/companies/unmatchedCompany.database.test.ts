import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { createCareerResourceFixture, careerFixtureUserA, careerFixtureUserB } from "../resources/databaseFixture";

const MIGRATION = "supabase/migrations/20261203030000_career_unmatched_company_private.sql";

/** The fixture lacks the search tables this migration also changes; they only need to exist here. */
async function withMigration(db: PGlite) {
  await db.exec(`
    alter table company_workspace add column if not exists published_name text;
    create table if not exists talent_setting(user_id uuid primary key);
    alter table talent_setting add column if not exists blocked_companies text[];
    create table if not exists career_company_search(company_workspace_id uuid primary key, embedding vector(3));
    create table if not exists experience_user(candid_id uuid, company_id bigint);
    alter table company_db alter column employee_count_range type jsonb using null;
    create or replace function external_role_has_type(t text[], v text[]) returns boolean language sql immutable as 'select coalesce(t && v,false)';
    alter table company_roles add column if not exists opportunity_search_tsv tsvector;
    create table role_search(role_id uuid primary key, company_workspace_id uuid not null, country_code text, is_intern boolean, is_parttime boolean,
      is_contract boolean, is_remote boolean, is_hiring_post boolean, name text, seniority_level text, posted_at timestamptz, expires_at timestamptz,
      salary_min numeric, salary_max numeric, salary_currency text, salary_period text, embedding halfvec(1536), keyword_tsv tsvector);
  `);
  // The trigger function and both company_roles triggers exactly as production has them.
  const sync = await readFile("supabase/migrations/20261130190000_role_search_table.sql", "utf8");
  const start = sync.indexOf("create or replace function public.sync_role_search");
  await db.exec(sync.slice(start, sync.indexOf("$$;", start) + 3));
  for (const name of ["company_roles_sync_role_search_insert", "company_roles_sync_role_search_update"]) {
    const at = sync.indexOf(`create trigger ${name}`);
    await db.exec(sync.slice(at, sync.indexOf("execute function public.sync_role_search();", at) + "execute function public.sync_role_search();".length));
  }
  await db.exec(await readFile(MIGRATION, "utf8"));
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const forTalent = async (db: PGlite, target: object, talent: string | null, register = true) =>
  (await one<{ v: Record<string, any> }>(db, "select career_company_for_talent_v1($1::jsonb,$2,$3) v", [target, talent, register])).v;

test("a company no shared record matches stays with the talent who added it", async () => {
  const db = await createCareerResourceFixture();
  try {
    await withMigration(db);
    const upstage = (await one<{ id: string }>(db,
      "insert into company_workspace(company_name,homepage_url,is_internal) values('Upstage','https://upstage.ai',false) returning company_workspace_id id")).id;

    // Another address on the company's own domain finds the shared record instead of adding one.
    const careers = await forTalent(db, { officialWebsite: "https://careers.upstage.ai", addAs: "Upstage" }, careerFixtureUserA);
    assert.equal(careers.status, "found");
    assert.equal(careers.companyRef.id, upstage);

    // An unknown company is A's alone, and B adding it reuses the same row.
    const added = await forTalent(db, { name: "Quiet Labs" }, careerFixtureUserA);
    assert.equal(added.status, "private");
    const againByB = await forTalent(db, { name: "Quiet Labs" }, careerFixtureUserB);
    assert.equal(againByB.companyRef.id, added.companyRef.id);
    const row = await one<{ owner: string; n: number }>(db,
      "select private_to_talent_id owner, (select count(*)::int from company_workspace where company_name='Quiet Labs') n from company_workspace where company_workspace_id=$1",
      [added.companyRef.id]);
    assert.deepEqual(row, { owner: careerFixtureUserA, n: 1 });

    // It is not a shared match, a lookup only sees the talent's own, and B is blocked from it.
    assert.equal((await one<{ v: any }>(db, "select career_resolve_public_company_v1('{\"name\":\"Quiet Labs\"}') v")).v.status, "missing");
    assert.equal((await forTalent(db, { name: "Quiet Labs" }, careerFixtureUserB, false)).status, "missing");
    assert.equal((await forTalent(db, { name: "Quiet Labs" }, careerFixtureUserA, false)).companyRef.id, added.companyRef.id);
    const blocked = await one<{ a: boolean; b: boolean }>(db,
      "select career_company_blocked_v1($1,$3) a, career_company_blocked_v1($2,$3) b", [careerFixtureUserA, careerFixtureUserB, added.companyRef.id]);
    assert.deepEqual(blocked, { a: false, b: true });

    // Two shared rows with one name no longer make a third shared one.
    await db.exec("insert into company_workspace(company_name,is_internal) values('Twin',false),('Twin',false)");
    const twin = await forTalent(db, { name: "Twin" }, careerFixtureUserA);
    assert.equal(twin.status, "private");
    assert.equal((await one<{ n: number }>(db, "select count(*)::int n from company_workspace where company_name='Twin' and private_to_talent_id is null")).n, 2);

    // A collector without a talent still adds a shared row after the same match.
    const collected = await forTalent(db, { name: "Board Co" }, null);
    assert.equal(collected.status, "private");
    assert.equal((await one<{ owner: string | null }>(db,
      "select private_to_talent_id owner from company_workspace where company_workspace_id=$1", [collected.companyRef.id])).owner, null);
  } finally {
    await db.close();
  }
});

test("postings of a talent's unmatched company stay out of shared role search until it is shared", async () => {
  const db = await createCareerResourceFixture();
  try {
    await withMigration(db);
    const added = await forTalent(db, { name: "Hidden Robotics" }, careerFixtureUserA);
    const vector = `[${Array(1536).fill(0.01).join(",")}]`;
    const role = (await one<{ id: string }>(db,
      `insert into company_roles(company_workspace_id,name,source_type,source_provider,status,title_embedding,title_embedding_text)
       values($1,'Robot Engineer','external','career_public_discovery','active',$2::vector,'Robot Engineer') returning role_id id`,
      [added.companyRef.id, vector])).id;
    const indexed = async () => (await one<{ n: number }>(db, "select count(*)::int n from role_search where role_id=$1", [role])).n;
    assert.equal(await indexed(), 0);
    await db.query("update company_workspace set private_to_talent_id=null where company_workspace_id=$1", [added.companyRef.id]);
    assert.equal(await indexed(), 1);
    await db.query("update company_workspace set private_to_talent_id=$2 where company_workspace_id=$1", [added.companyRef.id, careerFixtureUserA]);
    assert.equal(await indexed(), 0);
  } finally {
    await db.close();
  }
});
