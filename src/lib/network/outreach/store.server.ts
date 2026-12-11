import "server-only";

import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import {
  EVENT_TYPES, readThreadDraft, type NetworkEvent, type NetworkEventType, type NetworkPost, type NetworkThread, type ThreadDraft, type ThreadOrigin,
} from "./types";

/**
 * /network 대화 기록의 읽기·쓰기(network_posts · network_threads · network_events). service role로만 접근한다.
 * 새 테이블이라 생성된 DB 타입에 아직 없다. 그래서 타입 없는 client로 읽고, 줄마다 아래 함수로 모양을 맞춘다.
 */
const db = () => getSupabaseAdmin() as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const UNIQUE_VIOLATION = "23505";

function toThread(row: Row): NetworkThread {
  return {
    id: String(row.id), email: String(row.email), name: text(row.name), company: text(row.company),
    origin: row.origin === "outreach" ? "outreach" : "request", postId: text(row.post_id), code: text(row.code),
    draft: readThreadDraft(row.draft), replyToken: String(row.reply_token), status: String(row.status ?? "active"), note: text(row.note),
    teamNext: text(row.team_next), teamNextAt: text(row.team_next_at),
    slackTs: text(row.slack_ts), firstSentAt: text(row.first_sent_at), openedAt: text(row.opened_at), visitedAt: text(row.visited_at),
    ctaAt: text(row.cta_at), submittedAt: text(row.submitted_at), repliedAt: text(row.replied_at), stoppedAt: text(row.stopped_at),
    lastEventAt: String(row.last_event_at), createdAt: String(row.created_at),
  };
}

function toEvent(row: Row): NetworkEvent {
  const type = (EVENT_TYPES as readonly string[]).includes(String(row.type)) ? (row.type as NetworkEventType) : "error";
  const meta = row.meta && typeof row.meta === "object" && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {};
  return { id: String(row.id), threadId: String(row.thread_id), type, subject: text(row.subject), body: text(row.body), meta, createdAt: String(row.created_at) };
}

function toPost(row: Row): NetworkPost {
  const flag = (value: unknown) => (typeof value === "boolean" ? value : null);
  return {
    id: String(row.id), url: String(row.url), authorName: text(row.author_name), authorHeadline: text(row.author_headline),
    authorUrl: text(row.author_url), content: String(row.content ?? ""), postedAt: text(row.posted_at), searchQuery: text(row.search_query),
    seeksPeople: flag(row.seeks_people), category: text(row.category), poster: text(row.poster), organization: text(row.organization),
    roles: text(row.roles), location: text(row.location), korea: flag(row.korea), summary: text(row.summary),
    emails: Array.isArray(row.emails) ? row.emails.filter((email): email is string => typeof email === "string") : [],
    createdAt: String(row.created_at),
  };
}

const nowIso = () => new Date().toISOString();

/** 추측할 수 없는 소문자·숫자 토큰(답장 주소용 32자, 링크 코드용 11자). */
export const newReplyToken = () => randomBytes(16).toString("hex");
export const newThreadCode = () => `n${randomBytes(8).toString("hex").slice(0, 11)}`;

// ---------------------------------------------------------------------------------------------------------------
// Threads

export async function createThread(input: {
  email: string; name?: string | null; company?: string | null; origin: ThreadOrigin; postId?: string | null;
  code?: string | null; draft?: ThreadDraft | null; note?: string | null; sentBy?: string | null;
}): Promise<NetworkThread> {
  const { data, error } = await db().from("network_threads").insert({
    email: input.email.trim().toLowerCase(), name: input.name?.trim() || null, company: input.company?.trim() || null,
    origin: input.origin, post_id: input.postId ?? null, code: input.code ?? null, draft: input.draft ?? null,
    note: input.note?.trim() || null, sent_by: input.sentBy ?? null, reply_token: newReplyToken(),
  }).select("*").single();
  if (error) throw error;
  return toThread(data as Row);
}

async function oneThread(column: "id" | "code" | "reply_token", value: string): Promise<NetworkThread | null> {
  const { data, error } = await db().from("network_threads").select("*").eq(column, value).maybeSingle();
  if (error) throw error;
  return data ? toThread(data as Row) : null;
}

export const getThread = (id: string) => oneThread("id", id);
export const getThreadByCode = (code: string) => oneThread("code", code);
export const getThreadByReplyToken = (token: string) => oneThread("reply_token", token);

/** 이 주소와의 가장 최근 대화(주소는 대소문자를 가리지 않는다). */
export async function latestThreadByEmail(email: string): Promise<NetworkThread | null> {
  const { data, error } = await db().from("network_threads").select("*").ilike("email", email.trim().toLowerCase().replace(/[\\%_]/g, "\\$&"))
    .order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] ? toThread(data[0] as Row) : null;
}

