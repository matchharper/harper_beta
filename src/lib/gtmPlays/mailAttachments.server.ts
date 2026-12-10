import "server-only";

import {
  GMAIL_READONLY_SCOPE, getGmailMessage, gmailAttachmentParts, isGmailNotFoundError, type GmailAttachmentPart,
} from "@/lib/contentsEngine/gmail";

/**
 * The files attached to one Gmail message as Gmail lists them (name, type, size and attachment id; the file itself is
 * not fetched), from the first of these mailboxes that holds it, with the read-only scope the #5 reply sync reads with.
 * Null when none of them could read it: a mailbox without it (404) is skipped, any other error is logged and the next
 * one tried. Shared by the sign-up's résumé from a reply (inviteResume.server.ts) and Ashley's "What they sent"
 * (agent/ashleyReply.server.ts).
 */
export async function gmailMessageFiles(
  messageId: string, mailboxes: readonly string[], opts: { signal?: AbortSignal; log: string },
): Promise<{ mailbox: string; files: GmailAttachmentPart[] } | null> {
  for (const mailbox of mailboxes) {
    try {
      const message = await getGmailMessage(messageId, { mailbox, scopes: [GMAIL_READONLY_SCOPE], signal: opts.signal });
      return { mailbox, files: gmailAttachmentParts(message) };
    } catch (error) {
      if (isGmailNotFoundError(error)) continue;
      console.error(`[${opts.log}] message not read`, mailbox, error);
    }
  }
  return null;
}
