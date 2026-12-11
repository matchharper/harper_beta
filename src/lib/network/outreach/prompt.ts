/**
 * /network의 Harper가 읽는 입력. /career · /org의 LLM과 별개다(지침 정본: ./harper.md).
 * 순수 함수만 둔다: 고정 지침, 호출마다 붙는 단계 지침, 대화 기록을 글로 옮기는 것, 출력 schema.
 * 사실과 링크는 코드가 주고 문장은 모델이 쓴다(docs/agent-guidance/llm-engineering.md).
 */
import "@/lib/llm/registerMarkdownText";
import HARPER_NETWORK_MARKDOWN from "./harper.md";
import { formatLlmDateTime, formatLlmElapsed } from "@/lib/llm/promptDateTime";
import { NETWORK_REQUEST_KINDS, networkRequestKind, type NetworkRequestKind } from "@/lib/network/requests";
import { CONVERSATION_TYPES, mailOutLive, unansweredInbound, type NetworkEvent, type NetworkPost, type NetworkThread } from "./types";

export const HARPER_NETWORK_PROMPT: string = HARPER_NETWORK_MARKDOWN.trim();

const KIND_LINES = NETWORK_REQUEST_KINDS.map((kind) => `${kind.id} (${kind.label}: ${kind.description})`).join("; ");

// ---------------------------------------------------------------------------------------------------------------
// First mail to the author of a LinkedIn post

export const OUTREACH_STEP = `# This call: the first mail to someone who posted that they need a person

You are writing to the author of the public LinkedIn post below. They have not heard of you and did not ask to hear from you, so the mail has to earn its read: it shows you understood what they are looking for, says what Harper could do about exactly that, and is short.

- Say which post you read and what you understood they need, in your own words and concretely enough that it could only be about this post.
- Say what you would do for this need. You have not searched yet, so promise the attempt, not a result.
- Give the link from "Link to the prepared request" as the way to start: it opens a request already written from their post, which they can edit and send in a minute. Put the URL on its own line, exactly as given. Replying to this mail works too, and say so.
- Cost can stay out, or be one clause (nothing unless someone is introduced).
- They did not ask for this mail. Near the end, say in one line that a reply saying so is enough to not hear from you again.

Also prepare that request (the request* fields): what this person would write to Harper to ask for the person their post describes, in their voice and their language. Use only what the post says. Leave out what it does not say; do not guess pay, dates or headcount.

Fields:
- recipientName: how to address them in the mail's greeting, from the post's author. Empty when the author is not a person or the name is unclear.
- company: the organization the person is needed for, as the post names it. Empty when the post does not say.
- postLabel: a short noun phrase naming the post in their language, for the sentence "we read your …" (for example "AI 영상 편집자 구인 글").
- subject, body: the mail. The body is the whole mail from greeting to your name, plain text.
- requestKind: one of ${KIND_LINES}.
- requestSubject, requestBody: the prepared request.
- note: for the Harper team, in Korean, a few short lines: what they are looking for, the conditions the post states, what is not known yet.`;

export type OutreachOutput = {
  recipientName: string;
  company: string;
  postLabel: string;
  subject: string;
  body: string;
  requestKind: NetworkRequestKind;
  requestSubject: string;
  requestBody: string;
  note: string;
};

const stringField = { type: "string" } as const;

export const OUTREACH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["recipientName", "company", "postLabel", "subject", "body", "requestKind", "requestSubject", "requestBody", "note"],
  properties: {
    recipientName: stringField,
    company: stringField,
    postLabel: stringField,
    subject: stringField,
    body: stringField,
    requestKind: { type: "string", enum: NETWORK_REQUEST_KINDS.map((kind) => kind.id) },
    requestSubject: stringField,
    requestBody: stringField,
    note: stringField,
  },
} as const;

const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "");
const oneLine = (value: unknown) => clean(value).replace(/\s+/g, " ");

