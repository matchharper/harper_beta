import assert from "node:assert/strict";
import test from "node:test";
import { ALL_FIRST, COPY_SLOTS, COPY_SLOT_TEXT, SHAPES, firstMailPicks, leadFocus, slotOption, slotSize, type FirstMailPicks } from "./copySlots";
import { agentLeadLine, agentPostingList, agentSubject, plainMailHtml, renderAgentMail } from "./render";
import type { AgentPosting } from "./types";

const posting = (index: number, language: "ko" | "en"): AgentPosting => ({
  kind: "external", roleId: null, url: null, companyName: `예시회사${index}`, title: language === "ko" ? "프론트엔드 엔지니어" : "Frontend Engineer",
  location: "서울", why: "맞아요", summary: language === "ko" ? `회사 ${index} 소개예요.\n화면 기반을 맡는 자리입니다.` : `Company ${index} builds dashboards.`,
});

/** A first mail as the composer stores it (① subject, ① lead, the postings), rendered with the picks given. */
const mail = (options: {
  language?: "ko" | "en"; count?: number; name?: string | null; focus?: string; slots?: FirstMailPicks | null;
  subject?: string; body?: string;
} = {}) => {
  const { language = "ko", count = 3, focus = language === "ko" ? "디자인 시스템" : "design systems", slots } = options;
  const name = options.name === undefined ? (language === "ko" ? "유나" : "Yuna") : options.name;
  const postings = Array.from({ length: count }, (_, index) => posting(index + 1, language));
  return renderAgentMail({
    language, subject: options.subject ?? agentSubject({ language, name, count }),
    body: options.body ?? [agentLeadLine(language, focus), agentPostingList(postings)].filter(Boolean).join("\n\n"),
    name, harperUrl: "https://jobs.talentharper.com/i/abc", postings, senderName: "Ashly Kim", senderEmail: "ashly@talentharper.com",
    unsubscribeUrl: "https://jobs.talentharper.com/u/abc/tok", slots,
  });
};

