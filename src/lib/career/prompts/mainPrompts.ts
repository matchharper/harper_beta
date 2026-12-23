/**
 * Career main prompts. The text lives in Markdown; this file only reads it and fills in values.
 * - harper.md: the one Harper prompt, first in every Harper call (`harper` block). `{output_language}`.
 * - main.md: the legacy `career_main` block (CAREER_AGENT_RUNTIME=legacy). `{internal_opportunities}`
 *   (internal-opportunities.md, shared with the onboarding and voice prompts), `{output_language}`,
 *   `{positions_tab_label}`.
 * The dev conversation version "friendly" swaps one voice paragraph from experiments/.
 * The dev recommendation paces "balanced" and "thorough" put back the text of the sections on recommending as it
 * stood on 2026-12-01 and 2026-11-30 (snapshots/<date>/harper.md); the rest of harper.md stays current.
 * A person with connections on (src/lib/connections) reads harper.md with four places changed from connections/:
 * the opening paragraph, the first paragraph under `## Who you work for`, what the default run is for, and a
 * `## People and requests` section.
 * Folder layout and the other inputs: README.md.
 */
import "@/lib/llm/registerMarkdownText";
import HARPER_MARKDOWN from "./harper.md";
import CAREER_MAIN_MARKDOWN from "./main.md";
import FRIENDLY_VOICE_MARKDOWN from "./experiments/friendly-voice.md";
import THOROUGH_HARPER_MARKDOWN from "./snapshots/2026-11-30/harper.md";
import BALANCED_HARPER_MARKDOWN from "./snapshots/2026-12-01/harper.md";
import LEGACY_FRIENDLY_VOICE_MARKDOWN from "./experiments/friendly-voice-legacy.md";
import CONNECTIONS_OPENING_MARKDOWN from "./connections/opening.md";
import CONNECTIONS_WHO_YOU_WORK_FOR_MARKDOWN from "./connections/who-you-work-for.md";
import CONNECTIONS_PEOPLE_AND_REQUESTS_MARKDOWN from "./connections/people-and-requests.md";
import CONNECTIONS_SHARING_MARKDOWN from "./connections/sharing-not-assigning.md";
import CONNECTIONS_DEFAULT_RUN_MARKDOWN from "./connections/default-run.md";
import CONNECTIONS_COMPANY_ASKED_ROLES_MARKDOWN from "./connections/company-asked-roles.md";
import CONNECTIONS_ROOM_MARKDOWN from "./connections/room.md";
import CONNECTIONS_ROOM_REPLY_CHECK_MARKDOWN from "./connections/room-reply-check.md";
import CONNECTIONS_GUEST_MARKDOWN from "./connections/guest.md";
import CONNECTIONS_NOTE_MARKDOWN from "./connections/note.md";
import CONNECTIONS_REASON_MARKDOWN from "./connections/reason.md";
import type { CareerConversationVersion } from "../conversationVersion";
import { DEFAULT_CAREER_RECOMMENDATION_PACE, type CareerRecommendationPace, type CareerRecommendationSnapshotPace } from "../recommendationPace";
import { CAREER_INTERNAL_OPPORTUNITIES } from "./internalOpportunities";
import {
  careerPromptText,
  type CareerPromptExperiment,
} from "./promptExperiment";
import { interpolateCareerPromptText } from "./promptUtils";
import { roomUiLabels } from "./textChatDisplay";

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

/** The section a person with connections on gets, placed before this one. */
const CONNECTIONS_SECTION_BEFORE = "## Good opportunities";

