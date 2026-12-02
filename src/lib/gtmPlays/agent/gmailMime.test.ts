import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_MAIL_HEADER, agentGmailMessageId, agentMailRef, agentMailRefOf, buildAgentGmailMime, buildAgentGmailRaw, classifyGmailSendError,
  encodeHeaderWords, fromHeader, isGoogleAuthRefusal, keyedGmailMessageId, sentByAgent,
} from "./gmailMime";

const message = {
  ref: "6f1c2b9e-0000-4000-8000-000000000001",
  fromName: "Ashley Kim",
  fromEmail: "Ashley@TalentHarper.com",
  to: "Person@Example.com",
  subject: "김하늘님께 맞는 포지션 2곳",
  html: "<p>안녕하세요</p>",
  text: "안녕하세요",
  messageId: "<gtm-agent-6f1c2b9e-0000-4000-8000-000000000001@talentharper.com>",
  headers: {
    "In-Reply-To": "<first@talentharper.com>",
    References: "<first@talentharper.com>",
    "List-Unsubscribe": "<https://matchharper.com/u/1>, <mailto:ashley@talentharper.com?subject=unsubscribe>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    Bcc: "someone@else.com",
    "X-Harper-Agent-Mail": "forged",
    "Bad Header": "x",
  },
  boundary: "b1",
  date: new Date("2026-12-14T01:00:00.000Z"),
};

test("the agent's Gmail message: headers, one agent header, the text and HTML parts", () => {
  const mime = buildAgentGmailMime(message);
  const [head, body] = mime.split("\r\n\r\n");
  const lines = head.split("\r\n");
  assert.ok(lines.includes('From: "Ashley Kim" <ashley@talentharper.com>'));
  assert.ok(lines.includes("To: person@example.com"));
  assert.ok(lines.includes("Reply-To: ashley@talentharper.com"));
  assert.ok(lines.includes(`Message-ID: ${message.messageId}`));
  assert.ok(lines.includes("Date: Mon, 14 Dec 2026 01:00:00 GMT"));
  assert.ok(lines.includes("In-Reply-To: <first@talentharper.com>"));
  assert.ok(lines.includes("List-Unsubscribe-Post: List-Unsubscribe=One-Click"));
  assert.ok(lines.includes(`${AGENT_MAIL_HEADER}: ${message.ref}`));
  assert.equal(lines.filter((line) => line.startsWith(`${AGENT_MAIL_HEADER}:`)).length, 1, "a caller's copy is never taken");
  assert.ok(!lines.some((line) => /^Bcc:|^Bad Header/.test(line)));
  assert.ok(lines.some((line) => line.startsWith("Subject: =?UTF-8?B?")));
  assert.ok(lines.includes('Content-Type: multipart/alternative; boundary="b1"'));
  assert.ok(body.startsWith("--b1"));
  assert.ok(mime.includes(Buffer.from("안녕하세요", "utf8").toString("base64")));
  assert.ok(mime.endsWith("--b1--\r\n"));
  assert.equal(Buffer.from(buildAgentGmailRaw(message), "base64url").toString("utf8"), mime);
});

test("non-ASCII header words are UTF-8 base64 words that decode back, folded", () => {
  const subject = "김하늘님께 맞는 포지션 2곳 — 결제 백엔드를 직접 맡아 오신 분을 찾는 팀이 있어요";
  const encoded = encodeHeaderWords(subject);
  const words = encoded.split("\r\n ");
  assert.ok(words.length > 1);
  for (const word of words) assert.ok(word.length <= 75, word);
  const decoded = words.map((word) => Buffer.from(word.replace(/^=\?UTF-8\?B\?|\?=$/g, ""), "base64").toString("utf8")).join("");
  assert.equal(decoded, subject);
  assert.equal(encodeHeaderWords("Plain subject\r\nBcc: x"), "Plain subject Bcc: x");
  assert.equal(fromHeader("에슐리", "a@b.com").endsWith(" <a@b.com>"), true);
  assert.equal(fromHeader("", "A@B.com"), "a@b.com");
  assert.equal(fromHeader('Ash"ley <x>', "a@b.com"), '"Ash ley x" <a@b.com>');
});

