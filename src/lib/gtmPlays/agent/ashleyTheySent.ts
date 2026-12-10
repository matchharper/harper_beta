/**
 * #5 what a candidate sent Ashley, as facts for her reply (Shaun 12/10: "답장내용은 실제 일어난 일과 일치해야" — a reply
 * says only what is true when it goes). Pure: ashleyAgent.ts reads their mails (Gmail's list of each mail's files, never
 * a file itself) and ashleyPrompt.ts theySentText puts the facts in her context as "What they sent".
 * - Files: name, type, size, whether each is a file Harper can use as a résumé (inviteResume.ts isResumeFile, the
 *   sign-up's rule for a résumé from a reply: a PDF or .docx up to INVITE_RESUME_MAX_BYTES), and whether it is a résumé
 *   file: one Harper can use whose name says résumé (looksLikeResume, the same rule's reading of a name). She never opens
 *   a file, so its name is all code knows of what it is: a lone portfolio.pdf or cover letter, which the sign-up would
 *   still take, is listed for what it is, never as their résumé.
 * - A LinkedIn profile link they wrote (invitePrefill.ts linkedinLinkIn, the sign-up prefill's own reading of a mail).
 * Nothing here says the sign-up page shows them: /career/join reads the mail only when the person opens it, that read
 * can fail, and only such a file is taken.
 */
import { linkedinLinkIn } from "../invitePrefill";
import { INVITE_RESUME_MAX_BYTES, isResumeFile, looksLikeResume, type MailAttachment } from "../inviteResume";

/**
 * One of their mails as read: its files as Gmail lists them (null: they could not be read), what Ashley reads of it,
 * and whether it is an earlier mail of the thread (one she already answered) rather than one she answers now.
 */
export type TheirMail = { files: readonly MailAttachment[] | null; text: string; earlier: boolean };

export type SentFile = MailAttachment & {
  /** A résumé file Harper can use: usable, and its name says résumé. */
  resume: boolean;
  /** A PDF or .docx file within INVITE_RESUME_MAX_BYTES (a file of another kind or size is not a résumé file Harper can use). */
  usable: boolean;
  /** Only in mails of theirs she already answered. */
  earlier: boolean;
};

/** What they sent: their files, and a LinkedIn profile link in a mail she answers now, only in an earlier one, or none. */
export type TheySent = { files: SentFile[]; linkedin: "now" | "earlier" | null };

/**
 * The facts of their mails. Null when a mail she answers now could not be read (or there is none): nothing is known
 * then, so she says nothing about it. An earlier mail that could not be read is left out. A file sent twice (the same
 * name and size) is listed once; the mails she answers now come first.
 */
export function theySentOf(mails: readonly TheirMail[]): TheySent | null {
  const now = mails.filter((mail) => !mail.earlier);
  if (!now.length || now.some((mail) => !mail.files)) return null;
  const earlier = mails.filter((mail) => mail.earlier && mail.files);
  const files = new Map<string, SentFile>();
  for (const mail of [...now, ...earlier]) {
    for (const file of mail.files ?? []) {
      const key = `${file.fileName.normalize("NFC").trim().toLowerCase()}|${file.size}`;
      const known = files.get(key);
      if (known) {
        known.earlier &&= mail.earlier;
        continue;
      }
      const usable = isResumeFile(file, INVITE_RESUME_MAX_BYTES);
      files.set(key, {
        fileName: file.fileName, mimeType: file.mimeType, size: file.size, resume: usable && looksLikeResume(file.fileName), usable,
        earlier: mail.earlier,
      });
    }
  }
  const wrote = (list: readonly TheirMail[]) => list.some((mail) => Boolean(linkedinLinkIn(mail.text)));
  return { files: [...files.values()], linkedin: wrote(now) ? "now" : wrote(earlier) ? "earlier" : null };
}
