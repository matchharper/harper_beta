/**
 * The model behind every Decisions API call, chosen in one place.
 *
 * DEFAULT_DECISIONS_MODEL is the primary model and DECISIONS_FALLBACK_MODEL the one tried when the primary
 * call fails. Both are chosen here in code, never by environment variables (2026-12-17).
 * An OpenRouter id ("vendor/model") is sent to OpenRouter's Decisions API; any other id to OpenAI's.
 * Callers build OpenAI's request shape and read OpenAI's answer shape: `input` plus a `questions` array
 * in, an `answers` array of predicate/score/choice answers out. This module translates both directions
 * for OpenRouter; a caller with its own OpenRouter form passes it as `openrouterRequest`.
 * harper_worker/decisions_api.py and data_sc/jobpostings/decisions_api.py are copies of the same contract.
 */
export const OPENAI_DECISIONS_MODEL = "gpt-6-luna";
/** Only the free endpoint exists today (2026-11-26); evaluated in docs/evaluation/external-decisions-summary-ranking. */
export const PPLX_DECIDER_MODEL = "perplexity/pplx-decider-v1.3:free";
/**
 * The paid, cheaper decider ($0.01 per 1M input tokens, 2026-12-11). A search that scores only its likeliest
 * options falls back to it instead of DECISIONS_FALLBACK_MODEL (career/matching/predictedFit.ts). On the frozen
 * ranking set it put a liked posting above a disliked one 55.1% of the time; pplx-decider-v1.3 61.4%.
 */
export const PPLX_DECIDER_FLASH_MODEL = "perplexity/pplx-decider-flash-v1.2";
/** $0.021 per 1M input tokens on OpenRouter (2026-12-21). The fallback since 2026-12-21; gpt-6-luna before. */
export const JEV_DECISIONS_MODEL = "typesafe/jev-1.16";
export const DEFAULT_DECISIONS_MODEL = PPLX_DECIDER_MODEL;
export const DECISIONS_FALLBACK_MODEL = JEV_DECISIONS_MODEL;

const OPENAI_URL = "https://api.openai.com/v1/decisions";
const OPENROUTER_URL = "https://openrouter.ai/api/alpha/decisions";
const OPENROUTER_PROVIDER = { allow_fallbacks: false, data_collection: "deny" };

export type DecisionsTransport = "openai" | "openrouter";
type Row = Record<string, any>;
type DecisionsOptions = { apiKey?: string; openrouterRequest?: Row };

/** Set only by the unit-test preload (scripts/lib/serverOnlyTestPreload.cjs): its fixtures are in OpenAI's shape. */
function unitTestModel(): string | undefined {
  return (globalThis as { __HARPER_UNIT_TEST_DECISIONS_MODEL__?: string }).__HARPER_UNIT_TEST_DECISIONS_MODEL__;
}

export function decisionsModel(): string {
  return unitTestModel() ?? DEFAULT_DECISIONS_MODEL;
}

/** Tried once when the primary model's call fails; null when it is the primary or the unit-test stand-in is set. */
export function decisionsFallbackModel(): string | null {
  if (unitTestModel()) return null;
  return DECISIONS_FALLBACK_MODEL !== decisionsModel() ? DECISIONS_FALLBACK_MODEL : null;
}

export function decisionsTransport(model = decisionsModel()): DecisionsTransport {
  return model.includes("/") ? "openrouter" : "openai";
}

