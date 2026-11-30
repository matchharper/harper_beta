import "server-only";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { getCareerDevSqlClient } from "@/lib/career/devSql";
import type { DemoMessage } from "./demoFixtures.server";

type Sql = ReturnType<typeof getCareerDevSqlClient>;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export type LiveTurn = {
  userId: string;
  conversationId: string;
  /** null when no request is being answered: the reply is only appended. */
  sourceId: number | null;
  sourceCreatedAt: Date;
  sourceContent: string;
  replyId: string;
};

/** The request the person just sent in the demo account's chat. */
export async function readLiveTurn(sql: Sql, userId: string): Promise<LiveTurn> {
  const [conversation] = await sql`select id from public.talent_conversations
    where user_id = ${userId}::uuid order by updated_at desc limit 1`;
  if (!conversation) throw new Error("대화가 없습니다. 가입부터 진행해 주세요.");
  // Only a request still being answered; an answered one keeps its reply.
  const [source] = await sql`select id, created_at, content from public.talent_messages
    where user_id = ${userId}::uuid and conversation_id = ${conversation.id}::uuid and role = 'user'
      and message_type in ('chat', 'open_position_recommendation_request')
      and not coalesce((payload->>'hidden')::boolean, false)
      and payload#>>'{careerCapabilityTurn,status}' = 'in_progress'
    order by id desc limit 1`;
  if (!source) {
    const [now] = await sql`select now() as now`;
    return {
      userId,
      conversationId: String(conversation.id),
      sourceId: null,
      sourceCreatedAt: new Date(now.now),
      sourceContent: "",
      replyId: `demo:${randomUUID()}`,
    };
  }
  const [invocation] = await sql`select id from public.talent_external_operations
    where user_id = ${userId}::uuid and conversation_id = ${conversation.id}::uuid and kind = 'career_invocation'
      and ((request->>'source_message_id')::bigint = ${source.id}
        or coalesce(provider_refs->'input_message_ids', request->'input_message_ids', '[]'::jsonb) @> to_jsonb(${source.id}::bigint))
    order by created_at desc limit 1`;
  return {
    userId,
    conversationId: String(conversation.id),
    sourceId: Number(source.id),
    sourceCreatedAt: new Date(source.created_at),
    sourceContent: String(source.content ?? ""),
    replyId: invocation ? `invocation:${invocation.id}` : `message:${source.id}`,
  };
}

/** Stops the live turn exactly like the chat Stop button, then removes what the
 * stopped reply showed (its preface stays) and marks the request answered. */
export async function stopLiveTurn(turn: LiveTurn, sql: Sql = getCareerDevSqlClient()) {
  const userId = turn.userId;
  const sourceId = turn.sourceId;
  if (sourceId === null) return;
  await sql`select public.stop_career_conversation(${userId}::uuid, ${turn.conversationId}::uuid, '[]'::jsonb, ${sourceId}::bigint)`;
  // The executor notices the stop within 2 seconds and saves its activity row once more.
  await delay(4000);
  await sql.begin(async (tx) => {
    await tx`delete from public.talent_messages where user_id = ${userId}::uuid and conversation_id = ${turn.conversationId}::uuid
      and id > ${sourceId} and (
        (role = 'user' and message_type = 'career_turn_stop')
        or (role = 'assistant' and message_type in ('career_turn_activity', 'browser_session'))
        or (role = 'assistant' and message_type = 'chat' and not coalesce(payload, '{}') ? 'careerPrefaceReplyId'))`;
    await tx`update public.talent_messages set payload = (coalesce(payload, '{}') - 'careerTurnStopped' - 'careerUnfinishedWork')
        || jsonb_build_object('careerCapabilityTurn', coalesce(payload->'careerCapabilityTurn', '{}')
          || jsonb_build_object('status', 'completed', 'replyId', ${turn.replyId}::text))
      where id = ${sourceId} and user_id = ${userId}::uuid`;
  });
}

