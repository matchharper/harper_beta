// Copies the harness's production records (headhunter_* tables) into a workspace, so that a wake can
// be tried on the real desks without writing to production: put a reply in with `hh inbound`, set
// HEADHUNTER_NOW, and take the wake with `hh next`. Reads production only.
//   npx tsx scripts/copy-live.ts copy-<name>
import fs from "node:fs";
import path from "node:path";
import { connectPostgres, openLocal } from "../src/db.js";
import { loadEnv, ROOT } from "../src/config.js";

const name = process.argv[2];
if (!name || !/^copy-[a-z0-9-]+$/.test(name)) throw new Error("Give a new workspace name that starts with copy-.");
loadEnv();
const dir = path.join(ROOT, "workspace", name);
if (fs.existsSync(dir)) throw new Error(`${dir} exists`);
const prod = await connectPostgres(process.env.DATABASE_URL!);
const local = await openLocal(path.join(dir, "db"));
const TABLES = ["headhunter_searches", "headhunter_people", "headhunter_links", "headhunter_messages", "headhunter_events", "headhunter_wakes", "headhunter_files", "headhunter_desks", "headhunter_ledger", "headhunter_lookups", "headhunter_scores", "headhunter_calls", "headhunter_docs", "headhunter_doc_versions", "headhunter_intakes", "headhunter_slack_channels", "headhunter_team_threads"];
await local.query("set session_replication_role = replica");
for (const table of TABLES) {
  const cols = await prod.query<{ column_name: string; data_type: string }>(
    "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position",
    [table],
  );
  const localCols = new Set((await local.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).map((c) => c.column_name));
  const use = cols.filter((c) => localCols.has(c.column_name));
  const rows = await prod.query<any>(`select ${use.map((c) => `"${c.column_name}"`).join(", ")} from public.${table}`);
  for (const row of rows) {
    const values = use.map((c) => {
      const v = row[c.column_name];
      if (v === null || v === undefined) return null;
      if (c.data_type === "json" || c.data_type === "jsonb") return JSON.stringify(v);
      return v;
    });
    await local.query(`insert into public.${table} (${use.map((c) => `"${c.column_name}"`).join(", ")}) overriding system value values (${use.map((_, i) => `$${i + 1}`).join(", ")})`, values);
  }
  console.log(`${table}: ${rows.length}`);
}
const [seq] = await prod.query<{ last_value: string }>("select last_value::text from public.headhunter_seq");
await local.query(`select setval('public.headhunter_seq', ${Number(seq.last_value) + 1000})`);
// Rows came in with their own ids, so each identity column must start counting past them.
const identities = await local.query<{ table_name: string; column_name: string }>(
  "select table_name, column_name from information_schema.columns where table_schema = 'public' and is_identity = 'YES' and table_name like 'headhunter_%'",
);
for (const { table_name, column_name } of identities)
  await local.query(`select setval(pg_get_serial_sequence('public.${table_name}', '${column_name}'), coalesce((select max("${column_name}") from public.${table_name}), 0) + 1, false)`);
await local.query("set session_replication_role = origin");
await prod.close();
await local.close();
console.log(`copied into ${dir}`);