export async function threadsForPosts(postIds: readonly string[]): Promise<NetworkThread[]> {
  if (!postIds.length) return [];
  const { data, error } = await db().from("network_threads").select("*").in("post_id", [...postIds]);
  if (error) throw error;
  return (data ?? []).map((row) => toThread(row as Row));
}

/** 대화 목록. teamTurn이면 팀이 답할 차례인 대화만, 오래 기다린 것부터. */
export async function listThreads(args: { limit: number; offset: number; teamTurn?: boolean }): Promise<{ threads: NetworkThread[]; total: number }> {
  let query = db().from("network_threads").select("*", { count: "exact" });
  query = args.teamTurn
    ? query.not("team_next", "is", null).order("team_next_at", { ascending: true })
    : query.order("last_event_at", { ascending: false });
  const { data, error, count } = await query.range(args.offset, args.offset + args.limit - 1);
  if (error) throw error;
  return { threads: (data ?? []).map((row) => toThread(row as Row)), total: count ?? 0 };
}

export async function countTeamTurn(): Promise<number> {
  const { count, error } = await db().from("network_threads").select("id", { count: "exact", head: true }).not("team_next", "is", null);
  if (error) throw error;
  return count ?? 0;
}

type ThreadPatch = Partial<{
  email: string; name: string | null; company: string | null; note: string | null; status: string; slack_ts: string;
  stopped_at: string; last_event_at: string; team_next: string | null; team_next_at: string | null;
}>;

export async function updateThread(id: string, patch: ThreadPatch): Promise<void> {
  const { error } = await db().from("network_threads").update({ ...patch, updated_at: nowIso() }).eq("id", id);
  if (error) throw error;
}

export type ThreadStamp = "first_sent_at" | "opened_at" | "visited_at" | "cta_at" | "submitted_at" | "replied_at";

/** 목록에 보이는 '처음 일어난 때'. 이미 적힌 칸은 바꾸지 않는다. 처음 적었으면 true. */
export async function stampThread(id: string, column: ThreadStamp, at = nowIso()): Promise<boolean> {
  const { data, error } = await db().from("network_threads").update({ [column]: at, updated_at: nowIso() }).eq("id", id).is(column, null).select("id");
  if (error) throw error;
  return Boolean(data?.length);
}

/** Slack 묶음의 첫 글 ts를 한 번만 적는다. 다른 실행이 먼저 적었으면 그 값을 돌려준다. */
export async function claimSlackTs(id: string, ts: string): Promise<string> {
  const { data, error } = await db().from("network_threads").update({ slack_ts: ts, updated_at: nowIso() }).eq("id", id).is("slack_ts", null).select("id");
  if (error) throw error;
  if (data?.length) return ts;
  return (await getThread(id))?.slackTs ?? ts;
}

// ---------------------------------------------------------------------------------------------------------------
// Events

export async function listEvents(threadId: string): Promise<NetworkEvent[]> {
  const { data, error } = await db().from("network_events").select("*").eq("thread_id", threadId).order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => toEvent(row as Row));
}

/**
 * 대화에 한 줄을 더한다. dedupeKey가 같은 줄이 이미 있으면 더하지 않고 그 줄을 돌려준다(inserted: false):
 * 다시 시도된 답장 job이나 다시 온 webhook이 같은 일을 두 번 적지 않게 하는 경계다.
 */
export async function addEvent(input: {
  threadId: string; type: NetworkEventType; subject?: string | null; body?: string | null; meta?: Record<string, unknown>;
  dedupeKey?: string | null;
}): Promise<{ event: NetworkEvent; inserted: boolean }> {
  const { data, error } = await db().from("network_events").insert({
    thread_id: input.threadId, type: input.type, subject: input.subject ?? null, body: input.body ?? null,
    meta: input.meta ?? {}, dedupe_key: input.dedupeKey ?? null,
  }).select("*").single();
  if (error) {
    if (error.code !== UNIQUE_VIOLATION || !input.dedupeKey) throw error;
    const existing = await db().from("network_events").select("*").eq("dedupe_key", input.dedupeKey).single();
    if (existing.error) throw existing.error;
    return { event: toEvent(existing.data as Row), inserted: false };
  }
  await updateThread(input.threadId, { last_event_at: nowIso() });
  return { event: toEvent(data as Row), inserted: true };
}

export async function setEventMeta(id: string, meta: Record<string, unknown>): Promise<void> {
  const { error } = await db().from("network_events").update({ meta }).eq("id", id);
  if (error) throw error;
}

