import assert from "node:assert/strict";
import test from "node:test";
import {
  askFollowupBody, ashleySignupLink, companyLandingLink, gmailThreadSearchLink, handoffSlackText, listUnsubscribeHeaders, quoteHeader,
  renderAshleyMail, replySubject, replyThreadHeaders, signatureLines, signupLinkLabel,
} from "./ashleyMail";
import { parseSignupNext, signupNextFromPath } from "./signupMove";

test("subject: one Re:, whatever prefixes their mail app added", () => {
  assert.equal(replySubject("Re: Two backend roles", "x"), "Re: Two backend roles");
  assert.equal(replySubject("RE: Re: re:Two backend roles", "x"), "Re: Two backend roles");
  assert.equal(replySubject("회신: 답장: 백엔드 포지션", "x"), "Re: 백엔드 포지션");
  assert.equal(replySubject("Aw: 回复：Roles", "x"), "Re: Roles");
  assert.equal(replySubject("", "Two backend roles"), "Re: Two backend roles");
});

test("thread headers: In-Reply-To their Message-ID, References theirs plus it, no repeats", () => {
  assert.deepEqual(replyThreadHeaders({ rfcMessageId: "abc@mail.example.com", references: "<first@x.example> <abc@mail.example.com>" }), {
    "In-Reply-To": "<abc@mail.example.com>", References: "<first@x.example> <abc@mail.example.com>",
  });
  assert.deepEqual(replyThreadHeaders({ rfcMessageId: null, references: null }), {});
});