/** The model's first mail as the code uses it. Throws when the mail itself is missing (nothing to send). */
export function readOutreachOutput(value: unknown): OutreachOutput {
  const record = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const subject = oneLine(record.subject);
  const body = clean(record.body);
  if (!subject || !body) throw new Error("Harper가 메일을 쓰지 못했어요 (제목이나 본문이 비었어요).");
  return {
    recipientName: oneLine(record.recipientName),
    company: oneLine(record.company),
    postLabel: oneLine(record.postLabel),
    subject,
    body,
    requestKind: networkRequestKind(record.requestKind)?.id ?? "other",
    requestSubject: oneLine(record.requestSubject),
    requestBody: clean(record.requestBody),
    note: clean(record.note),
  };
}

const postedLine = (postedAt: string | null, now: Date) => {
  if (!postedAt) return null;
  const elapsed = formatLlmElapsed(postedAt, now);
  return `Posted: ${formatLlmDateTime(postedAt).slice(0, 10)}${elapsed ? ` (${elapsed})` : ""}`;
};

function postSection(post: Pick<NetworkPost, "authorName" | "authorHeadline" | "authorUrl" | "postedAt" | "url" | "content">, now: Date) {
  const author = [post.authorName, post.authorHeadline].filter(Boolean).join(", ");
  return [
    "## The LinkedIn post",
    author ? `Author: ${author}${post.authorUrl ? ` (${post.authorUrl})` : ""}` : null,
    postedLine(post.postedAt, now),
    `Post: ${post.url}`,
    "",
    post.content.trim(),
  ].filter((line) => line !== null).join("\n");
}

