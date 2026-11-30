/**
 * Career main prompts. The text lives in Markdown; this file only reads it and fills in values.
 * - harper.md: the one Harper prompt, first in every Harper call (`harper` block). `{output_language}`.
 * - main.md: the legacy `career_main` block (CAREER_AGENT_RUNTIME=legacy). `{internal_opportunities}`
 *   (internal-opportunities.md, shared with the onboarding and voice prompts), `{output_language}`,
 *   `{positions_tab_label}`.
 * The dev conversation version "friendly" swaps one voice paragraph from experiments/.
 * Folder layout and the other inputs: README.md.
 */
import "@/lib/llm/registerMarkdownText";
import HARPER_MARKDOWN from "./harper.md";
import CAREER_MAIN_MARKDOWN from "./main.md";
import FRIENDLY_VOICE_MARKDOWN from "./experiments/friendly-voice.md";
import LEGACY_FRIENDLY_VOICE_MARKDOWN from "./experiments/friendly-voice-legacy.md";
import type { CareerConversationVersion } from "../conversationVersion";
import { CAREER_INTERNAL_OPPORTUNITIES } from "./internalOpportunities";
import {
  careerPromptText,
  type CareerPromptExperiment,
} from "./promptExperiment";
import { interpolateCareerPromptText } from "./promptUtils";

/** harper.md: the friendly paragraph replaces the first paragraph under `## How you talk`. */
function withFriendlyVoice(prompt: string) {
  const match = prompt.match(/\n## How you talk\n+([^\n]+(?:\n[^\n]+)*)/);
  if (!match || /^(?:[#>*-]|\d+\.)/.test(match[1]))
    throw new Error("harper.md의 `## How you talk` 아래 첫 문단을 찾지 못했습니다.");
  const start = match.index! + match[0].length - match[1].length;
  return prompt.slice(0, start) + FRIENDLY_VOICE_MARKDOWN.trim() + prompt.slice(start + match[1].length);
}

/** main.md (legacy): the friendly paragraph replaces the paragraph that opens with the same sentence. */
function withLegacyFriendlyVoice(main: string) {
  const voice = LEGACY_FRIENDLY_VOICE_MARKDOWN.trim();
  const opening = voice.slice(0, voice.indexOf(". ") + 1);
  const paragraphs = main.split("\n\n");
  const index = paragraphs.findIndex((paragraph) => paragraph.startsWith(opening));
  if (index < 0)
    throw new Error("experiments/friendly-voice-legacy.md의 첫 문장으로 시작하는 말투 문단이 main.md에 없습니다.");
  paragraphs[index] = voice;
  return paragraphs.join("\n\n");
}

/** harper.md for a conversation version, before `{output_language}` is filled in. */
export function harperPromptForVersion(version: CareerConversationVersion = "professional") {
  return version === "friendly" ? withFriendlyVoice(HARPER_MARKDOWN) : HARPER_MARKDOWN;
}

/** The `harper` block: the same text for every channel and run, so it stays in the cache prefix. */
export function buildHarperPrompt(args: {
  outputLanguage: string;
  promptExperiment?: CareerPromptExperiment;
  conversationVersion?: CareerConversationVersion;
}) {
  return interpolateCareerPromptText(
    careerPromptText(args.promptExperiment, "harper", harperPromptForVersion(args.conversationVersion)),
    { output_language: args.outputLanguage },
  ).trim();
}

export function careerMainPromptForVersion(version: CareerConversationVersion = "professional") {
  const main = CAREER_MAIN_MARKDOWN.replace("{internal_opportunities}", () => CAREER_INTERNAL_OPPORTUNITIES);
  return version === "friendly" ? withLegacyFriendlyVoice(main) : main;
}

export function buildCareerMainPrompt(args: {
  outputLanguage: string;
  positionsTabLabel: string;
  promptExperiment?: CareerPromptExperiment;
  conversationVersion?: CareerConversationVersion;
}) {
  return interpolateCareerPromptText(
    careerPromptText(
      args.promptExperiment,
      "career_main",
      careerMainPromptForVersion(args.conversationVersion)
    ),
    {
      output_language: args.outputLanguage,
      positions_tab_label: args.positionsTabLabel,
    }
  );
}
