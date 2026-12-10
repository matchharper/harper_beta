import "server-only";

import postgres from "postgres";
import { OFFICIAL_JOBS_ONESCREEN_AB_WORKSPACE_IDS } from "@/lib/ops/jobsOneScreenExperiment";
import { excludedEmailParam } from "@/lib/ops/officialJobsConversion.sql";
import { transactionDatabaseUrl } from "@/lib/server/transactionDatabaseUrl";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import { listAnalyticsExcludedEmails } from "@/lib/testAccounts";
import { LINKEDIN_BOARD_HARPER_SQL } from "./harper.sql";
import { legacyReadAt } from "./model";
import { foldRead, normalizeSlug, type PageFacts, type SyncInput } from "./sync";
import type {
  BoardAdvice, BoardDocument, BoardHarper, BoardMeta, BoardProject, HarperDay,
} from "./types";

// 링크드인 공고 현황 rows (ops_linkedin_job_board): `project:<id>`, `meta`, `harper`, `advice`. The server (service role)
// alone reads and writes them; a sync from the Recruiter screens is the only writer of LinkedIn numbers.

type Row = { key: string; data: unknown; updated_at?: string };
type QueryResult<T> = PromiseLike<{ data: T; error: { message?: string } | null }>;
type Table = {
  select: (columns: string) => QueryResult<Row[] | null>;
  upsert: (values: Row[]) => QueryResult<null>;
};

function table() {
  const admin = getTalentSupabaseAdmin() as unknown as { from: (name: string) => Table };
  return admin.from("ops_linkedin_job_board");
}

let client: ReturnType<typeof postgres> | null = null;

/**
 * Read-only SQL for the Harper side (PostgREST cannot express the joins). The count takes about 9 seconds over all
 * pages, so it gets 60; it runs once per sync, not when the screen opens.
 */
async function readOnly<T>(query: string, parameters: string[]): Promise<T[]> {
  if (!client) {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) throw new Error("링크드인 공고 현황의 Harper 숫자를 셀 DB 주소가 없어요.");
    client = postgres(transactionDatabaseUrl(databaseUrl), {
      connect_timeout: 10,
      idle_timeout: 20,
      max: 1,
      prepare: false,
      ...(/supabase\.(co|com)|pooler\.supabase/i.test(databaseUrl) ? { ssl: "require" as const } : {}),
    });
  }
  const rows = await client.begin("read only", async (sql) => {
    await sql.unsafe("set local statement_timeout = '60s'");
    return sql.unsafe(query, parameters);
  });
  return rows as unknown as T[];
}

async function readRows() {
  const { data, error } = await table().select("key, data, updated_at");
  if (error) throw new Error(`링크드인 공고 현황을 읽지 못했어요: ${error.message ?? "unknown"}`);
  return data ?? [];
}

async function writeRows(rows: Row[]) {
  if (!rows.length) return;
  const now = new Date().toISOString();
  const { error } = await table().upsert(rows.map((row) => ({ ...row, updated_at: now })));
  if (error) throw new Error(`링크드인 공고 현황을 저장하지 못했어요: ${error.message ?? "unknown"}`);
}

export async function readLinkedinJobBoard(): Promise<BoardDocument> {
  const rows = await readRows();
  const meta = (rows.find((row) => row.key === "meta")?.data ?? {}) as Partial<BoardMeta>;
  return {
    updatedAt: meta.updatedAt ?? null,
    slots: meta.slots ?? null,
    projects: rows.filter((row) => row.key.startsWith("project:"))
      .map((row) => {
        const project = row.data as BoardProject;
        return project.readAt === undefined ? { ...project, readAt: legacyReadAt(project, row.updated_at, meta.updatedAt) } : project;
      })
      .sort((a, b) => a.project.localeCompare(b.project)),
    listAt: meta.listAt ?? null,
    missed: meta.missed ?? null,
    harper: (rows.find((row) => row.key === "harper")?.data as BoardHarper | undefined) ?? null,
    advice: (rows.find((row) => row.key === "advice")?.data as BoardAdvice | undefined) ?? null,
  };
}

/** Which kind of posting each page is, the company behind it, and whether it was in the one-screen A/B (ended 12/10). */
async function readPageFacts(slugs: string[]): Promise<Map<string, PageFacts>> {
  const out = new Map<string, PageFacts>();
  if (!slugs.length) return out;
  const rows = await readOnly<{
    slug: string; shown: string | null; role_id: string | null; company: string | null; workspace_id: string | null;
    anonymous: boolean | null; role_status: string | null;
  }>(
    `select j.slug, j.company_name as shown, j.role_id::text as role_id, w.company_name as company,
       r.company_workspace_id::text as workspace_id, i.is_anonymous as anonymous, r.status as role_status
     from public.official_jobs j
     left join public.company_roles r on r.role_id = j.role_id
     left join public.company_workspace w on w.company_workspace_id = r.company_workspace_id
     left join public.company_internal_roles i on i.role_id = j.role_id
     where j.slug = any(string_to_array($1::text, ','))`,
    [slugs.join(",")],
  );
  for (const row of rows) {
    out.set(row.slug, {
      roleId: row.role_id,
      company: row.company,
      shownAs: row.shown,
      anonymous: row.anonymous,
      ab: Boolean(row.workspace_id && OFFICIAL_JOBS_ONESCREEN_AB_WORKSPACE_IDS.includes(row.workspace_id) && row.role_status === "active"),
    });
  }
  return out;
}

