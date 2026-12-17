/** A dev-selected conversation experience; model selection stays independent. */
export type CareerConversationVersion = "professional" | "friendly";

export function resolveCareerConversationVersion(
  value: unknown,
  canUseDevControls: boolean
): CareerConversationVersion {
  return canUseDevControls && value === "friendly"
    ? "friendly"
    : "professional";
}

/** Read only server-authorized source-message metadata, including on resume. */
export function readCareerConversationVersion(
  payload: unknown
): CareerConversationVersion {
  return resolveCareerConversationVersion(
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>).careerConversationVersion
      : undefined,
    true
  );
}

export const CAREER_BUBBLE_BREAK = "[[bubble]]";

/**
 * Whether the message's reply may split itself into bubbles with [[bubble]]: the person was on theme B (a dev-controls
 * preview, career/dots), whose chat draws each part as its own bubble. Server-authorized at the chat route.
 */
export function readCareerMessageBubbles(payload: unknown): boolean {
  return Boolean(payload && typeof payload === "object" && (payload as Record<string, unknown>).careerMessageBubbles === true);
}

/** Transport delimiter only: unfinished streaming text is withheld, never rewritten. */
export function splitCareerMessageBubbles(
  content: string,
  streaming = false
): string[] {
  const parts = content.split(CAREER_BUBBLE_BREAK);
  if (streaming) parts.pop();
  // Text still arriving can end on the first characters of the next break ("[[bub"); they are not words.
  else parts.push(withoutPartialBreak(parts.pop() ?? ""));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function withoutPartialBreak(text: string) {
  for (let length = CAREER_BUBBLE_BREAK.length - 1; length > 1; length--)
    if (text.endsWith(CAREER_BUBBLE_BREAK.slice(0, length))) return text.slice(0, -length);
  return text;
}
