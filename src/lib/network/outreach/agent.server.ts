import "server-only";

import { createChatCompletionWithFallback } from "@/lib/llm/llm";
import { GPT_61_TERRA_MODEL } from "@/lib/llm/modelConfig";
import { logLlmTokenUsage } from "@/lib/llm/usageLogging";
import {
  HARPER_NETWORK_PROMPT, OUTREACH_SCHEMA, OUTREACH_STEP, REPLY_SCHEMA, REPLY_STEP, outreachContext, readOutreachOutput,
  readReplyOutput, replyContext, type OutreachOutput, type ReplyOutput,
} from "./prompt";

/** /network의 Harper는 gpt-6.1-terra, effort low로 돈다(2026-12-10 사용자 결정). */
export const NETWORK_HARPER_MODEL = { model: GPT_61_TERRA_MODEL, reasoningEffort: "low" } as const;

/** 한 번의 호출 시간. 메일 한 통을 쓰는 일이라 길어질 이유가 없고, 넘으면 호출한 쪽이 실패로 적는다. */
const CALL_TIMEOUT_MS = 90_000;

function contentText(response: unknown): string {
  const choices = (response as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((part: { text?: unknown }) => String(part?.text ?? "")).join("") : "";
}

/** 구조화 출력 한 번. 지침은 [기본 지침, 이번 호출의 단계], 사실은 user 메시지로 준다. */
async function call(args: { label: string; schemaName: string; schema: Record<string, unknown>; step: string; context: string }): Promise<unknown> {
  const { model, response } = await createChatCompletionWithFallback({
    model: NETWORK_HARPER_MODEL.model,
    // 다른 모델로 넘어가지 않는다: 이 대화의 말투와 판단은 한 모델로 맞춘다.
    fallbackModel: null,
    anthropicOverloadFallbackModel: null,
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    openAIResponses: { reasoningEffort: NETWORK_HARPER_MODEL.reasoningEffort },
    debugLabel: args.label,
    structuredOutput: { name: args.schemaName, schema: args.schema },
    buildRequest: (selected) => ({
      model: selected,
      messages: [
        { role: "system", content: `${HARPER_NETWORK_PROMPT}\n\n${args.step}` },
        { role: "user", content: args.context },
      ],
    }),
  });
  logLlmTokenUsage({ label: args.label, meta: { task: args.label }, model, response });
  return JSON.parse(contentText(response));
}

/** LinkedIn 글 하나를 읽고 쓰는 첫 메일과, 메일 속 링크로 열릴 요청 초안. */
export async function writeOutreach(input: Parameters<typeof outreachContext>[0]): Promise<OutreachOutput> {
  return readOutreachOutput(await call({
    label: "network/harper:outreach", schemaName: "network_outreach", schema: OUTREACH_SCHEMA, step: OUTREACH_STEP,
    context: outreachContext(input),
  }));
}

/** 대화 기록을 읽고 쓰는 다음 메일(상대의 답장이나 /network 제출에 대한 답). */
export async function writeReply(input: Parameters<typeof replyContext>[0]): Promise<ReplyOutput> {
  return readReplyOutput(await call({
    label: "network/harper:reply", schemaName: "network_reply", schema: REPLY_SCHEMA, step: REPLY_STEP,
    context: replyContext(input),
  }));
}
