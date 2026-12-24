/**
 * The SQL that reads found work, run in a real Postgres with pgvector the way production runs it: through
 * `search_external_roles_v2`, whose search path is empty. The table is the collector's draft, cut to what is read.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { FOUND_NUMBERS, foundName, foundSql } from "./found";

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const ME = "aaaaaaaa-0000-4000-a000-000000000001";
/** Four subjects, as the tests' embedder counts them: data, design, translation, video. */
const DATA = [1, 0, 0, 0], DESIGN = [0, 1, 0, 0], TRANSLATION = [0, 0, 1, 0];
/** A title's vector is longer than a person's: only its first numbers are compared. */
const title = (first: number[]) => `[${[...first, 9, 9].join(",")}]`;

async function database() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`
    create extension vector;
    create table public.talent_opportunity_recommendation(talent_id uuid, role_id uuid);
    create table public.found_posts(
      id uuid primary key, source text, source_url text, canonical_url text, apply_url text, stage text, status text, title text, kind text,
      poster_type text, poster_name text, summary text, pay jsonb, pay_min numeric, pay_max numeric, pay_currency text, pay_period text,
      location_text text, work_mode text, country_code text, countries jsonb not null default '[]', worldwide boolean,
      hours_per_week numeric, time_slots jsonb not null default '[]', duration_text text, deadline timestamptz, deadline_open_ended boolean,
      posted_at timestamptz, member_view text, contact_route text, platform text, language text, requirements jsonb, role_id uuid, author_profile_url text, extra jsonb not null default '{}',
      title_embedding halfvec(6));
    create function public.search_external_roles_v2(p_sql text) returns setof jsonb language plpgsql set search_path = '' as $f$
      begin return query execute 'select to_jsonb(result) from (' || p_sql || ') result'; end $f$;
  `);
  const add = (n: number, name: string, first: number[] | null, over: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      id: id(n), source: "t", source_url: `https://x.test/${n}`, stage: "itemized", status: "open", title: name, kind: "freelance",
      member_view: "apply_link", country_code: "KR", posted_at: `2026-12-0${n}T00:00:00Z`, title_embedding: first ? title(first) : null, ...over,
    };
    const keys = Object.keys(row);
    return db.query(`insert into public.found_posts(${keys.join(",")}) values (${keys.map((_, index) => `$${index + 1}`).join(",")})`,
      keys.map(key => (row[key] !== null && typeof row[key] === "object" ? JSON.stringify(row[key]) : row[key])));
  };
  const read = async (sql: string) => (await db.query<{ search_external_roles_v2: any }>("select * from public.search_external_roles_v2($1)", [sql])).rows.map(row => row.search_external_roles_v2);
  return { db, add, read };
}

test("the closest titles come first, and only what is open, shown and of the kinds asked for", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  await add(1, "Data analysis, weekends", DATA);
  await add(2, "Logo design", DESIGN);
  await add(3, "Data labelling review", [0.8, 0.2, 0, 0]);
  await add(4, "Closed data work", DATA, { status: "closed" });
  await add(5, "Hidden data work", DATA, { member_view: "hidden" });
  await add(6, "Data internship", DATA, { kind: "internship" });
  await add(7, "Data work past its day", DATA, { deadline: "2026-01-01T00:00:00Z" });
  await add(8, "Data work not yet read through", DATA, { stage: "listed" });
  const rows = await read(foundSql({ personId: ME, person: DATA, country: "KR", limit: 10 }));
  assert.deepEqual(rows.map(row => row.title), ["Data analysis, weekends", "Data labelling review", "Logo design"]);
  assert.ok(rows[0].closeness > rows[1].closeness && rows[1].closeness > rows[2].closeness);
  // Internships when they are asked for.
  assert.deepEqual((await read(foundSql({ personId: ME, person: DATA, kinds: ["internship"], limit: 10 }))).map(row => row.title), ["Data internship"]);
});

test("a category's text counts beside the person's card", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  await add(1, "Data analysis", DATA);
  await add(2, "Translating data papers", [0.6, 0, 0.8, 0]);
  const alone = await read(foundSql({ personId: ME, person: DATA, limit: 10 }));
  assert.equal(alone[0].title, "Data analysis");
  const within = await read(foundSql({ personId: ME, person: DATA, about: TRANSLATION, limit: 10 }));
  assert.equal(within[0].title, "Translating data papers");
});

