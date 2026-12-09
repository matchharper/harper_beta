import assert from "node:assert/strict";
import test from "node:test";
import { isRecordedResendEventType, mailKindTag, recipientDomain, resendListedEmailRows, resendWebhookEventRow } from "./resendEvents";

const now = new Date("2026-12-04T03:00:00.000Z");

test("a sent event keeps the sender's address and only the recipient's domain", () => {
  assert.deepEqual(resendWebhookEventRow({
    type: "email.sent",
    created_at: "2026-12-04T01:00:01.000Z",
    data: { email_id: "e1", created_at: "2026-12-04T01:00:00.000Z", from: "Harper <Hello@MatchHarper.com>", to: ["Someone@Gmail.com"] },
  }, now), {
    email_id: "e1", type: "sent", from_email: "hello@matchharper.com", to_domain: "gmail.com",
    occurred_at: "2026-12-04T01:00:00.000Z", detail: null, source: "webhook", mail_kind: null,
  });
});

test("the mail_kind tag a send carried is kept (Resend sends tags as an object; a list is read too)", () => {
  const row = resendWebhookEventRow({
    type: "email.sent",
    data: { email_id: "e7", from: "hello@matchharper.com", to: ["a@gmail.com"], tags: { mail_kind: "career-periodic", mail_stream: "career" } },
  }, now);
  assert.equal(row?.mail_kind, "career-periodic");
  assert.equal(mailKindTag([{ name: "mail_kind", value: "gtm-first" }]), "gtm-first");
  assert.equal(mailKindTag({ mail_kind: "not a kind!" }), null);
  assert.equal(mailKindTag(undefined), null);
});

test("a bounce keeps its kind and reason, short", () => {
  const row = resendWebhookEventRow({
    type: "email.bounced",
    data: { email_id: "e2", from: "ashley@matchharper.com", to: "a@outlook.com", bounce: { type: "Permanent", subType: "General", message: "x".repeat(500) } },
  }, now);
  assert.equal(row?.type, "bounced");
  assert.equal(row?.to_domain, "outlook.com");
  assert.equal(row?.occurred_at, now.toISOString());
  assert.ok(row?.detail?.startsWith("Permanent · General · "));
  assert.equal(row?.detail?.length, 300);
});

test("events we do not keep, or without an email id, give no row", () => {
  assert.equal(resendWebhookEventRow({ type: "email.opened", data: { email_id: "e3" } }), null);
  assert.equal(resendWebhookEventRow({ type: "email.complained", data: {} }), null);
  assert.equal(isRecordedResendEventType("email.complained"), true);
  assert.equal(isRecordedResendEventType("email.delivered"), false);
  assert.equal(recipientDomain([]), null);
});

test("a listed email gives its sent row and, when its newest event is one, the bounce or report", () => {
  const sent = resendListedEmailRows({ id: "e4", created_at: "2026-11-20 10:00:00.000000+00", from: "Chris <chris@matchharper.com>", to: ["b@yahoo.com"], last_event: "delivered" });
  assert.deepEqual(sent.map((row) => [row.type, row.from_email, row.to_domain, row.source]), [["sent", "chris@matchharper.com", "yahoo.com", "backfill"]]);
  const reported = resendListedEmailRows({ id: "e5", created_at: "2026-11-20T10:00:00Z", from: "hello@matchharper.com", to: ["c@hotmail.com"], last_event: "complained" });
  assert.deepEqual(reported.map((row) => row.type), ["sent", "complained"]);
  assert.equal(reported[1].occurred_at, reported[0].occurred_at);
  assert.deepEqual(resendListedEmailRows({ id: "e6" }), []);
});