test("List-Unsubscribe: the one-click page and the mailto, as on the first mail", () => {
  assert.deepEqual(listUnsubscribeHeaders("https://matchharper.com/u/1", "Ashley@MatchHarper.com"), {
    "List-Unsubscribe": "<https://matchharper.com/u/1>, <mailto:ashley@matchharper.com?subject=unsubscribe>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
});

test("signup link: the form the sign-up move parses (next, posting URL, question)", () => {
  const link = ashleySignupLink({
    origin: "https://matchharper.com", rootMailId: "11111111-1111-4111-8111-111111111111", next: "apply_on_behalf",
    posting: { url: "https://jobs.example.com/a?x=1" }, question: "Is the role open to people\nbased in Mexico?",
  });
  const url = new URL(link);
  assert.equal(url.pathname, "/jobs/invite/11111111-1111-4111-8111-111111111111");
  assert.deepEqual(signupNextFromPath(`${url.pathname}${url.search}`), {
    step: "apply_on_behalf", posting: "https://jobs.example.com/a?x=1", question: "Is the role open to people based in Mexico?",
  });
  // A Role without a URL is not named; the step alone goes.
  const customer = new URL(ashleySignupLink({ origin: "https://matchharper.com", rootMailId: "m", next: "connect_request", posting: { url: null } }));
  assert.deepEqual(parseSignupNext({ next: customer.searchParams.get("next"), posting: customer.searchParams.get("posting") }), {
    step: "connect_request", posting: null, question: null,
  });
  // With its Role it is named by the Role (12/10), as the mail page and the sign-up step read it.
  const role = new URL(ashleySignupLink({
    origin: "https://matchharper.com", rootMailId: "m", next: "connect_request", posting: { url: null, roleId: "55555555-5555-4555-8555-555555555555" },
  }));
  assert.deepEqual(parseSignupNext({ next: role.searchParams.get("next"), posting: role.searchParams.get("posting") }), {
    step: "connect_request", posting: "role:55555555-5555-4555-8555-555555555555", question: null,
  });
  assert.equal(companyLandingLink("https://matchharper.com", "mail-1"), "https://matchharper.com/org?gtm=mail-1");
});

test("link words by next step, Korean and English", () => {
  assert.equal(signupLinkLabel("ko", "apply_on_behalf"), "이 공고 지원 맡기기");
  assert.equal(signupLinkLabel("ko", "connect_request", "Company A"), "Company A에 소개 요청하기");
  assert.equal(signupLinkLabel("en", "connect_request", "Company A"), "Get introduced to Company A");
  assert.equal(signupLinkLabel("en", "opportunities_first"), "See the roles");
});

test("Korean mail: text, one link line, the two signature lines, the opt-out line, their mail quoted", () => {
  const mail = renderAshleyMail({
    language: "ko", body: "안녕하세요, 지민님.\n\n원격 근무는 공고에 나와 있지 않아요.", senderName: "Ashley Kim",
    link: { label: "이 공고 지원 맡기기", url: "https://matchharper.com/jobs/invite/m?next=apply_on_behalf" },
    unsubscribeUrl: "https://matchharper.com/u/1",
    quote: { fromEmail: "Candidate@Example.com", at: "2026-11-20T01:05:00.000Z", text: "원격 되나요?\n\n> 이전 메일" },
  });
  const order = ["원격 근무는 공고에", "이 공고 지원 맡기기", "Ashley Kim 드림", "Talent Partner, Harper", "2026년 11월 20일 10:05, <candidate@example.com>님이 작성:", "> 원격 되나요?"];
  let at = -1;
  for (const part of order) {
    const next = mail.text.indexOf(part);
    assert.ok(next > at, `${part} after the previous part`);
    at = next;
  }
  assert.ok(mail.text.includes(">> 이전 메일") || mail.text.includes("> > 이전 메일"));
  assert.ok(mail.html.includes('class="gmail_quote"'));
  assert.ok(mail.html.includes("https://matchharper.com/u/1"));
});

test("English mail: signature lines, quote header in Korea time", () => {
  assert.deepEqual(signatureLines("en", "Ashley Kim"), ["Ashley Kim", "Talent Partner, Harper · matchharper.com"]);
  assert.equal(quoteHeader("en", "a@example.com", "2026-11-20T01:05:00.000Z"), "On Nov 20, 2026 at 10:05, <a@example.com> wrote:");
  const mail = renderAshleyMail({
    language: "en", body: "Hi Sam,\n\nThe posting does not say.", senderName: "Ashley Kim", link: null, unsubscribeUrl: null,
    quote: null,
  });
  assert.ok(mail.text.includes("The posting does not say."));
  assert.ok(mail.text.includes("Ashley Kim"));
  assert.ok(!mail.text.includes(" wrote:"));
  // Words that look like markup stay words.
  assert.ok(!renderAshleyMail({ language: "en", body: "**bold** [x](https://evil.example)", senderName: "A", link: null, unsubscribeUrl: null, quote: null }).html.includes("https://evil.example\""));
});

test("hand-off: the mention only for a Slack user id, the reason, /ops, Gmail, the signup link", () => {
  const text = handoffSlackText({
    mentionUserId: "U0123ABC", reason: "정체 질문 · 봇이냐고 물었어요", who: "<candidate@example.com>",
    opsUrl: "https://matchharper.com/ops/gtm-plays?tab=5", gmailUrl: gmailThreadSearchLink("ashley@example.com", "<abc@mail.example.com>"),
    signupUrl: "https://matchharper.com/jobs/invite/m?next=onboarding",
  });
  assert.ok(text.startsWith("<@U0123ABC> "));
  assert.ok(text.includes("이유: 정체 질문"));
  assert.ok(text.includes("rfc822msgid%3Aabc%40mail.example.com"));
  assert.ok(text.includes("가입 링크: https://matchharper.com/jobs/invite/m?next=onboarding"));
  assert.ok(!handoffSlackText({ mentionUserId: "<!channel>", reason: "x", who: "y", opsUrl: "https://a.example", gmailUrl: null, signupUrl: null }).includes("<@"));
});

// The follow-up of an ask the company did not answer (askFollowup.ts, Shaun 12/10). Made-up people and companies.
test("ask follow-up, told: once more asked, passed on if they answer, no promise, the join line or the member's", () => {
  const ko = askFollowupBody({ language: "ko", step: "told", name: "민지", items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: true }], member: false });
  assert.equal(ko, [
    "안녕하세요, 민지님.",
    "Acme Robotics에 물어봐 드린 건 아직 답이 없어서, 한 번 더 물어봤어요. 답이 오면 전해 드릴게요. 다만 회사가 꼭 답한다고 약속드리기는 어려워요.",
    "그사이 Harper에 가입하시면 여기서 나눈 이야기를 이어받아, 원하시는 조건에 맞는 비슷한 자리도 찾아 드려요.",
  ].join("\n\n"));
  const en = askFollowupBody({ language: "en", step: "told", name: "Sam", items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: true }], member: true });
  assert.equal(en, [
    "Hi Sam,",
    "I haven't heard back from Acme Robotics about your question yet, so I followed up with them once more. If they answer, I'll pass it on, though I can't promise they will.",
    "You can also look for similar roles in Harper right away.",
  ].join("\n\n"));
  const two = askFollowupBody({
    language: "en", step: "told", name: null, member: false,
    items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: true }, { companyName: "Birch Labs", question: false, kind: "followed", later: true }],
  });
  assert.match(two, /I haven't heard back from Acme Robotics or Birch Labs about your questions yet, so I followed up with both once more\./);
  const koTwo = askFollowupBody({
    language: "ko", step: "told", name: null, member: false,
    items: [{ companyName: "Acme Robotics", question: false, kind: "followed", later: true }, { companyName: "Birch Labs", question: false, kind: "followed", later: true }],
  });
  assert.match(koTwo, /Acme Robotics, Birch Labs에 관심을 전해 드린 건 아직 답이 없어서, 두 곳 모두 한 번 더 연락해 봤어요\./);
  for (const body of [ko, en, two, koTwo]) assert.doesNotMatch(body, /바로 전|\bAI\b|\bbot\b|promise they'll|will answer/);
});

