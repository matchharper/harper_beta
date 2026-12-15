import { extractBrowserMarkers } from "@/lib/career/browser/marker";
import { extractCareerChoiceButtons } from "@/lib/career/choiceButtons";
import { CAREER_BUBBLE_BREAK } from "@/lib/career/conversationVersion";
import { extractCareerDocumentLinks } from "@/lib/career/documentLinks";
import { extractGmailIntegrationMarker } from "@/lib/career/forms/integrationMarker";
import { stripCareerMessageAttachmentMetadata } from "@/lib/career/messageAttachments";
import { stripMockInterviewMarkers } from "@/lib/career/mockInterviewOffers";
import { stripCareerOpportunityMentionMetadata } from "@/lib/career/opportunityMentionText";
import { stripStandalonePostingLinksFromText } from "@/lib/career/postingLinks";
import { stripCareerReengagementActions } from "@/lib/career/reengagementActions";
import { stripOpportunityRunMarkers } from "@/lib/opportunityDiscovery/messageMarker";

export const CAREER_MESSAGE_EXCERPT_CHARS = 280;

/** Harper's text with the markers the chat turns into buttons, cards and bubble breaks taken out. */
function assistantVisibleText(content: string) {
  const text = [
    (value: string) => extractCareerChoiceButtons(value).content,
    stripCareerReengagementActions,
    (value: string) => extractGmailIntegrationMarker(value).content,
    (value: string) => extractBrowserMarkers(value).content,
    stripOpportunityRunMarkers,
    (value: string) => extractCareerDocumentLinks(value).content,
    stripMockInterviewMarkers,
    stripStandalonePostingLinksFromText,
  ].reduce((value, strip) => strip(value), content);
  return text
    .replaceAll(CAREER_BUBBLE_BREAK, "\n")
    .split("\n")
    // A control line of its own ([[form:12]], [[career_ui:{…}]]) draws a card, not text.
    .filter((line) => !/^\s*\[\[.*\]\]\s*$/.test(line))
    .join("\n")
    .replace(/\[\[[A-Za-z_]+(?::[^\]\n]*)?\]\]/g, " ")
    // A link reads as its label.
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, "$1")
    .replace(/\*\*/g, "");
}

/**
 * One passage of a message as it read on screen: what a reply quotes above the composer and in the sent bubble, and
 * what the route stores as `payload.replyTo.excerpt`. Works on stored content and on content already made visible.
 */
export function careerMessageExcerpt(message: { role: string; content: string }) {
  const visible =
    message.role === "user"
      ? stripCareerMessageAttachmentMetadata(
          stripCareerOpportunityMentionMetadata(message.content)
        ).replace(/<<([\s\S]+?)>>/g, "$1")
      : assistantVisibleText(message.content);
  const text = visible.replace(/\s+/g, " ").trim();
  const characters = Array.from(text);
  return characters.length > CAREER_MESSAGE_EXCERPT_CHARS
    ? `${characters.slice(0, CAREER_MESSAGE_EXCERPT_CHARS).join("").trimEnd()}…`
    : text;
}
