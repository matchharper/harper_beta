import assert from "node:assert/strict";
import test from "node:test";
import { isThreadCode, networkReplyAddress, networkReplyAddresses, networkReplyToken, otherRecipients } from "./address";
import { mailHtml, threadSubject, threadingHeaders } from "./mail";
import { emailsInText, isPersonProfile, readFoundPosts } from "./posts";
import { OUTREACH_SCHEMA, conversationRecord, outreachContext, readOutreachOutput, readReplyOutput, replyContext } from "./prompt";
import { SENDING_FRESH_MS, mailOutLive, mailOutState, readThreadDraft, unansweredInbound, type NetworkEvent } from "./types";

const event = (id: string, type: NetworkEvent["type"], at: string, extra: Partial<NetworkEvent> = {}): NetworkEvent =>
  ({ id, threadId: "t", type, subject: null, body: null, meta: {}, createdAt: at, ...extra });

test("the reply address carries the thread token and is told apart from other aliases", () => {
  const token = "0123456789abcdef0123456789abcdef";
  const address = networkReplyAddress(token, "reply.matchharper.com");
  assert.equal(address, `network+${token}@reply.matchharper.com`);
  assert.deepEqual(
    networkReplyAddresses(["Reply+abc@reply.matchharper.com", ` ${address.toUpperCase()} `, "network+x@other.com", "candidate+y@reply.matchharper.com"], "reply.matchharper.com"),
    [address],
  );
  assert.equal(networkReplyToken(address), token);
  assert.equal(networkReplyToken("network+short@reply.matchharper.com"), null);
  assert.equal(isThreadCode("n0123456789a"), true);
  // A hand-written draft's code (drafts.ts) is never a thread code.
  assert.equal(isThreadCode("toss-payments-pg"), false);
});

test("a mail's text becomes paragraphs with links, and nothing in it is read as HTML", () => {
  const html = mailHtml("안녕하세요 <b>팀</b>\n둘째 줄\n\nhttps://matchharper.com/network?d=n0123456789a에서 보실 수 있어요.\n\n(see https://a.com/x).");
  assert.equal(html, [
    "<p>안녕하세요 &lt;b&gt;팀&lt;/b&gt;<br>둘째 줄</p>",
    '<p><a href="https://matchharper.com/network?d=n0123456789a">https://matchharper.com/network?d=n0123456789a</a>에서 보실 수 있어요.</p>',
    '<p>(see <a href="https://a.com/x">https://a.com/x</a>).</p>',
  ].join(""));
});

test("a later mail continues the thread: Re: subject and the message ids so far", () => {
  const events = [
    event("1", "mail_out", "2026-12-10T01:00:00Z", { subject: "AI 영상 편집자 구인 글을 보고", meta: { messageId: "<a@x>" } }),
    event("2", "open", "2026-12-10T01:05:00Z"),
    event("3", "mail_in", "2026-12-10T02:00:00Z", { subject: "Re: AI 영상 편집자 구인 글을 보고", meta: { messageId: "<b@y>" } }),
    event("4", "mail_out", "2026-12-10T02:01:00Z", { subject: "x", meta: { state: "failed", messageId: "<never@x>" } }),
  ];
  assert.deepEqual(threadingHeaders(events), { "In-Reply-To": "<b@y>", References: "<a@x> <b@y>" });
  assert.equal(threadSubject(events, "모델이 쓴 제목"), "Re: AI 영상 편집자 구인 글을 보고");
  // A request through the page is no mail: Harper's first mail uses the subject Harper wrote.
  assert.equal(threadSubject([event("1", "form", "2026-12-10T01:00:00Z", { subject: "요청" })], " 요청 잘 받았습니다 "), "요청 잘 받았습니다");
  assert.deepEqual(threadingHeaders([]), {});
});