test("ask follow-up, closed: one sentence per kind, 'later' only where an answer can still come, then the next step", () => {
  const en = askFollowupBody({
    language: "en", step: "closed", name: "Sam", member: false,
    items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: true }, { companyName: "Birch Labs", question: false, kind: "posting_closed", later: false }],
  });
  assert.equal(en, [
    "Hi Sam,",
    "I followed up with Acme Robotics about your question, but they haven't answered, so I'll leave it there for now. I didn't get an answer from Birch Labs, and the posting itself looks closed now, so I'll leave it there. If they reply later, I'll pass it on.",
    "If you join Harper, it picks up from what you've told me here and looks for similar roles that fit what you're after.",
  ].join("\n\n"));
  const unreachable = askFollowupBody({ language: "ko", step: "closed", name: "민지", member: true, items: [{ companyName: "Acme Robotics", question: true, kind: "unreachable", later: false }] });
  assert.equal(unreachable, [
    "안녕하세요, 민지님.",
    "Acme Robotics에 물어봐 드린 건 답을 받지 못해서, 여기서 마무리할게요.",
    "비슷한 자리는 Harper에서 바로 찾아보실 수 있어요.",
  ].join("\n\n"));
  const silent = askFollowupBody({ language: "ko", step: "closed", name: null, member: false, items: [{ companyName: "Acme Robotics", question: true, kind: "silent", later: true }] });
  assert.match(silent, /Acme Robotics에 물어봐 드린 건 아직 답을 받지 못해서, 여기서 마무리할게요\. 나중에라도 답이 오면 전해 드릴게요\./);
  assert.match(silent, /Harper에 가입하시면 여기서 나눈 이야기를 이어받아, 원하시는 조건에 맞는 비슷한 자리를 찾아 드려요\./);
  const followedKo = askFollowupBody({ language: "ko", step: "closed", name: null, member: false, items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: true }] });
  assert.match(followedKo, /Acme Robotics에 물어봐 드린 건 한 번 더 물어봤지만 답이 오지 않아서, 여기서 마무리할게요\. 나중에라도 답이 오면 전해 드릴게요\./);
  const closedKo = askFollowupBody({ language: "ko", step: "closed", name: null, member: false, items: [{ companyName: "Acme Robotics", question: true, kind: "posting_closed", later: false }] });
  assert.match(closedKo, /답을 받지 못했고, 공고도 지금은 마감된 것으로 보여요\. 여기서 마무리할게요\.$/m);
  assert.doesNotMatch(closedKo, /나중에라도/);
});

test("ask follow-up, closed: no 'later' where no answer can come any more (12/10: the company stopped, opted out, bounced, or the posting closed)", () => {
  const en = askFollowupBody({ language: "en", step: "closed", name: "Sam", member: false, items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: false }] });
  assert.match(en, /I followed up with Acme Robotics about your question, but they haven't answered, so I'll leave it there\./);
  assert.doesNotMatch(en, /for now|reply later|pass it on/);
  const ko = askFollowupBody({ language: "ko", step: "closed", name: null, member: false, items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: false }] });
  assert.match(ko, /Acme Robotics에 물어봐 드린 건 한 번 더 물어봤지만 답이 오지 않아서, 여기서 마무리할게요\./);
  assert.doesNotMatch(ko, /나중에라도/);
  // One that can still be answered keeps it, once, beside one that cannot.
  const mixed = askFollowupBody({
    language: "en", step: "closed", name: null, member: false,
    items: [{ companyName: "Acme Robotics", question: true, kind: "followed", later: false }, { companyName: "Birch Labs", question: true, kind: "followed", later: true }],
  });
  assert.match(mixed, /I followed up with Birch Labs about your question, but they haven't answered, so I'll leave it there for now\. I followed up with Acme Robotics about your question, but they haven't answered, so I'll leave it there\. If they reply later, I'll pass it on\./);
});