test("where it is open to: their country, anywhere, or not stated; never another country alone", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  await add(1, "Korea only", DATA);
  await add(2, "United States only", DATA, { country_code: "US" });
  await add(3, "Anywhere", DATA, { country_code: null, worldwide: true });
  await add(4, "Korea and India", DATA, { country_code: null, countries: ["KR", "IN"], worldwide: false });
  await add(5, "Does not say", DATA, { country_code: null });
  const titles = async (country: string | null) => (await read(foundSql({ personId: ME, person: DATA, country, limit: 10 }))).map(row => row.title).sort();
  assert.deepEqual(await titles("KR"), ["Anywhere", "Does not say", "Korea and India", "Korea only"]);
  assert.deepEqual(await titles("IN"), ["Anywhere", "Does not say", "Korea and India"]);
  // Not knowing where they are leaves nothing out.
  assert.equal((await titles(null)).length, 5);
});

test("what is on their page already, a role they were recommended, and a typed search", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  const role = "bbbbbbbb-0000-4000-a000-000000000002";
  await add(1, "Data analysis", DATA, { summary: "주말 대시보드 작업" });
  await add(2, "Data pipeline contract", DATA, { kind: "contract", role_id: role });
  await add(3, "Korean translation of a manual", TRANSLATION, { poster_name: "Acme 100%" });
  await db.query("insert into public.talent_opportunity_recommendation values ($1, $2)", [ME, role]);
  const titles = async (over: Partial<Parameters<typeof foundSql>[0]>) => (await read(foundSql({ personId: ME, person: DATA, limit: 10, ...over }))).map(row => row.title);
  assert.deepEqual(await titles({}), ["Data analysis", "Korean translation of a manual"]);
  assert.deepEqual(await titles({ exclude: [`found/${foundName(id(1))}.md`] }), ["Korean translation of a manual"]);
  assert.deepEqual(await titles({ words: ["대시보드"] }), ["Data analysis"]);
  assert.deepEqual(await titles({ words: ["100%"] }), ["Korean translation of a manual"]);
  assert.deepEqual(await titles({ words: ["it's"] }), []);
  // Without a vector the newest come first, and one without a vector of its own is read too.
  await add(4, "Just posted, not embedded yet", null);
  assert.equal((await read(foundSql({ personId: ME, limit: 10 })))[0].title, "Just posted, not embedded yet");
  assert.ok(!(await titles({})).includes("Just posted, not embedded yet"));
});

test("posts Harper can write to: any kind when the switch is on, only the usual kinds while it is off", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  const written = { member_view: "interest", contact_route: "posted_email" };
  await add(1, "Data contract", DATA, { kind: "contract" });
  await add(2, "Data lead, full time, mail in the post", DATA, { kind: "full_time", ...written });
  await add(3, "Data person wanted, kind not said", DATA, { kind: null, ...written, contact_route: "found_email" });
  await add(4, "Data lead, full time, apply on a board", DATA, { kind: "full_time" });
  await add(5, "Data person wanted, comments only", DATA, { kind: null, contact_route: "comment_dm" });
  await add(6, "Data contest by mail", DATA, { kind: "contest", ...written });
  const titles = async (over: Partial<Parameters<typeof foundSql>[0]>) => (await read(foundSql({ personId: ME, person: DATA, country: "KR", limit: 10, ...over }))).map(row => row.title).sort();
  assert.deepEqual(await titles({ addressedAnyKind: false }), ["Data contract"]);
  assert.deepEqual(await titles({ addressedAnyKind: true }), ["Data contract", "Data lead, full time, mail in the post", "Data person wanted, kind not said"]);
  // Kinds that were asked for are answered as asked.
  assert.deepEqual(await titles({ addressedAnyKind: true, kinds: ["contract"] }), ["Data contract"]);
  assert.deepEqual(await titles({}), await titles({ addressedAnyKind: FOUND_NUMBERS.addressedAnyKind }));
});

