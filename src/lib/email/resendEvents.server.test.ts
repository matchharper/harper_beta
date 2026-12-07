import assert from "node:assert/strict";
import Module from "node:module";
import { before, test } from "node:test";
import type { ResendEmailEventRow } from "./resendEvents";

// The webhook's write keeps an event whether or not the mail_kind migration ran yet. No database.
let hasMailKindColumn = true;
let failWith: { code: string; message: string } | null = null;
const writes: Array<Array<Record<string, unknown>>> = [];
const admin = {
  from(table: string) {
    assert.equal(table, "resend_email_events");
    return {
      upsert: async (values: Array<Record<string, unknown>>, options: { onConflict: string; ignoreDuplicates: boolean }) => {
        assert.deepEqual(options, { onConflict: "email_id,type", ignoreDuplicates: true });
        writes.push(values);
        if (failWith) return { error: failWith };
        if (!hasMailKindColumn && values.some((row) => "mail_kind" in row)) {
          return { error: { code: "PGRST204", message: "Could not find the 'mail_kind' column of 'resend_email_events' in the schema cache" } };
        }
        return { error: null };
      },
    };
  },
};

let saveResendEmailEvents: typeof import("./resendEvents.server").saveResendEmailEvents;
before(async () => {
  const mod = Module as any, original = mod._load;
  const mocks: Record<string, unknown> = {
    "server-only": {},
    "@/lib/server/candidateAccess": { getSupabaseAdmin: () => admin },
  };
  mod._load = function (name: string, ...rest: unknown[]) {
    if (name in mocks) return mocks[name];
    return original.call(this, name, ...rest);
  };
  ({ saveResendEmailEvents } = await import("./resendEvents.server"));
});

const row: ResendEmailEventRow = {
  email_id: "email_1",
  type: "sent",
  from_email: "hello@matchharper.com",
  to_domain: "gmail.com",
  occurred_at: "2026-12-07T00:00:00.000Z",
  detail: null,
  source: "webhook",
  mail_kind: "career-periodic",
};

test("with the column, the event is kept with its kind in one write", async () => {
  writes.length = 0; hasMailKindColumn = true; failWith = null;
  await saveResendEmailEvents([row]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].mail_kind, "career-periodic");
});

test("before the migration, the event is kept without its kind", async () => {
  writes.length = 0; hasMailKindColumn = false; failWith = null;
  await saveResendEmailEvents([row]);
  assert.equal(writes.length, 2);
  assert.equal("mail_kind" in writes[1][0], false);
  assert.equal(writes[1][0].email_id, "email_1");
});

test("any other failure is not retried and is thrown", async () => {
  writes.length = 0; hasMailKindColumn = true; failWith = { code: "23502", message: "null value in column \"type\"" };
  await assert.rejects(saveResendEmailEvents([row]), /저장하지 못했어요/);
  assert.equal(writes.length, 1);
});
