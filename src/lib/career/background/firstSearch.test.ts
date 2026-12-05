import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { hasSavedSearch, runningSearch } from "./firstSearch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("first-search reads go through the raw-SQL function, which adds its own LIMIT (#83)", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      -- The production function body: it wraps the query as "(<query> LIMIT n OFFSET m)", so a query that
      -- already ends in LIMIT is a syntax error there.
      CREATE FUNCTION execute_raw_sql(sql_query text, page_idx integer, limit_num integer, offset_num integer)
      RETURNS SETOF jsonb LANGUAGE plpgsql AS $$
      DECLARE
        result jsonb;
        final_sql text := format('SELECT COALESCE(jsonb_agg(t), ''[]''::jsonb) FROM (%s LIMIT %s OFFSET %s) t',
          sql_query, limit_num, offset_num);
      BEGIN
        EXECUTE final_sql INTO result;
        RETURN NEXT result;
      END;
      $$;
      CREATE TABLE talent_matchings(id uuid, talent_id uuid, archived_at timestamptz);
      CREATE TABLE external_recommendation_runs(id uuid, talent_id uuid, matching_id uuid, operation_id text,
        status text, created_at timestamptz);
      INSERT INTO talent_matchings VALUES ('${id(7)}','${id(1)}',null), ('${id(8)}','${id(1)}',now());
      INSERT INTO external_recommendation_runs VALUES
        ('${id(101)}','${id(1)}','${id(7)}','op-later','running',now() - interval '5 minutes'),
        ('${id(102)}','${id(1)}','${id(7)}','op-first','queued',now() - interval '10 minutes'),
        ('${id(103)}','${id(1)}','${id(7)}','op-old','running',now() - interval '2 days'),
        ('${id(104)}','${id(1)}','${id(8)}','op-archived','running',now() - interval '20 minutes'),
        ('${id(105)}','${id(1)}','${id(7)}','op-done','completed',now() - interval '3 days');
    `);
    const admin = {
      // Like PostgREST calling set_timeout_and_execute_raw_sql, which returns execute_raw_sql's rows.
      rpc: async (name: string, args: { sql_query: string; page_idx: number; limit_num: number; offset_num: number }) => {
        assert.equal(name, "set_timeout_and_execute_raw_sql");
        try {
          const { rows } = await db.query<{ execute_raw_sql: unknown }>(
            "SELECT * FROM execute_raw_sql($1, $2, $3, $4)",
            [args.sql_query, args.page_idx, args.limit_num, args.offset_num]
          );
          return { data: rows.map((row) => row.execute_raw_sql), error: null };
        } catch (error) {
          return { data: null, error: { message: (error as Error).message } };
        }
      },
    } as any;

    assert.equal(await hasSavedSearch(admin, id(1)), true);
    assert.equal(await hasSavedSearch(admin, id(2)), false);
    // The earliest search of theirs still queued or running from the last day, in a saved search they kept.
    assert.deepEqual(await runningSearch(admin, id(1)), { operation_id: "op-first", matching_id: id(7) });
    assert.equal(await runningSearch(admin, id(2)), null);
  } finally {
    await db.close();
  }
});
