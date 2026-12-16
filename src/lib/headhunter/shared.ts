import { createHash, randomBytes } from "node:crypto";

/**
 * 공유 문서와 통화의 기록·깨우기 규칙. 웹(상대가 저장하고 통화하는 곳)과 실행기(headhunter/, Harper가 만들고 읽는 곳)가
 * 같은 코드를 쓴다. 실행기는 Next 밖에서 이 파일을 바로 읽으므로 "@/"와 server-only를 쓰지 않는다.
 * 표의 뜻은 supabase/migrations/20261216140000_headhunter_docs_calls.sql에 있다. 여러 줄을 함께 고치는 함수는
 * 트랜잭션의 query를 받는다.
 */
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, any>[]>;

/** 저장하거나 통화가 끊긴 뒤 Harper를 깨우기까지의 여유: 이어서 고치거나, 메일을 쓰거나, 다시 들어올 수 있다. */
export const SETTLE_MS = 5 * 60_000;
/** 정한 시각에서 이만큼 지나도 아무도 들어오지 않으면 Harper를 깨운다. */
const NO_SHOW_MS = 15 * 60_000;
const MAX_DOC_CHARS = 200_000;

const newKey = () => randomBytes(16).toString("hex");
const later = (at: Date, ms: number) => new Date(at.getTime() + ms);

async function nextId(query: Query, prefix: string) {
  return `${prefix}${(await query("select nextval('public.headhunter_seq')::text as n"))[0].n}`;
}

// A wake that has already begun read its events, so pushing one of those back would lose the news.
const WAITING = `status = 'pending' and not exists (
  select 1 from public.headhunter_wakes w where w.finished_at is null and w.events @> jsonb_build_array(jsonb_build_object('id', public.headhunter_events.id)))`;

type News = { desk: string; kind: "document" | "call" | "timer"; from: string; text: string; due: Date; now: Date; messageId?: string | null };

