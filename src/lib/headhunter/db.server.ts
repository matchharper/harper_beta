import "server-only";

import postgres from "postgres";
import { transactionDatabaseUrl } from "@/lib/server/transactionDatabaseUrl";

/**
 * AI 헤드헌터(headhunter/)의 표(headhunter_*)를 웹에서 읽고 쓰는 연결. 실행기(headhunter/src/store.ts)와 같은 표를
 * 쓴다: 웹은 바깥에서 온 것(받은 메일, Slack, 접수, 팀의 답·보류 해제)을 메시지와 사건으로 넣고, 실행기가 그 사건으로
 * 책상을 깨우고 메시지를 보낸다. 표와 열의 뜻은 supabase/migrations/20261214120500_headhunter.sql에 있다.
 * HEADHUNTER_DATABASE_URL이 있으면 그 DB를, 없으면 DATABASE_URL을 쓴다.
 */
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, any>[]>;

let client: ReturnType<typeof postgres> | undefined;

function sql() {
  if (!client) {
    const url = process.env.HEADHUNTER_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("헤드헌터 DB 주소(HEADHUNTER_DATABASE_URL 또는 DATABASE_URL)가 없습니다");
    client = postgres(transactionDatabaseUrl(url), {
      max: 6,
      // 한 연결에 한 번에 하나씩 보낸다. 여러 문장을 겹쳐 보내면 Supabase 중계기(6543)를 지나 큰 답(headhunter_files
      // 전체)이 돌아오지 않고 멈춘다(12/16 운영 DB에서 확인). 타입 선언에 없는 설정이다.
      ...({ max_pipeline: 1 } as object),
      prepare: false,
      connect_timeout: 10,
      idle_timeout: 20,
      connection: { TimeZone: "UTC" },
      ...(/supabase\.(co|com)|pooler\.supabase/i.test(url) ? { ssl: "require" as const } : {}),
      types: {
        // json·jsonb 인자는 호출하는 쪽이 JSON 글로 넘긴다(실행기의 pg와 같은 계약). 기본 직렬화는 그 글을 한 번 더
        // 감싸 배열이 문자열로 저장된다.
        json: { to: 114, from: [114, 3802], serialize: (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x)), parse: (x: string) => JSON.parse(x) },
        numeric: { to: 1700, from: [1700], serialize: String, parse: Number },
        bigint: { to: 20, from: [20], serialize: String, parse: Number },
      },
    });
  }
  return client;
}

export const hhQuery: Query = async (text, params = []) => Array.from(await sql().unsafe(text, params as any[]));

export async function hhTransaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
  return (await sql().begin(async (tx) => work(async (text, params = []) => Array.from(await tx.unsafe(text, params as any[]))))) as T;
}

/** 실행기와 같은 순번으로 만든 id(m123, e124 …). */
export async function nextHeadhunterId(query: Query, prefix: string) {
  const [row] = await query("select nextval('public.headhunter_seq')::text as n");
  return `${prefix}${row.n}`;
}

/** 책상을 깨우는 사건. kind와 from_label은 모델이 읽는 말이다(headhunter/src/render.ts). */
export async function enqueueHeadhunterEvent(
  query: Query,
  ev: { desk: string; kind: "request" | "message" | "note"; from: string; text: string; quiet?: boolean; messageId?: string | null; at?: string },
) {
  const id = await nextHeadhunterId(query, "e");
  const at = ev.at ?? new Date().toISOString();
  await query(
    `insert into public.headhunter_events (id, desk, due_at, kind, from_label, body, quiet, message_id, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, ev.desk, at, ev.kind, ev.from, ev.text, Boolean(ev.quiet), ev.messageId ?? null, at],
  );
  return id;
}

export type InboundMessage = {
  desk: string;
  party: "client" | "person" | "team";
  who: string;
  channel: "email" | "slack" | "team";
  text: string;
  subject?: string | null;
  fromEmail?: string | null;
  to?: string[];
  cc?: string[];
  rfcMessageId?: string | null;
  inReplyTo?: string | null;
  providerId?: string | null;
  dedupeKey?: string | null;
  meta?: Record<string, unknown>;
  at?: string;
};

/**
 * 바깥에서 온 메시지 하나와 그 책상을 깨우는 사건. 같은 dedupeKey(메일 id, Slack 이벤트 id)는 한 번만 들어간다.
 * 이미 들어간 것이면 null.
 */
export async function ingestHeadhunterMessage(query: Query, msg: InboundMessage) {
  const id = await nextHeadhunterId(query, "m");
  const at = msg.at ?? new Date().toISOString();
  const rows = await query(
    `insert into public.headhunter_messages (id, ts, desk, dir, party, who, channel, subject, body, from_email, to_emails, cc_emails,
       rfc_message_id, in_reply_to, provider_id, dedupe_key, meta)
     values ($1, $2, $3, 'in', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     on conflict (dedupe_key) where dedupe_key is not null do nothing returning id`,
    [
      id, at, msg.desk, msg.party, msg.who, msg.channel, msg.subject ?? null, msg.text, msg.fromEmail ?? null, msg.to ?? [], msg.cc ?? [],
      msg.rfcMessageId ?? null, msg.inReplyTo ?? null, msg.providerId ?? null, msg.dedupeKey ?? null, JSON.stringify(msg.meta ?? {}),
    ],
  );
  if (!rows.length) return null;
  // 팀이 쓴 말은 동료의 메모로, 그 밖의 사람이 쓴 말은 바깥의 자료로 읽힌다.
  await enqueueHeadhunterEvent(query, {
    desk: msg.desk, kind: msg.party === "team" ? "note" : "message", from: msg.party === "team" ? "the Harper team" : msg.who,
    text: msg.text, messageId: id, at,
  });
  return id;
}

/** 검색 id: 회사 이름에서 만든 짧은 이름, 겹치면 순번을 붙인다(headhunter/src/store.ts slug와 같다). */
export function headhunterSlug(text: string) {
  return text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