/** Harper numbers of the pages up to the sync time (harper.sql.ts). */
async function countHarper(slugs: string[], until: string): Promise<BoardHarper> {
  const [row] = await readOnly<{
    daily: Array<[string, string, number, number, number, number, number]>;
    multi_arrivals: Array<Array<[string, string]>>;
    multi_signups: Array<Array<[string, string, number, number]>>;
  }>(LINKEDIN_BOARD_HARPER_SQL, [`{${slugs.map((s) => `"${s.replace(/"/g, "")}"`).join(",")}}`, excludedEmailParam(await listAnalyticsExcludedEmails()), until]);
  const index = new Map(slugs.map((s, i) => [s, i]));
  const pages: BoardHarper["pages"] = {};
  for (const [slug, d, a, s, m, q, qm] of row?.daily ?? []) {
    (pages[slug] ??= {})[d] = [a, s, m, q, qm] as HarperDay;
  }
  const toIndex = <T extends [string, ...unknown[]]>(list: T[]) =>
    list.filter((x) => index.has(x[0])).map((x) => [index.get(x[0])!, ...x.slice(1)]);
  return {
    asOf: until,
    slugs,
    pages,
    multiA: (row?.multi_arrivals ?? []).map((list) => toIndex(list) as Array<[number, string]>),
    multiS: (row?.multi_signups ?? []).map((list) => toIndex(list) as Array<[number, string, number, number]>),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An apply link may point at /jobs/<official job id>; Harper serves it at /jobs/<slug>, and the board counts by slug. */
async function slugsOfJobIds(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const rows = await readOnly<{ id: string; slug: string | null }>(
    `select j.id::text as id, j.slug from public.official_jobs j where j.id::text = any(string_to_array($1::text, ','))`,
    [ids.map((id) => id.toLowerCase()).join(",")],
  );
  for (const row of rows) if (row.slug) out.set(row.id, row.slug);
  return out;
}

/**
 * Folds one read of the Recruiter screens into the board and recounts the Harper numbers up to that read. Days the
 * report skipped are judged over the whole board after the merge, and any row they change is written too, so a read of
 * a few projects can neither mark a quiet day skipped nor turn a skipped day back into a 0.
 */
export async function syncLinkedinJobBoard(input: SyncInput) {
  const current = await readLinkedinJobBoard();
  const read = input.projects.map((item) => (item.slug === undefined ? item : { ...item, slug: normalizeSlug(item.slug) }));
  const jobIds = await slugsOfJobIds([...new Set(read.map((p) => p.slug).filter((s): s is string => Boolean(s && UUID.test(s))))]);
  const items = read.map((item) => (item.slug && jobIds.has(item.slug.toLowerCase()) ? { ...item, slug: jobIds.get(item.slug.toLowerCase())! } : item));
  const slugs = [...new Set(items.map((p) => p.slug).filter((s): s is string => Boolean(s)))];
  const facts = await readPageFacts(slugs);
  const fold = foldRead(current.projects, items, input, (slug) => facts.get(slug) ?? null);
  const allSlugs = [...new Set(fold.board.map((p) => p.slug).filter((s): s is string => Boolean(s)))].sort();
  const harper = await countHarper(allSlugs, input.observedAt);
  const meta: BoardMeta = {
    updatedAt: !current.updatedAt || input.observedAt > current.updatedAt ? input.observedAt : current.updatedAt,
    slots: input.slots === undefined ? current.slots : input.slots,
    listAt: input.complete && (!current.listAt || input.observedAt > current.listAt) ? input.observedAt : current.listAt ?? null,
    missed: input.missed ? { at: input.observedAt, list: input.missed } : current.missed ?? null,
  };
  await writeRows([
    ...fold.rows.map((p) => ({ key: `project:${p.id}`, data: p })),
    { key: "harper", data: harper },
    { key: "meta", data: meta },
  ]);
  return {
    updatedAt: meta.updatedAt,
    projects: fold.seen.size,
    opened: [...fold.seen].filter((id) => fold.board.find((p) => p.id === id)?.status === "open").length,
    closed: fold.closed,
    skippedDays: fold.skipped,
  };
}

/** A new TL;DR (a press of 업데이트 하기 writes it from the saved numbers; the screen shows when it was written). */
export async function saveLinkedinJobBoardAdvice(advice: BoardAdvice) {
  await writeRows([{ key: "advice", data: advice }]);
  return { generatedAt: advice.generatedAt };
}

/** The last TL;DR that could not be written, and why (`advice_failure`, for looking into it; the screen does not read it). */
export async function saveLinkedinJobBoardAdviceFailure(failure: { at: string; message: string; ms: number }) {
  await writeRows([{ key: "advice_failure", data: failure }]);
}
