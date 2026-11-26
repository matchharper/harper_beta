import assert from "node:assert/strict";
import test from "node:test";
import { journalDisplayText } from "./journalDisplay";

test("leaves out message references and keeps the sentence", () => {
  assert.equal(
    journalDisplayText("플로우핏은 주 1회 출근 때문에 뺐다(message:502). 다음 날 알려 드리기로 했다(message:506, message:507)."),
    "플로우핏은 주 1회 출근 때문에 뺐다. 다음 날 알려 드리기로 했다."
  );
});

test("keeps the rest of a parenthesis that also holds a reference", () => {
  assert.equal(
    journalDisplayText("팀 소개 글(2026-09-02 게시, message:8e24b6f0-1a2b) 확인"),
    "팀 소개 글(2026-09-02 게시) 확인"
  );
});

test("leaves other parentheses and links alone", () => {
  const text = "연봉 (9,000만~1.1억 원) [블로그](https://example.com/a_(b)) records/applications/";
  assert.equal(journalDisplayText(text), text);
});

test("drops a bare reference", () => {
  assert.equal(journalDisplayText("이 내용을 전했다 message:508."), "이 내용을 전했다.");
});
