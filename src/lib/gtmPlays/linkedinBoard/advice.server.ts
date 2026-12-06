import "server-only";
import "@/lib/llm/registerMarkdownText";

import { createChatCompletionWithFallback } from "@/lib/llm/llm";
import { CLAUDE_MODEL, GPT_6_LUNA_MODEL } from "@/lib/llm/modelConfig";
import { logLlmTokenUsage } from "@/lib/llm/usageLogging";
import ADVICE_PROMPT from "./advice-prompt.md";
import { adviceFacts, adviceFromModel, type ModelAdvice } from "./adviceFacts";
import { readLinkedinJobBoard, saveLinkedinJobBoardAdvice, saveLinkedinJobBoardAdviceFailure } from "./store.server";

/**
 * 링크드인 공고 현황 · TL;DR, written when someone presses 업데이트 하기 (after the numbers are saved). The facts are the
 * saved board's numbers worked out by code (adviceFacts.ts); the model only says what to do about them. A press is rare
 * (a few a day), so the stronger model writes it. The numbers stay saved if this fails, and the TL;DR there was stays.
 */
const ADVICE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          lead: { type: "string" },
          body: { type: "string" },
          refs: {
            type: "array",
            items: {
              type: "object",
              properties: { id: { type: "string" }, note: { type: "string" } },
              required: ["id", "note"],
              additionalProperties: false,
            },
          },
        },
        required: ["lead", "body", "refs"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
} as const;

/** Time the model gets: the Ops route runs for at most 300 seconds. */
const ADVICE_TIMEOUT_MS = 240_000;
/**
 * Room for the answer: a TL;DR in Korean is a few thousand tokens, and the fallback model's reasoning counts against the
 * same budget (OpenAI Responses), so a small budget would cut its JSON short.
 */
const ADVICE_MAX_TOKENS = 32_000;
const LABEL = "gtm/linkedin-board:advice";

type ModelResponse = { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }> } | null | undefined;
function responseText(response: ModelResponse) {
  const raw = response?.choices?.[0]?.message?.content;
  if (typeof raw === "string") return raw;
  return Array.isArray(raw) ? raw.map((part: { text?: unknown }) => String(part?.text ?? "")).join("") : "";
}
/** The model's TL;DR, or an error that says which model answered what (an empty or cut-off answer says why it ended). */
function parse(response: ModelResponse, model: string): ModelAdvice {
  const text = responseText(response).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const ended = String(response?.choices?.[0]?.finish_reason ?? "알 수 없음");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${model}의 답을 JSON으로 읽지 못했어요 (글자 ${text.length}, 끝난 이유 ${ended})`);
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as ModelAdvice).items)) {
    throw new Error(`${model}의 답에 TL;DR 항목이 없어요 (끝난 이유 ${ended})`);
  }
  return parsed as ModelAdvice;
}

/** A TL;DR written from the saved board; a failure is kept with its reason (the TL;DR there was stays) and thrown. */
export async function writeLinkedinJobBoardAdvice() {
  const startedAt = Date.now();
  try {
    return await writeAdvice();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await saveLinkedinJobBoardAdviceFailure({ at: new Date().toISOString(), message: message.slice(0, 2000), ms: Date.now() - startedAt })
      .catch(() => {});
    throw new Error(`TL;DR을 쓰지 못했어요: ${message.slice(0, 300)}`);
  }
}

/** The models that write the TL;DR, in order: the next one is tried when one fails, and the failure of each is kept. */
const ADVICE_MODELS = [CLAUDE_MODEL, GPT_6_LUNA_MODEL] as const;

async function writeAdvice() {
  const doc = await readLinkedinJobBoard();
  if (!doc.projects.length) throw new Error("현황판에 공고가 없어 TL;DR을 쓰지 않았어요.");
  const facts = adviceFacts(doc);
  const signal = AbortSignal.timeout(ADVICE_TIMEOUT_MS);
  const failures: string[] = [];
  for (const candidate of ADVICE_MODELS) {
    try {
      const { model, response } = await createChatCompletionWithFallback({
        model: candidate,
        openAIResponses: { reasoningEffort: "high" },
        signal,
        debugLabel: LABEL,
        structuredOutput: { name: "linkedin_board_advice", schema: ADVICE_SCHEMA },
        buildRequest: () => ({
          max_tokens: ADVICE_MAX_TOKENS,
          messages: [
            { role: "system", content: ADVICE_PROMPT },
            { role: "user", content: facts.text },
          ],
        }),
        validateResponse: (result, answered) => {
          adviceFromModel(parse(result, answered), facts.projectIds, new Date().toISOString(), facts.asOf);
        },
      });
      logLlmTokenUsage({ label: LABEL, meta: { task: LABEL }, model, response });
      const advice = adviceFromModel(parse(response, model), facts.projectIds, new Date().toISOString(), facts.asOf);
      await saveLinkedinJobBoardAdvice(advice);
      return { generatedAt: advice.generatedAt, asOf: advice.asOf ?? null, items: advice.items.length, model, failures };
    } catch (error) {
      if (signal.aborted) {
        failures.push(`${candidate}: ${Math.round(ADVICE_TIMEOUT_MS / 1000)}초 안에 끝나지 않음`);
        break;
      }
      failures.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(failures.join(" / "));
}
