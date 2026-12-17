import test from "node:test";
import assert from "node:assert/strict";
import { OPENAI_DECISIONS_MODEL, PPLX_DECIDER_MODEL } from "../llm/decisions";
import {
  externalVariant,
  evaluatorKey,
  fingerprint,
  rankScore,
  cachedFitEligible,
  mapConcurrent,
  chunks,
  scoreForLlm,
  fitForLlm,
} from "./contract";
import {
  buildDecisionRequest,
  parseDecisionBatch,
  callDecisions,
} from "./decisions";
import { dayKey } from "./calendar";
import { directUsageCost } from "./usage";

const ids = Array.from(
  { length: 10 },
  (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`
);
const fit = {
  candidateInterest: 65,
  companyInterest: 60,
  mutualFit: 60,
  constraintPass: 90,
};
function response(provider: "openai" | "jev") {
  const pairs = ids.flatMap((_, i) =>
    Object.entries(fit).map(([metric, value]) => {
      const q = {
        name: `r${i}_${metric}`,
        ...(metric === "mutualFit"
            ? { type: "score", score: Number(value) / 25 }
            : provider === "openai"
              ? { type: "predicate", probability: Number(value) / 100 }
              : { type: "noul", noul: Number(value) / 100 }),
      };
      return [q.name, q] as const;
    })
  );
  return {
    answers:
      provider === "openai"
        ? pairs.map(([, v]) => v)
        : Object.fromEntries(pairs),
  };
}
test("both provider contracts cover all 10 role pairs and preserve 4 independent axes", () => {
  for (const provider of ["openai", "jev"] as const) {
    const request = buildDecisionRequest(provider, "Synthetic evidence", ids);
    assert.equal(Object.keys(request.questions).length, 40);
    const parsed = parseDecisionBatch(provider, response(provider), ids);
    assert.equal(parsed.evaluations.length, 10);
    assert.deepEqual(parsed.evaluations.map(row => row.roleId), ids);
    assert.deepEqual(parsed.errors, []);
    for (const row of parsed.evaluations) assert.deepEqual(row.fit, fit);
  }
  assert.throws(() => buildDecisionRequest("openai", "", [...ids, ids[0]]));
});
test("one refused, malformed or duplicate answer invalidates only its pair; raw output retained", () => {
  const raw = response("openai");
  const answers = raw.answers as any[];
  answers[0] = { name: "r0_candidateInterest", type: "refusal" };
  answers.push({ ...answers[4] });
  const parsed = parseDecisionBatch("openai", raw, ids);
  assert.equal(parsed.evaluations.length, 8);
  assert.deepEqual(parsed.errors, ids.slice(0, 2));
  assert.equal(parsed.invalid.length, 2);
  assert.ok(parsed.invalid[0].raw);
});
test("historical cohorts remain stable for A/B reports and input order cannot invalidate caches", () => {
  assert.equal(externalVariant("00000000-0000-4000-8000-000000000000"), "v2");
  assert.equal(externalVariant("00000000-0000-4000-8000-000000000001"), "control");
  assert.equal(externalVariant(ids[0].toUpperCase()), externalVariant(ids[0]));
  assert.equal(fingerprint({ b: 2, a: 1 }), fingerprint({ a: 1, b: 2 }));
  assert.notEqual(evaluatorKey("openai"), evaluatorKey("jev"));
});
test("a Decisions model chosen for one search keeps its scores under its own key", () => {
  const saved = (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__;
  delete (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__;
  try {
    const configured = evaluatorKey("openai", { level: true });
    assert.equal(evaluatorKey("openai", { level: true, model: PPLX_DECIDER_MODEL }), configured);
    assert.notEqual(evaluatorKey("openai", { level: true, model: OPENAI_DECISIONS_MODEL }), configured);
    assert.match(evaluatorKey("openai", { level: true, model: OPENAI_DECISIONS_MODEL }), new RegExp(`:openai:${OPENAI_DECISIONS_MODEL}$`));
    assert.equal(evaluatorKey("terra", { level: true, model: OPENAI_DECISIONS_MODEL }), evaluatorKey("terra", { level: true }));
  } finally {
    (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__ = saved;
  }
});
test("historical six-metric results retain their weights and fields without filling removed metrics in new fits", () => {
  const legacy = { ...fit, roleFit: 80, evidence: "partial" as const };
  assert.equal(rankScore(legacy), 0.45 * fit.mutualFit + 0.35 * fit.candidateInterest + 0.1 * fit.companyInterest + 0.1 * legacy.roleFit);
  assert.deepEqual(fitForLlm(legacy), legacy);
  assert.deepEqual(Object.keys(fitForLlm(fit)).sort(), ["candidateInterest", "companyInterest", "constraintPass", "mutualFit"]);
});
test("fit ranking has no opportunity quality input; Decisions threshold is separate", () => {
  assert.equal(
    rankScore(fit),
    0.55 * fit.mutualFit +
      0.35 * fit.candidateInterest +
      0.1 * fit.companyInterest
  );
  assert.equal(cachedFitEligible(fit), true);
  assert.equal(cachedFitEligible({ ...fit, mutualFit: 32.5 }), true);
  assert.equal(cachedFitEligible({ ...fit, mutualFit: 20 }), false);
  assert.equal(cachedFitEligible({ ...fit, constraintPass: 10 }), false);
});
test("all batches drain after a failure, preserving outputs of later calls without early stopping", async () => {
  const visited: number[] = [];
  let active = 0,
    maximum = 0;
  await assert.rejects(
    mapConcurrent(
      chunks(Array.from({ length: 503 }, (_, i) => i)),
      6,
      async (batch) => {
        active++;
        maximum = Math.max(maximum, active);
        await new Promise((r) => setTimeout(r, 1));
        visited.push(...batch);
        active--;
        if (batch[0] === 10) throw new Error("Synthetic failure");
      }
    ),
    AggregateError
  );
  assert.equal(visited.length, 503);
  assert.equal(maximum, 6);
});
test("daily boundary uses the chosen timezone, including DST, and unknown cost is not zero", () => {
  assert.equal(
    dayKey("Asia/Seoul", new Date("2026-10-13T15:00:00Z")),
    "2026-10-14"
  );
  assert.equal(
    dayKey("America/New_York", new Date("2026-03-08T07:00:00Z")),
    "2026-03-08"
  );
  assert.equal(directUsageCost("jev_decisions", {}).usd, null);
  assert.equal(
    directUsageCost("openai_decisions", {
      input_tokens: 1000,
      input_tokens_details: { cached_tokens: 100 },
    }).usd,
    0.000091
  );
});

test("Decisions bills cache reads and writes once, with free output", () => {
  assert.equal(directUsageCost("openai_decisions", {
    input_tokens: 12_000,
    input_tokens_details: {
      cached_tokens: 4_000,
      cache_write_tokens: 7_000,
      cache_write_tokens_details: { ttl_30m_tokens: 3_000, ttl_12h_tokens: 4_000 },
    },
    output_tokens: 10_000,
  }).usd, 0.001515);
  assert.equal(directUsageCost("openai_decisions", {
    input_tokens: 2_000,
    input_tokens_details: { cached_tokens: 300, cache_write_tokens: 1_200 },
  }).usd, 0.000203);
  assert.equal(directUsageCost("openai_decisions", { input_tokens: 1_000 }).usd, 0.0001);
});

test("Decisions uses long-context rates only above 272K and prefers provider cost", () => {
  const usage = (input_tokens: number) => ({
    input_tokens,
    input_tokens_details: {
      cached_tokens: 1_000, cache_write_tokens: 2_000,
      cache_write_tokens_details: { ttl_30m_tokens: 1_000, ttl_12h_tokens: 1_000 },
    },
  });
  assert.equal(directUsageCost("openai_decisions", usage(272_000)).usd, 0.027285);
  assert.equal(directUsageCost("openai_decisions", usage(273_000)).usd, 0.05477);
  assert.deepEqual(directUsageCost("openai_decisions", { ...usage(273_000), cost: 0 }),
    { usd: 0, status: "provider_reported" });
});

test("transient Decisions failure retries the same provider and records the missing cost receipt", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      return calls === 1
        ? new Response("unavailable", { status: 503 })
        : Response.json(response("openai"));
    };
    const result = await callDecisions("openai", "Synthetic", ids);
    assert.equal(calls, 2);
    assert.equal(result.attempts, 2);
    assert.equal(result.unknownCostAttempts, 1);
    assert.equal(result.evaluations.length, 10);
  } finally {
    globalThis.fetch = original;
  }
});
test("a non-transient provider contract error is not retried", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      return new Response("bad request", { status: 400 });
    };
    await assert.rejects(callDecisions("openai", "Synthetic", ids), /HTTP 400/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("constraint conflict receives a quadratic penalty before shortlist selection", () => {
  const strong = {
    ...fit,
    mutualFit: 100,
    candidateInterest: 100,
    companyInterest: 100,
  };
  assert.equal(rankScore({ ...strong, constraintPass: 51 }), 100);
  assert.equal(rankScore({ ...strong, constraintPass: 50 }), 20);
  assert.equal(rankScore({ ...strong, constraintPass: 25 }), 5);
  assert.equal(rankScore({ ...strong, constraintPass: 0 }), 0);
  assert.ok(rankScore(fit) > rankScore({ ...strong, constraintPass: 50 }));
  assert.equal(cachedFitEligible({ ...fit, constraintPass: 50 }), false);
  assert.equal(cachedFitEligible({ ...fit, constraintPass: 50.1 }), true);
});
test("LLM metrics truncate to one decimal, retaining 0–100 scale and stored precision", () => {
  assert.equal(scoreForLlm(37.425000000000004), 37.4);
  assert.equal(scoreForLlm(64.29), 64.2);
  const original = {
    ...fit,
    candidateInterest: 34.999,
    companyInterest: 67.777,
    mutualFit: 28.000000000000004,
  };
  assert.deepEqual(fitForLlm(original), {
    ...fit,
    candidateInterest: 34.9,
    companyInterest: 67.7,
    mutualFit: 28,
  });
  assert.equal(original.companyInterest, 67.777);
});
test("native out-of-range answers cannot masquerade as valid percent scores", () => {
  for (const provider of ["openai", "jev"] as const) {
    const raw = response(provider);
    const answers: any = raw.answers;
    const first =
      provider === "openai" ? answers[0] : answers.r0_candidateInterest;
    first[provider === "openai" ? "probability" : "noul"] = 34;
    assert.deepEqual(parseDecisionBatch(provider, raw, ids).errors, [ids[0]]);
  }
});
