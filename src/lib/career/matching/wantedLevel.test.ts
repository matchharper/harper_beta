import assert from "node:assert/strict";
import test from "node:test";
import { PPLX_DECIDER_FLASH_MODEL, PPLX_DECIDER_MODEL } from "@/lib/llm/decisions";

// The module reaches the LLM client through the search code; it only needs a key to load.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "fixture-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "fixture-service-key";
process.env.OPENAI_API_KEY ??= "fixture-key";
const loaded = import("./wantedLevel");

test("required years are read from the seniority texts postings carry", async () => {
  const { requiredYears, salaryBandOf, seniorityBandOf } = await loaded;
  const cases: Array<[string | null, number | null]> = [
    ["5년 이상", 5], ["3년~5년", 3], ["Mid-Senior level · 8년 이상", 8], ["3년 이하", 0], ["경력무관", 0], ["신입", 0],
    ["5+ years", 5], ["mid_senior", 4], ["Mid · Senior", 3], ["Senior", 6], ["Manager/Senior Manager", 6],
    ["Director/Senior Director", 10], ["entry_level", 0], ["associate", 1], ["Not Applicable", null], ["", null], [null, null],
  ];
  for (const [text, years] of cases) assert.equal(requiredYears(text), years, String(text));
  assert.equal(seniorityBandOf("5년 이상"), 3);
  assert.equal(seniorityBandOf("12년 이상"), 5);
  assert.equal(seniorityBandOf("Not Applicable"), null);
  assert.equal(salaryBandOf(39_000_000), 0);
  assert.equal(salaryBandOf(70_000_000), 3);
  assert.equal(salaryBandOf(300_000_000), 6);
});

test("an estimate is the probability-weighted band, and its pay lies between the two bands it falls between", async () => {
  const { readWantedLevelAnswers } = await loaded;
  const wanted = readWantedLevelAnswers([
    { name: "seniority", probabilities: [{ value: "y3_5", probability: 0.5 }, { value: "y5_8", probability: 0.5 }] },
    { name: "salary", probabilities: [{ value: "s70_90", probability: 0.5 }, { value: "s90_120", probability: 0.5 }] },
  ], "m", new Date("2026-12-11T00:00:00Z"));
  assert.equal(wanted?.seniorityBand, 2.5);
  assert.equal(wanted?.salaryBand, 3.5);
  assert.ok(wanted!.salaryKrw! > 80_000_000 && wanted!.salaryKrw! < 105_000_000);
  assert.equal(wanted?.estimatedAt, "2026-12-11T00:00:00.000Z");
  assert.equal(readWantedLevelAnswers([], "m"), null);
  assert.equal(readWantedLevelAnswers([{ name: "salary", probabilities: [{ value: "s55_70", probability: 1 }] }], "m")?.seniorityBand, null);
});

test("the estimate asks the configured decider and falls back to the cheaper decider", async () => {
  const { estimateWantedLevel } = await loaded;
  const saved = { key: process.env.OPENROUTER_API_KEY, unitTestModel: (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__ };
  delete (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__;
  process.env.OPENROUTER_API_KEY = "fixture-key";
  try {
    const sent: string[] = [];
    const wanted = await estimateWantedLevel("## candidate\nBackend engineer, 6 years.", {
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        sent.push(body.model);
        assert.match(body.state.evidence, /Backend engineer/);
        if (body.model === PPLX_DECIDER_MODEL) return new Response("rate limited", { status: 429 });
        return Response.json({ answers: {
          seniority: { type: "choice", probabilities: { y5_8: 1 } },
          salary: { type: "choice", probabilities: { s70_90: 1 } },
        } });
      },
    });
    assert.deepEqual(sent, [PPLX_DECIDER_MODEL, PPLX_DECIDER_FLASH_MODEL]);
    assert.equal(wanted?.seniorityBand, 3);
    assert.equal(wanted?.salaryKrw, 80_000_000);
    assert.equal(wanted?.model, PPLX_DECIDER_FLASH_MODEL);
  } finally {
    if (saved.key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = saved.key;
    (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__ = saved.unitTestModel;
  }
});
