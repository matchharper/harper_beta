import assert from "node:assert/strict";
import test from "node:test";

test("form tokens occupy explicit assistant positions, preserve code and hide partial streaming controls", () => {
  const parts = parseCareerInlineUi("먼저 답변해 주세요.\n[[form:42]]\n함께 보낼 수 있어요.\n[[forms:[42,43]]]");
  assert.deepEqual(parts.filter(part => part.kind === "ui").map(part => part.reference), [
    { type: "forms", formIds: [42], grouped: false }, { type: "forms", formIds: [42,43], grouped: true },
  ]);
  assert.equal(parseCareerInlineUi("```\n[[form:42]]\n```")[0].kind, "text");
  for (const input of ["[[f", "[[form:4", "[[forms:[42,", "[[forms:[42,43]]"])
    assert.deepEqual(parseCareerInlineUi(input, true), []);
  // A marker that names no saved form shows nothing, and its text does not leak into the reply.
  for (const input of ["[[form:-2]]", "[[form:pending]]", "[[forms:[]]]", "[[forms:[42,\"43\"]]]"])
    assert.deepEqual(parseCareerInlineUi(`준비했어요.\n\n${input}`).map(part => part.kind), ["text"]);
});
import { formatCareerInlineCardMarkdown, formatCareerInlineUiReference, parseCareerInlineUi, readCareerInlineUiReference } from "./inlineUi";

const id = "00000000-0000-4000-8000-000000000001";
const brief = formatCareerInlineUiReference({ type: "brief" });
const matching = formatCareerInlineUiReference({ type: "matching", matchingId: id, runId: id });

test("references retain their position and exact target while text stays separate", () => {
  const parts = parseCareerInlineUi(`먼저 확인해요.\n\n${matching}\n\n조건도 볼게요.\n${brief}\n마지막 설명.`);
  assert.deepEqual(parts.map(part => part.kind), ["text", "ui", "text", "ui", "text"]);
  assert.deepEqual(parts[1], { kind: "ui", reference: { type: "matching", matchingId: id, runId: id }, key: parts[1].key });
  const continued = parseCareerInlineUi(`먼저 확인해요.\n\n${matching}\n\n추가로 스트리밍 중`, true);
  assert.equal(continued[1].key, parts[1].key);
});

test("every incomplete control prefix is withheld without starting a view", () => {
  for (let end = 1; end < matching.length; end++) {
    const parts = parseCareerInlineUi(`설명\n${matching.slice(0, end)}`, true);
    assert.deepEqual(parts.map(part => part.kind), ["text"], `prefix ${end}`);
    assert.equal(parts[0].kind === "text" && parts[0].content, "설명");
  }
  assert.equal(parseCareerInlineUi(matching, true)[0].kind, "ui");
});

test("code, quoted sources, escaped markers and inline examples remain literal", () => {
  for (const content of [`\`\`\`text\n${brief}\n\`\`\``, `~~~\n${brief}\n~~~`, `> ${brief}`, `    ${brief}`, `\t${brief}`, `\`${brief}\``, `\\${brief}`, `예: ${brief}`]) {
    assert.deepEqual(parseCareerInlineUi(content).map(part => part.kind), ["text"]);
  }
});

test("invalid controls never produce references or expose their payload as prose", () => {
  for (const value of ['{"type":"matching","matchingId":"not-an-id"}', '{"type":"html","html":"<script>unsafe</script>"}', '{"type":"opportunities","scope":"sql"}', '{invalid']) {
    assert.equal(parseCareerInlineUi(`[[career_ui:${value}]]`)[0].kind, "invalid");
  }
  assert.equal(parseCareerInlineUi('[[career_ui:{"type":"brief"}', false)[0].kind, "invalid");
});

test("collections have one unambiguous scope and validated, deduplicated identifiers", () => {
  assert.deepEqual(readCareerInlineUiReference({ type: "opportunities", roleIds: [id, id] }), { type: "opportunities", roleIds: [id] });
  assert.equal(readCareerInlineUiReference({ type: "opportunities", roleIds: [id], scope: "saved" }), null);
  assert.equal(readCareerInlineUiReference({ type: "opportunities", roleIds: [] }), null);
  for (const scope of ["all", "saved", "progress"]) assert.deepEqual(readCareerInlineUiReference({ type: "opportunities", scope }), { type: "opportunities", scope });
});


test("the text of a request is named by its folder and nothing else", () => {
  for (const request of ["requests/weekend-ml", "requests/weekend-ml/", "/requests/weekend-ml/SHARE.md"])
    assert.deepEqual(readCareerInlineUiReference({ type: "share", request }), { type: "share", request: "requests/weekend-ml/" });
  assert.deepEqual(readCareerInlineUiReference({ type: "share", request: "rooms/결제팀/requests/백엔드/" }), { type: "share", request: "rooms/결제팀/requests/백엔드/" });
  for (const request of ["", "requests/", "requests/a/REQUEST.md", "people/x/MATCHING.md", "requests/../x/y", 3])
    assert.equal(readCareerInlineUiReference({ type: "share", request }), null);
});

test("workspace references retain valid owned-reader scopes and reject malformed role identifiers", () => {
  for (const type of ["meetings", "automations", "actions"] as const) {
    const reference = { type };
    assert.deepEqual(readCareerInlineUiReference(reference), reference);
    assert.equal(parseCareerInlineUi(formatCareerInlineUiReference(reference))[0].kind, "ui");
  }
  assert.deepEqual(readCareerInlineUiReference({type:"meetings",roleId:id}), {type:"meetings",roleId:id});
  for (const roleId of ["", "another-user", [id], null]) {
    assert.equal(readCareerInlineUiReference({type:"meetings",roleId}), null);
  }
});

test("cards keep Harper's content, fill nothing on their own and reject malformed record ids", () => {
  const card = { type: "card", roleId: id.toUpperCase(), title: " 제목 ", items: [{ label: "왜", content: "맞아요\n둘째 줄" }, { label: "빈 칸", content: " " }, "bad"],
    positive: { label: "좋아요", message: "이 기회 좋아요." }, negative: { label: "", message: "x" } };
  assert.deepEqual(readCareerInlineUiReference(card), { type: "card", roleId: id, title: "제목", items: [{ label: "왜", content: "맞아요\n둘째 줄" }],
    positive: { label: "좋아요", message: "이 기회 좋아요." } });
  assert.deepEqual(readCareerInlineUiReference({ type: "card", companyId: id }), { type: "card", companyId: id, items: [] });
  for (const value of [{ type: "card" }, { type: "card", items: [] }, { type: "card", companyId: "acme" }, { type: "card", roleId: 3, title: "x" }])
    assert.equal(readCareerInlineUiReference(value), null);
  const line = formatCareerInlineUiReference({ type: "card", title: "조건", items: [{ label: "지역", content: "서울\n원격" }] });
  assert.equal(line.includes("\n"), false);
  assert.deepEqual(parseCareerInlineUi(`정리했어요.\n${line}`).map(part => part.kind), ["text", "ui"]);
  assert.equal(formatCareerInlineCardMarkdown({ type: "card", title: "조건", items: [{ label: "지역", content: "서울" }, { label: "", content: "메모" }] }),
    "**조건**\n- **지역**: 서울\n- 메모");
});
