/**
 * The card of a person who answered Ashley, in Slack #gtm-talent (Shaun 12/15): one comment per person under the daily
 * report, with the whole conversation in it. Slack has no thread inside a thread, so before this one person's mails
 * were scattered between everyone else's, and only their first reply was posted at all. A new mail moves the card to
 * the bottom of the latest report (posted again, the old one deleted), so the newest conversation is always last and
 * unread. A card a person has to answer is a message of the channel instead (cardThread), the only one that notifies
 * (Shaun 12/24). Pure: replyCards.server.ts reads the rows and posts.
 */
import { applicantListCompany } from "./applicantList";
import type { ConversationMessage } from "./conversation";
import type { SlackBlock } from "./dailyReport";
import { agentPersonLink, OTHER_ADDRESS_NOTE, replyExcerpt, slackText } from "./replies";
import { EXPLORE_SOURCE, signalSourceInfo } from "./signals";

const DAY_MS = 24 * 60 * 60 * 1000;
/** No card for a conversation whose last mail is older than this (a new mailbox's first read brings old mails). */
export const CARD_FRESH_MS = 3 * DAY_MS;
/** A card waiting for a person is posted again with each morning's report this long; after that it stays where it is. */
const CARD_CARRY_MS = 7 * DAY_MS;
const LINES_MAX = 8;
const LINE_CHARS = 160;
const LAST_LINE_CHARS = 500;
const NOTES_SHOWN = 3;
/** Slack's limit for a section's text is 3,000. */
const SECTION_CHARS = 2_900;

/** What a line of Ashley's is to the card (ashleyAgent.ts AshleyIO.slack); none: a note shown under the conversation. */
export type ReplyCardLine =
  | { kind: "sent" }
  | ({ kind: "handoff" } & ReplyCardHandoff);

export type ReplyCardHandoff = { reason: string; gmailUrl: string | null; signupUrl: string | null; draft: string | null };

export type ReplyCardNote = { at: string; text: string; handoff?: ReplyCardHandoff };

/** gtm_agent_people.reply_card. A person Ashley wrote a line about before their first card has notes alone. */
export type ReplyCardState = {
  ts?: string;
  /** The report message it is under; null when it was posted on its own. */
  thread?: string | null;
  /** The latest report when it was posted (cards before 12/24 have `thread` alone). */
  report?: string | null;
  /** The rows it was made from (replyCards.server.ts): the same stamp, the same card. */
  stamp?: string;
  lastId?: string;
  waiting?: boolean;
  postedAt?: string;
  notes?: ReplyCardNote[];
};

export type ReplyCardPerson = { id: string; name: string | null; email: string; source: string | null; isTest: boolean };

export type ReplyCard = {
  text: string; blocks: SlackBlock[];
  lastId: string; lastAt: string;
  /** A person on the team has to answer, since this time; null when not. */
  waitingSince: string | null;
};

const ms = (value: string) => Date.parse(value) || 0;
const cap = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** 12/10 17:13, Korea time. */
function kstTime(at: string): string {
  const kst = new Date(ms(at) + 9 * 3_600_000).toISOString();
  return `${Number(kst.slice(5, 7))}/${Number(kst.slice(8, 10))} ${kst.slice(11, 16)}`;
}

function sourceLabel(source: string | null): string {
  if (!source) return "";
  if (source === EXPLORE_SOURCE) return "열린 웹";
  try {
    const list = applicantListCompany(source);
    return list ? `${list} 지원자` : signalSourceInfo(source).label;
  } catch {
    // An older source id: shown as it is.
    return source;
  }
}

/** A mail in one line: its own words, without the quoted mail and, for Ashley's, without the link line at the end. */
function mailWords(message: ConversationMessage): string {
  const own = message.newText.trim() || replyExcerpt(message.bodyText, LAST_LINE_CHARS * 2);
  const words = message.author === "counterpart" ? own : own.replace(/\n\n[^\n]+: https?:\/\/\S+\s*$/, "");
  return words.replace(/\s+/g, " ").trim() || "(새로 쓴 글 없이 답장만 왔어요)";
}

const AUTHOR: Record<ConversationMessage["author"], string> = { counterpart: "상대", ashley: "Ashley", human: "사람" };

/**
 * Whether a hand-off written at `at` was answered: by any mail of ours after it, or by a person's after the mail it is
 * about (they can answer in Gmail before Ashley's tick writes the hand-off; /ops' red line counts it the same way).
 */
function answeredSince(mails: readonly ConversationMessage[], at: number): boolean {
  const about = Math.max(0, ...mails.filter((mail) => mail.direction === "inbound" && ms(mail.occurredAt) <= at).map((mail) => ms(mail.occurredAt)));
  return mails.some((mail) => mail.direction === "outbound" && ms(mail.occurredAt) > (mail.author === "human" ? about : at));
}

function stateOf(mails: readonly ConversationMessage[], handoff: ReplyCardNote | null): { label: string; reason: string | null; waitingSince: string | null } {
  const last = mails[mails.length - 1];
  if (handoff && !answeredSince(mails, ms(handoff.at))) {
    return { label: "사람이 답해야 해요", reason: handoff.handoff?.reason ?? null, waitingSince: handoff.at };
  }
  if (last.direction === "outbound") return { label: last.author === "human" ? "사람이 답함" : "Ashley가 답함", reason: null, waitingSince: null };
  if (last.decision === "hand_to_human") return { label: "사람이 답해야 해요", reason: last.decisionReason, waitingSince: last.occurredAt };
  if (last.decision === "no_reply") return { label: "답할 필요 없음", reason: null, waitingSince: null };
  if (last.decision === "stop") return { label: "연락 멈춤", reason: null, waitingSince: null };
  return { label: "Ashley가 답 준비 중", reason: null, waitingSince: null };
}