test("posts the hiring side wrote itself without an address: read only while the switch is on, and only theirs", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  const comments = { kind: "full_time", contact_route: "comment_dm", member_view: "apply_link" };
  await add(1, "Data contract", DATA, { kind: "contract" });
  await add(2, "Data lead, written by a founder", DATA, { ...comments, extra: { poster_role: "founder" } });
  await add(3, "Data person, kind not said, by an employee", DATA, { ...comments, kind: null, extra: { poster_role: "employee" } });
  await add(4, "Data lead, passed on by an account", DATA, { ...comments, extra: { poster_role: "relay" } });
  await add(5, "Data contest by the company", DATA, { ...comments, kind: "contest", extra: { poster_role: "employee" } });
  await add(6, "Data lead, hidden", DATA, { ...comments, member_view: "hidden", extra: { poster_role: "founder" } });
  const titles = async (over: Partial<Parameters<typeof foundSql>[0]>) => (await read(foundSql({ personId: ME, person: DATA, country: "KR", limit: 10, ...over }))).map(row => row.title).sort();
  assert.deepEqual(await titles({ ownWordsAnyKind: false }), ["Data contract"]);
  assert.deepEqual(await titles({ ownWordsAnyKind: true }), ["Data contract", "Data lead, written by a founder", "Data person, kind not said, by an employee"]);
  assert.deepEqual(await titles({ ownWordsAnyKind: true, addressedAnyKind: false }), ["Data contract"]);
  assert.deepEqual(await titles({ ownWordsAnyKind: true, kinds: ["contract"] }), ["Data contract"]);
  assert.deepEqual(await titles({}), await titles({ ownWordsAnyKind: FOUND_NUMBERS.ownWordsAnyKind }));
});

test("with a lead, a post Harper can write to stands that much closer and no more", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  const near = [0.95, 0.3122, 0, 0], far = [0.6, 0.8, 0, 0];          // 0.95 and 0.6 close to the person
  await add(1, "Data work, answered where it was written", DATA, { posted_at: "2026-12-01T00:00:00Z" });
  await add(2, "Near, mail in the post", near, { member_view: "interest", contact_route: "posted_email" });
  await add(3, "Far, mail in the post", far, { member_view: "interest", contact_route: "posted_email" });
  await add(4, "Near, a form Harper can fill in", near, { member_view: "interest", contact_route: "application_form" });
  const titles = async (addressLead?: number) => (await read(foundSql({ personId: ME, person: DATA, country: "KR", limit: 10, addressLead }))).map(row => row.title);
  const plain = ["Data work, answered where it was written", "Near, a form Harper can fill in", "Near, mail in the post", "Far, mail in the post"];
  assert.deepEqual([await titles(), await titles(0)], [plain, plain]);
  assert.deepEqual(await titles(0.08), ["Near, mail in the post", "Data work, answered where it was written", "Near, a form Harper can fill in", "Far, mail in the post"]);
  assert.equal(FOUND_NUMBERS.addressLead, 0);
});

test("of two posts as close, the one someone wrote lately comes first; a listing on its board does not get old", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const searched = { extra: { found_by: "treg" } };
  await add(1, "Written 25 days ago", DATA, { posted_at: ago(25), ...searched });
  await add(2, "Written yesterday", DATA, { posted_at: ago(1), ...searched });
  await add(3, "On its board since long ago", DATA, { posted_at: ago(200) });
  await add(4, "Written yesterday, about something else", TRANSLATION, { posted_at: ago(1), ...searched });
  const rows = await read(foundSql({ personId: ME, person: DATA, limit: 10 }));
  assert.deepEqual(rows.map(row => row.title), ["On its board since long ago", "Written yesterday", "Written 25 days ago", "Written yesterday, about something else"]);
  // Only the order knows of the age: the closeness that is read out is the same.
  assert.equal(rows[1].closeness, rows[2].closeness);
});

test("posts for a teammate, a co-founder or a talk are read beside the usual kinds; one that gives no hint of where it is open stands further", async t => {
  const { db, add, read } = await database();
  t.after(() => db.close());
  await add(1, "Data side project, no hint of a country", DATA, { kind: "team", country_code: null, extra: { who: "unclear", pay_status: "unknown" } });
  await add(2, "Data freelance work", DATA, { posted_at: "2026-11-01T00:00:00Z" });
  await add(3, "Data co-founder", DATA, { kind: "cofounder", extra: { pay_status: "share" } });
  await add(4, "A talk with data people", DATA, { kind: "coffee_chat", posted_at: "2026-11-02T00:00:00Z" });
  await add(5, "Data contest", DATA, { kind: "contest" });
  const rows = await read(foundSql({ personId: ME, person: DATA, country: "KR", limit: 10 }));
  assert.deepEqual(rows.map(row => row.title), ["Data co-founder", "A talk with data people", "Data freelance work", "Data side project, no hint of a country"]);
  assert.equal(rows[3].closeness, rows[0].closeness);
});
