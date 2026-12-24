import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationMessage } from "./conversation";
import { cardAction, cardThread, replyCard, type ReplyCard, type ReplyCardNote, type ReplyCardState } from "./replyCard";

const person = { id: "00000000-0000-4000-8000-000000000001", name: "Kim Minji", email: "candidate@example.com", source: "linkedin", isTest: false };
let next = 0;
function mail(author: ConversationMessage["author"], at: string, text: string, patch: Partial<ConversationMessage> = {}): ConversationMessage {
  next += 1;
  const inbound = author === "counterpart";
  return {
    id: `m${next}`, personId: person.id, counterpartKind: "candidate", counterpartEmail: person.email, fromEmail: null, author,
    direction: inbound ? "inbound" : "outbound", gmailMessageId: null, gmailThreadId: null, rfcMessageId: null, inReplyTo: null,
    references: null, subject: "", bodyText: text, newText: inbound ? text : "", rootMailId: null, decision: inbound ? "reply" : null,
    decisionReason: null, signals: [], answeredByMessageId: null, sendStatus: inbound ? null : "sent", providerMessageId: null,
    error: null, occurredAt: at, createdAt: at, ...patch,
  };
}
const cardOf = (messages: ConversationMessage[], notes: ReplyCardNote[] = [], who = person) =>
  replyCard({ person: who, messages, notes, mentionUserId: "U0C8E9KPMSA", origin: "https://matchharper.com" });
const textOf = (card: ReplyCard | null, index: number) => {
  const block = card?.blocks.at(index) as { text?: { text: string }; elements?: Array<{ text: string }> };
  return block.text?.text ?? block.elements?.[0].text ?? "";
};

const first = mail("counterpart", "2026-12-10T08:13:00Z", "Both roles sound\ninteresting.");
const answer = mail("ashley", "2026-12-10T08:26:00Z", "I can ask both teams.\n\nSee the roles: https://matchharper.com/jobs/invite/x");
const second = mail("counterpart", "2026-12-10T09:28:00Z", "Yes, that's fine.");

test("every mail of the conversation is on the one card, the later replies too, in time order", () => {
  const card = cardOf([second, answer, first]);
  assert.equal(textOf(card, 0), "*[답장] Kim Minji* · candidate@example.com · 링크드인 · 메일 3통\n상태: *Ashley가 답 준비 중*");
  assert.deepEqual(textOf(card, 1).split("\n"), [
    "> 12/10 17:13  *상대*  Both roles sound interesting.",
    "> 12/10 17:26  *Ashley*  I can ask both teams.",
    "> 12/10 18:28  *상대*  Yes, that's fine.",
  ]);
  assert.match(textOf(card, -1), /^<https:\/\/matchharper\.com\/ops\/gtm-plays\?tab=5&open=person&person=[^|]+\|\/ops에서 전체 대화 보기>$/);
  assert.equal(card?.lastId, second.id);
  // Nothing from them yet, or a mail of Ashley's that did not go: no card, not on it.
  assert.equal(cardOf([answer]), null);
  assert.match(textOf(cardOf([first, { ...answer, sendStatus: "queued" }]), 0), /메일 1통/);
});

test("the state says whose turn it is", () => {
  const state = (last: ConversationMessage, ...before: ConversationMessage[]) => /상태: \*([^*]+)\*/.exec(textOf(cardOf([first, ...before, last]), 0))?.[1];
  assert.equal(state(answer), "Ashley가 답함");
  assert.equal(state(mail("human", "2026-12-10T09:00:00Z", "Hi")), "사람이 답함");
  assert.equal(state({ ...second, decision: null }, answer), "Ashley가 답 준비 중");
  assert.equal(state({ ...second, decision: "no_reply" }, answer), "답할 필요 없음");
  assert.equal(state({ ...second, decision: "stop" }, answer), "연락 멈춤");
});