test("what is still unanswered: inbound no mail that went out has read, minus what Harper chose not to answer", () => {
  const now = Date.parse("2026-12-10T02:04:30Z");
  const events = [
    event("1", "mail_out", "2026-12-10T01:00:00Z", { meta: { state: "sent" } }),
    event("2", "mail_in", "2026-12-10T02:00:00Z"),
    event("3", "mail_out", "2026-12-10T02:01:00Z", { meta: { state: "failed", covers: ["2"] } }),
    event("4", "visit", "2026-12-10T02:02:00Z"),
    event("5", "form", "2026-12-10T02:03:00Z"),
    event("6", "mail_in", "2026-12-10T02:04:00Z", { meta: { noReply: true } }),
  ];
  assert.deepEqual(unansweredInbound(events, now).map((item) => item.id), ["2", "5"]);
  assert.equal(mailOutState(events[2]), "failed");
  assert.equal(mailOutState(events[0]), "sent");
  assert.equal(mailOutState(events[1]), null);
  // A mail on its way counts as an answer to what it read; a mail that arrived while it was written does not.
  const sending = event("7", "mail_out", "2026-12-10T02:04:10Z", { meta: { state: "sending", covers: ["2"] } });
  assert.deepEqual(unansweredInbound([...events, sending], now).map((item) => item.id), ["5"]);
  // Left as 'sending' past the window, the send was cut off: what it read waits again.
  assert.deepEqual(unansweredInbound([...events, sending], now + SENDING_FRESH_MS).map((item) => item.id), ["2", "5"]);
  assert.equal(mailOutLive(sending, now), true);
  assert.equal(mailOutLive(sending, now + SENDING_FRESH_MS), false);
  assert.deepEqual(unansweredInbound([...events, event("8", "mail_out", "2026-12-10T02:05:00Z", { meta: { covers: ["2", "5"] } })], now), []);
});

test("the record the model reads: what was said, who said it, what waits for an answer; tracking and unsent drafts left out", () => {
  const events = [
    event("1", "mail_out", "2026-12-10T01:00:00Z", { subject: "첫 메일", body: "안녕하세요, Harper입니다." }),
    event("2", "open", "2026-12-10T01:05:00Z"),
    event("3", "form", "2026-12-10T02:00:00Z", { subject: "편집자 요청", body: "주 2일 편집자를 찾습니다.", meta: { kind: "parttime" } }),
    event("4", "mail_out", "2026-12-10T02:01:00Z", { body: "보내지 못한 글", meta: { state: "failed" } }),
    event("5", "mail_in", "2026-12-10T03:00:00Z", { body: "포트폴리오 보냅니다.", meta: { attachments: ["portfolio.pdf"] } }),
  ];
  const record = conversationRecord(events);
  assert.equal(record.harperWrote, true);
  assert.deepEqual(record.unanswered.map((item) => item.id), ["3", "5"]);
  assert.match(record.text, /Harper · email\]\nSubject: 첫 메일\n안녕하세요, Harper입니다\./);
  assert.match(record.text, /They · request through \/network, kind: 파트타임·계약직 · NOT ANSWERED YET\]\nSubject: 편집자 요청/);
  assert.match(record.text, /They · email · NOT ANSWERED YET\]\n포트폴리오 보냅니다\.\nAttached files \(you cannot open them here; the Harper team can\): portfolio\.pdf/);
  assert.doesNotMatch(record.text, /보내지 못한 글/);
  const withTeam = conversationRecord([...events, event("6", "mail_out", "2026-12-10T04:00:00Z", { body: "두 분을 찾았습니다.", meta: { by: "team", covers: ["3", "5"] } })]);
  assert.match(withTeam.text, /Harper team \(a person\) · email\]\n두 분을 찾았습니다\./);
  assert.deepEqual(withTeam.unanswered, []);

  // 회사에서 여러 사람이 쓰면 누가 보냈고 누가 함께 받았는지가 기록에 있다.
  const colleagues = conversationRecord([
    event("7", "mail_out", "2026-12-10T05:00:00Z", { body: "견적 보내드립니다.", meta: { to: "kim@acme.kr" } }),
    event("8", "mail_in", "2026-12-10T06:00:00Z", { body: "실무는 제가 맡아요.", meta: { from: "lee@acme.kr", cc: ["kim@acme.kr"] } }),
  ]);
  assert.match(colleagues.text, /Harper · email to kim@acme\.kr\]/);
  assert.match(colleagues.text, /They · email from lee@acme\.kr, cc kim@acme\.kr · NOT ANSWERED YET\]/);

  const context = replyContext({
    thread: { email: "kim@acme.kr", name: "김", company: "Acme", origin: "request", note: null, teamNext: null, teamNextAt: null }, post: null,
    events: [events[2]], now: new Date("2026-12-10T03:00:00Z"),
  });
  assert.match(context, /Address: kim@acme\.kr \(김, Acme\)/);
  assert.match(context, /They wrote to Harper first/);
  assert.match(context, /You have not written to them yet: this is your first mail to them\./);
  assert.doesNotMatch(context, /Waiting on the Harper team/);
  // 팀에 넘긴 일이 있으면 Harper가 다음 답에서도 안다.
  const handedOver = replyContext({
    thread: { email: "kim@acme.kr", name: "김", company: "Acme", origin: "request", note: null, teamNext: "견적 보내기", teamNextAt: "2026-12-10T03:00:00Z" },
    post: null, events: [events[2]], now: new Date("2026-12-10T05:00:00Z"),
  });
  assert.match(handedOver, /## Waiting on the Harper team\n견적 보내기 \(since 2026-12-10/);
});

