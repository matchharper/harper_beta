// Merge duplicate company_workspace rows into one representative.
//
//   node --env-file=.env.local --import tsx scripts/company-workspace/merge.ts <plan.json> [--apply]
//
// plan.json: [{ "keep": "<workspace id>", "drop": ["<workspace id>", ...], "reason": "why these are one company" }]
//
// Deciding which rows are the same company is the caller's judgment. This script
// only moves data: every row that points at a dropped workspace is re-pointed to
// the kept one, empty identity fields on the kept row are filled from the dropped
// row, and the dropped workspace is deleted. Each drop is one transaction. The
// output file keeps the reason and the full dropped row of every merge. Without --apply every transaction is rolled back after running,
// so the dry run reports exactly what --apply would do.
import postgres from "postgres";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

type Plan = { keep: string; drop: string[]; reason?: string }[];
// A unique index that covers the workspace column: its other key expressions and its WHERE, as SQL text from the catalog.
type UniqueKey = { others: string[]; predicate: string | null };
type Ref = { table: string; column: string; uniqueKeys: UniqueKey[]; kind: "fk" | "column" | "array" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Workspace columns copied onto the kept row when it has none.
const FILL = ["homepage_url", "linkedin_url", "logo_url", "company_description", "career_url", "company_db_id"] as const;
// Uuid columns that hold a workspace id without a foreign key.
const LOOSE_COLUMNS = [
  ["company_roles_archive", "company_workspace_id"],
  ["company_slack_channels", "company_workspace_id"],
  ["company_talent_followups", "company_workspace_id"],
] as const;
const LOOSE_ARRAYS = [["external_recommendation_runs", "candidate_company_workspace_ids"]] as const;

class DryRun extends Error {}

async function main() {
  const [planPath] = process.argv.slice(2).filter(a => !a.startsWith("--"));
  const apply = process.argv.includes("--apply");
  if (!planPath) throw new Error("usage: merge.ts <plan.json> [--apply]");
  const plan: Plan = JSON.parse(readFileSync(planPath, "utf8"));
  for (const entry of plan) {
    if (!UUID.test(entry.keep) || !entry.drop?.length || entry.drop.some(id => !UUID.test(id) || id === entry.keep))
      throw new Error(`bad plan entry: ${JSON.stringify(entry)}`);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing DATABASE_URL");
  const sql = postgres(url, { max: 1, prepare: false, ssl: "require", onnotice: () => {}, connect_timeout: 30 });
  const runId = `merge-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`;
  const results: Record<string, unknown>[] = [];
  try {
    const refs = await loadRefs(sql);
    for (const entry of plan) {
      for (const drop of entry.drop) {
        const result: Record<string, unknown> = { keep: entry.keep, drop, reason: entry.reason ?? null };
        try {
          await sql.begin(async tx => {
            Object.assign(result, await mergeOne(tx, refs, entry.keep, drop));
            if (!apply) throw new DryRun();
          });
          result.status = "merged";
        } catch (error) {
          if (error instanceof DryRun) result.status = "dry-run";
          else { result.status = "skipped"; result.error = (error as Error).message; }
        }
        results.push(result);
        const { droppedRow: _row, ...line } = result;
        console.log(JSON.stringify(line));
      }
    }
  } finally {
    await sql.end();
  }
  mkdirSync("output/company-workspace-merge", { recursive: true });
  const out = `output/company-workspace-merge/${runId}${apply ? "" : "-dry"}.json`;
  writeFileSync(out, JSON.stringify({ runId, apply, results }, null, 2));
  const count = (s: string) => results.filter(r => r.status === s).length;
  console.log(`${apply ? "applied" : "dry run"}: merged ${count(apply ? "merged" : "dry-run")}, skipped ${count("skipped")} → ${out}`);
}

async function loadRefs(sql: postgres.Sql): Promise<Ref[]> {
  const fks = await sql<{ table: string; column: string; unique_keys: UniqueKey[] }[]>`
    SELECT c.conrelid::regclass::text AS table, a.attname AS column,
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'others', (SELECT coalesce(jsonb_agg(pg_get_indexdef(i.indexrelid, k, false) ORDER BY k), '[]'::jsonb)
            FROM generate_series(1, i.indnkeyatts) k WHERE i.indkey[k - 1] <> a.attnum),
          'predicate', pg_get_expr(i.indpred, i.indrelid))), '[]'::jsonb)
        FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indisunique
        AND (a.attnum = ANY(i.indkey) OR pg_get_indexdef(i.indexrelid) LIKE '%' || a.attname || '%')) AS unique_keys
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'f' AND c.confrelid = 'public.company_workspace'::regclass AND array_length(c.conkey, 1) = 1`;
  const refs: Ref[] = fks.map(r => ({ table: r.table, column: r.column, uniqueKeys: r.unique_keys, kind: "fk" }));
  for (const [table, column] of [...LOOSE_COLUMNS, ...LOOSE_ARRAYS]) {
    const [exists] = await sql`SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=${table} AND column_name=${column}`;
    if (exists) refs.push({ table, column, uniqueKeys: [], kind: LOOSE_ARRAYS.some(([t]) => t === table) ? "array" : "column" });
  }
  return refs;
}

async function mergeOne(tx: postgres.TransactionSql, refs: Ref[], keep: string, drop: string) {
  // Lock both rows; concurrent inserts that reference the dropped row wait and then fail on its deletion.
  const rows = await tx`SELECT * FROM company_workspace WHERE company_workspace_id IN (${keep}, ${drop}) ORDER BY company_workspace_id FOR UPDATE`;
  const keepRow = rows.find(r => r.company_workspace_id === keep), dropRow = rows.find(r => r.company_workspace_id === drop);
  if (!keepRow) throw new Error(`keep ${keep} does not exist`);
  if (!dropRow) throw new Error(`drop ${drop} does not exist (already merged?)`);
  for (const [label, id, row] of [["keep", keep, keepRow], ["drop", drop, dropRow]] as const) {
    const tenant = await tenantReason(tx, id, row);
    if (tenant) throw new Error(`${label} ${id} is a customer workspace (${tenant}); merge it by hand`);
  }
  const [{ n: roleCount }] = await tx`SELECT count(*)::int AS n FROM company_roles WHERE company_workspace_id = ${drop}`;
  const moved: Record<string, number> = {}, leftBehind: Record<string, number> = {};
  for (const ref of refs) {
    const t = tx(ref.table.replace(/^public\./, "")), c = tx(ref.column);
    if (ref.kind === "array") {
      const r = await tx`UPDATE ${t} SET ${c} = array_replace(${c}, ${drop}::uuid, ${keep}::uuid) WHERE ${drop}::uuid = ANY(${c})`;
      if (r.count) moved[ref.table] = r.count;
    } else if (ref.uniqueKeys.length === 0) {
      const r = await tx`UPDATE ${t} SET ${c} = ${keep} WHERE ${c} = ${drop}`;
      if (r.count) moved[ref.table] = r.count;
    } else {
      // A row the kept workspace already has (same unique key) stays with the dropped one and goes with it.
      // Those rows are found first, so the database logs no unique violation for them.
      const candidates = await tx.unsafe<{ ctid: string; taken: boolean }[]>(takenRowsSql(ref), [keep, drop]);
      for (const { ctid, taken } of candidates) {
        if (taken) {
          leftBehind[ref.table] = (leftBehind[ref.table] ?? 0) + 1;
          continue;
        }
        try {
          await tx.savepoint(sp => sp`UPDATE ${t} SET ${c} = ${keep} WHERE ctid = ${ctid}::tid`);
          moved[ref.table] = (moved[ref.table] ?? 0) + 1;
        } catch (error) {
          // The kept workspace got the same row after the read above.
          if ((error as { code?: string }).code !== "23505") throw error;
          leftBehind[ref.table] = (leftBehind[ref.table] ?? 0) + 1;
        }
      }
    }
  }
  const fill: Record<string, unknown> = {};
  for (const column of FILL) if (keepRow[column] == null && dropRow[column] != null) fill[column] = dropRow[column];
  if (!keepRow.has_career_page && dropRow.has_career_page) fill.has_career_page = true;
  // A company kept for one talent becomes shared once it is merged with a shared one.
  if (keepRow.private_to_talent_id && !dropRow.private_to_talent_id) fill.private_to_talent_id = null;
  await tx`DELETE FROM company_workspace WHERE company_workspace_id = ${drop}`;
  if (Object.keys(fill).length) await tx`UPDATE company_workspace SET ${tx(fill)}, updated_at = now() WHERE company_workspace_id = ${keep}`;
  return { keepName: keepRow.company_name, dropName: dropRow.company_name, roles: roleCount, moved, leftBehind, filled: Object.keys(fill), droppedRow: dropRow };
}

// Every row of the dropped workspace ($2), and whether the kept one ($1) already has its unique key. Names inside the
// subquery resolve to the kept workspace's rows, the same expressions outside it to the dropped row.
function takenRowsSql({ table, column, uniqueKeys }: Ref) {
  const c = `"${column}"`;
  const taken = uniqueKeys.map(({ others, predicate }) => {
    const where = predicate ? ` AND (${predicate})` : "";
    const kept = `FROM ${table} WHERE ${c} = $1::uuid${where}`;
    const same = others.length ? `(${others.join(", ")}) IN (SELECT ${others.join(", ")} ${kept})` : `EXISTS (SELECT 1 ${kept})`;
    return `(${same}${where}) IS TRUE`;
  });
  return `SELECT ctid::text AS ctid, (${taken.join(" OR ")}) AS taken FROM ${table} WHERE ${c} = $2::uuid`;
}

async function tenantReason(tx: postgres.TransactionSql, id: string, row: Record<string, unknown>) {
  if (row.is_internal) return "is_internal";
  if (row.stripe_customer_id) return "billing";
  const [r] = await tx`SELECT
    EXISTS (SELECT 1 FROM company_user_workspace WHERE company_workspace_id = ${id}) AS members,
    EXISTS (SELECT 1 FROM company_slack_integrations WHERE company_workspace_id = ${id}) AS slack,
    EXISTS (SELECT 1 FROM company_workspace_slots WHERE company_workspace_id = ${id}) AS slots,
    EXISTS (SELECT 1 FROM company_workspace_credit_periods WHERE company_workspace_id = ${id}) AS credits`;
  return Object.entries(r).filter(([, v]) => v).map(([k]) => k).join(", ");
}

main().catch(error => { console.error(error); process.exit(1); });