export function outreachContext(args: {
  post: Pick<NetworkPost, "authorName" | "authorHeadline" | "authorUrl" | "postedAt" | "url" | "content">;
  toEmail: string;
  link: string;
  now: Date;
}): string {
  return [
    `Now: ${formatLlmDateTime(args.now)} (Korea time)`,
    "",
    postSection(args.post, args.now),
    "",
    `Recipient address: ${args.toEmail}`,
    `Link to the prepared request: ${args.link}`,
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// Every later mail

export const REPLY_STEP = `# This call: your next mail in this conversation

The record below is everything said so far. Answer what is marked as not answered yet: an email they sent, or a request they sent through matchharper.com/network (it arrives as subject and body, like a mail). When there are several, answer them together in one mail. A mail marked "Harper team (a person)" was written by someone on the team in this same thread; what it says stands.

Fields:
- subject: the mail's subject. It is used only when this is the first email of the conversation; a reply keeps the thread's subject.
- body: the whole mail, plain text, from greeting to your name. Empty when no reply should go (they only thanked you, it is an automatic message, or they asked you to stop).
- note: for the Harper team, in Korean, a few short lines that replace the note so far: what they are looking for, the conditions known (time, pay or budget, how the work happens), and what is still not known.
- teamNext: what the conversation now waits on the Harper team for, as one short Korean line: starting the search and sending the quote once the request is clear enough, or an answer you said you would check and send. Empty when nothing waits on the team.
- stop: true when they asked not to be contacted again or the mail is clearly unwanted.`;

export type ReplyOutput = { subject: string; body: string; note: string; teamNext: string; stop: boolean };

export const REPLY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["subject", "body", "note", "teamNext", "stop"],
  properties: { subject: stringField, body: stringField, note: stringField, teamNext: stringField, stop: { type: "boolean" } },
} as const;

export function readReplyOutput(value: unknown): ReplyOutput {
  const record = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return { subject: oneLine(record.subject), body: clean(record.body), note: clean(record.note), teamNext: oneLine(record.teamNext), stop: record.stop === true };
}

const kindLabel = (value: unknown) => networkRequestKind(value)?.label ?? null;

/** Files they attached. This conversation carries text only, so the model knows a file exists and that the team has it. */
function attachmentLine(value: unknown): string | null {
  const names = Array.isArray(value) ? value.filter((name): name is string => typeof name === "string" && Boolean(name)) : [];
  return names.length ? `Attached files (you cannot open them here; the Harper team can): ${names.join(", ")}` : null;
}

/** Who a mail went to or came from, and who else was on it. Several people at the company can be in one thread. */
function partiesLine(event: NetworkEvent): string {
  const address = event.type === "mail_out" ? event.meta.to : event.type === "mail_in" ? event.meta.from : event.meta.email;
  const cc = Array.isArray(event.meta.cc) ? event.meta.cc.filter((item): item is string => typeof item === "string") : [];
  return [
    typeof address === "string" && address ? `${event.type === "mail_out" ? "to" : "from"} ${address}` : null,
    cc.length ? `cc ${cc.join(", ")}` : null,
  ].filter(Boolean).join(", ");
}

/** One line of the record: when, who, through what, then the subject and the text as written. */
function recordEntry(event: NetworkEvent, unanswered: ReadonlySet<string>): string {
  const who = event.type !== "mail_out" ? "They" : event.meta.by === "team" ? "Harper team (a person)" : "Harper";
  const kind = kindLabel(event.meta.kind);
  const parties = partiesLine(event);
  const how = `${event.type === "form" ? "request through /network" : "email"}${parties ? ` ${parties}` : ""}${event.type === "form" && kind ? `, kind: ${kind}` : ""}`;
  const mark = unanswered.has(event.id) ? " · NOT ANSWERED YET" : "";
  return [
    `[${formatLlmDateTime(event.createdAt)} · ${who} · ${how}${mark}]`,
    event.subject ? `Subject: ${event.subject}` : null,
    (event.body ?? "").trim(),
    attachmentLine(event.meta.attachments),
  ].filter((line) => line !== null).join("\n");
}

/** The conversation as the model reads it: mails that went out and what came in (tracking events are left out). */
export function conversationRecord(events: readonly NetworkEvent[], now = Date.now()): { text: string; harperWrote: boolean; unanswered: NetworkEvent[] } {
  const said = events.filter((event) => CONVERSATION_TYPES.includes(event.type) && (event.type !== "mail_out" || mailOutLive(event, now)));
  const unanswered = unansweredInbound(events, now);
  const ids = new Set(unanswered.map((event) => event.id));
  return {
    text: said.map((event) => recordEntry(event, ids)).join("\n\n"),
    harperWrote: said.some((event) => event.type === "mail_out"),
    unanswered,
  };
}

export function replyContext(args: {
  thread: Pick<NetworkThread, "email" | "name" | "company" | "origin" | "note" | "teamNext" | "teamNextAt">;
  post: Pick<NetworkPost, "authorName" | "authorHeadline" | "authorUrl" | "postedAt" | "url" | "content"> | null;
  events: readonly NetworkEvent[];
  now: Date;
}): string {
  const record = conversationRecord(args.events, args.now.getTime());
  const who = [args.thread.name, args.thread.company].filter(Boolean).join(", ");
  const started = args.thread.origin === "outreach"
    ? "Harper wrote first, after reading their LinkedIn post."
    : "They wrote to Harper first, through matchharper.com/network.";
  return [
    `Now: ${formatLlmDateTime(args.now)} (Korea time)`,
    "",
    "## Who",
    `Address: ${args.thread.email}${who ? ` (${who})` : ""}`,
    ...(args.thread.name ? [] : ["Their name is not known."]),
    started,
    record.harperWrote ? "You have written to them before in this conversation." : "You have not written to them yet: this is your first mail to them.",
    ...(args.post ? ["", postSection(args.post, args.now)] : []),
    ...(args.thread.note?.trim() ? ["", "## Your note to the team so far", args.thread.note.trim()] : []),
    ...(args.thread.teamNext ? [
      "", "## Waiting on the Harper team",
      `${args.thread.teamNext}${args.thread.teamNextAt ? ` (since ${formatLlmDateTime(args.thread.teamNextAt)})` : ""}`,
    ] : []),
    "",
    "## The conversation so far (oldest first)",
    record.text || "(nothing yet)",
  ].join("\n");
}
