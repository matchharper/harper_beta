import { runDetached } from "@/lib/server/runDetached";
import { recordDirectUsage } from "./usage";
import { sendDecisions } from "../llm/decisions";
import type { ScoringInputParts } from "./scoringInput";
import rubric from "./fitQuestions.v4.json";
import levelRubric from "./fitQuestions.v5.json";
import {
  fitSchema,
  providerModels,
  RESPONSES_ANSWER_RULE,
  type Fit,
  type FitProvider,
} from "./contract";

export const COMMON_SCORING_INSTRUCTIONS = rubric.commonInstructions;

type Question = { type: string; instructions: string; criteria: unknown };
// Keep the rubric verbatim in shared input; questions bind only role and metric.
const metricRubrics = (source: typeof rubric) => Object.entries(source.questions as Record<string, Question>).map(([metric, q]) => {
  const criteria = Array.isArray(q.criteria)
    ? (q.criteria as string[]).map((text, index) => `${index}: ${text}`)
    : Object.entries(q.criteria as Record<string, string>).map(([value, text]) => `${value}: ${text}`);
  return `### Rubric ${metric}\n${q.instructions}\nCriteria:\n${criteria.join("\n")}`;
}).join("\n\n");
const sharedInstructionsOf = (scoringRubric: typeof rubric) =>
  `## Shared evaluation instructions (apply to every question)\n${scoringRubric.commonInstructions}\nApply each named rubric in full, including all qualifications and exceptions, only to the role_id bound by the question. Other roles are independent evidence, never comparison anchors.\n## Shared metric rubrics\n${metricRubrics(scoringRubric)}`;
/** The rubric each evaluator answers: terra judges their interest as a step up or down (v5). */
export const rubricFor = (provider: FitProvider, options: { level?: boolean } = {}): typeof rubric =>
  provider === "terra" || options.level ? levelRubric as unknown as typeof rubric : rubric;
export const SHARED_METRIC_RUBRICS = metricRubrics(rubric);