/** Resend 메일 id로 보낸 메일 한 줄을 찾는다(열람·반송 webhook). */
export async function findSentMail(resendId: string): Promise<NetworkEvent | null> {
  const { data, error } = await db().from("network_events").select("*").eq("type", "mail_out").eq("meta->>resendId", resendId).limit(1);
  if (error) throw error;
  return data?.[0] ? toEvent(data[0] as Row) : null;
}

/** 이 대화에 같은 종류의 줄이 `since` 뒤에 있는지(방문·버튼 기록을 새로고침마다 쌓지 않으려는 것). */
export async function hasRecentEvent(threadId: string, type: NetworkEventType, since: string): Promise<boolean> {
  const { data, error } = await db().from("network_events").select("id").eq("thread_id", threadId).eq("type", type).gte("created_at", since).limit(1);
  if (error) throw error;
  return Boolean(data?.length);
}

/** `since` 뒤에 들어온 /network 제출 수: 이 주소로, 그리고 이 접속지(meta.ip, 주소를 그대로 두지 않은 해시)에서. */
export async function countRecentForms(args: { email: string; emailSince: string; ip: string | null; ipSince: string }): Promise<{ email: number; ip: number }> {
  const forms = () => db().from("network_events").select("id", { count: "exact", head: true }).eq("type", "form");
  const [byEmail, byIp] = await Promise.all([
    forms().eq("meta->>email", args.email).gte("created_at", args.emailSince),
    args.ip ? forms().eq("meta->>ip", args.ip).gte("created_at", args.ipSince) : null,
  ]);
  if (byEmail.error) throw byEmail.error;
  if (byIp?.error) throw byIp.error;
  return { email: byEmail.count ?? 0, ip: byIp?.count ?? 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Posts

export type PostInput = {
  url: string; authorName: string | null; authorHeadline: string | null; authorUrl: string | null; content: string;
  postedAt: string | null; searchQuery: string | null; emails: string[];
};

/** 처음 보는 글만 더한다(글 주소가 키). 더해진 글을 돌려준다. */
export async function insertNewPosts(posts: readonly PostInput[]): Promise<NetworkPost[]> {
  if (!posts.length) return [];
  const { data, error } = await db().from("network_posts").upsert(posts.map((post) => ({
    url: post.url, author_name: post.authorName, author_headline: post.authorHeadline, author_url: post.authorUrl,
    content: post.content, posted_at: post.postedAt, search_query: post.searchQuery, emails: post.emails,
  })), { onConflict: "url", ignoreDuplicates: true }).select("*");
  if (error) throw error;
  return (data ?? []).map((row) => toPost(row as Row));
}

type PostPatch = Partial<{
  seeks_people: boolean; category: string; poster: string; organization: string | null; roles: string | null;
  location: string | null; korea: boolean; summary: string | null; emails: string[]; email_lookup: Record<string, unknown>;
}>;

export async function updatePost(id: string, patch: PostPatch): Promise<void> {
  const { error } = await db().from("network_posts").update({ ...patch, updated_at: nowIso() }).eq("id", id);
  if (error) throw error;
}

export async function getPost(id: string): Promise<NetworkPost | null> {
  const { data, error } = await db().from("network_posts").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toPost(data as Row) : null;
}

export type PostFilter = {
  category?: string | null; poster?: string | null; korea?: boolean | null; hasEmail?: boolean | null; q?: string | null;
  limit: number; offset: number;
};

/** 사람을 찾는 글만, 최근 글부터. */
export async function listPosts(filter: PostFilter): Promise<{ posts: NetworkPost[]; total: number }> {
  let query = db().from("network_posts").select("*", { count: "exact" }).eq("seeks_people", true);
  if (filter.category) query = query.eq("category", filter.category);
  if (filter.poster) query = query.eq("poster", filter.poster);
  if (filter.korea != null) query = query.eq("korea", filter.korea);
  if (filter.hasEmail === true) query = query.neq("emails", "{}");
  if (filter.hasEmail === false) query = query.eq("emails", "{}");
  const q = filter.q?.trim().replace(/[\\%_,()]/g, " ").trim();
  if (q) query = query.or(`content.ilike.%${q}%,organization.ilike.%${q}%,author_name.ilike.%${q}%,roles.ilike.%${q}%`);
  const { data, error, count } = await query.order("posted_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false }).range(filter.offset, filter.offset + filter.limit - 1);
  if (error) throw error;
  return { posts: (data ?? []).map((row) => toPost(row as Row)), total: count ?? 0 };
}
