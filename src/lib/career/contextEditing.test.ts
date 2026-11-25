import assert from "node:assert/strict";
import test from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import {
  CAREER_CONTEXT_EDITING_BETA,
  careerContextManagement,
  readAppliedContextEdits,
} from "./contextEditing";
import { CLAUDE_HAIKU_MODEL, CLAUDE_MODEL, GPT_61_TERRA_MODEL } from "@/lib/llm/modelConfig";

test("Claude runs clear old tool results from 80,000 input tokens; OpenAI runs keep their prefix", () => {
  // Type-checked against the SDK: the request carries the SDK's own config and beta name.
  const sdkConfig: Anthropic.Beta.Messages.BetaContextManagementConfig | undefined = careerContextManagement(CLAUDE_MODEL);
  const sdkBeta: Anthropic.Beta.AnthropicBeta = CAREER_CONTEXT_EDITING_BETA;
  assert.ok(sdkConfig && sdkBeta);
  assert.equal(CAREER_CONTEXT_EDITING_BETA, "context-management-2025-06-27");
  for (const model of [CLAUDE_MODEL, CLAUDE_HAIKU_MODEL])
    assert.deepEqual(careerContextManagement(model), {
      edits: [{
        type: "clear_tool_uses_20250919",
        trigger: { type: "input_tokens", value: 80_000 },
        keep: { type: "tool_uses", value: 3 },
        clear_at_least: { type: "input_tokens", value: 20_000 },
        exclude_tools: ["upsert_plan"],
      }],
    });
  assert.equal(careerContextManagement(GPT_61_TERRA_MODEL), undefined);
  assert.equal(careerContextManagement("gpt-6-luna"), undefined);
});

test("applied edits are read from a response and absent when the server changed nothing", () => {
  assert.deepEqual(readAppliedContextEdits({
    applied_edits: [{ type: "clear_tool_uses_20250919", cleared_input_tokens: 24_000, cleared_tool_uses: 5 }],
  }), [{ type: "clear_tool_uses_20250919", cleared_input_tokens: 24_000, cleared_tool_uses: 5 }]);
  assert.equal(readAppliedContextEdits({ applied_edits: [] }), undefined);
  assert.equal(readAppliedContextEdits(null), undefined);
  assert.equal(readAppliedContextEdits(undefined), undefined);
});