test("the first mail's input gives the post, the address and the link as given", () => {
  const context = outreachContext({
    post: { authorName: "Lee", authorHeadline: "CEO at Acme", authorUrl: "https://www.linkedin.com/in/lee", postedAt: "2026-12-08T00:00:00Z", url: "https://www.linkedin.com/posts/x", content: "편집자 구합니다" },
    toEmail: "lee@acme.kr", link: "https://matchharper.com/network?d=n0123456789a", now: new Date("2026-12-10T00:00:00Z"),
  });
  assert.match(context, /Author: Lee, CEO at Acme \(https:\/\/www\.linkedin\.com\/in\/lee\)/);
  assert.match(context, /Posted: 2026-12-08/);
  assert.match(context, /Link to the prepared request: https:\/\/matchharper\.com\/network\?d=n0123456789a$/);
  // Strict structured output: every property is required.
  assert.deepEqual([...OUTREACH_SCHEMA.required].sort(), Object.keys(OUTREACH_SCHEMA.properties).sort());
});

test("the model's answers as the code uses them", () => {
  assert.throws(() => readOutreachOutput({ subject: " ", body: "x" }));
  const out = readOutreachOutput({ subject: "a\nb", body: " 본문\r\n둘째 ", requestKind: "nope", requestBody: "요청" });
  assert.deepEqual([out.subject, out.body, out.requestKind, out.requestBody, out.note], ["a b", "본문\n둘째", "other", "요청", ""]);
  assert.deepEqual(readReplyOutput({ body: "", stop: true }), { subject: "", body: "", note: "", teamNext: "", stop: true });
  assert.equal(readThreadDraft({ kind: "project", body: "b", subject: 3 })?.subject, "");
  assert.equal(readThreadDraft({ kind: "x", body: "b" }), null);
});

test("treg's answer becomes posts: company pages kept, the post's own addresses found, one row per post", () => {
  const posts = readFoundPosts({ elements: [
    { linkedinUrl: "https://www.linkedin.com/posts/acme_hiring-1?utm=x", content: "편집자 구합니다. 지원: Jobs@Acme.kr, jobs@acme.kr.", author: { name: "Acme", type: "company", linkedinUrl: "https://www.linkedin.com/company/acme/posts" }, postedAt: { timestamp: 1765324800000 } },
    { linkedinUrl: "https://www.linkedin.com/posts/acme_hiring-1", content: "같은 글", author: {} },
    { id: "7530887561993408512", content: "프리랜서 디자이너", author: { name: "Kim", info: "Founder", publicIdentifier: "kim" } },
    { linkedinUrl: "https://www.linkedin.com/posts/empty", content: " ", author: {} },
  ] });
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0], {
    url: "https://www.linkedin.com/posts/acme_hiring-1", content: "편집자 구합니다. 지원: Jobs@Acme.kr, jobs@acme.kr.", authorName: "Acme", authorHeadline: null,
    authorUrl: "https://www.linkedin.com/company/acme", postedAt: "2025-12-10T00:00:00.000Z", emails: ["jobs@acme.kr"],
  });
  assert.equal(posts[1].url, "https://www.linkedin.com/feed/update/urn:li:activity:7530887561993408512");
  assert.equal(isPersonProfile(posts[1].authorUrl), true);
  assert.equal(isPersonProfile(posts[0].authorUrl), false);
  assert.deepEqual(emailsInText("문의 a.b+c@x-y.co.kr. 끝"), ["a.b+c@x-y.co.kr"]);
  assert.throws(() => readFoundPosts({ status: "failed", error: "quota" }), /quota/);
});

test("a reply goes to everyone the sender kept on the mail, never back to Harper's own addresses", () => {
  const recipients = [
    "Harper <network+abcdef0123456789@reply.matchharper.com>", "Kim <KIM@acme.kr>", "lee@acme.kr", "hello@matchharper.com",
    "reply+zzzzzzzzzzzzzzzz@reply.matchharper.com", "kim@acme.kr",
  ];
  assert.deepEqual(
    otherRecipients(recipients, { sender: "Lee <lee@acme.kr>", harper: "Harper <hello@matchharper.com>" }, "reply.matchharper.com"),
    ["kim@acme.kr"],
  );
});