test("a long References header is folded under the line limit, nothing lost", () => {
  const ids = Array.from({ length: 30 }, (_, index) => `<gtm-agent-${String(index).padStart(36, "0")}@talentharper.com>`).join(" ");
  const mime = buildAgentGmailMime({ ...message, headers: { References: ids } });
  const head = mime.split("\r\n\r\n")[0];
  for (const line of head.split("\r\n")) assert.ok(line.length <= 998, `${line.length}`);
  const unfolded = head.replace(/\r\n /g, " ");
  assert.ok(unfolded.includes(`References: ${ids}`));
});

test("Message-IDs: a mail row's from its id, an Ashley reply's from its key, always the same", () => {
  assert.equal(agentGmailMessageId("ABC-1", "ashley@TalentHarper.com"), "<gtm-agent-abc-1@talentharper.com>");
  const one = keyedGmailMessageId("gtm-agent-reply:42", "ashley@talentharper.com");
  assert.equal(one, keyedGmailMessageId("gtm-agent-reply:42", "ashley@talentharper.com"));
  assert.notEqual(one, keyedGmailMessageId("gtm-agent-reply:43", "ashley@talentharper.com"));
  assert.match(one, /^<gtm-reply-[0-9a-f]{32}@talentharper\.com>$/);
});

test("the reply reader knows the agent's own mail in SENT by its header, and a stuck mail is found by its value", () => {
  assert.equal(sentByAgent({ "x-harper-agent-mail": "abc", Subject: "x" }), true);
  assert.equal(sentByAgent({ Subject: "x" }), false);
  // The value the message carries is the one a lookup compares (a key's spaces and odd characters left out).
  assert.equal(agentMailRef("gtm-agent-reply:7f1c 2b9e\r\n<x>"), "gtm-agent-reply:7f1c2b9ex");
  const mime = buildAgentGmailMime({ ...message, ref: "gtm-agent-company-joined:root:person" });
  const line = mime.split("\r\n").find((item) => item.startsWith(`${AGENT_MAIL_HEADER}:`)) ?? "";
  const headers = { [AGENT_MAIL_HEADER]: line.slice(AGENT_MAIL_HEADER.length + 1).trim(), Subject: "x" };
  assert.equal(agentMailRefOf(headers), agentMailRef("gtm-agent-company-joined:root:person"));
  assert.equal(agentMailRefOf({ Subject: "x" }), null);
});

test("a failed Gmail send: only the address is the person's; the mailbox's problems wait, no answer may have gone", () => {
  const gmailError = (status: number, body: unknown) => new Error(`Gmail API ${status}: ${JSON.stringify(body)}`);
  assert.equal(classifyGmailSendError(gmailError(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid To header" } })).kind, "recipient");
  assert.equal(classifyGmailSendError(gmailError(400, { error: { status: "FAILED_PRECONDITION", message: "Precondition check failed." } })).kind, "refused");
  assert.equal(classifyGmailSendError(gmailError(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid From header" } })).kind, "refused");
  assert.equal(classifyGmailSendError(gmailError(403, { error: { status: "PERMISSION_DENIED", message: "Request had insufficient authentication scopes." } })).kind, "refused");
  const limit = classifyGmailSendError(gmailError(403, { error: { message: "User-rate limit exceeded" } }));
  assert.equal(limit.kind, "refused");
  assert.match(limit.reason, /한도/);
  assert.equal(classifyGmailSendError(gmailError(429, { error: { message: "Too many" } })).kind, "refused");
  assert.equal(classifyGmailSendError(gmailError(503, { error: { message: "backend" } })).kind, "unknown");
  const timeout = new Error("The operation was aborted due to timeout");
  timeout.name = "TimeoutError";
  assert.equal(classifyGmailSendError(timeout).kind, "unknown");
  assert.equal(classifyGmailSendError(new Error("fetch failed")).kind, "unknown");
  const auth = new Error("unauthorized_client: Client is unauthorized to retrieve access tokens using this method");
  assert.equal(isGoogleAuthRefusal(auth), true);
  assert.equal(classifyGmailSendError(auth).kind, "refused");
  assert.equal(classifyGmailSendError(new Error("GTM_TALENT_GMAIL_PRIVATE_KEY is required")).kind, "refused");
  assert.equal(isGoogleAuthRefusal(new Error("temperature")), false);
});