/**
 * harper.md for a person with connections on: Harper is introduced as someone who knows many people and brings
 * each of them what is worth their time, "who you work for" says the others have Harper too, and one section
 * says what requests, asks, open requests, rooms and MATCHING.md are. One line of "How you talk" changes too: it
 * told Harper to offer nothing when someone is only sharing, and a need for a person is almost always only shared
 * (2026-12-22: "there is nobody on the team who can read the data, so I do it all" got sympathy and a question).
 * What the default run is for changes too: harper.md calls exploring the job market its base that never changes, and
 * these people are not all with Harper for a job (someone who came to hire, or for paid work beside their job, got
 * postings every few days). The skill and the run's event say the same (skills/connectionsVariant.ts,
 * harper/input.ts PERIODIC_WITH_CONNECTIONS); left as it was here, the input held two answers to what the run does.
 * And what a Harper-connected role is: a role its company asked Harper to fill (호진 2026-12-21: these become requests
 * to hire), which Harper introduces the person to itself, asking them first only for what the role turns on and their
 * record does not show (호진 2026-12-23: a pre-interview is asked for by Harper's judgment, not every time).
 */
const HARPER_CONNECTED = "A Harper-connected opportunity is one Harper can introduce the person to directly.";
const DEFAULT_RUN_BASE = "On the default run, do what helps this person most, and its base never changes: keep exploring the job market so they don't miss a good opportunity, and bring them the best you found. News at companies they care about, or an event or program that fits them, can come along.";
export function withConnections(prompt: string) {
  const missing = (what: string) => new Error(`harper.md에서 ${what}을(를) 찾지 못해 연결 기능용 지침을 만들 수 없습니다 (prompts/mainPrompts.ts withConnections).`);
  const openingEnd = prompt.indexOf("\n\n");
  if (!prompt.startsWith("You are Harper") || openingEnd < 0) throw missing("첫 문단");
  const opened = CONNECTIONS_OPENING_MARKDOWN.trim() + prompt.slice(openingEnd);
  const heading = "\n## Who you work for\n\n";
  const at = opened.indexOf(heading);
  const paragraphEnd = at < 0 ? -1 : opened.indexOf("\n\n", at + heading.length);
  if (at < 0 || paragraphEnd < 0) throw missing("`## Who you work for` 아래 첫 문단");
  const worksFor = opened.slice(0, at + heading.length) + CONNECTIONS_WHO_YOU_WORK_FOR_MARKDOWN.trim() + opened.slice(paragraphEnd);
  const sharing = worksFor.match(/\n(- \*\*Sharing, not assigning\*\*:[^\n]*)\n/);
  if (!sharing) throw missing("`## How you talk`의 \"Sharing, not assigning\" 줄");
  if (!worksFor.includes(DEFAULT_RUN_BASE)) throw missing("`## Taking care of things first`의 정기 실행 문장");
  const shared = worksFor.replace(sharing[1], () => CONNECTIONS_SHARING_MARKDOWN.trim()).replace(DEFAULT_RUN_BASE, () => CONNECTIONS_DEFAULT_RUN_MARKDOWN.trim());
  const connectedAt = shared.indexOf(HARPER_CONNECTED);
  const connectedEnd = connectedAt < 0 ? -1 : shared.indexOf("\n\n", connectedAt);
  if (connectedAt < 0 || connectedEnd < 0) throw missing("Harper-connected opportunity를 설명하는 문단");
  const connected = shared.slice(0, connectedAt) + CONNECTIONS_COMPANY_ASKED_ROLES_MARKDOWN.trim() + shared.slice(connectedEnd);
  const section = sectionSpan(connected, CONNECTIONS_SECTION_BEFORE);
  return connected.slice(0, section.start) + CONNECTIONS_PEOPLE_AND_REQUESTS_MARKDOWN.trim() + "\n\n" + connected.slice(section.start);
}

/**
 * The prompt of a room's conversation (harper/roomTurn.ts): connections/room.md, then harper.md's own words on
 * honesty, opinion and grounding, on how Harper talks (`## How you talk` up to its first `###`) and on security.
 * Taken from harper.md as it stands, so Harper sounds and guards the same in a room as alone with a person.
 */
export function buildRoomPrompt(args: { roomFolder: string; outputLanguage: string }) {
  return interpolateCareerPromptText(
    [CONNECTIONS_ROOM_MARKDOWN.trim(), ...harperAwayFromHome()].join("\n\n"),
    { room_folder: args.roomFolder, ...roomUiLabels(args.outputLanguage), output_language: args.outputLanguage },
  ).trim();
}

