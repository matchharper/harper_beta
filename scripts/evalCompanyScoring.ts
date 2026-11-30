/**
 * Company-scoring evaluation (docs/evaluation/career-company-scoring/README.md): scores a frozen set of companies
 * as "the company itself" opportunities for one persona with the production evaluator input
 * (matching/evaluationInput.ts) and the production Decisions request, and measures how well the score separates
 * the companies the person should get from those below their level. Reads production; writes nothing to it.
 *
 *   pnpm exec tsx --env-file=.env.local --tsconfig tsconfig.json scripts/evalCompanyScoring.ts \
 *     --run <name> [--persona p1] [--dataset companies-v1] [--rubric v4|v5] [--standing on|off] [--repeats 3]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { loadExternalContext } from "@/lib/externalRecommendationsV2/context";
import { readProfileSnapshot } from "@/lib/career/profiles/store";
import { describeForEvaluation, loadEvaluationMaterial } from "@/lib/career/matching/evaluationInput";
import { buildScoringInputParts } from "@/lib/externalRecommendationsV2/scoringInput";
import { buildDecisionRequest, callDecisionRequest, callDecisions, parseDecisionBatch } from "@/lib/externalRecommendationsV2/decisions";
import { careerFitProvider, chunks, levelRank, mapConcurrent, rankScore, type Fit } from "@/lib/externalRecommendationsV2/contract";

const TASK = "docs/evaluation/career-company-scoring";
const arg = (name: string, fallback?: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
};

/**
 * The same shared instructions, rubric and evidence as the Decisions request, answered as JSON by a Responses
 * model: one level 0–4 per score question and one probability per predicate, for every role reference.
 */
async function judgeWithResponses(model: string, parts: { shared: string; batch: string }, roleIds: string[], rubric: any) {
  const metrics = Object.entries(rubric.questions as Record<string, { type: string }>);
  const instructions = `## Shared evaluation instructions (apply to every question)\n${rubric.commonInstructions}\nApply each named rubric in full, including all qualifications and exceptions, only to the role_id bound by the question. Other roles are independent evidence, never comparison anchors.\n## Shared metric rubrics\n${metrics.map(([metric, q]: [string, any]) => {
    const criteria = Array.isArray(q.criteria) ? q.criteria.map((t: string, i: number) => `${i}: ${t}`) : Object.entries(q.criteria).map(([v, t]) => `${v}: ${t}`);
    return `### Rubric ${metric}\n${q.instructions}\nCriteria:\n${criteria.join("\n")}`;
  }).join("\n\n")}\n\nAnswer for every role_id r0..r${roleIds.length - 1}: for a score rubric, the level 0–4; for a predicate rubric, the probability (0–1) that its true criterion holds.`;
  const item = { type: "object", additionalProperties: false, required: ["ref", ...metrics.map(([m]) => m)],
    properties: { ref: { type: "string" }, ...Object.fromEntries(metrics.map(([m, q]) => [m, { type: "number" }])) } };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model, reasoning: { effort: arg("effort", "low") },
      instructions,
      input: [{ role: "user", content: [{ type: "input_text", text: parts.shared + parts.batch }] }],
      text: { format: { type: "json_schema", name: "fit", strict: true, schema: { type: "object", additionalProperties: false,
        required: ["answers"], properties: { answers: { type: "array", items: item } } } } },
    }),
  });
  if (!response.ok) throw new Error(`Responses ${model} HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const raw = await response.json();
  const text = (raw.output ?? []).flatMap((o: any) => o.content ?? []).find((c: any) => c.type === "output_text")?.text ?? "{}";
  const answers = (JSON.parse(text).answers ?? []) as Record<string, any>[];
  const evaluations: { roleId: string; fit: Fit; raw: unknown }[] = [];
  const invalid: { roleId: string; error: string }[] = [];
  roleIds.forEach((roleId, index) => {
    const a = answers.find(x => x.ref === `r${index}`);
    if (!a) { invalid.push({ roleId, error: "no answer" }); return; }
    const fit = Object.fromEntries(metrics.map(([m, q]) => [m, q.type === "score" ? Number(a[m]) * 25 : Number(a[m]) * 100])) as Fit;
    evaluations.push({ roleId, fit, raw: a });
  });
  return { evaluations, invalid, errors: invalid.map(x => x.roleId) };
}