/** One HTTP call to one model: `fetch(call.url, call.init)`, then `call.readAnswers(json)`. */
export function prepareDecisionsCall(request: Row, options: DecisionsOptions & { model?: string } = {}) {
  const model = options.model ?? decisionsModel();
  const transport = decisionsTransport(model);
  const keyName = transport === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY";
  const key = options.apiKey ?? process.env[keyName]?.trim();
  if (!key) throw new Error(`Missing ${keyName} for Decisions model ${model}`);
  const openrouterRequest = options.openrouterRequest;
  const body = transport === "openai" ? { ...request, model }
    : openrouterRequest ? { provider: OPENROUTER_PROVIDER, ...openrouterRequest, model }
    : toOpenRouterRequest({ ...request, model });
  return {
    model,
    transport,
    url: transport === "openai" ? OPENAI_URL : OPENROUTER_URL,
    init: {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    readAnswers: (raw: any): any =>
      transport === "openai" ? raw : fromOpenRouterResponse(raw, openrouterRequest ?? request),
  };
}

/**
 * Sends one Decisions request: the primary model first, then the fallback model when the primary has no
 * credential, does not answer within `timeoutMs`, or answers with a non-success status. Each model gets
 * the caller's own timeout. Callers keep their retry and receipt policy around this one send; the
 * returned response is the last model's, and `call.readAnswers` reads its JSON.
 */
export async function sendDecisions(
  request: Row,
  options: DecisionsOptions & {
    signal?: AbortSignal; timeoutMs: number; fetch?: typeof fetch;
    /** This call's primary model instead of DEFAULT_DECISIONS_MODEL (dev controls); the fallback stays DECISIONS_FALLBACK_MODEL. */
    model?: string;
    /** This call's fallback model instead of DECISIONS_FALLBACK_MODEL. */
    fallbackModel?: string;
  }
) {
  const primary = options.model?.trim() || decisionsModel();
  const fallback = options.fallbackModel?.trim() || decisionsFallbackModel();
  const models = [primary, fallback && fallback !== primary ? fallback : null].filter((model): model is string => !!model);
  for (const [index, model] of models.entries()) {
    const last = index === models.length - 1;
    let call: ReturnType<typeof prepareDecisionsCall>;
    try {
      call = prepareDecisionsCall(request, { ...options, model });
    } catch (error) {
      if (last) throw error;
      console.warn("[decisions] falling back", { from: model, reason: String(error) });
      continue;
    }
    const timeout = AbortSignal.timeout(options.timeoutMs);
    try {
      const response = await (options.fetch ?? fetch)(call.url, {
        ...call.init,
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
      if (response.ok || last) return { response, call };
      console.warn("[decisions] falling back", { from: model, status: response.status });
      await response.body?.cancel();
    } catch (error) {
      options.signal?.throwIfAborted();
      if (last) throw error;
      console.warn("[decisions] falling back", { from: model, reason: error instanceof Error ? error.name : String(error) });
    }
  }
  throw new Error("No Decisions model is configured");
}

function inputText(input: unknown): string {
  if (typeof input === "string") return input;
  if (!Array.isArray(input)) return "";
  return input
    .map((message: Row) =>
      typeof message?.content === "string"
        ? message.content
        : Array.isArray(message?.content)
          ? message.content.map((part: Row) => (typeof part?.text === "string" ? part.text : "")).join("\n\n")
          : ""
    )
    .filter(Boolean)
    .join("\n\n");
}

export function toOpenRouterRequest(request: Row) {
  const questions: Row = {};
  for (const q of (request.questions ?? []) as Row[]) {
    if (q.type === "predicate") questions[q.name] = { type: "noul", instructions: q.instructions };
    else if (q.type === "score")
      questions[q.name] = {
        type: "score",
        instructions: q.instructions,
        criteria: (q.levels as Row[]).map((level) => level.description ?? level.label),
      };
    else if (q.type === "choice")
      questions[q.name] = {
        type: "choice",
        instructions: q.instructions,
        criteria: Object.fromEntries((q.choices as Row[]).map((c) => [c.value, c.description ?? c.value])),
      };
    else throw new Error(`Decisions question type ${q.type} has no OpenRouter form`);
  }
  return {
    model: request.model,
    state: { evidence: inputText(request.input) },
    questions,
    provider: OPENROUTER_PROVIDER,
  };
}

/** OpenRouter answers keyed by name become OpenAI's answer array, in request order. */
export function fromOpenRouterResponse(raw: any, request: Row) {
  const answers: Row = raw?.answers && typeof raw.answers === "object" && !Array.isArray(raw.answers) ? raw.answers : {};
  const questions: Row[] = Array.isArray(request.questions)
    ? request.questions
    : Object.entries((request.questions ?? {}) as Row).map(([name, q]) => ({ ...q, name }));
  const asked = new Map(questions.map((q) => [q.name, q]));
  const names = [...asked.keys()].filter((name) => name in answers);
  for (const name of Object.keys(answers)) if (!asked.has(name)) names.push(name);
  return {
    ...raw,
    answers: names.map((name) => {
      const answer: Row = answers[name] ?? {};
      if (answer.type === "noul") {
        const { noul, ...rest } = answer;
        return { ...rest, name, type: "predicate", probability: noul };
      }
      if (answer.type === "score") {
        const { legend: _legend, probabilities, ...rest } = answer;
        const levels: Row[] = asked.get(name)?.levels ?? [];
        return {
          ...rest,
          name,
          ...(probabilities && typeof probabilities === "object"
            ? {
                probabilities: Object.entries(probabilities as Record<string, number>)
                  .map(([value, probability]) => ({
                    value: Number(value),
                    label: levels[Number(value)]?.label ?? value,
                    probability,
                  }))
                  .sort((a, b) => a.value - b.value),
              }
            : {}),
        };
      }
      if (answer.type === "choice" && answer.probabilities && typeof answer.probabilities === "object")
        return {
          ...answer,
          name,
          probabilities: Object.entries(answer.probabilities as Record<string, number>).map(([value, probability]) => ({
            value,
            probability,
          })),
        };
      return { ...answer, name };
    }),
  };
}
