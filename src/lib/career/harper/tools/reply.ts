/**
 * The reply as a call, for chat models that end their turn with their final text (OpenAI Responses models such as
 * gpt-6.1-terra). Claude writes its reply as text beside the calls that record it, and the reply is shown as it
 * streams. These models write no final text beside calls; they make one call, read its result, and only then write
 * the reply, so a recommendation waited for the GOAL.md edit, the publish and the reply in three responses
 * (2026-12-01: 17, 17 and 31 seconds after the reads). Given this call, gpt-6.1-terra wrote the reply first, on its
 * own; told it was shown, it then made the publish and the edit together (docs/career-agent-harness-ko.md 3.6).
 *
 * The chat loop runs it, not an executor: the text is shown at once (as it streams) and stays the reply, later text
 * is not shown, and the turn goes on for the calls that record what it says (career/llm.ts withKeptReply).
 */
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";

export const REPLY_TOOL_NAME = "reply";

export const REPLY_TOOL: TalentChatTool = {
  type: "function",
  function: {
    name: REPLY_TOOL_NAME,
    description: [
      "Your reply to the person, shown as you write it while this turn goes on.",
      "When the reply comes with work it describes (publishing what it brings with upsert_opportunities, writing or editing files), send it with this call before that work or beside it: the person reads it instead of waiting for that work.",
      "Text written after it is not shown. With nothing to do after the reply, write it as your final text instead: a reply call followed by nothing costs one more model step.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: { text: { type: "string", description: "The whole reply, as the person sees it." } },
      required: ["text"],
      additionalProperties: false,
    },
  },
};

/** The call's result once its text was shown. */
export const REPLY_SHOWN = "Shown to the person now as this turn's reply; text you write from here on is not shown. What remains is the work it says you are doing: the calls you make together in one response run at the same time, and the turn ends with the first response whose calls only record (upsert_opportunities, write, edit, upsert_company, upsert_plan) and all succeed.";
export const REPLY_ALREADY_SHOWN = "Not shown: this turn's reply was already shown, and nothing written after it is shown.";
export const REPLY_EMPTY = "Not shown: text is empty.";