/** harper.md's own words on honesty, opinion and grounding, on how Harper talks and on security, for runs outside a person's own conversation. */
function harperAwayFromHome() {
  const part = (heading: string, until?: string) => {
    const span = sectionSpan(HARPER_MARKDOWN, heading);
    const text = HARPER_MARKDOWN.slice(span.start, span.end);
    if (!until) return text.trim();
    const cut = text.indexOf(until);
    if (cut < 0) throw new Error(`harper.md의 \`${heading}\` 절에서 \`${until.trim()}\`을(를) 찾지 못했습니다 (prompts/mainPrompts.ts harperAwayFromHome).`);
    return text.slice(0, cut).trim();
  };
  const values = part("## Values");
  const kept = ["### Honesty", "### Opinion", "### Grounding"].map(heading => {
    const start = values.indexOf(`\n${heading}\n`);
    if (start < 0) throw new Error(`harper.md의 \`## Values\`에 \`${heading}\`이(가) 없습니다 (prompts/mainPrompts.ts harperAwayFromHome).`);
    const next = values.indexOf("\n### ", start + heading.length + 1);
    return values.slice(start + 1, next < 0 ? values.length : next).trim();
  });
  return [["## Values", ...kept].join("\n\n"), part("## How you talk", "\n### "), part("## Security")];
}

/**
 * The prompt of Harper's mail thread with someone who is not a member (harper/guestTurn.ts): connections/guest.md,
 * then the same parts of harper.md a room gets, so Harper sounds and guards the same with a stranger as with a member.
 */
export function buildGuestPrompt(outputLanguage: string) {
  return interpolateCareerPromptText(
    [CONNECTIONS_GUEST_MARKDOWN.trim(), ...harperAwayFromHome()].join("\n\n"),
    { output_language: spokenLanguage(outputLanguage) },
  ).trim();
}

/** The register is named with the language: said apart, it made notes to people who read English come out in Korean. */
const spokenLanguage = (outputLanguage: string) => (outputLanguage === "Korean" ? "Korean (해요체)" : outputLanguage);

/** The prompt that words what goes to the other side with an answer, a decision or a note (harper/crossingNote.ts). */
export function buildCrossingNotePrompt(outputLanguage: string) {
  return interpolateCareerPromptText(CONNECTIONS_NOTE_MARKDOWN.trim(), { output_language: spokenLanguage(outputLanguage) }).trim();
}

/** The prompt that words, for the person asked, why it was them (harper/crossingNote.ts wordReason). */
export function buildCrossingReasonPrompt(outputLanguage: string) {
  return interpolateCareerPromptText(CONNECTIONS_REASON_MARKDOWN.trim(), { output_language: spokenLanguage(outputLanguage) }).trim();
}

/**
 * What a room turn reads last, after the message it answers: the same place the reply check has in a person's own
 * conversation (events/channels.ts renderReplyCheck), which is what keeps file names and process out of replies.
 */
export function buildRoomReplyCheck(outputLanguage: string) {
  return interpolateCareerPromptText(CONNECTIONS_ROOM_REPLY_CHECK_MARKDOWN.trim(), roomUiLabels(outputLanguage)).trim();
}

/** The `harper` block: the same text for every channel and run, so it stays in the cache prefix. */
export function buildHarperPrompt(args: {
  outputLanguage: string;
  promptExperiment?: CareerPromptExperiment;
  conversationVersion?: CareerConversationVersion;
  recommendationPace?: CareerRecommendationPace;
  /** The person has connections on (src/lib/connections). */
  connections?: boolean;
}) {
  const base = harperPromptForVersion(args.conversationVersion, args.recommendationPace);
  // A prompt experiment that supplies its own text replaces the whole block, as it does for anyone.
  const prompt = careerPromptText(args.promptExperiment, "harper", args.connections ? withConnections(base) : base);
  return interpolateCareerPromptText(prompt, { output_language: args.outputLanguage }).trim();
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
