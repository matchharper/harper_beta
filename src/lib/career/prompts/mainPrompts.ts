/**
 * Career main prompts. The text lives in Markdown; this file only reads it and fills in values.
 * - harper.md: the one Harper prompt, first in every Harper call (`harper` block). `{output_language}`.
 * - main.md: the legacy `career_main` block (CAREER_AGENT_RUNTIME=legacy). `{internal_opportunities}`
 *   (internal-opportunities.md, shared with the onboarding and voice prompts), `{output_language}`,
 *   `{positions_tab_label}`.
 * The dev conversation version "friendly" swaps one voice paragraph from experiments/.
 * The dev recommendation paces "balanced" and "thorough" put back the text of the sections on recommending as it
 * stood on 2026-12-01 and 2026-11-30 (snapshots/<date>/harper.md); the rest of harper.md stays current.
 * Folder layout and the other inputs: README.md.
 */
import "@/lib/llm/registerMarkdownText";
import HARPER_MARKDOWN from "./harper.md";
import CAREER_MAIN_MARKDOWN from "./main.md";
import FRIENDLY_VOICE_MARKDOWN from "./experiments/friendly-voice.md";
import THOROUGH_HARPER_MARKDOWN from "./snapshots/2026-11-30/harper.md";
import BALANCED_HARPER_MARKDOWN from "./snapshots/2026-12-01/harper.md";
import LEGACY_FRIENDLY_VOICE_MARKDOWN from "./experiments/friendly-voice-legacy.md";
import type { CareerConversationVersion } from "../conversationVersion";
import { DEFAULT_CAREER_RECOMMENDATION_PACE, type CareerRecommendationPace, type CareerRecommendationSnapshotPace } from "../recommendationPace";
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

/** The `##` sections of harper.md that say how to recommend; the balanced and thorough paces take them from their snapshot. */
export const RECOMMENDATION_SECTIONS = ["## Good opportunities", "## Whether an opportunity is worth moving to"] as const;

/** A `## ` section: its heading line to the next `## ` heading (its `###` subsections included). */
function sectionSpan(markdown: string, heading: string) {
  const start = markdown.indexOf(`\n${heading}\n`);
  if (start < 0) throw new Error(`harper.md에 \`${heading}\` 절이 없습니다.`);
  const next = markdown.indexOf("\n## ", start + heading.length + 1);
  return { start: start + 1, end: next < 0 ? markdown.length : next + 1 };
}

const SNAPSHOT_HARPER_MARKDOWN: Record<CareerRecommendationSnapshotPace, string> = {
  balanced: BALANCED_HARPER_MARKDOWN,
  thorough: THOROUGH_HARPER_MARKDOWN,
};

function withSnapshotRecommendation(prompt: string, snapshot: string) {
  return RECOMMENDATION_SECTIONS.reduce((text, heading) => {
    const current = sectionSpan(text, heading), old = sectionSpan(snapshot, heading);
    return text.slice(0, current.start) + snapshot.slice(old.start, old.end) + text.slice(current.end);
  }, prompt);
}

/** harper.md for a conversation version and recommendation pace, before `{output_language}` is filled in. */
export function harperPromptForVersion(
  version: CareerConversationVersion = "professional",
  pace: CareerRecommendationPace = DEFAULT_CAREER_RECOMMENDATION_PACE,
) {
  const prompt = pace === "fast" ? HARPER_MARKDOWN : withSnapshotRecommendation(HARPER_MARKDOWN, SNAPSHOT_HARPER_MARKDOWN[pace]);
  return version === "friendly" ? withFriendlyVoice(prompt) : prompt;
}

/** The `harper` block: the same text for every channel and run, so it stays in the cache prefix. */
export function buildHarperPrompt(args: {
  outputLanguage: string;
  promptExperiment?: CareerPromptExperiment;
  conversationVersion?: CareerConversationVersion;
  recommendationPace?: CareerRecommendationPace;
}) {
  return interpolateCareerPromptText(
    careerPromptText(args.promptExperiment, "harper", harperPromptForVersion(args.conversationVersion, args.recommendationPace)),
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
