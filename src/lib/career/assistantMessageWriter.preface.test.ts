import assert from "node:assert/strict";
import test from "node:test";
import { createCareerAssistantMessageWriter } from "./assistantMessageWriter";
import { toTalentMessageResponse, type TalentMessageRow } from "@/lib/talentOnboarding/models";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

function database() {
  const rows: TalentMessageRow[] = [];
  const admin = {
    from(name: string) {
      assert.equal(name, "talent_messages");
      let mutation: Record<string, unknown> | undefined;
      let insert = false;
      const predicates: Array<(row: any) => boolean> = [];
      const query: any = {
        select: () => query,
        order: () => query,
        limit: () => query,
        eq(key: string, value: unknown) {
          predicates.push(row => (key.startsWith("payload->>") ? row.payload?.[key.slice(10)] : row[key]) === value);
          return query;
        },
        insert(value: Record<string, unknown>) { insert = true; mutation = value; return query; },
        update(value: Record<string, unknown>) { mutation = value; return query; },
        async maybeSingle() {
          let row = rows.find(row => predicates.every(match => match(row)));
          if (insert) {
            row = { id: rows.length + 1, created_at: new Date().toISOString(), ...mutation } as TalentMessageRow;
            rows.push(row);
          } else if (row && mutation) Object.assign(row, mutation);
          return { data: row ? structuredClone(row) : null, error: null };
        },
        single: () => query.maybeSingle(),
      };
      return query;
    },
  } as unknown as TalentAdminClient;
  return { admin, rows };
}

const scope = (admin: TalentAdminClient, replyId: string) => ({
  admin, userId: "user", conversationId: "conversation", replyId, startedAt: new Date().toISOString(),
});
const texts = (row: TalentMessageRow | null | undefined) =>
  toTalentMessageResponse(row!).workEvents?.map(event => event.text) ?? [];

test("words written before any tool become the reply's own chat row, outside its activity", async () => {
  const { admin, rows } = database();
  const writer = await createCareerAssistantMessageWriter(scope(admin, "invocation:first"));
  await writer.start();
  await writer.delta("어떤 기회가 맞을지 먼저 찾아볼게요.", []);
  const { message, activity } = await writer.preface("어떤 기회가 맞을지 먼저 찾아볼게요.", []);
  assert.ok(message && activity);
  assert.equal(message.message_type, "chat");
  assert.equal(message.content, "어떤 기회가 맞을지 먼저 찾아볼게요.");
  assert.deepEqual(message.payload, { careerPrefaceReplyId: "invocation:first" });
  const response = toTalentMessageResponse(message);
  assert.equal(response.prefaceReplyId, "invocation:first");
  assert.equal(response.workReplyId, undefined, "a preface is never part of the reply's own rows");
  assert.deepEqual(texts(activity), [], "the streamed words left the activity");

  await writer.logs(["공고 찾는 중"]);
  await writer.progress("세 곳을 더 확인할게요.", ["공고 찾는 중"]);
  const final = await writer.finish("이렇게 찾았어요.", ["공고 찾는 중"]);
  assert.deepEqual(texts(final), ["공고 찾는 중", "세 곳을 더 확인할게요."]);
  assert.equal(rows.filter(row => row.message_type === "chat").length, 2);
});

test("a reply has one preface: later words, a resumed attempt and an already active reply stay in the activity", async () => {
  const { admin, rows } = database();
  const writer = await createCareerAssistantMessageWriter(scope(admin, "invocation:again"));
  await writer.start();
  assert.ok((await writer.preface("확인할게요.", [])).message);
  const second = await writer.preface("하나 더 볼게요.", []);
  assert.equal(second.message, null);
  assert.deepEqual(texts(second.activity), ["하나 더 볼게요."]);

  const resumed = await createCareerAssistantMessageWriter(scope(admin, "invocation:again"));
  const afterResume = await resumed.preface("이어서 볼게요.", []);
  assert.equal(afterResume.message, null, "the first attempt's preface is kept");
  assert.equal(rows.filter(row => (row.payload as any)?.careerPrefaceReplyId === "invocation:again").length, 1);

  const active = await createCareerAssistantMessageWriter(scope(admin, "invocation:active"));
  await active.logs(["자료 읽는 중"]);
  const late = await active.preface("자료를 읽었어요.", ["자료 읽는 중"]);
  assert.equal(late.message, null, "once the reply has activity, its words are progress");
  assert.deepEqual(texts(late.activity), ["자료 읽는 중", "자료를 읽었어요."]);
});

test("a streamed reply delivers its preface without writing the activity, and a stopped reply writes nothing", async () => {
  const { admin, rows } = database();
  const live: string[][] = [];
  const writer = await createCareerAssistantMessageWriter({ ...scope(admin, "invocation:live"),
    onLiveMessage: message => live.push(message.workEvents?.map(event => event.text) ?? []) });
  await writer.start();
  await writer.delta("먼저 이력서를 볼게요.", []);
  assert.deepEqual(live.at(-1), ["먼저 이력서를 볼게요."]);
  const { message, activity } = await writer.preface("먼저 이력서를 볼게요.", []);
  assert.equal(message?.content, "먼저 이력서를 볼게요.");
  assert.equal(activity, null);
  assert.deepEqual(live.at(-1), [], "the live activity no longer repeats the preface");
  assert.deepEqual(rows.map(row => row.message_type), ["chat"]);

  const stopped = await createCareerAssistantMessageWriter({ ...scope(admin, "invocation:stopped"), check: async () => false });
  assert.deepEqual(await stopped.preface("볼게요.", []), { message: null, activity: null });
  assert.equal(rows.length, 1);
});