/** The card as the rows are now; null when the person has not written. `messages`: their conversation, any order. */
export function replyCard(args: {
  person: ReplyCardPerson; messages: readonly ConversationMessage[]; notes: readonly ReplyCardNote[];
  /** Who a card waiting for a person tags (the hand-off setting on /ops). */
  mentionUserId: string | null; origin: string;
}): ReplyCard | null {
  const { person } = args;
  const mails = args.messages
    .filter((message) => message.counterpartKind === "candidate" && (message.direction === "inbound" || message.sendStatus === "sent"))
    .sort((a, b) => ms(a.occurredAt) - ms(b.occurredAt) || ms(a.createdAt) - ms(b.createdAt));
  if (!mails.some((mail) => mail.direction === "inbound")) return null;
  const last = mails[mails.length - 1];
  const handoff = [...args.notes].reverse().find((note) => note.handoff) ?? null;
  const state = stateOf(mails, handoff);
  const waiting = state.waitingSince !== null;

  const name = person.name?.trim() && person.name.trim().toLowerCase() !== person.email.toLowerCase() ? person.name.trim() : "";
  const other = [...mails].reverse().find((mail) => mail.fromEmail)?.fromEmail;
  const marks = [other ? `${OTHER_ADDRESS_NOTE} ${slackText(other)}` : "", person.isTest ? "테스트" : ""].filter(Boolean);
  const mention = waiting && args.mentionUserId && /^[UW][A-Z0-9]{2,}$/.test(args.mentionUserId) ? `<@${args.mentionUserId}> ` : "";
  const who = [`*[답장] ${slackText(name || person.email)}*`, name ? slackText(person.email) : "", slackText(sourceLabel(person.source)), `메일 ${mails.length}통`]
    .filter(Boolean).join(" · ");
  const head = [
    `${mention}${who}${marks.length ? ` (${marks.join(", ")})` : ""}`,
    `상태: *${state.label}*${state.waitingSince ? ` (${kstTime(state.waitingSince)}부터)` : ""}${state.reason ? ` · 이유: ${slackText(cap(state.reason, 300))}` : ""}`,
  ].join("\n");

  const shown = mails.slice(-LINES_MAX);
  const conversation = [
    ...(mails.length > shown.length ? [`> _앞 메일 ${mails.length - shown.length}통은 /ops에 있어요_`] : []),
    ...shown.map((mail) => (
      `> ${kstTime(mail.occurredAt)}  *${AUTHOR[mail.author]}*  ${slackText(cap(mailWords(mail), mail === last ? LAST_LINE_CHARS : LINE_CHARS))}`
    )),
  ].join("\n");

  const draft = waiting ? handoff?.handoff?.draft : null;
  const notes = args.notes.filter((note) => !note.handoff).slice(-NOTES_SHOWN);
  const links = [
    `<${agentPersonLink(args.origin, { id: person.id, email: person.email })}|/ops에서 전체 대화 보기>`,
    waiting && handoff?.handoff?.gmailUrl ? `<${handoff.handoff.gmailUrl}|Gmail에서 답하기>` : "",
    waiting && handoff?.handoff?.signupUrl ? `<${handoff.handoff.signupUrl}|가입 링크>` : "",
  ].filter(Boolean).join(" · ");
  const section = (text: string): SlackBlock => ({ type: "section", text: { type: "mrkdwn", text: cap(text, SECTION_CHARS) } });
  return {
    text: `[답장] ${slackText(name || person.email)} · ${state.label}`,
    blocks: [
      section(head),
      section(conversation),
      ...(draft ? [section(`Ashley가 쓴 답장 (보내지 않음)\n> ${slackText(cap(draft.replace(/\s+/g, " ").trim(), 800))}`)] : []),
      // A note is Slack text already (its names and links were escaped where it was written).
      ...notes.map((note): SlackBlock => ({ type: "context", elements: [{ type: "mrkdwn", text: `${kstTime(note.at)} 메모 · ${note.text}` }] })),
      { type: "context", elements: [{ type: "mrkdwn", text: links }] },
    ],
    lastId: last.id, lastAt: last.occurredAt, waitingSince: state.waitingSince,
  };
}

/**
 * Where a card is posted: under the latest report, or as a message of its own (null) while a person has to answer it.
 * Slack makes whoever is tagged in a thread a follower of it, so one tagged card under the report made every later card
 * there notify them too.
 */
export function cardThread(card: Pick<ReplyCard, "waitingSince">, latestThread: string | null): string | null {
  return card.waitingSince ? null : latestThread;
}

/** The report that was up when the card was posted. */
export const cardReport = (state: ReplyCardState): string | null => state.report ?? state.thread ?? null;

/**
 * What to do with a person's card: `post` (again, where cardThread says, the old one deleted) when there is a new mail,
 * when a person has to answer from now on, or when one still has to and a new report is up; `update` in place for
 * anything else that changed.
 */
export function cardAction(args: {
  state: ReplyCardState; card: ReplyCard; stamp: string; latestThread: string | null; now: Date;
}): "post" | "update" | "none" {
  const { state, card } = args;
  const now = args.now.getTime();
  if (!state.ts) return now - ms(card.lastAt) < CARD_FRESH_MS ? "post" : "none";
  if (card.lastId !== state.lastId) return "post";
  if (card.waitingSince) {
    if (!state.waiting || ms(card.waitingSince) > ms(state.postedAt ?? "")) return "post";
    if (args.latestThread && cardReport(state) !== args.latestThread && now - ms(card.waitingSince) < CARD_CARRY_MS) return "post";
  }
  return args.stamp === state.stamp ? "none" : "update";
}
