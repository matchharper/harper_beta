import "server-only";

import postgres from "postgres";
import { OFFICIAL_JOBS_ONESCREEN_ROLLOUT } from "@/lib/officialJobs/oneScreen";
import { excludedEmailParam } from "@/lib/ops/officialJobsConversion.sql";
import { transactionDatabaseUrl } from "@/lib/server/transactionDatabaseUrl";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import { listAnalyticsExcludedEmails } from "@/lib/testAccounts";
import { LINKEDIN_BOARD_HARPER_SQL } from "./harper.sql";
import { kstDay } from "./model";
import {
  closeProject, markSkippedReportDays, mergeProject, pageGroup, type PageFacts, type SyncInput,
} from "./sync";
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
  const { data, error } = await table().select("key, data");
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
    projects: rows.filter((row) => row.key.startsWith("project:")).map((row) => row.data as BoardProject)
      .sort((a, b) => a.project.localeCompare(b.project)),
    harper: (rows.find((row) => row.key === "harper")?.data as BoardHarper | undefined) ?? null,
    advice: (rows.find((row) => row.key === "advice")?.data as BoardAdvice | undefined) ?? null,
  };
}

/** Which kind of posting each page is, the company behind it, and whether it runs the one-screen A/B. */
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
      group: pageGroup({ roleId: row.role_id, shownAs: row.shown, company: row.company, anonymous: row.anonymous }),
      company: row.role_id ? row.company : null,
      shownAs: row.shown,
      ab: Boolean(row.workspace_id && OFFICIAL_JOBS_ONESCREEN_ROLLOUT.abWorkspaceIds.includes(row.workspace_id) && row.role_status === "active"),
    });
  }
  return out;
}

/** Harper numbers of the pages up to the sync time (harper.sql.ts). */
async function countHarper(slugs: string[], until: string): Promise<BoardHarper> {
  const [row] = await readOnly<{
    daily: Array<[string, string, number, number, number, number, number]>;
    multi_arrivals: Array<Array<[string, string]>>;
    multi_signups: Array<Array<[string, string, number]>>;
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
    multiS: (row?.multi_signups ?? []).map((list) => toIndex(list) as Array<[number, string, number]>),
  };
}

/** Folds one read of the Recruiter screens into the board and recounts the Harper numbers up to that read. */
export async function syncLinkedinJobBoard(input: SyncInput) {
  const current = await readLinkedinJobBoard();
  const byId = new Map(current.projects.map((p) => [p.id, p]));
  const slugs = [...new Set(input.projects.map((p) => p.slug).filter((s): s is string => Boolean(s)))];
  const facts = await readPageFacts(slugs);
  const seen = new Set<string>();
  const projects: BoardProject[] = [];
  for (const item of markSkippedReportDays(input.projects, kstDay(input.observedAt))) {
    seen.add(item.id);
    const existing = byId.get(item.id) ?? null;
    const slug = item.slug === undefined ? existing?.slug ?? null : item.slug;
    projects.push(mergeProject(existing, item, input.observedAt, slug ? facts.get(slug) ?? null : null));
  }
  if (input.complete) {
    for (const p of current.projects) if (!seen.has(p.id)) projects.push(closeProject(p, input.observedAt));
  }
  const allSlugs = [...new Set([...current.projects, ...projects].map((p) => p.slug).filter((s): s is string => Boolean(s)))].sort();
  const harper = await countHarper(allSlugs, input.observedAt);
  const meta: BoardMeta = {
    updatedAt: !current.updatedAt || input.observedAt > current.updatedAt ? input.observedAt : current.updatedAt,
    slots: input.slots === undefined ? current.slots : input.slots,
  };
  await writeRows([
    ...projects.map((p) => ({ key: `project:${p.id}`, data: p })),
    { key: "harper", data: harper },
    { key: "meta", data: meta },
  ]);
  return {
    updatedAt: meta.updatedAt,
    projects: projects.length,
    opened: projects.filter((p) => p.status === "open").length,
    closed: projects.filter((p) => p.status === "closed").map((p) => p.project),
  };
}

/** A new TL;DR, written only when there is something new to say (the screen shows when it was written). */
export async function saveLinkedinJobBoardAdvice(advice: BoardAdvice) {
  await writeRows([{ key: "advice", data: advice }]);
  return { generatedAt: advice.generatedAt };
}
