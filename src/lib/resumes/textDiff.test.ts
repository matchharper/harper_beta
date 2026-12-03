import assert from "node:assert/strict";
import test from "node:test";
import { keptShare, resumeWordDiff } from "./textDiff";

test("removed words come before the words that replace them", () => {
  const tokens = resumeWordDiff("Java, Spring, MySQL", "Kotlin, Spring Boot, Kafka, MySQL");
  const first = tokens.findIndex(token => token.kind !== "same");
  assert.equal(tokens[first].kind, "removed");
  assert.equal(tokens[first].text, "Java");
  assert.equal(tokens[first + 1].kind, "added");
});

test("a word added inside a Korean line is marked alone", () => {
  const tokens = resumeWordDiff("정산 시스템 운영", "초당 2천 건 정산 시스템 운영");
  assert.deepEqual(tokens.filter(token => token.kind !== "same").map(token => token.text.trim()), ["초당 2천 건"]);
  assert.equal(keptShare("결제 API 설계 및 운영", "결제 API 설계 및 운영(초당 1,200건, 가용성 99.95%)"), 1);
  assert.equal(keptShare("정산 시스템 운영", "Led payments platform migration"), 0);
});
