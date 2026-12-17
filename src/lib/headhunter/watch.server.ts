import "server-only";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hhQuery, type Query } from "./db.server";
import { stepLabel } from "./stepLabel";

/**
 * 점검 화면(/ops/headhunter/watch)이 읽는 것. 회사·역할(건), 사람, 메시지, 깨우기, 파일을 한 번에 가져와 화면이
 * 단위별로 묶는다. 쓰지 않는다. 실제 건은 헤드헌터 DB에서, 개발 중에는 headhunter/workspace의 가상 세계와 시험
 * 저장소도 같은 모양으로 읽는다.
 */

type Row = Record<string, any>;

const tryRows = async (q: Query, text: string, params: unknown[] = []) => {
  try {
    return await q(text, params);
  } catch {
    // 오래된 가상 세계에는 뒤에 생긴 표(문서·통화·ledger)가 없다.
    return [];
  }
};

const clip = (s: unknown, n: number) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * 깨우기 기록(steps)은 세션 기록이 붙으면 한 번에 수백 KB다. 목록에 필요한 것(도구 이름, 누가, 언제, 이름표에 쓰는
 * 입력 몇 칸, 결과의 실패 여부)만 DB 안에서 골라 가져온다. 글 전체는 깨우기를 열 때 watchWake가 읽는다.
 */
const INPUT_KEYS = ["query", "url", "command", "description", "prompt", "name", "brief", "question", "subject", "text", "person", "kind", "answer", "note", "desk", "when", "at", "file_path", "path"];
const STEPS_BRIEF = `(
  select coalesce(jsonb_agg(
    case when s->>'type' = 'tool' then jsonb_build_object(
      'type', 'tool', 'name', s->>'name', 'by', s->'by', 'at', s->'at',
      'input', jsonb_strip_nulls(jsonb_build_object(
        ${INPUT_KEYS.map((k) => `'${k}', left(s->'input'->>'${k}', 400)`).join(", ")},
        'words', s->'input'->'words',
        'people', (select jsonb_agg(jsonb_build_object('name', p->>'name')) from jsonb_array_elements(case when jsonb_typeof(s->'input'->'people') = 'array' then s->'input'->'people' else '[]'::jsonb end) p),
        'placings', (select jsonb_agg(jsonb_build_object('criterion', p->>'criterion', 'n', jsonb_array_length(p->'people'))) from jsonb_array_elements(case when jsonb_typeof(s->'input'->'placings') = 'array' then s->'input'->'placings' else '[]'::jsonb end) p)
      )))
    else jsonb_build_object('type', 'result', 'name', s->>'name', 'by', s->'by', 'error', s->'error') end
    order by i), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(w.steps) = 'array' then w.steps else '[]'::jsonb end) with ordinality as t(s, i)
  where s->>'type' in ('tool', 'result') and coalesce(s->>'name', '') not in ('Read', 'Glob', 'Grep', 'LS', 'ToolSearch', 'TodoWrite')
)`;

export async function watchSnapshot(q: Query = hhQuery) {
  const [searches, people, links, messages, ledger, files, history, wakes, docs, calls] = await Promise.all([
    q("select id, company, contacts, origin, created_at, closed_at, suppressed_at from public.headhunter_searches order by created_at desc"),
    q("select id, name, emails, refs, created_at, suppressed_at, suppressed_reason, talent_id from public.headhunter_people order by created_at"),
    q("select search_id, person_id, opened_at, consent from public.headhunter_links order by opened_at"),
    q(
      // opened_at은 뒤에 생긴 칸이라 오래된 세계에는 없다. 없으면 null로 읽힌다.
      `select id, ts, desk, dir, party, who, channel, subject, body, wake_id, delivery, delivery_detail, intro_for, to_emails, cc_emails, released_by, meta,
              to_jsonb(m)->>'opened_at' as opened_at
         from public.headhunter_messages m order by ts, id`,
    ),
    tryRows(q, "select id, at, search_id, person_id, ref, name, kind, body, forecast, message_id, wake_id from public.headhunter_ledger order by at, id"),
    q("select path, body, updated_at, wake_id from public.headhunter_files order by path"),
    q("select path, count(*)::int as n, array_agg(distinct wake_id) filter (where wake_id is not null) as wakes from public.headhunter_file_history group by path"),
    q(`select id, desk, at, started_at, finished_at, ended, turns, conclusion, events, ${STEPS_BRIEF} as steps from public.headhunter_wakes w order by started_at, id`),
    tryRows(q, "select id, desk, title, version, updated_by, updated_at from public.headhunter_docs order by updated_at"),
    tryRows(
      q,
      "select id, desk, with_whom, goal, minutes, planned_at, status, started_at, ended_at, end_reason, transcript, created_at from public.headhunter_calls order by created_at",
    ),
  ]);
  const versions = new Map(history.map((h) => [h.path, h]));
  const [opens] = await q(
    "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'headhunter_messages' and column_name = 'opened_at') as tracked",
  );
  return {
    opensTracked: Boolean(opens?.tracked),
    searches,
    people,
    links,
    messages,
    ledger,
    files: files.map((f) => ({ ...f, versions: versions.get(f.path)?.n ?? 0, wakes: [...new Set([f.wake_id, ...(versions.get(f.path)?.wakes ?? [])].filter(Boolean))] })),
    docs,
    calls,
    wakes: wakes.map((w: Row) => {
      const steps: Row[] = Array.isArray(w.steps) ? w.steps : [];
      return {
        id: w.id,
        desk: w.desk,
        at: w.at,
        started_at: w.started_at,
        finished_at: w.finished_at,
        ended: w.ended,
        conclusion: w.conclusion,
        events: (Array.isArray(w.events) ? w.events : []).map((e: Row) => ({ kind: e.kind, from: e.from, text: clip(e.text, 600), messageId: e.messageId })),
        steps: steps
          .map((s, i) => ({ s, i }))
          .filter(({ s }) => s.type === "tool")
          .map(({ s, i }) => {
            const result = steps.slice(i + 1).find((r) => r.type === "result" && r.name === s.name && (r.by ?? null) === (s.by ?? null));
            return {
              name: String(s.name ?? "").replace("mcp__harper__", ""),
              label: clip(stepLabel(s), 300),
              // 저장한 사람은 후보 목록에 이름 그대로 쓴다(이름 안에 쉼표가 있을 수 있다).
              ...(s.name === "mcp__harper__save_people" && Array.isArray(s.input?.people) ? { names: s.input.people.map((p: Row) => String(p.name ?? "")) } : {}),
              by: s.by ?? null,
              at: s.at ?? null,
              error: Boolean(result?.error),
            };
          }),
      };
    }),
  };
}

