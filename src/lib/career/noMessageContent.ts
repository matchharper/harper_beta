export const CAREER_SESSION_START_NO_MESSAGE_MARKER = "__NO_SESSION_GREETING__";

/**
 * The text to show, or null when the reply is the no-reply marker. A reply that ends with the marker chose not to
 * reply: the words before it were said to the system ("nothing new this turn. [[NO_REPLY]]") and the marker itself
 * showed in the chat (2026-12-01~03, 4 returns to Career).
 */
export function normalizeNoMessageContent(content: string, marker?: string) {
  const visibleContent = content.replace(/^[`"'“”]+|[`"'“”]+$/g, "").trim();
  if (!visibleContent) return null;
  if (!marker) return visibleContent;

  const markerCandidate = visibleContent
    .replace(/\s+/g, " ")
    .replace(/^[`"'“”]+|[`"'“”.。]+$/g, "")
    .trim();
  return markerCandidate.endsWith(marker) ? null : visibleContent;
}
