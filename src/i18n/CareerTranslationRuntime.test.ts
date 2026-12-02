import assert from "node:assert/strict";
import test from "node:test";
import { compileTemplateRule } from "./CareerTranslationRuntime";

const duration = () => compileTemplateRule({ key: "career.call.duration", patternSource: "{m}m {s}s", sourceKo: "{m}분 {s}초", target: "{m}분 {s}초" })!;

test("a unit letter written against a value matches only values, never the middle of a word", () => {
  const rule = duration();
  assert.ok("12m 30s".match(rule.pattern));
  assert.equal("cutting lag from 40 to 3 minutes".match(rule.pattern), null);
  assert.equal("Deepgram · Research Staff, Voice AI Foundations".match(rule.pattern), null);
});

test("templates without letters against their values match as before", () => {
  const rule = compileTemplateRule({ key: "k", patternSource: "{count}개 기회", sourceKo: "{count}개 기회", target: "{count} opportunities" })!;
  assert.deepEqual("12개 기회".match(rule.pattern)?.slice(1), ["12"]);
});
