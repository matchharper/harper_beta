import assert from "node:assert/strict";
import test from "node:test";
import { DECISIONS_FALLBACK_MODEL, PPLX_DECIDER_FLASH_MODEL, PPLX_DECIDER_MODEL, sendDecisions } from "./decisions";

// These tests cover the code's own models, not the unit-test preload's OpenAI-shaped stand-in.
delete (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__;

const request = {
  model: "ignored",
  input: [{ role: "developer", content: "Judge." }, { role: "user", content: "Evidence." }],
  questions: [
    { name: "fits", type: "predicate", instructions: "Does it fit?" },
    { name: "level", type: "score", instructions: "How strong?", levels: [{ label: "low" }, { label: "high" }] },
  ],
};

test("default pplx answers are read in OpenAI's shape", async () => {
    const sent: Array<{ url: string; body: any }> = [];
    const { response, call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fetch: async (url, init) => {
        sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({
          model: "perplexity/pplx-decider-v1.3-20261112",
          answers: {
            fits: { type: "noul", noul: 0.8 },
            level: { type: "score", score: 0.9, probabilities: { "0": 0.1, "1": 0.9 } },
          },
        });
      },
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "https://openrouter.ai/api/alpha/decisions");
    assert.equal(sent[0].body.model, PPLX_DECIDER_MODEL);
    assert.equal(sent[0].body.state.evidence, "Judge.\n\nEvidence.");
    assert.deepEqual(call.readAnswers(await response.json()).answers, [
      { name: "fits", type: "predicate", probability: 0.8 },
      { name: "level", type: "score", score: 0.9, probabilities: [
        { value: 0, label: "low", probability: 0.1 }, { value: 1, label: "high", probability: 0.9 },
      ] },
    ]);
  });

test("a failed pplx call is sent once to the jev fallback in OpenRouter's shape", async () => {
    const sent: Array<{ url: string; body: any }> = [];
    const { response, call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fetch: async (url, init) => {
        sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return sent.length === 1 ? new Response("rate limited", { status: 429 })
          : Response.json({ model: DECISIONS_FALLBACK_MODEL, answers: { fits: { type: "noul", noul: 0.3 } } });
      },
    });
    assert.deepEqual(sent.map((item) => item.url), ["https://openrouter.ai/api/alpha/decisions", "https://openrouter.ai/api/alpha/decisions"]);
    assert.equal(sent[1].body.model, "typesafe/jev-1.16");
    assert.equal(sent[1].body.state.evidence, "Judge.\n\nEvidence.");
    assert.equal(response.status, 200);
    assert.equal(call.model, DECISIONS_FALLBACK_MODEL);
    assert.deepEqual(call.readAnswers(await response.json()).answers, [{ name: "fits", type: "predicate", probability: 0.3 }]);
  });

test("a model chosen for one call goes first, and is not sent twice when it is the fallback", async () => {
    const sent: string[] = [];
    const { response, call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      model: DECISIONS_FALLBACK_MODEL,
      fetch: async (url) => (sent.push(String(url)), new Response("down", { status: 503 })),
    });
    assert.deepEqual(sent, ["https://openrouter.ai/api/alpha/decisions"]);
    assert.equal(response.status, 503);
    assert.equal(call.model, DECISIONS_FALLBACK_MODEL);
  });

test("a call that names its own fallback uses it instead of the configured one", async () => {
    const sent: string[] = [];
    const { response, call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fallbackModel: PPLX_DECIDER_FLASH_MODEL,
      fetch: async (_url, init) => {
        const model = JSON.parse(String(init?.body)).model;
        sent.push(model);
        return model === PPLX_DECIDER_FLASH_MODEL ? Response.json({ answers: {} }) : new Response("gone", { status: 404 });
      },
    });
    assert.deepEqual(sent, [PPLX_DECIDER_MODEL, PPLX_DECIDER_FLASH_MODEL]);
    assert.equal(response.status, 200);
    assert.equal(call.model, PPLX_DECIDER_FLASH_MODEL);
  });

test("a network failure falls back; a call whose fallback is its primary returns the primary's failure", async () => {
  {
    let calls = 0;
    const { call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fetch: async () => {
        if (++calls === 1) throw new TypeError("fetch failed");
        return Response.json({ answers: {} });
      },
    });
    assert.equal(call.model, DECISIONS_FALLBACK_MODEL);
  }
  {
    let calls = 0;
    const { response } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fallbackModel: PPLX_DECIDER_MODEL,
      fetch: async () => (calls++, new Response("down", { status: 503 })),
    });
    assert.equal(response.status, 503);
    assert.equal(calls, 1);
  }
});
