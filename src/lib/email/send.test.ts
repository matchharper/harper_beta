import assert from "node:assert/strict";
import test from "node:test";
import { sendResendEmail } from "./send";

test("uses the Harper sender despite obsolete environment settings and preserves Reply-To recipients", async () => {
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalFromEmail = process.env.EMAIL_REPLY_FROM_EMAIL;
  const originalFetch = globalThis.fetch;
  const captured: { requestBody?: Record<string, unknown> } = {};

  process.env.RESEND_API_KEY = "re_test";
  process.env.EMAIL_REPLY_FROM_EMAIL = "Harper <reply@matchharper.com>";
  globalThis.fetch = (async (_input, init) => {
    captured.requestBody = JSON.parse(String(init?.body)) as Record<
      string,
      unknown
    >;
    return new Response(JSON.stringify({ id: "email_test" }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  }) as typeof fetch;

  try {
    await sendResendEmail({
      html: "<p>Hello</p>",
      replyTo: [
        " candidate@example.com ",
        "",
        "recruiter@example.com",
      ],
      subject: "Introduction",
      text: "Hello",
      to: "candidate@example.com",
    });

    assert.equal(captured.requestBody?.from, "Harper <hello@matchharper.com>");
    assert.deepEqual(captured.requestBody?.reply_to, [
      "candidate@example.com",
      "recruiter@example.com",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApiKey === undefined) {
      delete process.env.RESEND_API_KEY;
    } else {
      process.env.RESEND_API_KEY = originalApiKey;
    }
    if (originalFromEmail === undefined) {
      delete process.env.EMAIL_REPLY_FROM_EMAIL;
    } else {
      process.env.EMAIL_REPLY_FROM_EMAIL = originalFromEmail;
    }
  }
});

test("never sends to a reserved test-account address", async () => {
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalFetch = globalThis.fetch;
  let called = false;
  process.env.RESEND_API_KEY = "re_test";
  globalThis.fetch = (async () => {
    called = true;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(
      sendResendEmail({
        to: "persona-1.nov19@harper-persona.test",
        subject: "Hi",
        text: "Hi",
        html: "<p>Hi</p>",
      }),
      /reserved test address/
    );
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalApiKey;
  }
});

type Answer = { status: number; body: Record<string, unknown> };

/** sendResendEmail with fetch answering `answers` in turn; the request bodies it sent. */
async function withResend(
  answers: Answer[],
  env: Record<string, string | undefined>,
  run: () => Promise<unknown>,
): Promise<{ bodies: Array<Record<string, unknown>>; result?: unknown; error?: Error }> {
  const saved = { fetch: globalThis.fetch, key: process.env.RESEND_API_KEY, flag: process.env.EMAIL_FEEDBACK_ID_HEADER };
  const bodies: Array<Record<string, unknown>> = [];
  process.env.RESEND_API_KEY = "re_test";
  if (env.EMAIL_FEEDBACK_ID_HEADER === undefined) delete process.env.EMAIL_FEEDBACK_ID_HEADER;
  else process.env.EMAIL_FEEDBACK_ID_HEADER = env.EMAIL_FEEDBACK_ID_HEADER;
  globalThis.fetch = (async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const answer = answers[Math.min(bodies.length - 1, answers.length - 1)];
    return new Response(JSON.stringify(answer.body), { headers: { "Content-Type": "application/json" }, status: answer.status });
  }) as typeof fetch;
  try {
    return { bodies, result: await run() };
  } catch (error) {
    return { bodies, error: error as Error };
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = saved.key;
    if (saved.flag === undefined) delete process.env.EMAIL_FEEDBACK_ID_HEADER;
    else process.env.EMAIL_FEEDBACK_ID_HEADER = saved.flag;
  }
}

const OK: Answer = { status: 200, body: { id: "email_test" } };
const CHANGED: Answer = { status: 409, body: { statusCode: 409, name: "invalid_idempotent_request", message: "different payload" } };
const mail = { html: "<p>Hi</p>", text: "Hi", subject: "Hi", to: "person@example.com" };
const unsubscribe = { "List-Unsubscribe": "<https://example.com/u>" };

test("a named kind adds the mail_kind tags, and the Feedback-ID header only while the switch is on", async () => {
  const send = () => sendResendEmail({ ...mail, headers: unsubscribe, idempotencyKey: "gtm-agent-mail:1", mailKind: "gtm-followup" });
  const off = await withResend([OK], {}, send);
  assert.deepEqual(off.bodies[0].headers, unsubscribe);
  assert.deepEqual(off.bodies[0].tags, [{ name: "mail_kind", value: "gtm-followup" }, { name: "mail_stream", value: "gtm" }]);
  const on = await withResend([OK], { EMAIL_FEEDBACK_ID_HEADER: "on" }, send);
  assert.deepEqual(on.bodies[0].headers, { "Feedback-ID": "gtm-followup:gtm:harper", ...unsubscribe });
  // A retried send stored before marks existed (idempotency key, no kind) goes out exactly as before.
  const stored = await withResend([OK], { EMAIL_FEEDBACK_ID_HEADER: "on" }, () =>
    sendResendEmail({ ...mail, headers: unsubscribe, idempotencyKey: "career-agent/1" }));
  assert.deepEqual(Object.keys(stored.bodies[0]), ["from", "to", "subject", "text", "html", "headers"]);
  assert.deepEqual(stored.bodies[0].headers, unsubscribe);
});

test("a key Resend saw with an earlier body is replayed with that body, never sent again", async () => {
  // First sent before the marks existed: the marked retry is refused, the switch's other side too, the old body replays.
  const replay = await withResend([CHANGED, CHANGED, { status: 200, body: { id: "email_first" } }], {}, () =>
    sendResendEmail({ ...mail, headers: unsubscribe, idempotencyKey: "gtm-agent-mail:2", mailKind: "gtm-first" }));
  assert.equal(replay.error, undefined);
  assert.deepEqual(replay.result, { id: "email_first" });
  assert.equal(replay.bodies.length, 3);
  assert.deepEqual(replay.bodies[0].headers, unsubscribe);
  assert.ok(replay.bodies[0].tags);
  assert.deepEqual(replay.bodies[1].headers, { "Feedback-ID": "gtm-first:gtm:harper", ...unsubscribe });
  assert.deepEqual(Object.keys(replay.bodies[2]), ["from", "to", "subject", "text", "html", "headers"]);
  assert.deepEqual(replay.bodies[2].headers, unsubscribe);

  // Refused under every body: the key was used for another mail, and the first refusal is what the caller sees.
  const refused = await withResend([CHANGED], {}, () =>
    sendResendEmail({ ...mail, idempotencyKey: "gtm-agent-mail:3", mailKind: "gtm-first" }));
  assert.equal(refused.bodies.length, 3);
  assert.match(refused.error?.message ?? "", /HTTP 409 .*invalid_idempotent_request/);

  // Another answer to an earlier body is the answer that request gets now.
  const busy = await withResend([CHANGED, { status: 500, body: { name: "internal_server_error" } }], {}, () =>
    sendResendEmail({ ...mail, idempotencyKey: "gtm-agent-mail:4", mailKind: "gtm-first" }));
  assert.equal(busy.bodies.length, 2);
  assert.match(busy.error?.message ?? "", /HTTP 500/);
});

test("other refusals are not retried: a key still in flight, or a send without a key", async () => {
  const concurrent = await withResend([{ status: 409, body: { name: "concurrent_idempotent_requests" } }], {}, () =>
    sendResendEmail({ ...mail, idempotencyKey: "gtm-agent-mail:5", mailKind: "gtm-first" }));
  assert.equal(concurrent.bodies.length, 1);
  assert.match(concurrent.error?.message ?? "", /HTTP 409 .*concurrent_idempotent_requests/);
  const keyless = await withResend([CHANGED], {}, () => sendResendEmail({ ...mail, mailKind: "auth-code" }));
  assert.equal(keyless.bodies.length, 1);
  assert.match(keyless.error?.message ?? "", /HTTP 409/);
});
