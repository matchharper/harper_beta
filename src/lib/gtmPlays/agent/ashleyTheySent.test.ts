import assert from "node:assert/strict";
import test from "node:test";
import { ASHLEY_PROMPT, candidateContext, theySentNote, theySentText } from "./ashleyPrompt";
import { theySentOf, type TheirMail } from "./ashleyTheySent";

const MB = 1024 * 1024;
const HEAD = "## What they sent (their mails' files as Gmail lists them, and links they wrote)";
const file = (fileName: string, size: number, mimeType = "application/pdf") => ({ fileName, mimeType, size });
const answering = (files: TheirMail["files"], text = "Hi Ashley, here you go.") => ({ files, text, earlier: false });
const earlier = (files: TheirMail["files"], text = "Hi Ashley.") => ({ files, text, earlier: true });
const block = (mails: TheirMail[]) => theySentText(theySentOf(mails));

test("Shaun 12/10: a résumé file Harper can use is named as one (the sign-up's own rule: PDF or .docx up to 4 MB)", () => {
  assert.equal(block([answering([file("Jihoon_Kim_CV.pdf", 1.2 * MB)])]), `${HEAD}\na résumé file "Jihoon_Kim_CV.pdf" (PDF, 1.2 MB)`);
  assert.equal(block([answering([file("이력서_김지훈.docx", 300 * 1024, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")])]),
    `${HEAD}\na résumé file "이력서_김지훈.docx" (DOCX, 300 KB)`);
  // A usable file whose name does not say résumé is listed for what it is: she never opens it, so its name is all code
  // knows (the sign-up would still take a lone portfolio or cover letter; that is never told as their résumé).
  const sent = theySentOf([answering([file("portfolio.pdf", 820 * 1024), file("Jihoon_Kim_CV.pdf", 1.2 * MB)])])!;
  assert.deepEqual(sent.files.map((item) => [item.fileName, item.resume, item.usable]), [["portfolio.pdf", false, true], ["Jihoon_Kim_CV.pdf", true, true]]);
  assert.equal(theySentText(sent), `${HEAD}\na PDF file "portfolio.pdf" (PDF, 820 KB); a résumé file "Jihoon_Kim_CV.pdf" (PDF, 1.2 MB)`);
  assert.equal(block([answering([file("cover_letter.docx", 90 * 1024)])]), `${HEAD}\na Word file "cover_letter.docx" (DOCX, 90 KB)`);
  // A name a Mac sends decomposed still reads as a résumé, and is quoted composed.
  assert.equal(block([answering([file("김지훈_이력서.pdf".normalize("NFD"), 1.2 * MB)])]), `${HEAD}\na résumé file "김지훈_이력서.pdf" (PDF, 1.2 MB)`);
});

test("a file that is not a résumé file Harper can use is listed as such: an image, a Hangul or .doc file, a PDF over 4 MB", () => {
  assert.equal(block([answering([file("photo.png", 340 * 1024, "image/png")])]),
    `${HEAD}\nan image "photo.png" (PNG, 340 KB), not a résumé file Harper can use`);
  assert.equal(block([answering([file("resume.hwp", 120 * 1024, "application/x-hwp"), file("resume.doc", 80 * 1024, "application/msword")])]),
    `${HEAD}\na Hangul (HWP) file "resume.hwp" (HWP, 120 KB), not a résumé file Harper can use; a Word file "resume.doc" (DOC, 80 KB), not a résumé file Harper can use`);
  const big = theySentOf([answering([file("Jihoon_Kim_CV.pdf", 5 * MB)])])!;
  assert.equal(big.files[0].resume, false);
  assert.equal(theySentText(big), `${HEAD}\na PDF file "Jihoon_Kim_CV.pdf" (PDF, 5.0 MB), not a résumé file Harper can use`);
  assert.equal(block([answering([file("scan", 2 * MB, "image/jpeg")])]), `${HEAD}\nan image "scan" (image/jpeg, 2.0 MB), not a résumé file Harper can use`);
});

test("a LinkedIn profile link they wrote (the sign-up prefill's reading); a company page is not one", () => {
  assert.equal(block([answering([], "My profile: linkedin.com/in/jihoon-kim-1a2b. Is the role remote?")]), `${HEAD}\na LinkedIn profile link`);
  assert.equal(theySentOf([answering([], "We are at https://www.linkedin.com/company/northfield")])!.linkedin, null);
  assert.equal(block([answering([file("cv.pdf", MB)], "CV attached, LinkedIn: https://kr.linkedin.com/in/jihoon-kim")]),
    `${HEAD}\na résumé file "cv.pdf" (PDF, 1.0 MB); a LinkedIn profile link`);
});

test("Gmail could not read a mail she answers (or it has no Gmail id): nothing is known, so no block", () => {
  assert.equal(theySentOf([answering(null, "linkedin.com/in/jihoon-kim")]), null);
  assert.equal(theySentOf([answering([file("cv.pdf", MB)]), answering(null)]), null);
  assert.equal(theySentOf([]), null);
  assert.equal(theySentText(null), null);
  // Read, and nothing attached or linked: no block either (she says nothing about it).
  assert.equal(block([answering([], "Is the role remote?")]), null);
  const context = (sent: ReturnType<typeof theySentOf>) => candidateContext({
    now: new Date("2026-12-10T05:00:00.000Z"), alreadyAsked: [], postings: [], history: [], sent,
    person: { name: "Jihoon Kim", headline: null, location: null, currentCompany: "Northfield", profileText: null, source: null, language: "en" },
    inbound: { fromEmail: "jihoon.kim@example.com", at: "2026-12-10T04:00:00.000Z", subject: "Re: roles", text: "CV attached." },
  });
  assert.ok(!context(theySentOf([answering(null)])).includes("What they sent"));
  // Given, it is the context's last block, after the mail it is about.
  assert.ok(context(theySentOf([answering([file("cv.pdf", MB)])])).endsWith(`CV attached.\n\n${HEAD}\na résumé file "cv.pdf" (PDF, 1.0 MB)`));
});

test("their earlier mails in the thread: marked as such, one Gmail could not read left out, a file sent again listed once", () => {
  assert.equal(block([answering([], "Did you get my CV?"), earlier([file("cv.pdf", MB)], "CV attached, linkedin.com/in/jihoon-kim"), earlier(null, "x")]),
    `${HEAD}\na résumé file "cv.pdf" (PDF, 1.0 MB) in an earlier mail; a LinkedIn profile link in an earlier mail`);
  assert.equal(block([answering([file("CV.pdf", MB)], "Sending it again."), earlier([file("cv.pdf", MB)])]), `${HEAD}\na résumé file "CV.pdf" (PDF, 1.0 MB)`);
});

test("a file's name is quoted safely (no quotes, line breaks or path), and a long list is cut with a count", () => {
  assert.equal(block([answering([file('C:\\Users\\jihoon\\my "best"\ncv\u0007.pdf', MB)])]), `${HEAD}\na résumé file "my bestcv.pdf" (PDF, 1.0 MB)`);
  const many = Array.from({ length: 10 }, (_, index) => file(`page-${index + 1}.png`, 100 * 1024, "image/png"));
  const text = block([answering(many)])!;
  assert.equal(text.split("; ").length, 9);
  assert.ok(text.endsWith("; 2 more files"));
});

test("Shaun 12/11: a reply's record names what the block showed her, in short Korean, with the block's names and cut", () => {
  const note = (mails: TheirMail[]) => theySentNote(theySentOf(mails));
  assert.equal(note([answering([file("Jihoon_Kim_CV.pdf", 1.2 * MB)], "CV attached, LinkedIn: https://kr.linkedin.com/in/jihoon-kim")]),
    "본 첨부: Jihoon_Kim_CV.pdf(PDF, 1.2 MB, 이력서), LinkedIn 링크");
  // Not a résumé file Harper can use, an earlier mail's file and link, an unknown size.
  assert.equal(note([answering([file("resume.hwp", 120 * 1024, "application/x-hwp"), file("scan", 0, "image/jpeg")]), earlier([file("cv.pdf", MB)], "linkedin.com/in/jihoon-kim")]),
    "본 첨부: resume.hwp(HWP, 120 KB, 가입에 못 씀), scan(image/jpeg, 크기 모름, 가입에 못 씀), cv.pdf(PDF, 1.0 MB, 이력서, 앞 메일), LinkedIn 링크(앞 메일)");
  // The block's names (no path, quotes or control characters) and its cut at eight files.
  assert.equal(note([answering([file('C:\\Users\\jihoon\\my "best"\ncv\u0007.pdf', MB)])]), "본 첨부: my bestcv.pdf(PDF, 1.0 MB, 이력서)");
  const many = note([answering(Array.from({ length: 10 }, (_, index) => file(`page-${index + 1}.png`, 100 * 1024, "image/png")))]);
  assert.ok(many.startsWith("본 첨부: page-1.png(PNG, 100 KB, 가입에 못 씀), "));
  assert.ok(many.endsWith(", page-8.png(PNG, 100 KB, 가입에 못 씀), 외 2개"));
  // Read and nothing there; not read (no block was shown, she says nothing about it).
  assert.equal(note([answering([], "Is the role remote?")]), "본 첨부: 없음");
  assert.equal(note([answering(null)]), "본 첨부: 메일을 읽지 못함");
  assert.equal(theySentNote(null), "본 첨부: 메일을 읽지 못함");
});

test("Shaun 12/10: the prompt promises nothing about the sign-up page; she says she got their résumé or LinkedIn only when listed", () => {
  // The old row's promise is gone.
  assert.ok(!ASHLEY_PROMPT.includes("filled in for them"));
  assert.ok(!ASHLEY_PROMPT.includes("Harper uses them right away"));
  const row = ASHLEY_PROMPT.split("\n").find((line) => line.startsWith("- You don't open attachments."));
  assert.equal(row, "- You don't open attachments. Say you received their résumé or LinkedIn link only when \"What they sent\" lists it; a file it does not list may still be there, so never say one is missing. Say nothing about the other files it lists unless they ask about one. Never say that their résumé or LinkedIn is in the sign-up page or will be filled in there, that Harper has read it or uses it right away, or that they won't need to upload it again.");
});
