import assert from "node:assert/strict";
import test from "node:test";
import { OPENAI_DECISIONS_MODEL, PPLX_DECIDER_FLASH_MODEL, PPLX_DECIDER_MODEL, sendDecisions } from "./decisions";

const request = {
  model: "ignored",
  input: [{ role: "developer", content: "Judge." }, { role: "user", content: "Evidence." }],
  questions: [
    { name: "fits", type: "predicate", instructions: "Does it fit?" },
    { name: "level", type: "score", instructions: "How strong?", levels: [{ label: "low" }, { label: "high" }] },
  ],
};

async function withModels(primary: string | undefined, fallback: string | undefined, run: () => Promise<void>) {
  const saved = { primary: process.env.DECISIONS_MODEL, fallback: process.env.DECISIONS_FALLBACK_MODEL };
  if (primary === undefined) delete process.env.DECISIONS_MODEL;
  else process.env.DECISIONS_MODEL = primary;
  if (fallback === undefined) delete process.env.DECISIONS_FALLBACK_MODEL;
  else process.env.DECISIONS_FALLBACK_MODEL = fallback;
  try {
    await run();
  } finally {
    for (const [name, value] of [["DECISIONS_MODEL", saved.primary], ["DECISIONS_FALLBACK_MODEL", saved.fallback]] as const)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
}

test("default pplx answers are read in OpenAI's shape", () =>
  withModels(undefined, undefined, async () => {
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
  }));

test("a failed pplx call is sent once to gpt-6-luna in OpenAI's shape with its own key", () =>
  withModels(undefined, undefined, async () => {
    const sent: Array<{ url: string; auth: string; body: any }> = [];
    const { response, call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fetch: async (url, init) => {
        sent.push({ url: String(url), auth: String((init?.headers as Record<string, string>).Authorization), body: JSON.parse(String(init?.body)) });
        return sent.length === 1 ? new Response("rate limited", { status: 429 }) : Response.json({ model: OPENAI_DECISIONS_MODEL, answers: [] });
      },
    });
    assert.deepEqual(sent.map((item) => item.url), ["https://openrouter.ai/api/alpha/decisions", "https://api.openai.com/v1/decisions"]);
    assert.equal(sent[1].body.model, OPENAI_DECISIONS_MODEL);
    assert.deepEqual(sent[1].body.input, request.input);
    assert.equal(response.status, 200);
    assert.equal(call.model, OPENAI_DECISIONS_MODEL);
  }));

test("a model chosen for one call goes first, and is not sent twice when it is the fallback", () =>
  withModels(undefined, undefined, async () => {
    const sent: string[] = [];
    const { response, call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      model: OPENAI_DECISIONS_MODEL,
      fetch: async (url) => (sent.push(String(url)), new Response("down", { status: 503 })),
    });
    assert.deepEqual(sent, ["https://api.openai.com/v1/decisions"]);
    assert.equal(response.status, 503);
    assert.equal(call.model, OPENAI_DECISIONS_MODEL);
  }));

test("a call that names its own fallback uses it instead of the configured one", () =>
  withModels(undefined, undefined, async () => {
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
  }));

test("a network failure falls back; an empty fallback setting returns the primary's failure", async () => {
  await withModels(undefined, undefined, async () => {
    let calls = 0;
    const { call } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fetch: async () => {
        if (++calls === 1) throw new TypeError("fetch failed");
        return Response.json({ answers: [] });
      },
    });
    assert.equal(call.model, OPENAI_DECISIONS_MODEL);
  });
  await withModels(undefined, "", async () => {
    let calls = 0;
    const { response } = await sendDecisions(request, {
      timeoutMs: 1_000,
      fetch: async () => (calls++, new Response("down", { status: 503 })),
    });
    assert.equal(response.status, 503);
    assert.equal(calls, 1);
  });
});