export function buildDecisionRequest(
  provider: FitProvider,
  evidence: string | ScoringInputParts,
  roleIds: string[],
  scoringRubric: typeof rubric = rubric
) {
  const parts = typeof evidence === "string" ? { shared: "", batch: evidence } : evidence;
  const input = parts.shared + parts.batch;
  if (
    !roleIds.length ||
    roleIds.length > 10 ||
    new Set(roleIds).size !== roleIds.length
  )
    throw new Error("Decisions expects 1–10 unique roles");
  const sharedInstructions = sharedInstructionsOf(scoringRubric);
  const sharedInput = `${sharedInstructions}\n\n## Supplied evidence\n${input}`;
  const entries = roleIds.flatMap((_, index) =>
    Object.entries(scoringRubric.questions).map(([metric, value]) => {
      const q = value as Question;
      const name = `r${index}_${metric}`;
      const instructions = `For role_id r${index}, apply shared instructions and Rubric ${metric}. ${q.type === "noul" ? "Estimate probability of its true criterion (false is the contrary event)." : q.type === "score" ? "Levels 0–4 use its ordered criteria." : "Choice values use its criteria."}`;
      return { name, metric, q, instructions };
    })
  );
  if (provider === "jev")
    return {
      model: providerModels.jev,
      state: { evidence: sharedInput },
      questions: Object.fromEntries(
        entries.map(({ name, metric, q, instructions }) => [
          name,
          {
            type: q.type,
            instructions,
            criteria: Array.isArray(q.criteria)
              ? q.criteria.map((_, i) => `Rubric ${metric}, criterion ${i} in the input.`)
              : Object.fromEntries(Object.keys(q.criteria as Record<string, string>).map(value =>
                  [value, `Rubric ${metric}, criterion ${value} in the input.`])),
          },
        ])
      ),
      provider: { allow_fallbacks: false, data_collection: "deny" },
    };
  // The default implicit boundary sits after each batch's own opportunities, so
  // every batch paid a cache write no later batch could read. Mark only the
  // rubric and the candidate evidence that repeat across a run's batches.
  const cacheBoundary = { prompt_cache_breakpoint: { mode: "explicit" as const } };
  return {
    model: providerModels.openai,
    prompt_cache_options: { mode: "explicit" as const },
    input: [
      { role: "developer", content: [{ type: "input_text" as const, text: sharedInstructions, ...cacheBoundary }] },
      { role: "user", content: [
        ...(parts.shared ? [{ type: "input_text" as const, text: parts.shared, ...cacheBoundary }] : []),
        { type: "input_text" as const, text: parts.batch },
      ] },
    ],
    questions: entries.map(({ name, q, instructions }) => {
      if (q.type === "noul") {
        return {
          name,
          type: "predicate",
          instructions,
        };
      }
      if (q.type === "score")
        return {
          name,
          type: "score",
          instructions,
          levels: (q.criteria as string[]).map((_, i) => ({ label: String(i) })),
        };
      return {
        name,
        type: "choice",
        instructions,
        choices: Object.keys(q.criteria as Record<string, string>).map(value => ({ value })),
      };
    }),
  };
}
export function parseDecisionBatch(
  provider: FitProvider,
  raw: any,
  roleIds: string[],
  scoringRubric: typeof rubric = rubric
) {
  const rubricQuestions = scoringRubric.questions as Record<string, Question>;
  const entries: Array<[string, any]> =
    provider === "openai"
      ? (Array.isArray(raw?.answers) ? raw.answers : []).map((a: any) => [
          a.name,
          a,
        ])
      : Object.entries(raw?.answers ?? {});
  const answers = new Map<string, any>();
  const duplicates = new Set<string>();
  for (const [name, answer] of entries) {
    if (answers.has(name)) duplicates.add(name);
    answers.set(name, answer);
  }
  const evaluations: Array<{ roleId: string; fit: Fit; raw: unknown }> = [];
  const errors: string[] = [];
  const invalid: Array<{ roleId: string; raw: unknown; error: string }> = [];
  roleIds.forEach((roleId, i) => {
    const row: Record<string, any> = {};
    const original: Record<string, any> = {};
    for (const metric of Object.keys(rubricQuestions)) {
      const a: any = answers.get(`r${i}_${metric}`);
      original[metric] = a;
      if (!a || a.type === "refusal" || duplicates.has(`r${i}_${metric}`))
        continue;
      // A score question has five ordered levels (0–4); a predicate is a probability. Both report 0–100.
      row[metric] =
        rubricQuestions[metric].type === "score"
          ? typeof a.score === "number"
            ? a.score * 25
            : undefined
          : typeof (provider === "openai" ? a.probability : a.noul) === "number"
            ? (provider === "openai" ? a.probability : a.noul) * 100
            : undefined;
    }
    const result = fitSchema.safeParse(row);
    if (result.success)
      evaluations.push({ roleId, fit: result.data, raw: original });
    else {
      errors.push(roleId);
      invalid.push({
        roleId,
        raw: original,
        error: "Invalid or incomplete metric contract",
      });
    }
  });
  return { evaluations, errors, invalid };
}
export async function callDecisions(
  provider: FitProvider,
  input: string | ScoringInputParts,
  roleIds: string[],
  signal?: AbortSignal,
  /**
   * level: the rubric that judges a move up or down (Harper's searches); model: a Decisions model chosen for this
   * search; fallbackModel: the model tried when that one fails, instead of the configured fallback.
   */
  options: { level?: boolean; model?: string; fallbackModel?: string } = {}
) {
  const scoringRubric = rubricFor(provider, options);
  if (provider === "terra") return callResponsesFit(providerModels.terra, input, roleIds, scoringRubric, signal);
  // A Decisions model served by OpenRouter receives the OpenRouter form its evaluation used
  // (docs/evaluation/external-decisions-summary-ranking, 2026-11-26); the OpenAI form serves OpenAI models.
  const response = await callDecisionRequest(provider, buildDecisionRequest(provider, input, roleIds, scoringRubric), signal,
    provider === "openai" ? { openrouterRequest: buildDecisionRequest("jev", input, roleIds, scoringRubric), model: options.model,
      fallbackModel: options.fallbackModel } : {});
  const parsed = parseDecisionBatch(provider, response.raw, roleIds, scoringRubric);
  return { ...parsed, attempts: response.attempts, unknownCostAttempts: response.unknownCostAttempts,
    elapsedMs: response.elapsedMs, usage: response.raw.usage ?? null, model: response.model, answeredBy: response.answeredBy };
}