/** Deterministic shuffle so each repeat judges every company beside different batch-mates. */
function shuffled<T>(items: T[], seed: number) {
  const out = [...items];
  let state = seed * 2654435761 % 4294967296;
  for (let i = out.length - 1; i > 0; i--) {
    state = (state * 1664525 + 1013904223) % 4294967296;
    const j = state % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function main() {
  const run = arg("run");
  if (!run) throw new Error("--run <name> is needed");
  const personaKey = arg("persona", "p1")!;
  const datasetName = arg("dataset", "companies-v1")!;
  const rubricName = arg("rubric", "v4")!;
  const standing = arg("standing", "on") !== "off";
  const repeats = Number(arg("repeats", "3"));
  // "decisions" is the production evaluator (gpt-6-luna on OpenAI Decisions); a model name judges the same
  // input and rubric through the Responses API, to compare evaluators.
  const judge = arg("judge", "decisions")!;
  const personas = JSON.parse(readFileSync(join(TASK, "private/personas.json"), "utf8"));
  const persona = personas[personaKey] as { userId: string; matchingId?: string };
  const dataset = JSON.parse(readFileSync(join(TASK, `${datasetName}.json`), "utf8")) as {
    companies: { id: string; name: string; label: "positive" | "negative"; confirmed?: boolean }[];
  };
  const rubric = JSON.parse(readFileSync(`src/lib/externalRecommendationsV2/fitQuestions.${rubricName}.json`, "utf8"));

  const admin = getTalentSupabaseAdmin();
  // The same evaluator context a search on this goal builds (externalSearch.requestExternalMatchingSearch).
  const [loaded, profile, matching] = await Promise.all([
    loadExternalContext(admin, persona.userId),
    readProfileSnapshot({ admin, userId: persona.userId }),
    persona.matchingId
      ? (admin.from("talent_matchings" as never) as any).select("criteria").eq("id", persona.matchingId).eq("talent_id", persona.userId).single()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (matching.error) throw new Error(matching.error.message);
  const criteria = matching.data?.criteria ?? { brief: loaded.context.search_brief };
  const snapshot = profile.snapshot;
  const context: Record<string, unknown> = {
    ...loaded.context,
    profile: { ...snapshot.talentUser, experiences: snapshot.talentExperiences, educations: snapshot.talentEducations, extras: snapshot.talentExtras },
    search_brief: criteria.brief ?? criteria.searchBrief ?? criteria,
    matching_scope: criteria.scope ?? null,
  };
  delete context.behavior_source_watermark;

  const material = await loadEvaluationMaterial({
    admin, userId: persona.userId, context, roleRows: [], companyIds: dataset.companies.map(c => c.id),
  });
  if (!standing) material.standing.clear();
  const describedIds = new Set(material.companyCards.map(card => card.roleId.replace(/^company:/, "")));
  const skipped = dataset.companies.filter(c => !describedIds.has(c.id)).map(c => c.name);
  const described = material.companyCards.map(card => describeForEvaluation(material, card, {
    locale: "ko", provider: "openai", scoringContext: context, profileId: profile.profileId, profileRevision: profile.revision,
  }));
  const labelOf = new Map(dataset.companies.map(c => [c.id, c]));

  const scores = new Map<string, { fits: Fit[]; scores: number[] }>();
  const inputs: unknown[] = [];
  const batchMs: number[] = [];
  for (let repeat = 0; repeat < repeats; repeat++) {
    const order = shuffled(described, repeat + 1);
    await mapConcurrent(chunks(order, 10), 4, async batch => {
      const batchStarted = Date.now();
      const parts = buildScoringInputParts(context, batch.map(b => b.candidate));
      const roleIds = batch.map(b => b.card.roleId);
      // "decisions": gpt-6-luna on Decisions with --rubric; "terra": the production terra evaluator (its own rubric,
      // decisions.ts rubricFor); any other model name answers --rubric through Responses, for comparison.
      const parsed = judge === "decisions"
        ? await (async () => {
          const request = buildDecisionRequest("openai", parts, roleIds, rubric);
          const response = await callDecisionRequest("openai", request);
          return parseDecisionBatch("openai", response.raw, roleIds, rubric);
        })()
        : judge === "terra" ? await callDecisions("terra", parts, roleIds)
        : judge === "harper" ? await callDecisions(careerFitProvider(), parts, roleIds, undefined, { level: true })
        : await judgeWithResponses(judge, parts, roleIds, rubric);
      if (repeat === 0) inputs.push({ roleIds, parts });
      batchMs.push(Date.now() - batchStarted);
      for (const evaluation of parsed.evaluations) {
        const id = evaluation.roleId.replace(/^company:/, "");
        const entry = scores.get(id) ?? { fits: [], scores: [] };
        entry.fits.push(evaluation.fit);
        // Harper's searches order level-rubric answers by levelRank (externalSearch stores it as the rank).
        entry.scores.push(judge === "harper" || judge === "terra" ? levelRank(evaluation.fit) : rankScore(evaluation.fit));
        scores.set(id, entry);
      }
      for (const failure of parsed.invalid) console.warn("invalid", failure.roleId, failure.error);
    });
    console.log(`repeat ${repeat + 1}/${repeats} done`);
  }

  const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / Math.max(1, values.length);
  const rows = [...scores.entries()].map(([id, entry]) => {
    const company = labelOf.get(id)!;
    const component = (key: keyof Fit) => mean(entry.fits.map(fit => fit[key]));
    return {
      id, name: company.name, label: company.label, confirmed: Boolean(company.confirmed),
      score: mean(entry.scores), min: Math.min(...entry.scores), max: Math.max(...entry.scores),
      mutualFit: component("mutualFit"), candidateInterest: component("candidateInterest"),
      companyInterest: component("companyInterest"), constraintPass: component("constraintPass"),
    };
  }).sort((a, b) => b.score - a.score);
  const positives = rows.filter(r => r.label === "positive"), negatives = rows.filter(r => r.label === "negative");
  let wins = 0;
  for (const p of positives) for (const n of negatives) wins += p.score > n.score ? 1 : p.score === n.score ? 0.5 : 0;
  const auc = wins / Math.max(1, positives.length * negatives.length);
  const topK = rows.slice(0, positives.length);
  const rankOf = (name: string) => rows.findIndex(r => r.name === name) + 1;
  const metrics = {
    auc: +auc.toFixed(3),
    precisionAtPositives: +(topK.filter(r => r.label === "positive").length / Math.max(1, positives.length)).toFixed(3),
    meanPositive: +mean(positives.map(r => r.score)).toFixed(1),
    meanNegative: +mean(negatives.map(r => r.score)).toFixed(1),
    worstPositiveRank: Math.max(...positives.map(r => rankOf(r.name))),
    bestNegativeRank: Math.min(...negatives.map(r => rankOf(r.name))),
    confirmedNegativeRanks: negatives.filter(r => r.confirmed).map(r => `${r.name} #${rankOf(r.name)}`),
    meanSpread: +mean(rows.map(r => r.max - r.min)).toFixed(1),
    batchSecondsMedian: +([...batchMs].sort((a, b) => a - b)[Math.floor(batchMs.length / 2)] / 1000).toFixed(1),
  };
  const dir = join(TASK, "runs", run);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "result.json"), JSON.stringify({ run, persona: personaKey, dataset: datasetName, rubric: rubricName, judge, standing, repeats, skipped, metrics, rows }, null, 2), { mode: 0o600 });
  writeFileSync(join(dir, "inputs.json"), JSON.stringify(inputs, null, 2), { mode: 0o600 });
  const table = rows.map((r, i) => `| ${i + 1} | ${r.name}${r.confirmed ? " (confirmed)" : ""} | ${r.label === "positive" ? "+" : "−"} | ${r.score.toFixed(1)} | ${r.min.toFixed(0)}–${r.max.toFixed(0)} | ${r.mutualFit.toFixed(0)} | ${r.candidateInterest.toFixed(0)} | ${r.companyInterest.toFixed(0)} | ${r.constraintPass.toFixed(0)} |`);
  const summary = [
    `# ${run}`, "", `judge ${judge} · rubric ${rubricName} · standing ${standing ? "on" : "off"} · repeats ${repeats} · dataset ${datasetName}`, "",
    "```", JSON.stringify(metrics, null, 2), "```", "", skipped.length ? `Skipped (not an external company option): ${skipped.join(", ")}` : "", "",
    "| # | company | label | score | range | mutual | interest | employer | constraint |", "|---|---|---|---|---|---|---|---|---|", ...table,
  ].join("\n");
  writeFileSync(join(dir, "summary.md"), summary, { mode: 0o600 });
  console.log(summary);
}
main().catch(error => { console.error(error); process.exit(1); });
