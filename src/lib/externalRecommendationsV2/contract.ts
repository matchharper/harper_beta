import { createHash } from "node:crypto";
import { z } from "zod";
import { decisionsModel } from "../llm/decisions";
import levelRubric from "./fitQuestions.v5.json";

export const EXPERIMENT = "external-recommendations-2026-10-v1";
export const V2_RUN_VERSION = "external-recommendations-v2";
export const PROMPT_VERSION = "external-fit-questions-v11-company-itself";
/** The rubric the terra evaluator answers (fitQuestions.v5.json): their interest judged as a step up or down. */
export const LEVEL_PROMPT_VERSION = "external-fit-questions-v12-level";
export const SEARCH_PLAN_VERSION = "external-search-v2-combined-title-v3";
export const providerSchema = z.enum(["openai", "jev", "terra"]);
export type FitProvider = z.infer<typeof providerSchema>;
export const providerModels = {
  /** The configured Decisions model (src/lib/llm/decisions.ts); the request shape stays OpenAI's. */
  get openai() {
    return decisionsModel();
  },
  jev: "typesafe/jev-1.13",
  // OpenAI Responses with the same evidence and a rubric that judges level (decisions.ts).
  terra: "gpt-6.1-terra",
} as const;
/** The web/Worker automatic engine's evaluator. */
export function fitProvider(): FitProvider {
  return providerSchema.parse(process.env.EXTERNAL_FIT_V2_PROVIDER || "openai");
}
/**
 * Harper's own searches: the configured Decisions model (pplx-decider since 2026-11-26) with the level rubric
 * (fitQuestions.v5.json). On the frozen company set it scored AUC 0.79, gpt-6-luna 0.59–0.63 and gpt-6.1-terra 0.95
 * at about ten times luna's cost; docs/evaluation/career-company-scoring. CAREER_FIT_PROVIDER=terra uses terra.
 */
export function careerFitProvider(): FitProvider {
  return providerSchema.parse(process.env.CAREER_FIT_PROVIDER || "openai");
}
/** How the terra evaluator is asked to answer each question (decisions.ts). */
export const RESPONSES_ANSWER_RULE = "for a score rubric a number from 0 to 4 with one decimal, where the whole numbers are its ordered criteria and a decimal places the option between the two it falls between; for a predicate rubric the probability (0–1) that its true criterion holds.";
/**
 * Which stored evaluations a search may reuse. For terra the key carries a hash of the rubric and the answer rule
 * themselves: on 2026-11-26 the answer rule changed without a version bump, and 9–25% of later searches' options
 * kept scores asked the old way. The Decisions key stays as it was, since changing it rescores every user's pool.
 */
export function evaluatorKey(provider: FitProvider, options: { level?: boolean; model?: string } = {}) {
  if (provider === "terra")
    return `${LEVEL_PROMPT_VERSION}:${fingerprint({ rubric: levelRubric, answer: RESPONSES_ANSWER_RULE }).slice(0, 12)}:${provider}:${providerModels[provider]}`;
  // A Decisions model chosen for one search (dev controls) names its own key, so its scores stay apart.
  const model = provider === "openai" && options.model ? options.model : providerModels[provider];
  // Harper's searches ask a Decisions model the level rubric; the Worker engine keeps v4 under its own key.
  if (options.level)
    return `${LEVEL_PROMPT_VERSION}:${fingerprint({ rubric: levelRubric, rank: `interest-gated-${REACH_FLOOR}` }).slice(0, 12)}:${provider}:${model}`;
  return `${PROMPT_VERSION}:${provider}:${model}`;
}
export function fingerprint(value: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, stable(x)])
          )
        : v;
  return createHash("sha256")
    .update(JSON.stringify(stable(value)))
    .digest("hex");
}
// Historical A/B reports only. New recommendation runs always use V2.
export function externalVariant(talentId: string): "control" | "v2" {
  return createHash("sha256")
    .update(`${EXPERIMENT}:${talentId.toLowerCase()}`)
    .digest()[0] < 128
    ? "control"
    : "v2";
}
const score = z.number().finite().min(0).max(100);
export const fitSchema = z.object({
  candidateInterest: score,
  companyInterest: score,
  mutualFit: score,
  constraintPass: score,
});
// Historical six-metric records remain readable, but cannot satisfy the current
// evaluator version or be synthesized from a new four-metric response.
export const legacyFitSchema = fitSchema.extend({
  roleFit: score,
  evidence: z.enum(["sufficient", "partial", "insufficient"]),
});
export type LegacyFit = z.infer<typeof legacyFitSchema>;
export type Fit = z.infer<typeof fitSchema>;
export type FitEvaluation = Fit & {
  roleId: string;
  raw: unknown;
  inputFingerprint: string;
  roleSourceHash: string;
  evaluatedAt: string;
  provider: FitProvider;
  model: string;
  promptVersion: string;
};
// Shared by Career result ordering and the web/Worker automatic engine.
export const FIT_RANKING_WEIGHTS = {
  mutualFit: 0.55,
  candidateInterest: 0.35,
  companyInterest: 0.1,
} as const;
export const LEGACY_FIT_RANKING_WEIGHTS = {
  mutualFit: 0.45,
  candidateInterest: 0.35,
  companyInterest: 0.1,
  roleFit: 0.1,
} as const;

