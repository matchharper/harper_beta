import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "fixture-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "fixture-service-key";
process.env.OPENAI_API_KEY ??= "fixture-key";

const migration = readFileSync(new URL("../../../../supabase/migrations/20261211120000_talent_role_scores.sql", import.meta.url), "utf8");
const id = (kind: number, n: number) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number) => id(1, n), role = (n: number) => id(2, n), company = (n: number) => id(3, n);
const ME = person(1), ALIKE = person(2), OPPOSITE = person(3);

async function database() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`
    create extension vector;
    create role service_role; create role anon; create role authenticated;
    create table public.talent_users(user_id uuid primary key);
    create table public.company_roles(role_id uuid primary key, company_workspace_id uuid, seniority_level text,
      salary_min numeric, salary_max numeric, salary_currency text, salary_period text);
    create table public.role_search(role_id uuid primary key, embedding halfvec(3));
    create table public.talent_external_evaluations(id uuid primary key default gen_random_uuid(), talent_id uuid not null,
      role_id uuid, company_workspace_id uuid, input_fingerprint text not null, assessment jsonb not null,
      evaluated_at timestamptz not null default now());
  `);
  await db.exec(migration);
  return db;
}
const score = (db: PGlite, talent: string, roleId: string | null, rank: number | null, at: string, fingerprint = "f1") =>
  db.query(`insert into public.talent_external_evaluations(talent_id, role_id, company_workspace_id, input_fingerprint, assessment, evaluated_at)
    values ($1, $2, $3, $4, $5, $6)`, [talent, roleId, roleId ? null : company(9), fingerprint,
    JSON.stringify(rank === null ? { fit: {} } : { fit: {}, rank }), at]);

test("the trigger keeps each person's first level score of a posting, and only level scores", async (t) => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(`insert into public.talent_users values ('${ME}');
    insert into public.company_roles(role_id) values ('${role(1)}'), ('${role(2)}');`);
  await score(db, ME, role(1), 80, "2026-12-01T00:00:00Z");
  // Scored again after their context changed: the first score stays.
  await score(db, ME, role(1), 20, "2026-12-05T00:00:00Z", "f2");
  // The Worker engine's rubric has no level score; a company is not a posting.
  await score(db, ME, role(2), null, "2026-12-01T00:00:00Z");
  await score(db, ME, null, 70, "2026-12-01T00:00:00Z");
  const { rows } = await db.query<{ role_id: string; score: number }>("select role_id, score from public.talent_role_scores");
  assert.deepEqual(rows, [{ role_id: role(1), score: 80 }]);
});

test("the prediction ranks a posting by what people who score like this person were scored on it", async (t) => {
  const { predictedFitSql, combinePredictedFit, likeliest } = await import("./predictedFit");
  const db = await database();
  t.after(() => db.close());
  const people = [ME, ALIKE, OPPOSITE];
  await db.exec(`insert into public.talent_users values ${people.map(p => `('${p}')`).join(",")};`);
  // Ten postings all three were scored on, then three candidates only the other two were scored on.
  const shared = Array.from({ length: 10 }, (_, i) => role(i + 1));
  const candidates = [role(21), role(22), role(23)];
  await db.exec(`insert into public.company_roles(role_id, company_workspace_id, seniority_level) values
    ${[...shared, ...candidates].map((r, i) => `('${r}', '${company(i < 5 || r === role(23) ? 1 : 2)}', null)`).join(",")};
    insert into public.role_search(role_id, embedding) values
    ${shared.map((r, i) => `('${r}', '[${i < 5 ? "1,0,0" : "0,1,0"}]')`).join(",")},
    ('${role(21)}', '[0,1,0.1]'), ('${role(22)}', '[1,0,0.1]'), ('${role(23)}', '[0.7,0.7,0]');`);
  for (const [i, r] of shared.entries()) {
    const mine = i < 5 ? 80 : 20;
    await score(db, ME, r, mine, `2026-12-0${1 + (i % 5)}T00:00:00Z`);
    await score(db, ALIKE, r, mine + 5, "2026-12-01T00:00:00Z");
    await score(db, OPPOSITE, r, 100 - mine, "2026-12-01T00:00:00Z");
  }
  // The person who scores like me liked 21; the one who scores the other way liked 22.
  await score(db, ALIKE, role(21), 90, "2026-12-06T00:00:00Z");
  await score(db, ALIKE, role(22), 10, "2026-12-06T00:00:00Z");
  await score(db, OPPOSITE, role(21), 10, "2026-12-06T00:00:00Z");
  await score(db, OPPOSITE, role(22), 90, "2026-12-06T00:00:00Z");

  const { rows } = await db.query<any>(predictedFitSql({ userId: ME, roleIds: candidates }));
  const of = new Map(rows.map(row => [row.role_id, row]));
  assert.equal(rows.length, 3);
  assert.equal(of.get(role(21)).history, 10);
  assert.equal(of.get(role(21)).others, 2);
  assert.ok(of.get(role(21)).cf > 0 && of.get(role(22)).cf < 0, "the like-minded person's score decides, the opposite one's is ignored");
  assert.equal(of.get(role(23)).others, 0);
  assert.equal(of.get(role(23)).cf, null);
  // 22 is closest to the postings I scored high on, and to my high-scored postings as a whole.
  assert.ok(of.get(role(22)).cbf > of.get(role(21)).cbf);
  assert.ok(of.get(role(22)).cbf_top > of.get(role(21)).cbf_top);
  // 23 is at the company whose postings I scored high on.
  assert.ok(of.get(role(23)).company > 0 && of.get(role(21)).company < 0);
  assert.equal(likeliest(candidates, combinePredictedFit(rows), 1)[0], role(21));

  // As of a time before the candidates were scored, nobody had scored them.
  const before = await db.query<any>(predictedFitSql({ userId: ME, roleIds: candidates, asOf: "2026-12-05T12:00:00Z" }));
  assert.ok(before.rows.every(row => row.others === 0 && row.cf === null));
});
