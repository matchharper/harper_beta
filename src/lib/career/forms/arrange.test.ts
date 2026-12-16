import assert from "node:assert/strict";
import test from "node:test";
import { arrangeCareerFormItems } from "./arrange";
import { getCareerFormInitialValues, type CareerForm } from "./schema";

const form = (items: CareerForm["items"]): CareerForm => ({ formId: 9, revision: 1, kind: "form", state: "open", items });
const ids = (items: { id: string }[]) => items.map(item => item.id);

const application = form([
  { id: "first_name", label: "이름", type: "text", content: { value: "지우" }, required: true },
  { id: "resume", label: "이력서", type: "document", content: { documentId: "d1" }, required: true },
  { id: "email", label: "이메일", type: "text", content: { value: "jiwoo@example.com" }, required: true },
  { id: "salary", label: "희망 연봉", type: "text", content: {}, required: true },
  { id: "phone", label: "전화번호", type: "text", content: { value: "010-1234-5678" } },
  { id: "why", label: "지원 동기", type: "textarea", content: { value: "결제 플랫폼을 만들며…\n팀을 이끌었어요." }, required: true },
  { id: "country", label: "거주 국가", type: "select", content: { value: "kr", options: [{ id: "kr", label: "대한민국" }] }, required: true },
  { id: "privacy", label: "개인정보 동의", type: "consent", content: { value: true }, required: true },
  { id: "start", label: "입사 가능일", type: "text", content: {} },
  { id: "linkedin", label: "LinkedIn", type: "text", content: { value: "https://www.linkedin.com/in/jiwoo" } },
  { id: "note", label: "참고", type: "markdown", content: { value: "필수 동의만 체크했어요." } },
]);

test("what only they can answer comes first, then what to read, then short facts from their record; order kept inside each", () => {
  const arrangement = arrangeCareerFormItems(application, getCareerFormInitialValues(application));
  assert.deepEqual(ids(arrangement.ask), ["salary", "start"], "an empty required answer and an unanswered question");
  assert.deepEqual(ids(arrangement.read), ["resume", "why", "privacy", "note"], "a file, a written answer, a consent, Harper's note");
  assert.deepEqual(ids(arrangement.filled), ["first_name", "email", "phone", "country", "linkedin"]);
  assert.equal(arrangement.fold, true);
  const all = [...arrangement.ask, ...arrangement.read, ...arrangement.filled];
  assert.equal(all.length, application.items.length, "no item is dropped or repeated");
});

test("with fewer than four short facts the form is not folded", () => {
  const short = form(application.items.filter(item => !["phone", "linkedin"].includes(item.id)));
  assert.equal(arrangeCareerFormItems(short, getCareerFormInitialValues(short)).fold, false);
});

test("long or multi-line text, explained items and decisions about the application are read, not folded", () => {
  const items = form([
    { id: "cover", label: "자기소개", type: "text", content: { value: "가".repeat(81) } },
    { id: "two_lines", label: "주소", type: "text", content: { value: "서울시\n강남구" } },
    { id: "explained", label: "희망 연봉", type: "text", content: { value: "8000만원" }, description: "지난 대화에서 말한 금액이에요." },
    { id: "submit_scope", label: "맡기는 범위", type: "select", content: { value: "submit", options: [{ id: "submit", label: "제출까지" }] } },
    { id: "account_acme", label: "Acme 계정", type: "select", content: { value: "new", options: [{ id: "new", label: "새로 만들기" }] } },
    { id: "apply_postings", label: "지원할 공고", type: "multiselect", content: { value: ["r1"], options: [{ id: "r1", label: "A사" }] } },
    { id: "save_login", label: "로그인 유지", type: "checkbox", content: { value: true } },
    { id: "marketing", label: "마케팅 수신", type: "checkbox", content: {} },
  ]);
  const arrangement = arrangeCareerFormItems(items, getCareerFormInitialValues(items));
  assert.deepEqual(ids(arrangement.read), ids(items.items), "an unchecked optional box is a choice to read, not a question");
  assert.deepEqual(arrangement.ask, []);
});

test("an empty required box asks for them; the same emptiness rule as approving", () => {
  const items = form([
    { id: "profile_link", label: "Harper 후보 요약 링크 넣기", type: "checkbox", content: "", required: true },
    { id: "blank", label: "회사", type: "text", content: { value: "   " }, required: true },
    { id: "postings", label: "공고", type: "multiselect", content: { value: [] }, required: true },
  ]);
  assert.deepEqual(ids(arrangeCareerFormItems(items, getCareerFormInitialValues(items)).ask), ["profile_link", "blank", "postings"]);
});

test("grouped by the starting values, an answer cleared while typing stays where it was", () => {
  const initial = getCareerFormInitialValues(application);
  const before = arrangeCareerFormItems(application, initial);
  const typed = { ...initial, email: "" };
  assert.deepEqual(arrangeCareerFormItems(application, initial), before, "the caller passes the starting values, not what is typed");
  assert.ok(ids(arrangeCareerFormItems(application, typed).ask).includes("email"), "given typed values it would move, which is why it is not");
});
