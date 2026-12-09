import assert from "node:assert/strict";
import test from "node:test";
import { signupCallName, signedUpWhen, signupMail, welcomeMail, fixedMailAuditId } from "./signupMails.server";
import { signupMailNumber } from "./background/signupMailRun";

test("the emails call them by the name they gave, else by their address before the @", () => {
  assert.equal(signupCallName("김하늘", "sky@example.com"), "김하늘");
  assert.equal(signupCallName(null, "haneul.kim@example.com"), "haneul.kim");
});

test("the first email says yesterday or today only when it was, in Seoul days", () => {
  const now = Date.parse("2026-12-10T23:30:00Z"); // 12/11 08:30 KST
  assert.equal(signedUpWhen("2026-12-10T05:00:00Z", now), "yesterday");
  assert.equal(signedUpWhen("2026-12-10T22:00:00Z", now), "today");
  assert.equal(signedUpWhen("2026-12-01T00:00:00Z", now), "earlier");
  assert.match(signupMail("ko", 1, "하늘", "yesterday").body, /하늘님, 어제 Harper에 가입/);
  assert.match(signupMail("ko", 1, "하늘", "earlier").body, /하늘님, Harper에 가입/);
});

test("the emails number themselves and the second links to the text for an AI", () => {
  assert.match(signupMail("ko", 1, "하늘", "today").subject, /^\[1\/2\] /);
  assert.match(signupMail("en", 2, "Sky", "today").subject, /^\[2\/2\] /);
  assert.match(signupMail("ko", 2, "하늘", "today").body, /\/career\/join\?materials=ai/);
});

test("the welcome carries what Harper does and where its first message is", () => {
  const { body } = welcomeMail("ko", "하늘");
  assert.match(body, /저는 하늘님께 관심을 가지실만한 기회를 찾고/);
  assert.match(body, /바로 서로를 소개하고 연결해드릴 수도 있어요/);
  assert.match(body, /\/career\)/);
});

test("only a run whose one source is the signup reservation is a signup email", () => {
  const run = (sources: unknown[]) => ({ trigger_payload: { sourceEvents: sources } }) as never;
  assert.equal(signupMailNumber(run([{ scheduleKey: "career_check_in", signupContact: { run: 1, of: 2 } }])), 1);
  assert.equal(signupMailNumber(run([{ scheduleKey: "career_check_in" }])), null);
  assert.equal(signupMailNumber(run([{ scheduleKey: "career_check_in", signupContact: { run: 2 } }, { sourceKind: "company_followup" }])), null);
});

test("an email's record id is a stable UUID", () => {
  assert.equal(fixedMailAuditId("career-welcome/a"), fixedMailAuditId("career-welcome/a"));
  assert.match(fixedMailAuditId("career-welcome/a"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