/**
 * The same instructions, rubric and evidence as a Decisions request, answered by a Responses model as JSON: a
 * level 0–4 for every score question and a probability for every predicate, per role reference. The shared
 * instructions and the candidate evidence come first so a run's batches reuse the cached prefix.
 */
export async function callResponsesFit(
  model: string,
  evidence: string | ScoringInputParts,
  roleIds: string[],
  scoringRubric: typeof rubric,
  signal?: AbortSignal
) {
  const parts = typeof evidence === "string" ? { shared: "", batch: evidence } : evidence;
  if (!roleIds.length || roleIds.length > 10 || new Set(roleIds).size !== roleIds.length)
    throw new Error("The evaluator expects 1–10 unique roles");
  const metrics = Object.entries(scoringRubric.questions as Record<string, Question>);
  const answer = {
    type: "object", additionalProperties: false, required: ["ref", ...metrics.map(([metric]) => metric)],
    properties: { ref: { type: "string" }, ...Object.fromEntries(metrics.map(([metric]) => [metric, { type: "number" }])) },
  };
  const request = {
    model,
    reasoning: { effort: "low" },
    // Decisions returns a level's expected value; a model answering one whole level puts most good options on the
    // same score. A decimal places the option between two criteria.
    instructions: `${sharedInstructionsOf(scoringRubric)}\n\nAnswer for every role_id r0..r${roleIds.length - 1}: ${RESPONSES_ANSWER_RULE}`,
    input: [{ role: "user", content: [{ type: "input_text", text: `## Supplied evidence\n${parts.shared}${parts.batch}` }] }],
    text: { format: { type: "json_schema", name: "fit", strict: true, schema: {
      type: "object", additionalProperties: false, required: ["answers"], properties: { answers: { type: "array", items: answer } },
    } } },
  };
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("Missing openai scoring credential");
  const started = Date.now();
  let raw: any = {};
  let attempts = 0;
  while (attempts < 2) {
    attempts++;
    try {
      const timeout = AbortSignal.timeout(90_000);
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        await response.body?.cancel();
        if (retryable && attempts < 2) continue;
        throw Object.assign(new Error(`Responses evaluator HTTP ${response.status}`), { attempts });
      }
      raw = await response.json();
      break;
    } catch (error) {
      signal?.throwIfAborted();
      const transient = error instanceof TypeError || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name));
      if (transient && attempts < 2) continue;
      throw Object.assign(error instanceof Error ? error : new Error("Responses evaluator failed"), { attempts });
    }
  }
  const responsesMs = Date.now() - started;
  runDetached("responses evaluator usage", () => recordDirectUsage("openai_responses", model, raw.usage, responsesMs));
  const text = (raw.output ?? []).flatMap((item: any) => item.content ?? []).find((part: any) => part.type === "output_text")?.text ?? "{}";
  let answers: Record<string, unknown>[] = [];
  try { answers = JSON.parse(text).answers ?? []; } catch { answers = []; }
  const evaluations: Array<{ roleId: string; fit: Fit; raw: unknown }> = [];
  const invalid: Array<{ roleId: string; raw: unknown; error: string }> = [];
  roleIds.forEach((roleId, index) => {
    const a = answers.find(item => item.ref === `r${index}`);
    const row = a ? Object.fromEntries(metrics.map(([metric, q]) => {
      const value = Number(a[metric]);
      return [metric, q.type === "score" ? value * 25 : value * 100];
    })) : {};
    const parsed = fitSchema.safeParse(row);
    if (parsed.success) evaluations.push({ roleId, fit: parsed.data, raw: a });
    else invalid.push({ roleId, raw: a ?? null, error: "Invalid or incomplete metric contract" });
  });
  return { evaluations, errors: invalid.map(item => item.roleId), invalid, attempts, unknownCostAttempts: 0,
    elapsedMs: Date.now() - started, usage: raw.usage ?? null, model: typeof raw.model === "string" ? raw.model : model,
    answeredBy: undefined as string | undefined };
}

