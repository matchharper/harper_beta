/**
 * What a chat message carries besides its text, kept in `talent_messages.payload`:
 * `replyTo` (the earlier message it was sent as a reply to), `viewedDocument` (the document open on screen when it
 * was sent) and `reaction` (the person's emoji on the message). The chat route writes the first two when it stores
 * the message; PATCH /api/talent/messages writes the reaction.
 */

export type CareerMessageReplyTo = {
  messageId: number;
  role: "user" | "assistant";
  /** The replied-to message as it read on screen, cut to one passage. */
  excerpt: string;
};

export type CareerViewedDocument = {
  documentId: string;
  revision: number;
  /** The document's file name, which is the title the documents page shows. */
  title: string;
  kind: string;
  origin: string | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readMessageReplyTo(payload: unknown): CareerMessageReplyTo | null {
  const replyTo = record(record(payload)?.replyTo);
  const messageId = Number(replyTo?.messageId);
  if (!replyTo || !Number.isSafeInteger(messageId) || messageId <= 0) return null;
  return {
    messageId,
    role: replyTo.role === "user" ? "user" : "assistant",
    excerpt: typeof replyTo.excerpt === "string" ? replyTo.excerpt : "",
  };
}

export function readViewedDocument(payload: unknown): CareerViewedDocument | null {
  const viewed = record(record(payload)?.viewedDocument);
  if (!viewed || typeof viewed.documentId !== "string" || !viewed.documentId) return null;
  const revision = Number(viewed.revision);
  return {
    documentId: viewed.documentId,
    revision: Number.isSafeInteger(revision) ? revision : 0,
    title: typeof viewed.title === "string" ? viewed.title : "",
    kind: typeof viewed.kind === "string" ? viewed.kind : "document",
    origin: typeof viewed.origin === "string" && viewed.origin ? viewed.origin : null,
  };
}

/** The emoji the person left on a message, or null. */
export function readMessageReaction(payload: unknown): string | null {
  const emoji = record(record(payload)?.reaction)?.emoji;
  return typeof emoji === "string" && emoji ? emoji : null;
}