test("a hand-off tags a person with the reason and the links, until someone answers", () => {
  const asked = { ...second, decision: "hand_to_human" as const, decisionReason: "애매함 · They ask for a call" };
  const handoff: ReplyCardNote = {
    at: "2026-12-10T09:30:00Z", text: "", handoff: { reason: "애매함 · They ask for a call", gmailUrl: "https://mail.google.com/x", signupUrl: "https://matchharper.com/i", draft: "Hi Minji" },
  };
  const card = cardOf([first, answer, asked], [handoff]);
  assert.ok(textOf(card, 0).startsWith("<@U0C8E9KPMSA> *[답장] Kim Minji*"));
  assert.match(textOf(card, 0), /상태: \*사람이 답해야 해요\* \(12\/10 18:30부터\) · 이유: 애매함 · They ask for a call$/);
  assert.equal(textOf(card, 2), "Ashley가 쓴 답장 (보내지 않음)\n> Hi Minji");
  assert.match(textOf(card, -1), /Gmail에서 답하기> · <https:\/\/matchharper\.com\/i\|가입 링크>$/);
  // Without the note (kept before the deploy), the decision alone says so.
  assert.equal(cardOf([first, answer, asked])?.waitingSince, asked.occurredAt);
  const answered = cardOf([first, answer, asked, mail("human", "2026-12-10T10:00:00Z", "Sure")], [handoff]);
  assert.equal(answered?.waitingSince, null);
  assert.doesNotMatch(JSON.stringify(answered?.blocks), /U0C8E9KPMSA|Gmail에서|보내지 않음/);
  // A person answered in Gmail before the hand-off was written: answered too. Ashley's own mail before it is not an answer.
  const early = (author: "human" | "ashley") => cardOf([first, answer, asked, mail(author, "2026-12-10T09:29:00Z", "Sure")], [handoff]);
  assert.equal(early("human")?.waitingSince, null);
  assert.equal(early("ashley")?.waitingSince, handoff.at);
});

test("a long conversation keeps its last 8 mails, and Slack's special characters never become a link or a mention", () => {
  const many = Array.from({ length: 11 }, (_, index) => mail("counterpart", `2026-12-11T0${Math.floor(index / 6)}:${10 + (index % 6)}:00Z`, `<!channel> ${"a".repeat(900)}`));
  const card = cardOf(many, [], { ...person, name: "<!here>", isTest: true });
  const lines = textOf(card, 1).split("\n");
  assert.equal(lines.length, 9);
  assert.equal(lines[0], "> _앞 메일 3통은 /ops에 있어요_");
  assert.ok(textOf(card, 1).length <= 2_900);
  assert.doesNotMatch(JSON.stringify(card?.blocks), /<!/);
  assert.match(textOf(card, 0), /\(테스트\)/);
});

test("the card goes to the bottom again for a new mail or a new hand-off, and changes in place otherwise", () => {
  const card = cardOf([first, answer]) as ReplyCard;
  const now = new Date("2026-12-10T10:00:00Z");
  const up: ReplyCardState = { ts: "1.1", thread: "T1", stamp: "s", lastId: answer.id, waiting: false, postedAt: "2026-12-10T08:30:00Z" };
  const act = (state: ReplyCardState, of = card, patch = {}) => cardAction({ state, card: of, stamp: "s", latestThread: "T1", now, ...patch });
  assert.equal(act({}), "post");
  assert.equal(act(up), "none");
  assert.equal(act(up, card, { stamp: "other" }), "update");
  assert.equal(act({ ...up, lastId: first.id }), "post");
  // A mail of weeks ago read for the first time (a new mailbox) is not news.
  assert.equal(act({}, card, { now: new Date("2026-12-20T00:00:00Z") }), "none");
  // A new morning's report: only a card still waiting for a person moves to it, for a week.
  assert.equal(act(up, card, { latestThread: "T2" }), "none");
  const waiting = cardOf([first, answer, { ...second, decision: "hand_to_human" }]) as ReplyCard;
  const waits: ReplyCardState = { ...up, lastId: second.id, waiting: true, postedAt: "2026-12-10T09:40:00Z" };
  assert.equal(act({ ...waits, waiting: false }, waiting), "post");
  assert.equal(act(waits, waiting), "none");
  assert.equal(act(waits, waiting, { latestThread: "T2" }), "post");
  assert.equal(act(waits, waiting, { latestThread: "T2", now: new Date("2026-12-18T00:00:00Z") }), "none");
});

test("only a card a person has to answer is a message of the channel, once per report; answered, it goes back under the report", () => {
  const asked = { ...second, decision: "hand_to_human" as const };
  const waiting = cardOf([first, answer, asked]) as ReplyCard;
  const answered = cardOf([first, answer, asked, mail("human", "2026-12-10T10:00:00Z", "Sure")]) as ReplyCard;
  assert.equal(cardThread(waiting, "T1"), null);
  assert.equal(cardThread(answered, "T1"), "T1");
  // On its own in the channel (thread null): not posted again on the next ticks, only with the next report.
  const alone: ReplyCardState = {
    ts: "9.9", thread: null, report: "T1", stamp: "s", lastId: asked.id, waiting: true, postedAt: "2026-12-10T09:40:00Z",
  };
  const now = new Date("2026-12-10T11:00:00Z");
  assert.equal(cardAction({ state: alone, card: waiting, stamp: "s", latestThread: "T1", now }), "none");
  assert.equal(cardAction({ state: alone, card: waiting, stamp: "s", latestThread: "T2", now }), "post");
  assert.equal(cardAction({ state: alone, card: answered, stamp: "s2", latestThread: "T1", now }), "post");
});
