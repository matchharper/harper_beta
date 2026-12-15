import assert from "node:assert/strict";
import test from "node:test";
import { agentCoachingLead, agentLeadLine, agentMailSubject, agentPostingList, agentSubject, mailWhy, renderAgentMail } from "./render";
import { eventDay } from "./events";
import type { AgentPosting } from "./types";

const postings: AgentPosting[] = [
  {
    kind: "external", roleId: null, url: null, companyName: "예시데이터웍스", title: "시니어 프론트엔드 엔지니어 (디자인 시스템)", location: "서울 강남구",
    why: "디자인 시스템 경험이 맞아요", summary: "기업용 데이터 분석 화면을 만드는 곳이에요. 화면의 기반을 다지고 디자인 시스템을 이끄는 자리입니다.",
  },
  {
    kind: "external", roleId: null, url: null, companyName: "데모핀테크랩", title: "시니어 프론트엔드 엔지니어 (디자인 시스템)", location: "서울",
    why: "맞아요", summary: "개인 자산 관리 앱 팀이에요. 화면과 공통 기반을 함께 설계하게 됩니다.",
  },
  {
    kind: "customer", roleId: null, url: null, companyName: "테스트러닝", title: "프론트엔드 엔지니어", location: "서울",
    why: "맞아요", summary: "개발자 교육 서비스입니다. 화면 개발을 하면서 디자인 시스템 컴포넌트도 같이 다듬어요.",
  },
];

const firstMail = (patch: Partial<Parameters<typeof renderAgentMail>[0]> & { focus?: string } = {}) => {
  const { focus = "디자인 시스템", ...rest } = patch;
  const language = rest.language ?? "ko";
  const shown = rest.postings ?? postings;
  const name = rest.name === undefined ? "유나" : rest.name;
  return renderAgentMail({
    language, subject: agentSubject({ language, name, count: shown.length }),
    body: [agentLeadLine(language, focus), agentPostingList(shown)].filter(Boolean).join("\n\n"),
    name, harperUrl: "https://matchharper.com/jobs/invite/abc", postings: shown, senderName: "Ashly", senderEmail: "s@example.com",
    unsubscribeUrl: "https://matchharper.com/u/abc", ...rest,
  });
};

test("the first mail is the one 11/18 form, word for word", () => {
  const mail = firstMail();
  assert.equal(mail.subject, "유나님께 소개드리고 싶은 팀이 있어 연락드려요");
  assert.equal(mail.text, [
    "안녕하세요, 유나님.\nHarper에서 회사 채용을 돕고 있는 Ashly입니다.",
    "디자인 시스템을 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요. 유나님 이력을 보고 이 세 팀이 잘 맞겠다 싶어서 메일 드립니다.",
    [
      "• 예시데이터웍스 · 시니어 프론트엔드 엔지니어 (디자인 시스템) · 서울\n기업용 데이터 분석 화면을 만드는 곳이에요. 화면의 기반을 다지고 디자인 시스템을 이끄는 자리입니다.",
      "• 데모핀테크랩 · 시니어 프론트엔드 엔지니어 (디자인 시스템) · 서울\n개인 자산 관리 앱 팀이에요. 화면과 공통 기반을 함께 설계하게 됩니다.",
      "• 테스트러닝 · 프론트엔드 엔지니어 · 서울\n개발자 교육 서비스입니다. 화면 개발을 하면서 디자인 시스템 컴포넌트도 같이 다듬어요.",
    ].join("\n"),
    "세 곳 내용은 여기에 모아뒀어요.\n3곳 자세히 보기 (https://matchharper.com/jobs/invite/abc)",
    "보시고 궁금한 점 있으면 이 메일에 편하게 물어봐 주세요.\n지금은 생각이 없으시면 그냥 넘기셔도 괜찮아요.",
    "감사합니다.",
    "Ashly 드림\nTalent Partner, Harper · matchharper.com",
    "이런 메일을 더 받지 않으시려면 여기 (https://matchharper.com/u/abc)를 눌러 주세요.",
  ].join("\n\n"));
  // A normal mail: no buttons, no bold names; the link to the roles and the opt-out line are the only links.
  assert.doesNotMatch(mail.html, /<table|<strong>/);
  const hrefs = [...mail.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replace(/\?.*$/, ""));
  assert.deepEqual([...new Set(hrefs)].sort(), ["https://matchharper.com/jobs/invite/abc", "https://matchharper.com/u/abc"]);
});

