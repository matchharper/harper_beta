import assert from "node:assert/strict";
import test from "node:test";
import { isGtmInviteLinkTaker } from "./invitePrefill.server";

const MAIL_ID = "0b7a3c1e-4f2d-4a8b-9c6d-1e2f3a4b5c6d";
const mail = (claimed: string | null) => ({
  audience: "candidate", status: "sent", provider_message_id: "p", created_at: "2026-12-10T00:00:00Z", claimed_talent_id: claimed,
});

/** logs as a list: reads answer the earliest prefill reader of the mail, inserts append. */
function fakeLogs(rows: Array<{ user_id: string; mailId: string }>) {
  const query = () => {
    const filters: Record<string, string> = {};
    const chain = {
      select: () => chain,
      eq: (column: string, value: string) => ((filters[column] = value), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({
        data: rows.find((row) => row.mailId === filters["meta_data->>mailId"]) ?? null,
        error: null,
      }),
      insert: async (row: { user_id: string; meta_data: { mailId: string } }) => {
        rows.push({ user_id: row.user_id, mailId: row.meta_data.mailId });
        return { error: null };
      },
    };
    return chain;
  };
  return { from: () => query() };
}

test("only the first account that takes an Ashley link reads what the mail knows, until the mail is claimed", async () => {
  const rows: Array<{ user_id: string; mailId: string }> = [];
  const db = fakeLogs(rows);
  assert.equal(await isGtmInviteLinkTaker(db, { mailId: MAIL_ID, viewerId: "first", mail: mail(null) }), true);
  assert.deepEqual(rows, [{ user_id: "first", mailId: MAIL_ID }], "the first reader is written down");
  assert.equal(await isGtmInviteLinkTaker(db, { mailId: MAIL_ID, viewerId: "first", mail: mail(null) }), true);
  assert.equal(rows.length, 1, "a second read writes nothing");
  // A forwarded link opened by another account gets nothing.
  assert.equal(await isGtmInviteLinkTaker(db, { mailId: MAIL_ID, viewerId: "other", mail: mail(null) }), false);
  // Once claimed, the claiming account is the one.
  assert.equal(await isGtmInviteLinkTaker(db, { mailId: MAIL_ID, viewerId: "other", mail: mail("other") }), true);
  assert.equal(await isGtmInviteLinkTaker(db, { mailId: MAIL_ID, viewerId: "first", mail: mail("other") }), false);
});
