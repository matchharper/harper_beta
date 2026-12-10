/**
 * A résumé someone attached to a reply to Ashley, for /career/join's 자료 step (Shaun 12/10: what they sent by mail,
 * the attached résumé included, goes into Harper when they join). Pure rules, shared by the server and tests.
 */

/** The files /career/join takes as a résumé (JoinMaterials' file input). */
const RESUME_EXTENSIONS = new Set(["pdf", "docx"]);
const RESUME_NAME = /(cv|resume|résumé|curriculum|이력서|경력|履歴書)/i;

export type MailAttachment = { fileName: string; mimeType: string; size: number };

/**
 * The largest attached résumé the join screen fetches: a server response can't go over 4.5 MB on Vercel. A bigger
 * file isn't filled in; they pick it themselves (the upload takes up to 20 MB).
 */
export const INVITE_RESUME_MAX_BYTES = 4 * 1024 * 1024;

/** The type a résumé file is sent back as, by its name (never the type the sender's mail claimed). */
export function resumeContentType(fileName: string): string {
  return fileName.toLowerCase().endsWith(".pdf")
    ? "application/pdf"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

/**
 * The attachment to use as their résumé among one mail's files: a PDF or Word file within `maxBytes`, one named like
 * a résumé first, else the first such file; null when there is none.
 */
export function resumeAttachmentOf<T extends MailAttachment>(attachments: readonly T[], maxBytes: number): T | null {
  const usable = attachments.filter((file) => {
    const extension = file.fileName.split(".").pop()?.toLowerCase() ?? "";
    return RESUME_EXTENSIONS.has(extension) && file.size > 0 && file.size <= maxBytes;
  });
  return usable.find((file) => RESUME_NAME.test(file.fileName)) ?? usable[0] ?? null;
}

/** A file name safe for a download header: no path, quotes or control characters, at most 120 characters. */
export function safeAttachmentName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f"\\]/g, "").trim().slice(-120);
  return cleaned || "resume.pdf";
}