/** 깨우기 하나를 통째로: 읽은 입력, 쓴 도구와 결과, 결론. */
export async function watchWake(q: Query = hhQuery, id: string) {
  const [w] = await q("select * from public.headhunter_wakes where id = $1", [id]);
  return w ?? null;
}

/** 한 건의 기준에 사람들이 어디 서 있는지. 잰 것을 모두, 오래된 것부터. 300명이면 수백 KB라 평가표를 열 때만 읽는다. */
export async function watchScores(q: Query = hhQuery, search: string) {
  return tryRows(q, "select at, ref, name, criterion, scale, score, reason, basis from public.headhunter_scores where search_id = $1 order by id", [search]);
}

/** 파일의 지난 글. */
export async function watchFileHistory(q: Query = hhQuery, filePath: string) {
  return q("select body, replaced_at, wake_id from public.headhunter_file_history where path = $1 order by id desc limit 50", [filePath]);
}

// ── 개발 중에 가상 세계와 시험 저장소 읽기 ─────────────────────────────────────────────

const WORKSPACE = path.resolve(process.cwd(), "headhunter", "workspace");

export function localWorlds() {
  if (process.env.NODE_ENV === "production" || !fs.existsSync(WORKSPACE)) return [];
  return fs
    .readdirSync(WORKSPACE)
    .filter((name) => fs.existsSync(path.join(WORKSPACE, name, "db", "PG_VERSION")))
    .map((name) => ({ name, updatedAt: fs.statSync(path.join(WORKSPACE, name, "db")).mtime.toISOString() }));
}

type Lite = { query: (text: string, params?: unknown[]) => Promise<{ rows: Row[] }>; close: () => Promise<void> };
const opened = new Map<string, { lite: Lite; at: number; dir: string }>();

/**
 * 실행기가 쓰는 중일 수 있으니 세계의 DB 폴더를 복사해서 연다. headhunter 패키지의 PGlite로 열어야 그 폴더를 만든
 * 판과 맞는다. 15초 안에 다시 읽으면 열어 둔 복사본을 쓴다.
 */
export async function worldQuery(world: string): Promise<Query> {
  if (process.env.NODE_ENV === "production") throw new Error("가상 세계는 개발 서버에서만 읽습니다");
  if (!localWorlds().some((w) => w.name === world)) throw new Error(`세계 ${world}가 없습니다`);
  const cached = opened.get(world);
  if (cached && Date.now() - cached.at < 15_000) return async (text, params = []) => (await cached.lite.query(text, params)).rows;
  if (cached) {
    opened.delete(world);
    await cached.lite.close().catch(() => {});
    fs.rmSync(cached.dir, { recursive: true, force: true });
  }
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), `hh-watch-${world}-`));
  fs.cpSync(path.join(WORKSPACE, world, "db"), copy, { recursive: true });
  fs.rmSync(path.join(copy, "postmaster.pid"), { force: true });
  const entry = path.resolve(process.cwd(), "headhunter", "node_modules", "@electric-sql", "pglite", "dist", "index.js");
  const { PGlite } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(entry).href);
  const lite: Lite = await PGlite.create(copy);
  opened.set(world, { lite, at: Date.now(), dir: copy });
  return async (text, params = []) => (await lite.query(text, params)).rows;
}