/** Moves the captured run's clock onto the live request: same order, ending now. */
export function makeClock(messages: DemoMessage[], start: Date, end = new Date()) {
  const times = messages.flatMap((message) => [
    Date.parse(message.created_at),
    Date.parse(message.payload?.workStartedAt ?? message.created_at),
  ]).filter(Number.isFinite);
  const from = Math.min(...times);
  const to = Math.max(...times);
  const span = Math.max(1, to - from);
  const target = Math.max(1000, end.getTime() - start.getTime());
  const map = (value: number) => new Date(start.getTime() + ((value - from) / span) * target);
  const shift = (value: unknown): unknown => {
    if (typeof value === "string" && ISO.test(value)) {
      const parsed = Date.parse(value);
      if (parsed >= from - 3_600_000 && parsed <= to + 3_600_000) {
        return map(Math.min(Math.max(parsed, from), to)).toISOString();
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(shift);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shift(item)]));
    }
    return value;
  };
  return { shift, at: (iso: string) => map(Math.min(Math.max(Date.parse(iso), from), to)) };
}

/** Writes the captured reply rows into the live conversation under the live reply id.
 * Returns the new id of each captured row. */
export async function insertReplyMessages(args: {
  turn: LiveTurn;
  messages: DemoMessage[];
  prepare?: (message: DemoMessage, idMap: Map<number, number>) => Promise<DemoMessage | null> | DemoMessage | null;
  sql?: Sql;
}) {
  const sql = args.sql ?? getCareerDevSqlClient();
  const userId = args.turn.userId;
  // Database time, so the reply lands after everything the live turn showed (its preface).
  const [bounds] = await sql`select now() as now, max(created_at) as last from public.talent_messages
    where user_id = ${userId}::uuid and conversation_id = ${args.turn.conversationId}::uuid`;
  const start = new Date(Math.max(args.turn.sourceCreatedAt.getTime() + 1500, new Date(bounds.last).getTime() + 500));
  const end = new Date(Math.max(new Date(bounds.now).getTime(), start.getTime() + 1000));
  const clock = makeClock(args.messages, start, end);
  const idMap = new Map<number, number>();
  for (const original of args.messages) {
    const prepared = args.prepare ? await args.prepare(original, idMap) : original;
    if (!prepared) continue;
    const payload = clock.shift({ ...prepared.payload }) as Record<string, any>;
    delete payload.agentTurn;
    if ("careerTextReplyId" in payload) payload.careerTextReplyId = args.turn.replyId;
    if (prepared.message_type === "career_form") {
      // A form is keyed by its own row id and request id; both are new here.
      delete payload.formId;
      payload.requestId = `${args.turn.replyId}:form:${original.sourceId}`;
    }
    const [row] = await sql`insert into public.talent_messages
        (user_id, conversation_id, role, message_type, content, thinking_logs, payload, created_at)
      values (${userId}::uuid, ${args.turn.conversationId}::uuid, ${prepared.role}, ${prepared.message_type},
        ${prepared.content}, ${sql.json((clock.shift(prepared.thinking_logs) ?? null) as never)},
        ${sql.json(payload as never)}, ${clock.at(prepared.created_at)})
      returning id`;
    idMap.set(original.sourceId, Number(row.id));
    if (prepared.message_type === "career_form") {
      await sql`update public.talent_messages set payload = payload || jsonb_build_object('formId', id)
        where id = ${row.id}`;
    }
  }
  await sql`update public.talent_conversations set updated_at = now() where id = ${args.turn.conversationId}::uuid`;
  return idMap;
}

/** Form references in a reply's text follow the forms' new ids. */
export function replaceFormIds(content: string, idMap: Map<number, number>) {
  return content.replace(/\[\[(forms?):(\[?[\d,\s"]+\]?)\]\]/g, (whole, kind: string, body: string) => {
    const next = body.replace(/\d+/g, (id) => String(idMap.get(Number(id)) ?? id));
    return `[[${kind}:${next}]]`;
  });
}