/** 같은 일의 깨우기는 하나만 기다린다. 아직 기다리는 것이 있으면 그것을 고치고, 없으면 새로 넣는다. */
async function putEvent(query: Query, eventId: string | null, e: News) {
  if (eventId) {
    const rows = await query(
      `update public.headhunter_events set due_at = $2, from_label = $3, body = $4, kind = $5, message_id = $6 where id = $1 and ${WAITING} returning id`,
      [eventId, e.due.toISOString(), e.from, e.text, e.kind, e.messageId ?? null],
    );
    if (rows.length) return eventId;
  }
  const id = await nextId(query, "e");
  await query(
    `insert into public.headhunter_events (id, desk, due_at, kind, from_label, body, message_id, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, e.desk, e.due.toISOString(), e.kind, e.from, e.text, e.messageId ?? null, e.now.toISOString()],
  );
  return id;
}

async function dropEvent(query: Query, eventId: string | null) {
  if (!eventId) return false;
  return (await query(`update public.headhunter_events set status = 'cancelled' where id = $1 and ${WAITING} returning id`, [eventId])).length > 0;
}

/** 책상의 상대: 회사 이름이나 사람 이름, 그리고 확인 메일을 보낼 수 있는 주소. */
export async function counterpart(query: Query, desk: string) {
  const [kind, id] = desk.split("/");
  if (kind === "searches") {
    const [s] = await query("select company, contacts from public.headhunter_searches where id = $1", [id]);
    return { name: String(s.company), emails: (s.contacts as { email: string }[]).map((c) => c.email) };
  }
  const [p] = await query("select name, emails from public.headhunter_people where id = $1", [id]);
  return { name: String(p.name), emails: p.emails as string[] };
}

// ---------------------------------------------------------------- documents

export type Doc = {
  id: string; desk: string; title: string; body: string; version: number; seen_version: number; updated_by: string; updated_at: string;
  link_key: string; share_key: string; shared: boolean; browsers: string[]; confirm_hash: string | null; confirm_expires_at: string | null; event_id: string | null;
};

export async function docsOf(query: Query, desk: string) {
  return (await query("select * from public.headhunter_docs where desk = $1 order by created_at", [desk])) as Doc[];
}

export async function docVersion(query: Query, id: string, version: number) {
  return (await query("select body from public.headhunter_doc_versions where doc_id = $1 and version = $2", [id, version]))[0]?.body as string | undefined;
}

async function addVersion(query: Query, doc: Pick<Doc, "id" | "version" | "body">, by: string, now: Date) {
  await query("insert into public.headhunter_doc_versions (doc_id, version, body, saved_by, saved_at) values ($1, $2, $3, $4, $5)", [doc.id, doc.version, doc.body, by, now.toISOString()]);
}

/** Harper가 문서를 만들거나 다시 쓴다. 읽은 판(version) 뒤에 누가 저장했으면 쓰지 않고 지금 문서를 돌려준다. */
export async function writeDoc(query: Query, desk: string, d: { id?: string; version?: number; title: string; body: string }, now: Date): Promise<{ doc?: Doc; conflict?: Doc }> {
  const at = now.toISOString();
  if (!d.id) {
    const id = await nextId(query, "d");
    const [doc] = await query(
      `insert into public.headhunter_docs (id, desk, title, body, updated_by, link_key, share_key, created_at, updated_at) values ($1, $2, $3, $4, 'Harper', $5, $6, $7, $7) returning *`,
      [id, desk, d.title, d.body, newKey(), newKey(), at],
    );
    await addVersion(query, doc as Doc, "Harper", now);
    return { doc: doc as Doc };
  }
  const [old] = (await query("select * from public.headhunter_docs where id = $1 and desk = $2 for update", [d.id, desk])) as Doc[];
  if (!old) return {};
  if (old.version !== d.version) return { conflict: old };
  const [doc] = (await query(
    "update public.headhunter_docs set title = $2, body = $3, version = version + 1, seen_version = version + 1, updated_by = 'Harper', updated_at = $4 where id = $1 returning *",
    [d.id, d.title, d.body, at],
  )) as Doc[];
  await addVersion(query, doc, "Harper", now);
  return { doc };
}

/** 링크로 연 사람이 저장한다. 그 사이 다른 저장이 있었으면 쓰지 않는다. Harper는 저장이 멎고 5분 뒤에 깬다. */
export async function saveDoc(query: Query, id: string, d: { body: string; version: number; shared: boolean }, now: Date): Promise<{ doc: Doc; saved: boolean } | null> {
  if (d.body.length > MAX_DOC_CHARS) return null;
  const [old] = (await query("select * from public.headhunter_docs where id = $1 for update", [id])) as Doc[];
  if (!old) return null;
  if (old.version !== d.version) return { doc: old, saved: false };
  if (old.body === d.body) return { doc: old, saved: true };
  const { name } = await counterpart(query, old.desk);
  const by = d.shared ? `someone ${name} shared the link with` : name;
  const event = await putEvent(query, old.event_id, {
    desk: old.desk, kind: "document", from: by, text: `Saved the shared document ${old.id}, "${old.title}". What changed is under "shared documents".`, due: later(now, SETTLE_MS), now,
  });
  const [doc] = (await query(
    "update public.headhunter_docs set body = $2, version = version + 1, updated_by = $3, updated_at = $4, event_id = $5 where id = $1 returning *",
    [id, d.body, by, now.toISOString(), event],
  )) as Doc[];
  await addVersion(query, doc, by, now);
  return { doc, saved: true };
}

const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const CONFIRM_MS = 60 * 60_000;

/**
 * 링크로 문서를 연다. browser는 이 브라우저의 쿠키 값이다.
 * 받은 사람의 링크(link_key)는 처음 연 브라우저에 묶인다. 다른 브라우저는 상대의 주소로 간 확인 링크(confirm)를 거친다.
 * 넓힌 링크(share_key)는 상대가 넓혀 둔 동안 누구에게나 열린다.
 */
export async function openDoc(query: Query, key: string, browser: string, confirm: string | null, now: Date): Promise<{ access: "owner" | "shared"; doc: Doc } | { access: "confirm"; doc: Doc } | null> {
  const [doc] = (await query("select * from public.headhunter_docs where link_key = $1 or (share_key = $1 and shared) for update", [key])) as Doc[];
  if (!doc) return null;
  if (doc.link_key !== key) return { access: "shared", doc };
  const me = digest(browser);
  if (doc.browsers.includes(me)) return { access: "owner", doc };
  const confirmed = confirm && doc.confirm_hash === digest(confirm) && new Date(doc.confirm_expires_at!) > now;
  if (doc.browsers.length && !confirmed) return { access: "confirm", doc };
  await query("update public.headhunter_docs set browsers = array_append(browsers, $2) where id = $1", [doc.id, me]);
  return { access: "owner", doc };
}

/** 다른 브라우저에서 열 때 상대의 주소로 보낼 확인 값. 방금 보냈으면 null: 링크만 가진 사람이 메일을 쏟아붓지 못한다. */
export async function confirmDoc(query: Query, doc: Doc, now: Date) {
  if (doc.confirm_expires_at && new Date(doc.confirm_expires_at).getTime() > now.getTime() + CONFIRM_MS - 5 * 60_000) return null;
  const token = newKey();
  await query("update public.headhunter_docs set confirm_hash = $2, confirm_expires_at = $3 where id = $1", [doc.id, digest(token), later(now, CONFIRM_MS).toISOString()]);
  return token;
}

/** 받은 사람이 공유 범위를 바꾼다. 닫았다가 다시 열면 새 링크다: 전에 퍼진 링크는 살아나지 않는다. */
export async function shareDoc(query: Query, id: string, shared: boolean) {
  const [doc] = (await query(
    "update public.headhunter_docs set share_key = case when shared and not $2 then $3 else share_key end, shared = $2 where id = $1 returning *",
    [id, shared, newKey()],
  )) as Doc[];
  return doc;
}

/** 깨우기가 끝났다: 시작할 때 있던 판까지는 읽은 것이고, 일하는 동안 저장된 것이 있으면 다시 깨운다. */
export async function docsRead(query: Query, desk: string, wakeStarted: Date, now: Date) {
  await query(
    `update public.headhunter_docs d set seen_version = greatest(d.seen_version, coalesce(
       (select max(v.version) from public.headhunter_doc_versions v where v.doc_id = d.id and v.saved_at <= $2), 0)) where d.desk = $1`,
    [desk, wakeStarted.toISOString()],
  );
  for (const doc of await docsOf(query, desk)) {
    if (doc.version <= doc.seen_version) continue;
    const event = await putEvent(query, doc.event_id, {
      desk, kind: "document", from: doc.updated_by, text: `Saved the shared document ${doc.id}, "${doc.title}", while you were at work. What changed is under "shared documents".`,
      due: later(new Date(doc.updated_at), SETTLE_MS), now,
    });
    await query("update public.headhunter_docs set event_id = $2 where id = $1", [doc.id, event]);
  }
}

// The editor writes markdown its own way (bullets, escapes, blank lines). Those are not changes.
const plain = (line: string) => line.trim().replace(/^[*+]\s+/, "- ").replace(/^(\d+)[.)]\s+/, "$1. ").replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, "$1").replace(/__(.+?)__/g, "**$1**");

/** 두 판 사이에 빠진 줄(-)과 더해진 줄(+). 바뀌지 않은 줄은 바로 앞뒤 한 줄만 보여 준다. */
export function docChanges(before: string, after: string) {
  const lines = (t: string) => t.split("\n").map((l) => l.replace(/&nbsp;|\u00a0/g, " ").trimEnd()).filter((l) => l.trim());
  const a = lines(before);
  const b = lines(after);
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = plain(a[i]) === plain(b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const all: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && plain(a[i]) === plain(b[j])) all.push(`  ${b[j++]}`), i++;
    else if (i < a.length && (j >= b.length || table[i + 1][j] >= table[i][j + 1])) all.push(`- ${a[i++]}`);
    else all.push(`+ ${b[j++]}`);
  }
  const changed = (k: number) => Boolean(all[k]) && !all[k].startsWith("  ");
  if (!all.some((_, k) => changed(k))) return "";
  const out: string[] = [];
  all.forEach((line, k) => {
    if (changed(k) || changed(k - 1) || changed(k + 1)) out.push(line);
    else if (out.at(-1) !== "  …") out.push("  …");
  });
  return out.join("\n");
}

// ---------------------------------------------------------------- calls

export type CallTurn = { who: "harper" | "them"; text: string; at: string };
export type Call = {
  id: string; desk: string; with_whom: string; language: string; goal: string; brief: string; questions: string; ending: string; guide: string; minutes: number;
  planned_at: string | null; meet_url: string; link_key: string; room_key: string | null; status: "ready" | "joining" | "joined" | "live" | "ended" | "cancelled";
  bot_id: string | null; present: Record<string, string>; transcript: CallTurn[]; sessions: number; started_at: string | null; last_seen_at: string | null;
  ended_at: string | null; end_reason: CallEnd | null; message_id: string | null; event_id: string | null; created_at: string;
};

/** 통화가 끝난 까닭. 앞의 둘은 끝난 것이고, 나머지는 5분 안에 다시 들어오면 이어진다. */
export const CALL_ENDS = {
  finished: "Harper ended it once the conversation was done",
  time_limit: "it was cut off at the time limit",
  they_left: "they left, or stopped answering, before Harper ended it",
  connection_lost: "the connection broke off in the middle",
  nobody_spoke: "they pressed the link but nobody spoke in the meeting",
  could_not_join: "they pressed the link but Harper could not get into the meeting",
} as const;
export type CallEnd = keyof typeof CALL_ENDS;
const OVER = new Set<CallEnd>(["finished", "time_limit"]);

export type CallPlan = Pick<Call, "with_whom" | "language" | "goal" | "brief" | "questions" | "ending" | "guide" | "minutes"> & { planned_at: Date | null };

export async function callsOf(query: Query, desk: string) {
  return (await query("select * from public.headhunter_calls where desk = $1 order by created_at", [desk])) as Call[];
}

/** 통화를 준비하거나, 아직 시작하지 않은 통화의 준비를 고친다. 시각을 정했으면 오지 않았을 때의 깨우기도 걸어 둔다. */
export async function planCall(query: Query, desk: string, plan: CallPlan, where: { id: string } | { meetUrl: string }, now: Date) {
  const values = [plan.with_whom, plan.language, plan.goal, plan.brief, plan.questions, plan.ending, plan.guide, plan.minutes, plan.planned_at?.toISOString() ?? null];
  const [call] = (
    "id" in where
      ? await query(
          `update public.headhunter_calls set with_whom = $3, language = $4, goal = $5, brief = $6, questions = $7, ending = $8, guide = $9, minutes = $10, planned_at = $11
            where id = $1 and desk = $2 and status = 'ready' returning *`,
          [where.id, desk, ...values],
        )
      : await query(
          `insert into public.headhunter_calls (id, desk, with_whom, language, goal, brief, questions, ending, guide, minutes, planned_at, meet_url, link_key, created_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning *`,
          [await nextId(query, "c"), desk, ...values, where.meetUrl, newKey(), now.toISOString()],
        )
  ) as Call[];
  if (!call) return null;
  let event: string | null = null;
  if (plan.planned_at)
    event = await putEvent(query, call.event_id, {
      desk, kind: "timer", from: "yourself", text: `Call ${call.id} with ${call.with_whom} was planned for 15 minutes ago and nobody has opened it.`, due: later(plan.planned_at, NO_SHOW_MS), now,
    });
  else await dropEvent(query, call.event_id);
  await query("update public.headhunter_calls set event_id = $2 where id = $1", [call.id, event]);
  return call;
}

export async function cancelCall(query: Query, desk: string, id: string) {
  const [call] = (await query("update public.headhunter_calls set status = 'cancelled' where id = $1 and desk = $2 and status = 'ready' returning *", [id, desk])) as Call[];
  if (call) await dropEvent(query, call.event_id);
  return Boolean(call);
}

// A bot may sit in Google's waiting room for a few minutes before the page inside it first reports.
const quietFor = (call: Call, now: Date) => now.getTime() - new Date(call.last_seen_at ?? 0).getTime();
const gone = (call: Call, now: Date) => quietFor(call, now) > (call.status === "joining" ? 6 * 60_000 : 90_000);

/**
 * 상대가 링크를 눌렀다. "go"면 부른 쪽이 Harper를 Meet에 보낸다: 한 번에 하나만 들어가도록 여기서 정한다.
 * 중간에 끊긴 통화는 Harper가 아직 깨지 않았으면 이어진다.
 */
export async function enterCall(query: Query, linkKey: string, now: Date): Promise<{ state: "go" | "there" | "over" | "cancelled"; call: Call } | null> {
  let [call] = (await query("select * from public.headhunter_calls where link_key = $1 for update", [linkKey])) as Call[];
  if (!call) return null;
  if (["joining", "joined", "live"].includes(call.status)) {
    if (!gone(call, now)) return { state: "there", call };
    call = (await closeCall(query, call.id, call.status === "live" ? "connection_lost" : "could_not_join", now))!;
  }
  if (call.status === "cancelled") return { state: "cancelled", call };
  if (call.status === "ended" && (OVER.has(call.end_reason!) || !(await dropEvent(query, call.event_id)))) return { state: "over", call };
  if (call.status === "ready") await dropEvent(query, call.event_id);
  [call] = (await query(
    `update public.headhunter_calls set status = 'joining', room_key = $2, bot_id = null, present = '{}', event_id = null, ended_at = null, end_reason = null, last_seen_at = $3 where id = $1 returning *`,
    [call.id, newKey(), now.toISOString()],
  )) as Call[];
  return { state: "go", call };
}

/** Harper를 Meet에 보냈다. 그 사이 통화가 닫혔으면 false: 부른 쪽이 도로 내보낸다. */
export async function callBot(query: Query, roomKey: string, botId: string) {
  return (await query("update public.headhunter_calls set bot_id = $2 where room_key = $1 and status in ('joining', 'joined', 'live') returning id", [roomKey, botId])).length > 0;
}

/** Meet 안의 화면이 소식을 전한다. 말은 서버가 아는 만큼(from) 뒤를 갈아 끼워, 다시 보내도 겹치지 않는다. 끝난 통화면 null. */
export async function callReport(query: Query, roomKey: string, report: { from: number; turns: CallTurn[]; live: boolean }, now: Date) {
  const [call] = (await query("select * from public.headhunter_calls where room_key = $1 and status in ('joining', 'joined', 'live') for update", [roomKey])) as Call[];
  if (!call) return null;
  const transcript = [...call.transcript.slice(0, report.from), ...report.turns];
  const [next] = (await query(
    `update public.headhunter_calls set transcript = $2, last_seen_at = $3::timestamptz, status = case when $4 or status = 'live' then 'live' else 'joined' end,
       started_at = case when $4 then coalesce(started_at, $3::timestamptz) else started_at end where id = $1 returning *`,
    [call.id, JSON.stringify(transcript), now.toISOString(), report.live],
  )) as Call[];
  return next;
}

/** 음성 세션 하나를 연다. 한 통화에서 여는 횟수를 막아 둔다: 세션마다 돈이 든다. */
export async function callSession(query: Query, roomKey: string) {
  const [call] = (await query("update public.headhunter_calls set sessions = sessions + 1 where room_key = $1 and status in ('joining', 'joined', 'live') and sessions < 12 returning *", [roomKey])) as Call[];
  return call ?? null;
}

/** Recall이 알린 드나듦. */
export async function callPresence(query: Query, roomKey: string, participant: { id: string; name: string }, here: boolean) {
  await query(
    `update public.headhunter_calls set present = case when $4 then present || jsonb_build_object($2::text, $3::text) else present - $2::text end
      where room_key = $1 and status in ('joining', 'joined', 'live')`,
    [roomKey, participant.id, participant.name, here],
  );
}

export function callText(call: Pick<Call, "transcript" | "with_whom">) {
  return call.transcript.map((t) => `${t.who === "harper" ? "Harper" : call.with_whom}: ${t.text}`).join("\n");
}

/** 통화가 끝났다. 나눈 말은 상대가 보낸 말로 대화 기록에 남고, Harper가 깬다. 이미 끝난 통화면 null. */
export async function closeCall(query: Query, id: string, reason: CallEnd, now: Date): Promise<Call | null> {
  const [call] = (await query("select * from public.headhunter_calls where id = $1 and status in ('joining', 'joined', 'live') for update", [id])) as Call[];
  if (!call) return null;
  const spoke = call.transcript.some((t) => t.who === "them");
  const end = reason === "they_left" && !spoke ? "nobody_spoke" : reason;
  const minutes = call.started_at ? Math.max(1, Math.round((now.getTime() - new Date(call.started_at).getTime()) / 60_000)) : 0;
  const text = [
    `Call ${call.id} is over: ${CALL_ENDS[end]}.${spoke ? ` It ran ${minutes} of the ${call.minutes} planned minutes.` : ""}`,
    ...(spoke ? ["What was said, as speech recognition heard it (names and terms may be misheard):", callText(call)] : []),
  ].join("\n\n");
  let messageId = call.message_id;
  if (spoke && messageId) await query("update public.headhunter_messages set body = $2, ts = $3 where id = $1", [messageId, text, now.toISOString()]);
  else if (spoke) {
    messageId = await nextId(query, "m");
    await query(
      `insert into public.headhunter_messages (id, ts, desk, dir, party, who, channel, body, meta) values ($1, $2, $3, 'in', $4, $5, 'call', $6, $7)`,
      [messageId, now.toISOString(), call.desk, call.desk.startsWith("people/") ? "person" : "client", call.with_whom, text, JSON.stringify({ call: call.id })],
    );
  }
  const event = await putEvent(query, call.event_id, { desk: call.desk, kind: "call", from: call.with_whom, text, due: OVER.has(end) ? now : later(now, SETTLE_MS), now, messageId });
  const [closed] = (await query(
    "update public.headhunter_calls set status = 'ended', ended_at = $2, end_reason = $3, message_id = $4, event_id = $5 where id = $1 returning *",
    [id, now.toISOString(), end, messageId, event],
  )) as Call[];
  return closed;
}

/** Meet 안의 화면이 소식 없이 사라진 통화를 닫는다. 실행기가 돌 때마다 부른다. */
export async function closeLostCalls(query: Query, now: Date) {
  const open = (await query("select * from public.headhunter_calls where status in ('joining', 'joined', 'live')")) as Call[];
  const closed: Call[] = [];
  for (const call of open.filter((c) => gone(c, now))) {
    const done = await closeCall(query, call.id, call.status === "live" ? "connection_lost" : call.status === "joined" ? "nobody_spoke" : "could_not_join", now);
    if (done) closed.push(done);
  }
  return closed;
}

// ---------------------------------------------------------------- links in messages

const LINK = /\{(doc|call):([a-z]\d+)\}/g;

/** 메시지 속 {doc:d12}, {call:c12} 가운데 이 책상에서 보낼 수 없는 것. */
export async function badLinks(query: Query, desk: string, text: string) {
  const bad: string[] = [];
  for (const [raw, kind, id] of text.matchAll(LINK)) {
    const rows = kind === "doc" ? await query("select 1 from public.headhunter_docs where id = $1 and desk = $2", [id, desk]) : await query("select 1 from public.headhunter_calls where id = $1 and desk = $2 and status = 'ready'", [id, desk]);
    if (!rows.length) bad.push(raw);
  }
  return bad;
}

/** 나가는 순간에만 진짜 주소로 바뀐다. 기록과 팀 화면에는 {doc:d12}로 남는다. */
export async function withLinks(query: Query, desk: string, text: string, site: string) {
  let out = text;
  for (const [raw, kind, id] of text.matchAll(LINK)) {
    const [row] = await query(`select link_key from public.headhunter_${kind}s where id = $1 and desk = $2`, [id, desk]);
    if (!row) throw new Error(`${raw} does not belong to this conversation`);
    out = out.replaceAll(raw, `${site.replace(/\/$/, "")}/${kind}/${row.link_key}`);
  }
  return out;
}
