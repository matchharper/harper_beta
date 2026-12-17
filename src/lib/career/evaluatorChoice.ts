/**
 * Which Decisions model scores options in a search the person's message starts (2026-12-01). Dev controls choose
 * one per message to compare them; everything else (background runs, production) uses the configured model
 * (src/lib/llm/decisions.ts DEFAULT_DECISIONS_MODEL). The model is part of an evaluation's reuse key, so the two never
 * share saved scores.
 */
import { OPENAI_DECISIONS_MODEL, PPLX_DECIDER_MODEL } from "@/lib/llm/decisions";

export const CAREER_DECISIONS_MODELS = [PPLX_DECIDER_MODEL, OPENAI_DECISIONS_MODEL] as const;
export type CareerDecisionsModel = (typeof CAREER_DECISIONS_MODELS)[number];

const known = (value: unknown): value is CareerDecisionsModel =>
  typeof value === "string" && (CAREER_DECISIONS_MODELS as readonly string[]).includes(value);

/** A chosen model only from dev controls; otherwise none, so the configured model scores. */
export function resolveCareerDecisionsModel(value: unknown, canUseDevControls: boolean): CareerDecisionsModel | undefined {
  return canUseDevControls && known(value) ? value : undefined;
}

/** Read only server-authorized source-message metadata, including on resume and queued replies. */
export function readCareerDecisionsModel(payload: unknown): CareerDecisionsModel | undefined {
  const value = payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>).careerDecisionsModel
    : undefined;
  return known(value) ? value : undefined;
}
