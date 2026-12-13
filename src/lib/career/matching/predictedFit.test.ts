import assert from "node:assert/strict";
import test from "node:test";

// The modules reach the LLM client through the search code; it only needs a key to load.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "fixture-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "fixture-service-key";
process.env.OPENAI_API_KEY ??= "fixture-key";
const loaded = import("./predictedFit");
type Combine = Awaited<typeof loaded>["combinePredictedFit"];

const row = (role_id: string, values: Partial<Parameters<Combine>[0][number]> = {}) => ({
  role_id, history: 200, others: 0, item_z: null, cf: null, cbf: null, cbf_top: null, company: null,
  seniority_level: null, salary_min: null, salary_max: null, salary_currency: null, salary_period: null, ...values,
});

test("what people like them were scored outweighs the title similarity that ordered the search", async () => {
  const { combinePredictedFit, likeliest } = await loaded;
  const scores = combinePredictedFit([
    row("close-title", { cf: -1 }),
    row("liked-by-neighbours", { cf: 1.5 }),
    row("nobody-scored"),
  ], { titleSimilarity: new Map([["close-title", 0.9], ["liked-by-neighbours", 0.4], ["nobody-scored", 0.6]]) });
  assert.deepEqual(likeliest(["close-title", "liked-by-neighbours", "nobody-scored"], scores, 3),
    ["liked-by-neighbours", "nobody-scored", "close-title"]);
});

test("without neighbours the posting's score among everyone stands in", async () => {
  const { combinePredictedFit } = await loaded;
  const scores = combinePredictedFit([row("a", { item_z: -0.5 }), row("b", { item_z: 1 })]);
  assert.ok(scores.get("b")! > scores.get("a")!);
});

test("pay below the wanted level counts against a posting; pay above it is not rewarded further", async () => {
  const { combinePredictedFit } = await loaded;
  const wanted = { seniorityBand: 3, salaryBand: 3, salaryKrw: 80_000_000, estimatedAt: "2026-12-11T00:00:00Z", model: "m" };
  const pay = (krw: number) => ({ salary_min: krw, salary_max: krw, salary_currency: "KRW", salary_period: "year" });
  const scores = combinePredictedFit([
    row("low", pay(45_000_000)), row("at", pay(80_000_000)), row("high", pay(130_000_000)),
    row("higher", pay(250_000_000)), row("unknown"),
  ], { wanted });
  assert.ok(scores.get("low")! < scores.get("at")!);
  assert.ok(scores.get("at")! < scores.get("high")!);
  // Three bands up and two and a half bands up are the same to the person.
  assert.ok(Math.abs(scores.get("higher")! - scores.get("high")!) < 0.02);
  assert.ok(scores.get("low")! < scores.get("unknown")!);
});

test("required years far from the wanted band rank below the ones near it", async () => {
  const { combinePredictedFit, likeliest } = await loaded;
  const wanted = { seniorityBand: 3, salaryBand: null, salaryKrw: null, estimatedAt: "2026-12-11T00:00:00Z", model: "m" };
  const scores = combinePredictedFit([
    row("near", { seniority_level: "5년 이상" }), row("junior", { seniority_level: "신입" }),
    row("director", { seniority_level: "Director" }),
  ], { wanted });
  assert.deepEqual(likeliest(["junior", "director", "near"], scores, 1), ["near"]);
});

test("a posting the prediction could not read comes after the ones it could", async () => {
  const { likeliest } = await loaded;
  assert.deepEqual(likeliest(["missing", "a", "b"], new Map([["a", 0.2], ["b", 0.7]]), 2), ["b", "a"]);
  assert.deepEqual(likeliest(["missing", "a"], new Map([["a", 0.2]]), 2), ["a", "missing"]);
});

test("a limited search scores its likeliest postings, and everything when it cannot predict", async () => {
  const { chooseToScore, HISTORY_FOR_PREDICTION } = await loaded;
  const unscored = ["a", "b", "c", "d"];
  const predicted = (history: number) => async () => ({ history, withOthers: 3, scores: new Map([["a", 0.1], ["b", 0.9], ["c", 0.5], ["d", 0.3]]) });
  const limited = await chooseToScore({ unscored, limit: 2, predict: predicted(HISTORY_FOR_PREDICTION) });
  assert.deepEqual([...limited.chosen!], ["b", "c"]);
  assert.equal(limited.facts.scored, 2);
  assert.equal(limited.facts.unscored, 4);

  const newPerson = await chooseToScore({ unscored, limit: 2, predict: predicted(HISTORY_FOR_PREDICTION - 1) });
  assert.equal(newPerson.chosen, null);
  assert.equal(newPerson.facts.all, "history");
  assert.equal(newPerson.facts.scored, 4);

  const failed = await chooseToScore({ unscored, limit: 2, predict: async () => { throw new Error("relation \"public.talent_role_scores\" does not exist"); } });
  assert.equal(failed.chosen, null);
  assert.equal(failed.facts.all, "prediction_failed");
  assert.match(failed.facts.error!, /talent_role_scores/);

  // A search nobody asked for keeps its limit: without a prediction the search's own order chooses.
  const opening = await chooseToScore({ unscored, limit: 2, always: true, predict: predicted(HISTORY_FOR_PREDICTION - 1) });
  assert.deepEqual([...opening.chosen!], ["a", "b"]);
  assert.deepEqual([opening.facts.scored, opening.facts.inSearchOrder, opening.facts.all], [2, "history", undefined]);
  const openingFailed = await chooseToScore({ unscored, limit: 2, always: true, predict: async () => { throw new Error("statement timeout"); } });
  assert.deepEqual([...openingFailed.chosen!], ["a", "b"]);
  assert.equal(openingFailed.facts.inSearchOrder, "prediction_failed");
  assert.deepEqual([...(await chooseToScore({ unscored, limit: 2, always: true, predict: predicted(HISTORY_FOR_PREDICTION) })).chosen!], ["b", "c"]);

  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(chooseToScore({ unscored, limit: 2, signal: stopped.signal, predict: async () => { throw new Error("aborted"); } }));
});

test("a search's result says how many postings it left unscored, and nothing when it scored them all", async () => {
  const { formatScoring } = await import("./searchOutput");
  assert.equal(formatScoring({ limit: 30, unscored: 188, scored: 30 }),
    "This search found 188 postings with no score yet and scored the 30 likeliest to fit, judged from earlier scores; the other 158 are not scored or listed.");
  assert.equal(formatScoring({ limit: 30, unscored: 188, scored: 188, all: "history" }), "");
  assert.equal(formatScoring({ limit: 30, unscored: 188, scored: 30, inSearchOrder: "history" }),
    "This search found 188 postings with no score yet and scored the first 30 in the search's own order; the other 158 are not scored or listed.");
  assert.equal(formatScoring(undefined), "");
});
