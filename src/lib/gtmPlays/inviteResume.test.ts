import assert from "node:assert/strict";
import test from "node:test";
import { resumeAttachmentOf, resumeContentType, safeAttachmentName } from "./inviteResume";

const file = (fileName: string, size = 1000) => ({ fileName, mimeType: "application/pdf", size });

test("the résumé among a reply's files: PDF or Word within the limit, a résumé-named one first (12/10)", () => {
  assert.equal(resumeAttachmentOf([file("photo.png"), file("portfolio.pdf"), file("Jane_CV.pdf")], 5000)?.fileName, "Jane_CV.pdf");
  assert.equal(resumeAttachmentOf([file("photo.png"), file("portfolio.pdf")], 5000)?.fileName, "portfolio.pdf");
  assert.equal(resumeAttachmentOf([file("이력서_김민지.docx")], 5000)?.fileName, "이력서_김민지.docx");
  assert.equal(resumeAttachmentOf([file("resume.pdf", 9000)], 5000), null);
  assert.equal(resumeAttachmentOf([file("resume.doc"), file("resume.hwp"), file("logo.jpg")], 5000), null);
  assert.equal(resumeAttachmentOf([file("resume.pdf", 0)], 5000), null);
  assert.equal(resumeAttachmentOf([], 5000), null);
});

test("an attachment's name is safe to send back", () => {
  assert.equal(safeAttachmentName("../../etc/Jane CV.pdf"), "Jane CV.pdf");
  assert.equal(safeAttachmentName('a"b\u0007.pdf'), "ab.pdf");
  assert.equal(safeAttachmentName(""), "resume.pdf");
});

test("the file goes back as its own kind, not what the mail claimed", () => {
  assert.equal(resumeContentType("Jane CV.PDF"), "application/pdf");
  assert.equal(resumeContentType("이력서.docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
});
