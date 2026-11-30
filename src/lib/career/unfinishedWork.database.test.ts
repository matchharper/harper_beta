import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const id = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const user = id(1), conversation = id(2), invocation = id(3);

async function database() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table talent_messages(id bigint primary key, user_id uuid, conversation_id uuid, role text, payload jsonb);
    create table talent_external_operations(id uuid primary key, user_id uuid, conversation_id uuid, request jsonb, provider_refs jsonb);
  `);
  // The whole migration loads: the stop and failure functions are created over the helper.
  await db.exec(await readFile("supabase/migrations/20261126230000_career_keep_unfinished_reply_work.sql", "utf8"));
  for (const [messageId, role] of [[10, "user"], [11, "user"], [12, "assistant"], [20, "user"]] as const)
    await db.query("insert into talent_messages values ($1, $2, $3, $4, '{\"careerTurnStopped\":true}')", [messageId, user, conversation, role]);
  await db.query("insert into talent_external_operations values ($1, $2, $3, $4, $5)",
    [invocation, user, conversation, { input_message_ids: [10] }, { input_message_ids: [10, 11] }]);
  return db;
}

const checkpoint = (extra: Record<string, unknown> = {}) => ({
  record: { toolResults: [{ name: "web_search", successful: true, research: { text: "Web search: founding engineer remote\nResults returned: 5." } }] },
  ...extra,
});
const keep = (db: PGlite, reply: string, value: unknown, reason = "stopped", ids: number[] = []) =>
  db.query("select public.keep_career_unfinished_work($1, $2, $3, $4, $5, $6)", [user, conversation, reply, value, reason, JSON.stringify(ids)]);
const work = async (db: PGlite, messageId: number) =>
  (await db.query<{ payload: any }>("select payload from talent_messages where id = $1", [messageId])).rows[0].payload.careerUnfinishedWork;

test("a stopped reply's completed tool results stay on the request it answered", async () => {
  const db = await database();
  // An invocation's reply belongs to its newest delivered input.
  await keep(db, `invocation:${invocation}`, checkpoint());
  const kept = await work(db, 11);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].replyId, `invocation:${invocation}`);
  assert.equal(kept[0].reason, "stopped");
  assert.equal(kept[0].toolResults[0].name, "web_search");
  assert.equal(await work(db, 10), undefined);
  // A message reply belongs to that message; a second unfinished reply adds to the first.
  await keep(db, "message:20", checkpoint(), "failed");
  await keep(db, "message:20", checkpoint());
  assert.deepEqual((await work(db, 20)).map((item: any) => item.reason), ["failed", "stopped"]);
  // A continuation names its source; otherwise the newest of the messages being closed.
  await keep(db, "background:x", checkpoint({ continuation: { sourceMessageId: 10 } }));
  assert.equal((await work(db, 10)).length, 1);
  await keep(db, "background:y", checkpoint(), "stopped", [10, 20]);
  assert.equal((await work(db, 20)).length, 3);
});

test("nothing is kept for an empty reply, an assistant message or a bad reference, and nothing raises", async () => {
  const db = await database();
  await keep(db, "message:20", { record: { toolResults: [] } });
  await keep(db, "message:20", { messages: [] });
  await keep(db, "message:12", checkpoint());
  assert.equal(await work(db, 20), undefined);
  assert.equal(await work(db, 12), undefined);
  // A source that is not a message number is skipped with a warning; the caller's Stop goes on.
  await keep(db, "background:z", checkpoint({ continuation: { sourceMessageId: "not-a-number" } }), "stopped", [20]);
  assert.equal(await work(db, 20), undefined);
});