const picks = (patch: Partial<FirstMailPicks>): FirstMailPicks => ({ ...ALL_FIRST, ...patch });
const visibleText = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<br>/g, "\n").replace(/<[^>]+>/g, " ").replace(/&[#\w]+;/g, "&").replace(/\s+/g, " ").trim();
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);

test("all ① is today's mail, word for word (ko and en; 1-3 postings; with and without name, lead, sender)", () => {
  for (const language of ["ko", "en"] as const) {
    for (const count of [1, 2, 3]) {
      for (const name of [language === "ko" ? "유나" : "Yuna", null]) {
        for (const focus of [language === "ko" ? "디자인 시스템" : "design systems", ""]) {
          const today = mail({ language, count, name, focus });
          const slotted = mail({ language, count, name, focus, slots: ALL_FIRST });
          assert.deepEqual(slotted, today, `${language} ${count} ${name} ${focus}`);
        }
      }
    }
  }
});

test("a person's picks are fixed, and every option of every slot and both shapes are picked across people", () => {
  assert.deepEqual(firstMailPicks("person-1"), firstMailPicks("person-1"));
  const seen = new Map<string, Set<number | string>>();
  const people = Array.from({ length: 600 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  for (const id of people) {
    const picked = firstMailPicks(id);
    for (const slot of COPY_SLOTS) {
      assert.ok(picked[slot] >= 1 && picked[slot] <= slotSize(slot), `${slot} ${picked[slot]}`);
      seen.set(slot, (seen.get(slot) ?? new Set()).add(picked[slot]));
    }
    seen.set("shape", (seen.get("shape") ?? new Set()).add(picked.shape));
  }
  for (const slot of COPY_SLOTS) assert.equal(seen.get(slot)?.size, slotSize(slot), slot);
  assert.deepEqual([...(seen.get("shape") ?? [])].sort(), [...SHAPES].sort());
  // One key per slot: the slots do not move together (not every person's picks are all the same number).
  const lined = people.filter((id) => new Set(COPY_SLOTS.filter((slot) => slot !== "subject").map((slot) => firstMailPicks(id)[slot])).size === 1);
  assert.ok(lined.length < people.length / 5, `${lined.length} of ${people.length} line up`);
  assert.equal(slotSize("subject"), 7);
  for (const slot of COPY_SLOTS.filter((slot) => slot !== "subject")) assert.equal(slotSize(slot), 3, slot);
  for (const slot of COPY_SLOTS) assert.equal(COPY_SLOT_TEXT.en[slot].length, COPY_SLOT_TEXT.ko[slot].length, slot);
});

test("each Korean option lands in its slot", () => {
  const ko = COPY_SLOT_TEXT.ko;
  for (let option = 1; option <= 7; option += 1) {
    assert.equal(mail({ slots: picks({ subject: option }) }).subject, slotOption(ko.subject, option)("유나", 3));
  }
  assert.equal(mail({ slots: picks({ subject: 4 }) }).subject, "유나님, 요즘 사람을 찾는 팀 몇 곳 전해 드려요");
  assert.equal(mail({ count: 1, slots: picks({ subject: 5 }) }).subject, "유나님께 맞을 만한 자리가 있어요");
  const text = (patch: Partial<FirstMailPicks>, count = 3) => mail({ count, slots: picks(patch) }).text;
  assert.match(text({ intro: 2 }), /안녕하세요, 유나님\.\nHarper에서 채용 쪽 일을 하고 있는 Ashly Kim입니다\./);
  assert.match(text({ intro: 3 }), /\nHarper의 Ashly Kim입니다\./);
  assert.match(text({ lead: 2 }), /요즘 디자인 시스템 경험이 있는 분을 찾는 팀들이 있어요\. 유나님 이력을 보고/);
  assert.match(text({ lead: 3 }), /디자인 시스템을 직접 해 오신 분을 찾고 있는 팀이 몇 곳 있어요\./);
  assert.match(text({ why: 2 }), /있어요\. 유나님 이력과 잘 맞을 것 같은 세 곳을 골라 봤어요\./);
  assert.match(text({ why: 3 }), /유나님 이력을 보니 이 세 팀과 잘 맞으실 것 같아 연락드려요\./);
  assert.match(text({ link: 2 }), /세 곳 모두 여기에서 한 번에 보실 수 있어요\.\n3곳 보기 \(https:\/\/jobs\.talentharper\.com\/i\/abc\)/);
  assert.match(text({ link: 3 }), /자세한 내용은 여기에 정리해 뒀어요\.\n3곳 자세히 보기 \(/);
  assert.match(text({ ask: 2 }), /\n\n궁금한 게 있으면 이 메일로 답장 주세요\.\n지금은 생각이/);
  assert.match(text({ ask: 3 }), /보시다가 궁금한 점이 생기면 편하게 답장 주세요\./);
  assert.match(text({ close: 2 }), /물어봐 주세요\.\n지금은 때가 아니면 편하게 넘기셔도 돼요\.\n\n감사합니다\./);
  assert.match(text({ close: 3 }), /관심이 없으시면 이 메일은 넘기셔도 괜찮아요\./);
  // Only the 보내는 이유 slot says it is a mail: the lead's ②③ do not.
  for (const lead of [2, 3]) assert.doesNotMatch(slotOption(ko.lead, lead)("디자인 시스템"), /연락드려요|메일 드려요|메일 드립니다/);
  for (const lead of [2, 3]) assert.doesNotMatch(slotOption(COPY_SLOT_TEXT.en.lead, lead)("design systems"), /reach out|email/i);
});

test("each English option lands in its slot", () => {
  const en = COPY_SLOT_TEXT.en;
  for (let option = 1; option <= 7; option += 1) {
    const subject = slotOption(en.subject, option)("Yuna", 3);
    assert.equal(mail({ language: "en", slots: picks({ subject: option }) }).subject, subject.charAt(0).toUpperCase() + subject.slice(1));
  }
  assert.equal(mail({ language: "en", slots: picks({ subject: 3 }) }).subject, "A few teams you might want to know about, Yuna");
  const text = (patch: Partial<FirstMailPicks>, count = 3) => mail({ language: "en", count, slots: picks(patch) }).text;
  assert.match(text({ intro: 2 }), /I'm Ashly, and I work on recruiting at Harper\./);
  assert.match(text({ intro: 3 }), /Ashly here from Harper\./);
  assert.match(text({ lead: 2 }), /Some teams are hiring people who have owned design systems hands-on\./);
  assert.match(text({ lead: 3 }), /A few teams are looking for someone with real experience in design systems\./);
  assert.match(text({ why: 2 }), /Three of them looked like a good match for your background\./);
  assert.match(text({ why: 3 }), /Based on your background, these three seemed worth sharing with you\./);
  assert.match(text({ link: 2 }), /You can see all three in one place here\.\nSee all 3 roles \(/);
  assert.match(text({ link: 3 }), /The details are all here\.\nSee all 3 roles \(/);
  assert.match(text({ ask: 2 }), /If anything catches your eye, just reply here with questions\./);
  assert.match(text({ ask: 3 }), /Happy to answer any questions over email\./);
  assert.match(text({ close: 2 }), /And if the timing isn't right, no worries at all\./);
  assert.match(text({ close: 3 }), /If now's not the time, feel free to skip this one\./);
});

test("the count words follow the postings shown (1, 2, 3)", () => {
  const ko = (count: number, patch: Partial<FirstMailPicks>) => mail({ count, slots: picks(patch) }).text;
  assert.match(ko(1, {}), /이 팀이 잘 맞겠다 싶어서 메일 드립니다\.[\s\S]*자세한 내용은 여기에 모아뒀어요\.\n자세히 보기 \(/);
  assert.match(ko(2, {}), /이 두 팀이 잘 맞겠다[\s\S]*두 곳 내용은 여기에 모아뒀어요\.\n2곳 자세히 보기 \(/);
  assert.match(ko(3, {}), /이 세 팀이 잘 맞겠다[\s\S]*세 곳 내용은 여기에 모아뒀어요\.\n3곳 자세히 보기 \(/);
  assert.match(ko(1, { why: 2, link: 2 }), /잘 맞을 것 같은 한 곳을 골라 봤어요\.[\s\S]*자세한 내용은 여기에서 보실 수 있어요\.\n자세히 보기 \(/);
  assert.match(ko(2, { why: 2, link: 2 }), /잘 맞을 것 같은 두 곳을 골라 봤어요\.[\s\S]*두 곳 모두 여기에서 한 번에 보실 수 있어요\.\n2곳 보기 \(/);
  assert.match(ko(1, { why: 3 }), /이력을 보니 이 팀과 잘 맞으실 것 같아 연락드려요\./);
  assert.match(ko(2, { why: 3 }), /이력을 보니 이 두 팀과 잘 맞으실 것 같아 연락드려요\./);
  assert.equal(mail({ count: 1, slots: picks({ subject: 4 }) }).subject, "유나님, 요즘 사람을 찾는 팀 한 곳 전해 드려요");

  const en = (count: number, patch: Partial<FirstMailPicks>, focus?: string) => mail({ language: "en", count, focus, slots: picks(patch) }).text;
  assert.match(en(1, {}), /I thought this one would be a good fit[\s\S]*I've put all the details here\.\nSee the details \(/);
  assert.match(en(2, {}), /I thought these two would be a good fit[\s\S]*I've put the details for both in one place\.\nSee both roles \(/);
  assert.match(en(3, {}), /I thought these three would be a good fit[\s\S]*I've put the details for all three in one place\.\nSee all 3 roles \(/);
  assert.match(en(1, { why: 2, link: 2 }), /One of them looked like a good match[\s\S]*You can see the details here\.\nSee the details \(/);
  assert.match(en(2, { why: 2, link: 2 }), /Two of them looked like a good match[\s\S]*You can see both in one place here\.\nSee both roles \(/);
  // No lead sentence: the reason names the teams itself.
  assert.match(en(2, { why: 2 }, ""), /\n\nThese two teams looked like a good match for your background\./);
  assert.match(en(1, { why: 3 }, ""), /\n\nBased on your background, this team seemed worth sharing with you\./);
  assert.equal(mail({ language: "en", count: 1, slots: picks({ subject: 3 }) }).subject, "A team you might want to know about, Yuna");
});

test("greeting, postings, thanks, signature and the opt-out line stay as they are", () => {
  const all = mail({ slots: { subject: 3, intro: 2, lead: 3, why: 2, link: 3, ask: 2, close: 3, shape: "plain" } }).text;
  assert.ok(all.startsWith("안녕하세요, 유나님.\n"));
  assert.match(all, /• 예시회사1 · 프론트엔드 엔지니어 · 서울\n회사 1 소개예요\. 화면 기반을 맡는 자리입니다\./);
  assert.ok(all.endsWith("감사합니다.\n\nAshly Kim 드림\nTalent Partner, Harper · matchharper.com\n\n이런 메일을 더 받지 않으시려면 여기 (https://jobs.talentharper.com/u/abc/tok)를 눌러 주세요."));
});

test("the plain shape: no styles, the same words and links as the styled one", () => {
  for (const language of ["ko", "en"] as const) {
    for (const count of [1, 3]) {
      const styled = mail({ language, count, slots: picks({ why: 2, link: 2 }) });
      const plain = mail({ language, count, slots: picks({ why: 2, link: 2, shape: "plain" }) });
      assert.equal(plain.text, styled.text);
      assert.equal(plain.subject, styled.subject);
      assert.doesNotMatch(plain.html, /style=|<style|class=|data-harper|<table|font-family/);
      assert.ok(plain.html.startsWith('<div dir="ltr">'));
      assert.equal(visibleText(plain.html), visibleText(styled.html));
      assert.deepEqual(hrefs(plain.html), hrefs(styled.html));
      assert.ok(hrefs(plain.html).includes("https://jobs.talentharper.com/i/abc"));
      // Line breaks inside a paragraph (the greeting, the link line, a posting's summary) are <br>.
      assert.match(plain.html, language === "ko" ? /<p>안녕하세요, 유나님\.<br>Harper에서/ : /<p>Hi Yuna,<br>|<p>Hi Yuna,<\/p>/);
    }
  }
  assert.equal(plainMailHtml('<div data-harper-email-body-content="true" style="x"><p style="a">One\nTwo</p></div></div>'), '<div dir="ltr"><p>One<br>Two</p></div>');
});

test("the writer's own lead and an Ops-written subject stay as written", () => {
  const body = ["요즘 대규모 트래픽을 다뤄 본 분을 찾는 팀이 많아요.", agentPostingList([posting(1, "ko"), posting(2, "ko")])].join("\n\n");
  const own = mail({ count: 2, body, subject: "유나님, 직접 고른 두 곳이에요", slots: picks({ subject: 2, lead: 2, why: 2 }) });
  assert.equal(own.subject, "유나님, 직접 고른 두 곳이에요");
  assert.match(own.text, /\n\n요즘 대규모 트래픽을 다뤄 본 분을 찾는 팀이 많아요\. 유나님 이력과 잘 맞을 것 같은 두 곳을 골라 봤어요\./);
  // The composer's ① lead and subject take the picks.
  const picked = mail({ count: 2, slots: picks({ subject: 2, lead: 2 }) });
  assert.equal(picked.subject, "유나님, 잘 맞을 것 같은 팀이 있어서요");
  assert.match(picked.text, /요즘 디자인 시스템 경험이 있는 분을 찾는 팀들이 있어요\./);
});

test("leadFocus reads the ① lead (and the older English forms), not a writer's sentence", () => {
  assert.equal(leadFocus("ko", agentLeadLine("ko", "결제 시스템")), "결제 시스템");
  assert.equal(leadFocus("ko", agentLeadLine("ko", "디자인 시스템")), "디자인 시스템");
  assert.equal(leadFocus("en", agentLeadLine("en", "payments infrastructure")), "payments infrastructure");
  assert.equal(leadFocus("en", "A few teams are looking for someone who has owned search ranking hands-on."), "search ranking");
  assert.equal(leadFocus("ko", "요즘 대규모 트래픽을 다뤄 본 분을 찾는 팀이 많아요."), null);
  assert.equal(leadFocus("en", "I came across your talk on CRDTs."), null);
});

test("seed-only arms (seedChecks.ts SEED_ARMS): no posting list keeps the Harper link; no links leaves no link at all", () => {
  const seedMail = (seedArm: { postings: boolean; link: boolean } | null, unsubscribeUrl: string | null) => {
    const postings = Array.from({ length: 3 }, (_, index) => posting(index + 1, "ko"));
    return renderAgentMail({
      language: "ko", subject: agentSubject({ language: "ko", name: "유나", count: 3 }),
      body: [agentLeadLine("ko", "디자인 시스템"), agentPostingList(postings)].join("\n\n"),
      name: "유나", harperUrl: "https://jobs.talentharper.com/i/abc", postings, senderName: "Ashley Kim", senderEmail: "ashley@talentharper.com",
      unsubscribeUrl, slots: ALL_FIRST, seedArm,
    });
  };
  const control = seedMail(null, "https://jobs.talentharper.com/u/abc/tok");
  assert.deepEqual(hrefs(control.html), ["https://jobs.talentharper.com/i/abc", "https://jobs.talentharper.com/u/abc/tok"]);
  assert.equal((control.html.match(/<li>/g) ?? []).length, 3);
  // no_postings: no bullets; the link line and the opt-out link stay.
  const noPostings = seedMail({ postings: false, link: true }, "https://jobs.talentharper.com/u/abc/tok");
  assert.equal((noPostings.html.match(/<li>/g) ?? []).length, 0);
  assert.deepEqual(hrefs(noPostings.html), ["https://jobs.talentharper.com/i/abc", "https://jobs.talentharper.com/u/abc/tok"]);
  assert.ok(!visibleText(noPostings.html).includes("예시회사1"));
  // no_links: no bullets, no link, the reply ask and the reply opt-out; no style either (plain).
  const noLinks = seedMail({ postings: false, link: false }, null);
  assert.deepEqual(hrefs(noLinks.html), []);
  assert.equal((noLinks.html.match(/<li>/g) ?? []).length, 0);
  const text = visibleText(noLinks.html);
  assert.ok(text.includes("관심 있으시면 이 메일에 답장 주세요. 골라 둔 팀들을 정리해서 보내 드릴게요."));
  assert.ok(text.includes("이런 메일을 더 받지 않으시려면 답장으로 알려 주세요."));
  assert.ok(!text.includes("궁금한 점 있으면"));
  assert.ok(!noLinks.html.includes("style="));
  assert.ok(!noLinks.text.includes("http"));
  // optout_by_reply / no_unsubscribe (body): the Harper link is the only one.
  assert.deepEqual(hrefs(seedMail(null, null).html), ["https://jobs.talentharper.com/i/abc"]);
});