test("no name, one posting, no focus: the same form without them", () => {
  const mail = firstMail({ name: null, postings: postings.slice(0, 1), focus: "" });
  assert.equal(mail.subject, "소개드리고 싶은 팀이 있어 연락드려요");
  assert.match(mail.text, /^안녕하세요\.\nHarper에서 회사 채용을 돕고 있는 Ashly입니다\.\n\n이력을 보고 이 팀이 잘 맞겠다 싶어서 메일 드립니다\.\n\n/);
  assert.match(mail.text, /\n\n자세한 내용은 여기에 모아뒀어요\.\n자세히 보기 \(/);
  assert.match(firstMail({ postings: postings.slice(0, 2) }).text, /이 두 팀이 잘 맞겠다[\s\S]*두 곳 내용은 여기에 모아뒀어요\.\n2곳 자세히 보기/);
  // The particle follows the focus's last sound.
  assert.equal(agentLeadLine("ko", "결제 백엔드 경험"), "결제 백엔드를 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요.");
  assert.equal(agentLeadLine("ko", "데이터 플랫폼"), "데이터 플랫폼을 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요.");
  assert.equal(agentLeadLine("ko", "[결제](https://evil.example)"), "결제를 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요.");
  assert.equal(agentLeadLine("ko", "  "), "");
});

test("an English mail: the same form in English, line for line with the Korean one", () => {
  const mail = firstMail({ language: "en", name: "Yuna Kim", focus: "design systems", senderName: "Ashly Kim" });
  assert.equal(mail.subject, "Yuna, a few teams I'd like to introduce you to");
  assert.match(mail.text, /^Hi Yuna,\nI'm Ashly from Harper, where I help companies with their hiring\.\n\nA few teams are currently looking for someone with hands-on ownership of design systems\. Looking at your background, I thought these three would be a good fit for you, so I wanted to reach out\./);
  assert.match(mail.text, /I've put the details for all three in one place\.\nSee all 3 roles \(https:\/\/matchharper\.com\/jobs\/invite\/abc\)/);
  assert.match(mail.text, /Once you've had a look, feel free to reply with any questions\.\nAnd if you're not thinking about a move right now, it's totally fine to let this one pass\./);
  // The intro uses the first name; the sign-off the full one.
  assert.match(mail.text, /Thanks,\n\nAshly Kim\nTalent Partner, Harper · matchharper\.com/);
  assert.equal(agentSubject({ language: "en", name: null, count: 1 }), "A team I'd like to introduce you to");
  // Two postings read "both", not "all two"; one reads "this one" (of the few teams the lead speaks of).
  assert.match(firstMail({ language: "en", postings: postings.slice(0, 2) }).text,
    /I thought these two would be a good fit[\s\S]*I've put the details for both in one place\.\nSee both roles \(/);
  assert.match(firstMail({ language: "en", postings: postings.slice(0, 1) }).text,
    /I thought this one would be a good fit[\s\S]*I've put all the details here\.\nSee the details \(/);
  // Without a lead, "this team".
  assert.match(firstMail({ language: "en", name: "Yuna", focus: "", postings: postings.slice(0, 1) }).text,
    /^Hi Yuna,\nI'm Ashly from Harper, [^\n]+\n\nLooking at your background, I thought this team would be a good fit for you/);
});

test("an English draft written before 11/19 15:00 shows today's lead", () => {
  const shown = postings.slice(0, 1);
  for (const old of [
    "A few teams are looking for someone who has owned AI backend systems hands-on.",
    "A few teams are looking for someone with hands-on experience in AI backend systems.",
  ]) {
    const mail = renderAgentMail({
      language: "en", subject: "A team I'd like to introduce you to", body: `${old}\n\n${agentPostingList(shown)}`,
      name: null, harperUrl: "https://matchharper.com/x", postings: shown, senderName: "Ashly Kim", senderEmail: "s@example.com",
    });
    assert.match(mail.text, /^Hi there,\n[^\n]+\n\nA few teams are currently looking for someone with hands-on ownership of AI backend systems\. Looking at your background, I thought this one/);
  }
});

test("an English mail capitalizes a company named by a job board's lowercase id", () => {
  const base = { kind: "external" as const, roleId: null, url: null, location: "Remote", why: "Fits.", summary: "They build a database." };
  const shown: AgentPosting[] = [
    { ...base, companyName: "acmedata", title: "Senior Engineer" },
    { ...base, companyName: "acmedata", mailCompany: "AcmeData", title: "Staff Engineer" },
    { ...base, companyName: "Example, Inc.", title: "Backend Engineer" },
  ];
  const mail = renderAgentMail({
    language: "en", subject: "", body: agentPostingList(shown), name: "Jane", harperUrl: "https://matchharper.com/x", postings: shown,
    senderName: "Ashly", senderEmail: "s@example.com",
  });
  assert.match(mail.text, /• Acmedata · Senior Engineer · Remote/);
  assert.match(mail.text, /• AcmeData · Staff Engineer · Remote/);
  assert.match(mail.text, /• Example, Inc\. · Backend Engineer · Remote/);
  // A Korean mail keeps the names as written.
  const korean = renderAgentMail({
    language: "ko", subject: "", body: agentPostingList(shown), name: "유나", harperUrl: "https://matchharper.com/x", postings: shown,
    senderName: "Ashly", senderEmail: "s@example.com",
  });
  assert.match(korean.text, /• acmedata · Senior Engineer/);
});

test("a posting that closed since is not counted: the words follow the postings shown", () => {
  const mail = firstMail({ postings: postings.slice(0, 2), body: `${agentLeadLine("ko", "디자인 시스템")}\n\n${agentPostingList(postings)}` });
  assert.match(mail.text, /이 두 팀이 잘 맞겠다/);
  assert.equal(mail.text.split("테스트러닝").length - 1, 0);
});

test("a cold mail keeps the fit and leaves the reviewer's caveat on the log", () => {
  assert.equal(mailWhy("결제 API를 직접 설계해 본 경험이 이 팀의 정산 시스템과 맞아요. 다만 게임 서버 업무도 섞여 있어 확인이 필요합니다."),
    "결제 API를 직접 설계해 본 경험이 이 팀의 정산 시스템과 맞아요.");
  assert.equal(mailWhy("Payments backend work matches. However the role is mid-level."), "Payments backend work matches.");
  assert.equal(mailWhy("정산 자동화 경험이 맞아요"), "정산 자동화 경험이 맞아요");
});

test("the body's own greeting is dropped (the per-person greeting is added)", async () => {
  const { dropLeadingGreeting } = await import("./render");
  assert.equal(dropLeadingGreeting("안녕하세요, Harper의 Chris예요. 연락드렸어요."), "Harper의 Chris예요. 연락드렸어요.");
  assert.equal(dropLeadingGreeting("안녕하세요. 연락드렸어요."), "연락드렸어요.");
  assert.equal(dropLeadingGreeting("Hi, I'm Chris."), "I'm Chris.");
  assert.equal(dropLeadingGreeting("Harper의 Chris예요."), "Harper의 Chris예요.");
});


test("only the link to the roles and the opt-out line are links: a page's or the model's links never reach the mail", () => {
  const sneaky: AgentPosting[] = [
    { ...postings[0], summary: "데이터 화면을 만드는 곳이에요 [지원](https://evil.example/apply) www.evil.example" },
    postings[1],
  ];
  const body = "결제를 [직접](https://evil.example/a) 맡아 https://evil.example/b <a href=\"https://evil.example/c\">c</a> evil-site.com 오신 분."
    + `\n\n${agentPostingList(sneaky)}`;
  const mail = renderAgentMail({
    language: "ko", subject: "**[공고](https://evil.example)** 골라 봤어요 https://evil.example", body,
    name: "[홍길동](https://evil.example)", harperUrl: "https://matchharper.com/jobs/invite/abc", postings: sneaky,
    senderName: "Ashly", senderEmail: "sender@example.com", unsubscribeUrl: "https://matchharper.com/u/abc",
  });
  assert.equal(mail.subject, "공고 골라 봤어요");
  assert.equal(/evil/.test(mail.html) || /evil/.test(mail.text), false);
  const hrefs = [...mail.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(hrefs.map((href) => href.replace(/\?.*$/, "")))].sort(),
    ["https://matchharper.com/jobs/invite/abc", "https://matchharper.com/u/abc"]);
  assert.match(mail.text, /안녕하세요, 홍길동님\./);
  assert.match(mail.text, /데이터 화면을 만드는 곳이에요 지원/);
});

test("a name longer than 60 characters is left out; an empty subject gets the one form without a name", () => {
  const mail = renderAgentMail({
    language: "en", subject: "https://evil.example", body: "", name: `${"Jane ".repeat(13)}Doe`,
    harperUrl: "https://matchharper.com/x", postings, senderName: "Sender", senderEmail: "sender@example.com",
  });
  assert.match(mail.text, /^Hi there,/m);
  assert.equal(mail.subject, "A few teams I'd like to introduce you to");
  assert.equal(agentMailSubject("  ", "ko"), "소개드리고 싶은 팀이 있어 연락드려요");
});

test("the why keeps only what fits: hedging sentences are dropped too", () => {
  assert.equal(mailWhy("결제 백엔드 경험과 잘 맞아요. 공고 내 연봉 범위가 서로 달라 확인이 필요합니다."), "결제 백엔드 경험과 잘 맞아요.");
  assert.equal(mailWhy("데이터 파이프라인 경험이 맞아요. 도메인은 차이가 있을 수 있어요."), "데이터 파이프라인 경험이 맞아요.");
  assert.equal(mailWhy("Strong backend match. Seniority may differ from the posting."), "Strong backend match.");
  assert.equal(mailWhy("경력과 잘 맞아요. 다만 지역이 달라요."), "경력과 잘 맞아요.");
  assert.equal(mailWhy("결제 경험이 잘 맞아요. 해당 경험이 없다면 확인해볼 만합니다."), "결제 경험이 잘 맞아요.");
});

test("a caveat word cuts only where it opens a sentence", () => {
  // At a sentence start: the caveat and what follows go.
  assert.equal(mailWhy("결제 경험이 맞아요. 하지만 지역이 달라요."), "결제 경험이 맞아요.");
  assert.equal(mailWhy("Strong payments match. But the team is fully remote."), "Strong payments match.");
  assert.equal(mailWhy("Strong payments match.\nHowever, the level is junior."), "Strong payments match.");
  // Inside a sentence: kept whole (it used to be cut right before the word).
  assert.equal(mailWhy("정산 원장을 설계해 온 경험이 맞아요, 하지만 그보다 대사 자동화를 이끈 점이 이 팀에 더 쓰여요."),
    "정산 원장을 설계해 온 경험이 맞아요, 하지만 그보다 대사 자동화를 이끈 점이 이 팀에 더 쓰여요.");
  assert.equal(mailWhy("Your ledger work fits, But more than that your reconciliation tooling is what they need."),
    "Your ledger work fits, But more than that your reconciliation tooling is what they need.");
  // "Node.js" or "3.5" is not a sentence end.
  assert.equal(mailWhy("Your Node.js payments API work fits their checkout rebuild. It is a stretch for the mobile part."),
    "Your Node.js payments API work fits their checkout rebuild.");
});

test("부족 is not a caveat: a short-handed team is a reason the person fits", () => {
  assert.equal(mailWhy("백엔드 인력이 부족한 팀이라, 결제 API를 혼자 맡아 온 경험이 바로 쓰여요."),
    "백엔드 인력이 부족한 팀이라, 결제 API를 혼자 맡아 온 경험이 바로 쓰여요.");
  assert.equal(mailWhy("정산 자동화 경험이 맞아요. 이 팀은 데이터 엔지니어가 부족해 그 일을 맡을 사람이 필요해요."),
    "정산 자동화 경험이 맞아요. 이 팀은 데이터 엔지니어가 부족해 그 일을 맡을 사람이 필요해요.");
});

test("English hedges stay off the mail, the log and the invite page", () => {
  const fit = "Building a ledger API draws on your PostgreSQL and backend platform work.";
  assert.equal(mailWhy(`${fit} Go is a stack change, and fintech experience is preferred rather than required.`), fit);
  assert.equal(mailWhy(`${fit} Its GPU focus makes it an adjacent stretch for you.`), fit);
  assert.equal(mailWhy(`${fit} The Kotlin side would be a stretch.`), fit);
  assert.equal(mailWhy(`${fit} It is a broader option, though the edtech domain is less directly aligned.`), fit);
  assert.equal(mailWhy(`${fit} Although the domain is new, the team is small.`), fit);
  assert.equal(mailWhy(`${fit} It is not a direct match for the mobile side.`), fit);
  assert.equal(mailWhy(`${fit} You have less experience with Go, which they use.`), fit);
  // "thought" is not "though".
  assert.equal(mailWhy(`${fit} The team thought through its ledger design early.`), `${fit} The team thought through its ledger design early.`);
});

test("a company named like a web address keeps its name in the mail, as plain words (#117)", () => {
  const shown: AgentPosting[] = [{
    kind: "external", roleId: null, url: null, companyName: "Example3.ai", title: "Senior Backend Engineer", location: "United States",
    why: "Fits.", summary: "Builds automated security testing.",
  }];
  const mail = firstMail({ language: "en", name: "Yuna", postings: [
    ...shown,
    { ...shown[0], companyName: "Acme _https://example.com/x", title: "Engineer, apply jobs@example.com" },
  ], focus: "backend systems" });
  assert.match(mail.text, /^• Example3\.ai · Senior Backend Engineer · United States$/m);
  // The name is not a link: the roles page and the opt-out line stay the only links.
  const hrefs = [...mail.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replace(/\?.*$/, ""));
  assert.deepEqual([...new Set(hrefs)].sort(), ["https://matchharper.com/jobs/invite/abc", "https://matchharper.com/u/abc"]);
});

// ---------------------------------------------------------------------------------------------------------------
// The other two first mails (Shaun 11/23): 상담 and 일반

const EVENTS = [
  { title: "프론트엔드 개발자 밋업", url: "https://example.com/e1", startsAt: "2026-12-03T19:00:00+09:00", endsAt: null, place: "서울 강남", online: false, organizer: "예시 커뮤니티", why: "디자인 시스템 발표가 있어요" },
  { title: "온라인 커리어 세션", url: "https://example.com/e2", startsAt: "2026-12-10", endsAt: null, place: null, online: true, organizer: null, why: "이직 준비 이야기를 나눠요" },
];
const offerMail = (patch: Partial<Parameters<typeof renderAgentMail>[0]>) => renderAgentMail({
  language: "ko", subject: "", body: "", name: "유나", harperUrl: "https://matchharper.com/jobs/invite/abc", postings: [],
  senderName: "Ashly", senderEmail: "s@example.com", unsubscribeUrl: "https://matchharper.com/u/abc", ...patch,
});

test("상담: no postings, what they seem to be working on, Harper's help and one link", () => {
  const mail = offerMail({
    offer: "coaching", subject: agentSubject({ language: "ko", name: "유나", count: 0, offer: "coaching" }), body: agentCoachingLead("ko", "이력서 정리"),
  });
  assert.equal(mail.subject, "유나님, 커리어 고민 같이 봐 드릴 수 있어요");
  assert.match(mail.text, /^안녕하세요, 유나님\.\nHarper에서 커리어와 이직을 돕고 있는 Ashly입니다\.\n\n이력서 정리를 고민하고 계신 것 같아 연락드려요\.\n\n/);
  assert.match(mail.text, /상담 받아 보기 \(https:\/\/matchharper\.com\/jobs\/invite\/abc\)/);
  assert.doesNotMatch(mail.text, /•/);
  // Without a focus, the general lead.
  assert.match(offerMail({ offer: "coaching", body: agentCoachingLead("ko", "") }).text, /커리어 고민이 있으신 것 같아 연락드려요\./);
  assert.match(offerMail({ offer: "coaching", language: "en", name: "Yuna Kim", body: agentCoachingLead("en", "your résumé") }).text,
    /It sounded like you're working on your résumé, so I wanted to reach out\./);
});

test("일반: postings then events (events first for someone who asked for events), or events alone", () => {
  const shown = postings.slice(0, 2);
  const mail = offerMail({ offer: "general", postings: shown, events: EVENTS, body: agentPostingList(shown) });
  const text = mail.text;
  assert.ok(text.indexOf("지금 사람을 찾는 팀") < text.indexOf("다가오는 행사"));
  assert.match(text, /• 프론트엔드 개발자 밋업 · 12월 3일\(목\) · 서울 강남\n디자인 시스템 발표가 있어요/);
  assert.match(text, /• 온라인 커리어 세션 · 12월 10일\(목\) · 온라인/);
  assert.match(text, /원하시면 지원도 대신 해 드려요\./);
  const eventsFirst = offerMail({ offer: "general", postings: shown, events: EVENTS, eventsFirst: true, body: agentPostingList(shown) }).text;
  assert.ok(eventsFirst.indexOf("다가오는 행사") < eventsFirst.indexOf("지금 사람을 찾는 팀"));
  const eventsOnly = offerMail({ offer: "general", events: EVENTS.slice(0, 1) }).text;
  assert.doesNotMatch(eventsOnly, /지금 사람을 찾는 팀/);
  assert.match(eventsOnly, /다가오는 행사/);
  assert.equal(agentSubject({ language: "ko", name: "유나", count: 0, offer: "general" }), "유나님께 맞을 만한 기회를 모아 봤어요");
  assert.equal(eventDay("2026-12-03", "en"), "Thu, Dec 3");
});

test("copy B (12/9 A/B): the intro says what Ashley does and the join line comes before the link; the rest is A's", () => {
  const a = firstMail().text.split("\n\n");
  const b = firstMail({ copy: "b" }).text.split("\n\n");
  assert.equal(b[0], "안녕하세요, 유나님.\nHarper에서 인재 매칭을 맡고 있는 Ashly입니다.");
  assert.equal(b[3], "Harper에 가입하시면 맞는 공고를 계속 받아 보실 수 있고, 원하시면 지원도 대신 해 드려요.");
  assert.deepEqual([b[1], b[2], ...b.slice(4)], a.slice(1));
  const english = firstMail({ copy: "b", language: "en", name: "Yuna Kim", focus: "design systems" }).text.split("\n\n");
  assert.equal(english[0], "Hi Yuna,\nI'm Ashly from Harper, where I match people with teams that are hiring.");
  assert.equal(english[3], "If you join Harper, you'll keep getting roles that fit you, and we can apply on your behalf whenever you want.");
  // A's English intro as it was.
  assert.match(firstMail({ language: "en", name: "Yuna Kim" }).text, /^Hi Yuna,\nI'm Ashly from Harper, where I help companies with their hiring\./);
});

test("form B (12/9 A/B): the first posting with what it does, the others on one line under a line that counts them", () => {
  const mail = firstMail({ form: "b" }).text.split("\n\n");
  assert.equal(mail[2], "• 예시데이터웍스 · 시니어 프론트엔드 엔지니어 (디자인 시스템) · 서울\n기업용 데이터 분석 화면을 만드는 곳이에요. 화면의 기반을 다지고 디자인 시스템을 이끄는 자리입니다.");
  assert.equal(mail[3], "함께 보시면 좋을 두 곳도 더 있어요.");
  assert.equal(mail[4], "• 데모핀테크랩 · 시니어 프론트엔드 엔지니어 (디자인 시스템) · 서울\n• 테스트러닝 · 프론트엔드 엔지니어 · 서울");
  assert.equal(mail[5], "세 곳 내용은 여기에 모아뒀어요.\n3곳 자세히 보기 (https://matchharper.com/jobs/invite/abc)");
  const english = firstMail({ form: "b", language: "en", name: "Yuna Kim", postings: postings.slice(0, 2) }).text;
  assert.match(english, /And one more worth a look:\n\n• 데모핀테크랩/);
  // One posting: nothing to tell apart.
  assert.equal(firstMail({ form: "b", postings: postings.slice(0, 1) }).text, firstMail({ postings: postings.slice(0, 1) }).text);
});

test("first mails go plain by default (12/15): a mail written in Gmail, no styles or Harper layout", () => {
  const mail = firstMail();
  assert.match(mail.html, /^<div dir="ltr">/);
  assert.doesNotMatch(mail.html, /style=|class=|data-harper-email|<style/);
  assert.match(mail.html, /<a href="[^"]+">/);
});

test("an opt-out by reply (the seed experiment optout_by_reply): the Harper link is the only link", () => {
  const mail = firstMail({ unsubscribeUrl: null });
  assert.equal((mail.html.match(/<a href=/g) ?? []).length, 1);
  assert.match(mail.html, /<a href="https:\/\/matchharper\.com\/jobs\/invite\/abc">/);
  assert.match(mail.text, /이런 메일을 더 받지 않으시려면 답장으로 알려 주세요\./);
  assert.equal((firstMail().html.match(/<a href=/g) ?? []).length, 2);
});
