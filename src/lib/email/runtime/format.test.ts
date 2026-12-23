import assert from "node:assert/strict";
import { test } from "node:test";
import { renderReplyEmail, emailVisibleMarkdown } from "./format";
import { formatRoleContextForModel } from "@/lib/talentOnboarding/roleContextFormat";
import { formatCareerMatchingResult } from "@/lib/career/matching/formatters";
import { careerOpportunityUrl } from "@/lib/career/opportunityLinks";

test("Korean emphasis around punctuation renders without changing literal code", () => {
  const email = renderReplyEmail(
    '면접이 **오늘 오후 3시–4시(한국 시간)**로 예정되어 있어요.\n\n`**문자 그대로(한국 시간)**로`\n\n\\*\\*이스케이프(한국 시간)\\*\\*로'
  );
  assert.match(email.html, /<strong>오늘 오후 3시–4시\(한국 시간\)<\/strong>로/);
  assert.ok(email.text.startsWith('면접이 오늘 오후 3시–4시(한국 시간)로 예정되어 있어요.'));
  assert.match(email.html, /<code>\*\*문자 그대로\(한국 시간\)\*\*로<\/code>/);
  assert.ok(email.text.includes('**이스케이프(한국 시간)**로'));
});

test("email renders nested Markdown, tables, quotes and literal code in both parts", () => {
  const email = renderReplyEmail(
    "## 확인한 내용\n\n**역할**과 _조건_입니다.\n\n- 첫 항목\n  - 하위 항목\n\n> 받은 안내\n\n| 항목 | 값 |\n|---|---|\n| 지역 | 서울 |\n\n```text\na_b <literal>\n```\n\n[상세](https://example.com/a_(b))"
  );
  assert.match(email.html, /<h2/);
  assert.match(email.html, /<strong>역할<\/strong>/);
  assert.match(email.html, /<ul[\s\S]*<ul/);
  assert.match(email.html, /<blockquote/);
  assert.match(email.html, /<table/);
  assert.match(email.html, /<meta charset="utf-8">/);
  assert.match(email.html, /overflow-wrap:break-word;word-break:normal/);
  assert.match(email.html, /a_b (?:&lt;|&#x3C;)literal(?:&gt;|>)/);
  assert.doesNotMatch(email.html, /<literal>/);
  assert.match(email.text, /a_b <literal>/);
  assert.match(email.text, /상세 \(https:\/\/example.com\/a_\(b\)\)/);
  assert.doesNotMatch(email.text, /\*\*역할\*\*|\|---|```/);
});
test("email escapes dangerous HTML and URLs, and does not load images", () => {
  const email = renderReplyEmail(
    "[bad](javascript:alert%281%29)\n\n<script>alert(1)</script>\n\n![tracking](https://example.com/track.png)\n\n[mail](mailto:test@example.com)"
  );
  assert.doesNotMatch(email.html, /javascript:|<script|<img/);
  assert.match(email.html, /mailto:test@example.com/);
});
test("web posting IDs become usable email links and relative URLs retain their path", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const email = renderReplyEmail(
    `[posting](${id})\n\n[프로필](/career/profile?profileSection=links)`
  );
  assert.match(
    email.text,
    /https:\/\/matchharper.com\/career\/history\?historyTab=new&id=/
  );
  assert.match(
    email.html,
    /https:\/\/matchharper.com\/career\/profile\?profileSection=links/
  );
});

test("saved-opportunity tool URLs reach both email parts without changing the selected Role", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const url = careerOpportunityUrl(id);
  const context = formatRoleContextForModel([{ found: true, roleId: id, role: { name: "Engineer" }, recommendation: {} }]);
  const saved = formatCareerMatchingResult({ action: "add", roleIds: [id] }, "en", { roleIdsOnly: true });
  for (const text of [context, saved]) {
    assert.ok(text.includes(url));
    const email = renderReplyEmail(`[Company / Engineer](${url})`);
    assert.ok(email.text.includes(url));
    assert.ok(email.html.includes(url.replaceAll("&", "&#x26;")));
    const destination = new URL(url);
    assert.equal(destination.pathname, "/career/history");
    assert.equal(destination.searchParams.get("id"), id);
    assert.equal(destination.searchParams.get("historyTab"), "new");
  }
  assert.doesNotMatch(formatRoleContextForModel([{ found: true, roleId: id, role: {} }]), /Career opportunity:/);
});
test("app control payloads never appear as email body and footer is added only when requested", () => {
  const source =
    '답변입니다.\n\n[[CAREER_CHOICE_BUTTONS]]\n{"choices":["네","아니요"]}\n[[/CAREER_CHOICE_BUTTONS]]';
  assert.equal(emailVisibleMarkdown(source), "답변입니다.");
  assert.doesNotMatch(renderReplyEmail(source).text, /chris@/);
  assert.match(
    renderReplyEmail(source, { footer: "ko" }).text,
    /chris@matchharper.com/
  );
});

test("the footer's link back to Harper is linked text in the recipient's language", () => {
  const english = renderReplyEmail("Hi Emily,", { footer: "en" });
  assert.match(english.html, /<a href="[^"]+\/career"[^>]*>Go to Harper<\/a>/);
  assert.doesNotMatch(english.html + english.text, /Harper로 이동/);
  assert.match(renderReplyEmail("안녕하세요", { footer: "ko" }).html, />Harper로 이동<\/a>/);
});

test("partial and inherited web controls are removed without changing ordinary Markdown", () => {
  const body =
    'Text **kept**.\n[[MOCK_INTERVIEW:00000000-0000-4000-8000-000000000001]]\n[[APPLICATION_START_OFFER]]{"roleId":"r"}[[/APPLICATION_START_OFFER]]\n[[CAREER_CHOICE_BUTTONS]]{"choices":';
  assert.equal(emailVisibleMarkdown(body), "Text **kept**.");
});

test("web UI references stay out of email while quoted documentation stays literal", () => {
  const source = '확인한 일정입니다.\n\n[[career_ui:{"type":"meetings"}]]\n\n다음 대화에서 이어갈 수 있어요.\n\n[[career_ui:{"type":"automations"}]]\n[[career_ui:{"type":"actions"}]]';
  const reply = renderReplyEmail(source);
  assert.equal(reply.text, "확인한 일정입니다.\n\n다음 대화에서 이어갈 수 있어요.");
  assert.doesNotMatch(reply.html, /career_ui/);
  assert.equal(emailVisibleMarkdown('```text\n[[career_ui:{"type":"brief"}]]\n```'), '```text\n[[career_ui:{"type":"brief"}]]\n```');
});

test("plain text keeps one table row per line and prints bare URLs only once", () => {
  const url = "https://example.com/continue?token=synthetic&next=career";
  const email = renderReplyEmail(
    `| Item | Value |\n|---|---|\n| Work | Hybrid |\n| Pay | Unknown |\n\n${url}\n\n[Continue](${url})`
  );
  assert.match(email.text, /Item \| Value\nWork \| Hybrid\nPay \| Unknown/);
  assert.ok(email.text.includes(`${url}\n\nContinue (${url})`));
  assert.doesNotMatch(
    email.text,
    /token=synthetic[^\n]*\(https:\/\/example.com/
  );
});

test("both email parts preserve ordered starts, task checks, entities and literal Unicode code", () => {
  const email = renderReplyEmail("3. A & B\n4. 다음\n   - 하위\n\n- [x] 완료\n- [ ] 대기\n\n```text\n한글 <value> & raw\n```", { audience: "company" });
  assert.match(email.html, /<ol start="3"/);
  assert.match(email.text, /3\. A & B\n4\. 다음\n+  • 하위/);
  assert.match(email.text, /☑\s+완료/);
  assert.match(email.text, /☐\s+대기/);
  assert.match(email.text, /한글 <value> & raw/);
  assert.doesNotMatch(email.html, /<input|<value>/);
});

test("company navigation is rendered as real workspace links in HTML and text", async () => {
  const { renderCompanyReplyEmail } = await import("./format");
  const result = renderCompanyReplyEmail("[역할](role:role-123) [목록](roles)", "workspace-123");
  assert.match(result.html, /orgId=workspace-123/);
  assert.match(result.text, /roleId=role-123/);
  assert.doesNotMatch(result.html, /href="role:|href="https:\/\/matchharper.com\/roles"/);
});

test("Harper's answer options become email buttons where the block was written", () => {
  const content = `이번 주에 이야기 나눠 보실래요?\n\n[[CAREER_CHOICE_BUTTONS]]\n{"choices":["네, 소개받고 싶어요","이번엔 괜찮아요"]}\n[[/CAREER_CHOICE_BUTTONS]]\n\n다른 질문도 편하게 주세요.`;
  const email = renderReplyEmail(content, {
    choiceHref: (choice) => `mailto:reply+abc@reply.matchharper.com?body=${encodeURIComponent(choice.value)}`,
  });
  const question = email.html.indexOf("이번 주에");
  const button = email.html.indexOf(">네, 소개받고 싶어요</a>");
  const after = email.html.indexOf("다른 질문도");
  assert.ok(question < button && button < after);
  assert.match(email.html, /href="mailto:reply\+abc@reply\.matchharper\.com\?body=%EC%9D%B4%EB%B2%88/);
  assert.doesNotMatch(email.html, /CAREER_CHOICE_BUTTONS|HARPEREMAILCHOICES/);
  assert.match(email.text, /• 네, 소개받고 싶어요\n• 이번엔 괜찮아요/);
  assert.doesNotMatch(email.text, /mailto:/);
});

test("answer options written with Markdown escapes still become buttons (#148)", () => {
  // The writer escaped the markers and the array bracket; JSON's own escapes stay.
  const content = String.raw`이번 주에 이야기 나눠 보실래요?

\[\[CAREER\_CHOICE\_BUTTONS]]
{"choices":\["네, \"소개\"받고 싶어요","이번엔 괜찮아요"]}
\[\[/CAREER\_CHOICE\_BUTTONS]]

다른 질문도 편하게 주세요.`;
  const email = renderReplyEmail(content, {
    choiceHref: (choice) => `mailto:reply+abc@reply.matchharper.com?body=${encodeURIComponent(choice.value)}`,
  });
  const question = email.html.indexOf("이번 주에");
  const button = email.html.indexOf(">네, &quot;소개&quot;받고 싶어요</a>");
  const after = email.html.indexOf("다른 질문도");
  assert.ok(question < button && button < after, email.html);
  for (const part of [email.html, email.text]) {
    assert.doesNotMatch(part, /CAREER_CHOICE_BUTTONS|HARPEREMAILCHOICES|"choices"/);
  }
  assert.match(email.text, /• 네, "소개"받고 싶어요\n• 이번엔 괜찮아요/);
  // Never closed: left out like an unfinished plain block, not shown as text.
  const unfinished = renderReplyEmail(String.raw`고르시겠어요?

\[\[CAREER\_CHOICE\_BUTTONS]]
{"choices":\["A","B"]}`);
  assert.equal(unfinished.text, "고르시겠어요?");
});

test("answer options without a destination are left out of the email", () => {
  const content = `어느 쪽이 좋으세요?\n\n[[CAREER_CHOICE_BUTTONS]]\n{"choices":["A","B"]}\n[[/CAREER_CHOICE_BUTTONS]]`;
  for (const email of [renderReplyEmail(content), renderReplyEmail(content, { choiceHref: () => "" })]) {
    assert.doesNotMatch(email.html, /<a |HARPEREMAILCHOICES|CAREER_CHOICE_BUTTONS/);
    assert.equal(email.text, "어느 쪽이 좋으세요?");
  }
});

test("web answer options keep their link in the plain-text part", () => {
  const email = renderReplyEmail(
    `고르시겠어요?\n\n[[CAREER_CHOICE_BUTTONS]]\n{"choices":["첫째","둘째"]}\n[[/CAREER_CHOICE_BUTTONS]]`,
    { choiceHref: (choice) => `https://matchharper.com/career/email-choice?c=${encodeURIComponent(choice.value)}` }
  );
  assert.match(email.text, /• 첫째: https:\/\/matchharper\.com\/career\/email-choice\?c=/);
});

test("a tilde between two numbers stays a range in both parts, and two tildes still strike through", () => {
  // remark-gfm reads one tilde as strikethrough unless told otherwise. Two ranges in one paragraph then lost their
  // tildes: "30분~1시간 커피챗 5~10만 원선" reached the reader as "30분1시간 커피챗 510만 원선", a fee of 5.1
  // million won (a world run, 2026-12-23). The chat already renders with singleTilde off (ui/rich-text.tsx).
  const email = renderReplyEmail("30분~1시간 커피챗이고 사례비는 5~10만 원선이에요. 연봉은 8,000만~1억 원이에요.\n\n~~지난 안내~~");
  assert.match(email.text, /30분~1시간 커피챗이고 사례비는 5~10만 원선이에요\. 연봉은 8,000만~1억 원이에요\./);
  assert.match(email.html, /30분~1시간 커피챗이고 사례비는 5~10만 원선이에요/);
  assert.doesNotMatch(email.html.split("지난 안내")[0], /<del>[^<]*커피챗/);
  assert.match(email.html, /<del>지난 안내<\/del>/);
});
