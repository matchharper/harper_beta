import assert from "node:assert/strict";
import test from "node:test";
import { addressSourceOf, sourceBlockedText, sourceGateLine, sourceGateMode, sourceHold, sourceNeedsCheck } from "./sourceGate";
import { addressCheckNote, applicantAddressCheck } from "./vendorEmail";
import type { AgentPerson } from "./types";

type Person = Pick<AgentPerson, "emailSource" | "method" | "emailLookup" | "email">;
const person = (over: Partial<Person>): Person => ({ emailSource: "lookup", method: "signal_post", emailLookup: null, email: "jane@gmail.com", ...over });
const checked = (verdict: "ok" | "unclear" | "dead" | null) => ({ runId: null, startedAt: "x", state: "done" as const, check: { at: "x", verdict, status: null, costUsd: 0 } });

test("sources: the file split by what it was; 요청 메일's own address is not judged", () => {
  assert.equal(addressSourceOf({ emailSource: "import", method: "applicant" }), "applicant_file");
  assert.equal(addressSourceOf({ emailSource: "import", method: "db" }), "purchased_db");
  assert.equal(addressSourceOf({ emailSource: "vendor", method: "db" }), "vendor");
  assert.equal(addressSourceOf({ emailSource: "self", method: "request" }), null);
  assert.equal(addressSourceOf({ emailSource: null, method: "signal_post" }), null);
});

test("judged from 50 mails in 30 days: over 1% 확인된 주소만, over 3% blocked", () => {
  assert.equal(sourceGateMode(undefined), "open");
  assert.equal(sourceGateMode({ sent: 49, bounced: 10 }), "open", "표본 부족");
  assert.equal(sourceGateMode({ sent: 100, bounced: 1 }), "open", "1% is not over 1%");
  assert.equal(sourceGateMode({ sent: 99, bounced: 1 }), "verified_only");
  assert.equal(sourceGateMode({ sent: 310, bounced: 9 }), "verified_only", "the applicant file on 12/14: 2.9%");
  assert.equal(sourceGateMode({ sent: 100, bounced: 3 }), "verified_only");
  assert.equal(sourceGateMode({ sent: 100, bounced: 4 }), "blocked");
  assert.equal(sourceBlockedText("purchased_db", { sent: 100, bounced: 4 }),
    "구매 DB: 최근 30일 첫 메일 반송이 4/100통(4%)로 3%를 넘어 이 출처 주소로는 보내지 않아요. 반송 주소를 확인해 주세요 (30일이 지나 3% 아래로 내려가면 다시 보내요)");
});

test("the hold: blocked holds all; 확인된 주소만 holds what treg did not call deliverable (its own finds pass)", () => {
  assert.equal(sourceHold(person({}), "open"), null);
  assert.match(sourceHold(person({}), "blocked") ?? "", /^주소 출처\(Exa 이메일 찾기\)의 최근 30일 반송이 3%를 넘어/);
  assert.match(sourceHold(person({}), "verified_only") ?? "", /treg 확인을 통과한 주소만 보내요/);
  assert.match(sourceHold(person({ emailLookup: checked("unclear") }), "verified_only") ?? "", /통과하지 못했어요/);
  assert.equal(sourceHold(person({ emailLookup: checked("ok") }), "verified_only"), null);
  assert.equal(sourceHold(person({ emailSource: "vendor" }), "verified_only"), null);
  assert.match(sourceHold(person({ emailSource: "vendor" }), "blocked") ?? "", /treg 이메일 찾기/);
  assert.equal(sourceHold(person({ emailSource: "self", method: "request" }), "blocked"), null);
});

test("the check before the mail: the applicant file as before, and any unchecked address under 확인된 주소만", () => {
  assert.equal(sourceNeedsCheck(person({}), "verified_only"), true);
  assert.equal(sourceNeedsCheck(person({}), "open"), false);
  assert.equal(sourceNeedsCheck(person({ emailSource: "vendor" }), "verified_only"), false);
  assert.equal(sourceNeedsCheck(person({ emailLookup: checked(null) }), "verified_only"), false, "checked once");
  assert.equal(applicantAddressCheck(person({ emailSource: "post" }), true, "verified_only"), true);
  assert.equal(applicantAddressCheck(person({ emailSource: "post" }), false, "verified_only"), false, "treg 쓰기 off: no check (the hold keeps it)");
  assert.equal(applicantAddressCheck(person({ emailSource: "import", method: "applicant" }), true), true);
  const db = person({ emailSource: "import", method: "db" });
  assert.equal(applicantAddressCheck(db, true), false);
  assert.equal(applicantAddressCheck(db, true, "verified_only"), true);
  assert.equal(addressCheckNote({ verdict: "unclear", status: "accept_all", costUsd: 0 }, db, "verified_only"),
    "구매 DB 주소를 treg로 확인했어요 · 확실하지 않아 보내지 않아요 (accept_all)");
  assert.equal(addressCheckNote({ verdict: "unclear", status: "accept_all", costUsd: 0 }),
    "지원자 파일 주소를 treg로 확인했어요 · 확실하지 않아 그대로 보내요 (accept_all)");
});

test("the /ops line per source", () => {
  assert.equal(sourceGateLine("applicant_file", { sent: 310, bounced: 9 }), "지원자 파일: 최근 30일 반송 9/310통(2.9%) · treg 확인을 통과한 주소만 보내요");
  assert.equal(sourceGateLine("vendor", { sent: 1088, bounced: 4 }), "treg 이메일 찾기: 최근 30일 반송 4/1088통(0.4%) · 그대로 보내요");
  assert.equal(sourceGateLine("lookup", undefined), "Exa 이메일 찾기: 표본 부족 (최근 30일 첫 메일 0/50통) · 그대로 보내요");
});
