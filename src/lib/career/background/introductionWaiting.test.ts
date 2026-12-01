import assert from "node:assert/strict";
import test from "node:test";
import { formatDecisionTiming } from "./introductionWaiting";

test("how long companies take is told only from enough decisions", () => {
  assert.equal(formatDecisionTiming(undefined), "");
  assert.equal(formatDecisionTiming({ median_days: 2, decided: 9 }), "");
  assert.match(formatDecisionTiming({ median_days: "4.6", decided: "31" }), /half decided within 5 days of receiving it\.$/);
  assert.doesNotMatch(formatDecisionTiming({ median_days: "4.6", decided: "31" }), /31/, "no platform-wide count");
  assert.match(formatDecisionTiming({ median_days: 0.4, decided: 12 }), /half decided within a day/);
});
