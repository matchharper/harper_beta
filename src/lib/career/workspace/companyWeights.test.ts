/**
 * company_weights.md: a company is lowered only in a run without the person, and a row removed puts it back in any run.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { WorkspaceScope } from "./types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

type Row = Record<string, any>;
const USER = "00000000-0000-4000-a000-000000000001";
const ACME = "00000000-0000-4000-c000-000000000001";

/** Just enough of PostgREST for the weights table and a company lookup by ID. */
function fakeAdmin(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let action: "select" | "delete" | "upsert" = "select";
    let patch: Row | null = null;
    const rows = () => (tables[table] ??= []);
    const run = () => {
      if (action === "delete") {
        tables[table] = rows().filter(row => !filters.every(filter => filter(row)));
        return { data: null, error: null };
      }
      if (action === "upsert") {
        const existing = rows().find(row => row.talent_id === patch!.talent_id && row.company_workspace_id === patch!.company_workspace_id);
        if (existing) Object.assign(existing, patch);
        else rows().push({ id: `00000000-0000-4000-b000-00000000000${rows().length + 1}`, created_at: patch!.updated_at, ...patch });
        return { data: null, error: null };
      }
      const data = rows().filter(row => filters.every(filter => filter(row))).map(row => ({
        ...row, company: (tables.company_workspace ?? []).find(company => company.company_workspace_id === row.company_workspace_id) ?? null,
      }));
      return { data, error: null };
    };
    const query: any = {
      select: () => query,
      delete: () => { action = "delete"; return query; },
      upsert: (value: Row) => { action = "upsert"; patch = value; return query; },
      eq: (column: string, value: unknown) => { filters.push(row => String(row[column]) === String(value)); return query; },
      order: () => query,
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  };
  return { from } as unknown as TalentAdminClient;
}

async function session(tables: Record<string, Row[]>, runKind: "chat" | "background") {
  const { WorkspaceSession, OffloadStore } = await import("./index");
  const scope: WorkspaceScope = { admin: fakeAdmin(tables), userId: USER, locale: "ko", timeZone: "Asia/Seoul", runKind, provenance: { externalRead: false, sourceRefs: [] }, deps: {} };
  return new WorkspaceSession(scope, { offloads: new OffloadStore("reply-1") });
}

test("a company is lowered in a run without them, read back, and put back by removing its row in a conversation", async () => {
  const tables: Record<string, Row[]> = {
    talent_company_weights: [],
    company_workspace: [{ company_workspace_id: ACME, company_name: "Acme", private_to_talent_id: null }],
  };
  const row = `Acme (company ${ACME})\n  weight: 0.5\n  reason: they turned down Acme's last two postings`;

  const chat = await session(tables, "chat");
  await chat.read({ path: "company_weights.md" });
  assert.match(await chat.edit({ path: "company_weights.md", edits: [{ old: "", new: row }] }), /only in a run without them/);
  assert.equal(tables.talent_company_weights.length, 0);

  const background = await session(tables, "background");
  await background.read({ path: "company_weights.md" });
  const saved = await background.edit({ path: "company_weights.md", edits: [{ old: "", new: row }] });
  assert.match(saved, /Acme: weight 0\.5/);
  assert.deepEqual(tables.talent_company_weights.map(({ company_workspace_id, weight, reason }) => ({ company_workspace_id, weight, reason })),
    [{ company_workspace_id: ACME, weight: 0.5, reason: "they turned down Acme's last two postings" }]);
  assert.match(await background.edit({ path: "company_weights.md", edits: [{ old: "weight: 0.5", new: "weight: 1.5" }] }), /above 0 and below 1/);

  const later = await session(tables, "chat");
  const text = await later.read({ path: "company_weights.md" });
  assert.match(text, /Acme \(company 00000000-0000-4000-c000-000000000001\)/);
  const marker = /\[(w[0-9a-f]{8})[^\]]*\][^\n]*\n[^\n]*\n[^\n]*reason[^\n]*/.exec(text.replace(/^\s*\d+\t/gm, ""))![0];
  const put = await later.edit({ path: "company_weights.md", edits: [{ old: marker, new: "" }] });
  assert.match(put, /put back at full weight: Acme/);
  assert.equal(tables.talent_company_weights.length, 0);
});
