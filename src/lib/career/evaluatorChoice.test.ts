import assert from "node:assert/strict";
import test from "node:test";
import { OPENAI_DECISIONS_MODEL, PPLX_DECIDER_MODEL } from "@/lib/llm/decisions";
import { readCareerDecisionsModel, resolveCareerDecisionsModel } from "./evaluatorChoice";

test("only dev controls choose a known Decisions model, and a message carries only a known one", () => {
  assert.equal(resolveCareerDecisionsModel(OPENAI_DECISIONS_MODEL, true), OPENAI_DECISIONS_MODEL);
  assert.equal(resolveCareerDecisionsModel(OPENAI_DECISIONS_MODEL, false), undefined);
  assert.equal(resolveCareerDecisionsModel("gpt-6.1-terra", true), undefined);
  assert.equal(readCareerDecisionsModel({ careerDecisionsModel: PPLX_DECIDER_MODEL }), PPLX_DECIDER_MODEL);
  assert.equal(readCareerDecisionsModel({ careerDecisionsModel: "other" }), undefined);
  assert.equal(readCareerDecisionsModel(null), undefined);
});