// The automatic engine retains its existing hard-constraint penalty.
export function rankScore(fit: Fit | LegacyFit) {
  const mutualAndRole = "roleFit" in fit
    ? LEGACY_FIT_RANKING_WEIGHTS.mutualFit * fit.mutualFit + LEGACY_FIT_RANKING_WEIGHTS.roleFit * fit.roleFit
    : FIT_RANKING_WEIGHTS.mutualFit * fit.mutualFit;
  const base = mutualAndRole +
    FIT_RANKING_WEIGHTS.candidateInterest * fit.candidateInterest +
    FIT_RANKING_WEIGHTS.companyInterest * fit.companyInterest;
  return fit.constraintPass <= 50
    ? base * 0.2 * (fit.constraintPass / 50) ** 2
    : base;
}
/**
 * Harper's order for options judged with the level rubric: how much they would want the move over where they
 * are and the moves open to them, among places that would plausibly take them. Below REACH_FLOOR the company's
 * interest halves it rather than adding a tenth. On the frozen company set the weighted sum gave AUC 0.79 and
 * this 0.94 (docs/evaluation/career-company-scoring, s10). Stored as the assessment's `rank`.
 */
export const REACH_FLOOR = 30;
export function levelRank(fit: Fit) {
  const base = fit.candidateInterest * (fit.companyInterest < REACH_FLOOR ? 0.5 : 1);
  return fit.constraintPass <= 50 ? base * 0.2 * (fit.constraintPass / 50) ** 2 : base;
}
/** An assessment's order: the rank its evaluator stored, else the weighted score. */
export function assessmentRank(assessment: unknown) {
  const value = assessment as { rank?: unknown; fit?: unknown } | null | undefined;
  if (typeof value?.rank === "number" && Number.isFinite(value.rank)) return value.rank;
  return rankScore((value?.fit ?? value) as Fit | LegacyFit);
}
// Truncate, never round, only at the next LLM boundary; preserve stored precision.
export function scoreForLlm(value: number) {
  return Math.trunc(value * 10) / 10;
}
export function fitForLlm(value: unknown) {
  const fit = z.union([legacyFitSchema, fitSchema]).parse(value);
  return Object.fromEntries(
    Object.entries(fit).map(([key, v]) => [
      key,
      typeof v === "number" ? scoreForLlm(v) : v,
    ])
  );
}
// Control-cache scores have no V2 dimensions; do not invent missing evidence.
export const priorFitSchema = z.union([
  z.object({ legacyScore: score }).strict(),
  legacyFitSchema,
  fitSchema,
]);
export function priorFitForLlm(value: unknown) {
  const legacy = z.object({ legacyScore: score }).strict().safeParse(value);
  return legacy.success
    ? { legacyScore: scoreForLlm(legacy.data.legacyScore) }
    : fitForLlm(value);
}
export function cachedFitEligible(fit: Fit) {
  return (
    fit.mutualFit >= 25 &&
    fit.constraintPass > 50 &&
    fit.candidateInterest >= 25
  );
}
export const planDecisionSchema = z.object({
  defaultAction: z.enum(["reuse", "explore", "replace"]),
  targetSalaryKrw: z.number().finite().positive().nullable(),
  plan: z.record(z.unknown()).nullable(),
});
export const workerSearchContextSchema = z.object({
  search_goal_seed: z.string().max(700),
  companion_actions: z.array(z.string().max(100)).max(8),
  search_history: z.array(z.string().max(2400)).max(4),
});
export type WorkerSearchContext = z.infer<typeof workerSearchContextSchema>;
export type SearchDefault = {
  revision: string;
  plan: import("./countries").V2SearchPlan;
  sql: string;
  titleVectors: number[][];
  contextFingerprint: string;
  targetSalaryKrw: number | null;
  version: string;
};
export function chunks<T>(items: T[], size = 10): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  );
}
export async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const errors: unknown[] = [];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        try {
          results[i] = await fn(items[i], i);
        } catch (error) {
          errors.push(error);
        }
      }
    })
  );
  // Drain every batch before propagating failure so successful pair writes are never abandoned.
  if (errors.length)
    throw new AggregateError(errors, `${errors.length} batch(es) failed`);
  return results;
}