/** Shared transport; callers own their questions and parse the answers. */
export async function callDecisionRequest(provider: FitProvider, request: Record<string, unknown>, signal?: AbortSignal,
  options: { openrouterRequest?: Record<string, unknown>; model?: string; fallbackModel?: string } = {}) {
  // "openai" is the configured Decisions model (src/lib/llm/decisions.ts) with OpenAI's request shape;
  // "jev" is OpenRouter's own shape for typesafe/jev.
  const key = process.env.OPENROUTER_API_KEY;
  if (provider !== "openai" && !key) throw new Error(`Missing ${provider} scoring credential`);
  const started = Date.now();
  const endpoint = provider === "openai" ? "openai_decisions" : "jev_decisions";
  let raw: Record<string, unknown> = {};
  let attempts = 0;
  /** The Decisions model whose answer is returned: the primary, or the fallback when the primary failed. */
  let answeredBy: string | undefined;
  while (attempts < 2) {
    attempts++;
    const attemptStarted = Date.now();
    let receivedUsage = false;
    try {
      const sent = provider === "openai"
        ? await sendDecisions(request, { ...options, signal, timeoutMs: 30_000 })
        : null;
      const timeout = AbortSignal.timeout(30_000);
      const response = sent?.response ?? await fetch(
        "https://openrouter.ai/api/alpha/decisions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(request),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        }
      );
      if (!response.ok) {
        const retryable =
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500;
        await response.body?.cancel();
        if (retryable && attempts < 2) {
          const seconds = Number(response.headers.get("retry-after") ?? 0.25);
          await new Promise((resolve) =>
            setTimeout(
              resolve,
              Number.isFinite(seconds)
                ? Math.max(250, Math.min(5000, seconds * 1000))
                : 250
            )
          );
          continue;
        }
        throw Object.assign(
          new Error(`Decisions ${provider} HTTP ${response.status}`),
          { attempts }
        );
      }
      raw = await response.json();
      if (sent) {
        raw = sent.call.readAnswers(raw);
        answeredBy = sent.call.model;
      }
      receivedUsage = true;
      break;
    } catch (error) {
      signal?.throwIfAborted();
      const transient =
        error instanceof TypeError ||
        (error instanceof Error &&
          ["TimeoutError", "AbortError"].includes(error.name));
      if (transient && attempts < 2) continue;
      throw Object.assign(
        error instanceof Error ? error : new Error("Decisions request failed"),
        { attempts }
      );
    } finally {
      if (!receivedUsage) {
        // A usage receipt is a record, not part of the answer: the next batch does not wait for its database write.
        const elapsedMs = Date.now() - attemptStarted;
        runDetached("decisions usage", () => recordDirectUsage(endpoint, providerModels[provider], null, elapsedMs));
      }
    }
  }
  const usedModel = typeof raw.model === "string" ? raw.model : providerModels[provider];
  const usedMs = Date.now() - started;
  runDetached("decisions usage", () => recordDirectUsage(endpoint, usedModel, raw.usage, usedMs));
  return {
    raw,
    attempts,
    unknownCostAttempts: attempts - 1,
    elapsedMs: Date.now() - started,
    usage: raw.usage ?? null,
    model: typeof raw.model === "string" ? raw.model : providerModels[provider],
    answeredBy,
  };
}
