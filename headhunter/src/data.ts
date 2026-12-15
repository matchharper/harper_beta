// Read-only access to Harper's people data. Researchers query it through `query_people_db`;
// the system reads it to find an address or a person's history. Every statement runs in a
// read-only transaction with a time limit.
//
// Researchers connect as HEADHUNTER_RESEARCH_DATABASE_URL when it is set: a database role
// that can SELECT only the listed tables and columns
// (supabase/migrations/20261214121000_headhunter_researcher_role.sql). The plan check below
// stays as a second wall, and is the only one on a developer machine.
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import pg from "pg";
import { z } from "zod";

const TABLES = new Set(["candid", "experience_user", "edu_user", "publications", "extra_experience", "company_db"]);
const MAX_ROWS = 60;
const CELL = 600;

// `params` given (even empty) runs the statement on the extended protocol, where the server
// rejects anything but a single statement.
type Query = (text: string, params?: unknown[]) => Promise<any[]>;
const pools = new Map<string, pg.Pool>();
function pool(url: string) {
  let p = pools.get(url);
  if (!p) {
    p = new pg.Pool({ connectionString: url, max: 4, ssl: /supabase\.(co|com)/i.test(url) ? { rejectUnauthorized: false } : undefined });
    pools.set(url, p);
  }
  return p;
}

async function readOnly<T>(url: string | undefined, fn: (q: Query) => Promise<T>, timeout = "25s"): Promise<T> {
  if (!url) throw new Error("The people data is not connected in this environment.");
  const client = await pool(url).connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query(`SET LOCAL statement_timeout = '${timeout}'`);
    return await fn(async (text, params) =>
      (await client.query(params ? ({ text, values: params, queryMode: "extended" } as pg.QueryConfig) : text)).rows,
    );
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
}

// The system's own reads (addresses, earlier mail). Never handed to a model.
export const readPeopleData = <T>(fn: (q: Query) => Promise<T>) => readOnly(process.env.DATABASE_URL, fn, "15s");

export async function closePeopleData() {
  await Promise.all([...pools.values()].map((p) => p.end().catch(() => {})));
  pools.clear();
}

function relations(plan: unknown, found = new Set<string>()) {
  if (Array.isArray(plan)) plan.forEach((p) => relations(p, found));
  else if (plan && typeof plan === "object") {
    for (const [key, value] of Object.entries(plan)) {
      if (key === "Relation Name") found.add(String(value));
      else relations(value, found);
    }
  }
  return found;
}

export async function queryPeople(sql: string): Promise<{ ok: boolean; text: string }> {
  const url = process.env.HEADHUNTER_RESEARCH_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) return { ok: false, text: "The people data is not connected in this environment." };
  try {
    return await readOnly(url, async (q) => {
      const statement = sql.trim().replace(/;+\s*$/, "");
      const plan = await q(`EXPLAIN (VERBOSE, FORMAT JSON) ${statement}`, []);
      const outside = [...relations(plan[0]["QUERY PLAN"])].filter((t) => !TABLES.has(t));
      if (outside.length) return { ok: false, text: `Not run: ${outside.join(", ")} is not available. Tables: ${[...TABLES].join(", ")}.` };
      // Addresses stay with the system. The verbose plan names every column a query reads,
      // and whole-row references (`c.*`) would carry the address along.
      const planText = JSON.stringify(plan[0]["QUERY PLAN"]);
      if (/\bemail\b/i.test(planText) || /[\w"]\.\*/.test(planText)) {
        return { ok: false, text: "Not run: contact details are not available here, and `select *` or a whole-row reference would include them. Name the columns you need." };
      }
      const rows = await q(statement, []);
      const shown = rows.slice(0, MAX_ROWS);
      const lines = shown.map((row, i) => `${i + 1}. ` + Object.entries(row).map(([k, v]) => `${k}: ${cell(v)}`).join(" | "));
      const head = rows.length > MAX_ROWS ? `${rows.length} rows; showing the first ${MAX_ROWS}.` : `${rows.length} rows.`;
      return { ok: true, text: [head, ...lines].join("\n") };
    });
  } catch (error) {
    return { ok: false, text: `Query failed: ${(error as Error).message}` };
  }
}

// The addresses on file for a public profile, used by the system when a person is to be
// approached. They are never shown to the model.
export async function lookupEmail(profile: string): Promise<string[]> {
  const handle = profile.match(/linkedin\.com\/in\/([^/?#\s]+)/i)?.[1];
  if (!handle || !process.env.DATABASE_URL) return [];
  return readPeopleData(async (q) => {
    const rows = await q(
      "select email from public.candid where linkedin_url in ($1, $2, $3, $4) and email is not null and email not in ('', '[]') limit 1",
      [`https://www.linkedin.com/in/${handle}`, `https://www.linkedin.com/in/${handle}/`, `https://linkedin.com/in/${handle}`, `linkedin.com/in/${handle}`],
    );
    return rows.flatMap((r) => addressesIn(String(r.email)));
  });
}

// `candid.email` is text: mostly a JSON array of addresses ("[]" for none), sometimes one
// address or several separated by commas or slashes (12/15: 290k arrays, 17k single, ~50 lists).
export function addressesIn(value: string): string[] {
  let items: string[];
  try {
    const parsed = JSON.parse(value);
    items = (Array.isArray(parsed) ? parsed : [parsed]).map((v) => String(v ?? ""));
  } catch {
    items = value.split(/[\s,;/]+/);
  }
  const shaped = items.map((v) => v.trim().toLowerCase()).filter((v) => /^[^@\s"'<>()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v));
  return [...new Set(shaped)];
}

function cell(value: unknown) {
  if (value === null || value === undefined) return "—";
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "object" ? JSON.stringify(value) : String(value);
  return text.length > CELL ? `${text.slice(0, CELL)}… (${text.length} chars)` : text.replace(/\s+/g, " ");
}

export function dataTools() {
  const query = tool(
    "query_people_db",
    "Run one read-only SQL statement against Harper's people data. The schema and what is fast are described in your instructions.",
    { sql: z.string() },
    async (args) => {
      const result = await queryPeople(args.sql);
      return { content: [{ type: "text" as const, text: result.text }], isError: !result.ok };
    },
  );
  return createSdkMcpServer({ name: "data", alwaysLoad: true, tools: [query] });
}
