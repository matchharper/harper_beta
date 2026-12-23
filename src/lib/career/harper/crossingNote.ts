/**
 * The words that go from one side of a request to the other with an answer, a decision or a note, and why the person
 * asked came to mind (src/lib/connections).
 *
 * The run that calls the tool is one person's Harper and knows that person's private matters. Told not to pass them
 * on, it still did: asked to keep a company's name back, it wrote that the person was quietly looking for a new job
 * in 9 of 10 replays, and in 2 to 10 of 10 to 12 with four other wordings of the rule (2026-12-22, Gemini 3.8 Flash
 * low). So the note is worded here, by a call that is given what the other person has read, what the two sides
 * said since, the last exchange with the sender and the draft, and none of the sender's files. The tool's receipt shows the words that went, so the run never tells its person anything else.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { loadRequest, requestFile, SHARE_FILE } from "@/lib/connections/requests";
import { guestById, guestMails } from "@/lib/connections/guests";
import { profileText, readPersonCards } from "@/lib/connections/people";
import type { PairState } from "@/lib/connections/state";
import { changedSince } from "@/lib/connections/views";
import type { ConnectionStore } from "@/lib/connections/types";
import { getCareerPromptLanguageName } from "@/lib/career/promptLocale";
import { buildCrossingNotePrompt, buildCrossingReasonPrompt } from "@/lib/career/prompts/mainPrompts";
import { DEFAULT_CAREER_TEXT_CHAT_MODEL, careerTextAssistantModelOptions } from "@/lib/career/textChatModelConfig";

export type CrossingWriter = (input: { system: string; user: string }) => Promise<string>;

/** Tests take the writing. Kept on globalThis like the wake delivery override. */
const OVERRIDE = Symbol.for("harper.connections.crossingNote");
const held = globalThis as unknown as Record<symbol, CrossingWriter | null | undefined>;
export function setCrossingNoteWriter(write: CrossingWriter | null) {
  held[OVERRIDE] = write;
}

const WRITE_TIMEOUT_MS = 60_000;

/** One small call with no tools, for the words that cross. */
async function writeWithModel(input: { system: string; user: string }, usageLabel: string): Promise<string> {
  const { runCareerChatAssistant } = await import("@/lib/career/llm");
  const reply = await runCareerChatAssistant({
    ...careerTextAssistantModelOptions(DEFAULT_CAREER_TEXT_CHAT_MODEL),
    systemBlocks: [{ key: "between", cacheable: false, text: input.system }],
    messages: [{ role: "user", content: input.user }],
    tools: [],
    abortSignal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    usageLabel,
    executeTool: async () => ({ ok: false, status: "not_done", modelOutput: "Not done: there is nothing to call here." }),
  } as Parameters<typeof runCareerChatAssistant>[0]);
  return typeof reply === "string" ? reply : String((reply as { content?: unknown } | null)?.content ?? "");
}

/** Enough to reach back past the messages of this turn to what Harper had said before them. */
const LAST_MESSAGES = 8;

export type CrossingNote = {
  requestId: string;
  /** The person asked, on whichever side the reader is; absent for a closing reason, which every person asked may read. */
  personId?: string;
  from: "requester" | "person";
  decision: "yes" | "no" | "meet" | "pass" | "closed" | null;
  draft: string;
  /** The sender's conversation when their message stands behind the call; a room's messages when `roomId` is given; the mail thread of someone who is not a member when `guestId` is. */
  said?: { conversationId?: string; userMessageId?: number; roomId?: string; guestId?: string };
};

const DECISIONS: Record<Exclude<CrossingNote["decision"], null>, string> = {
  yes: "The sender said yes to the request below; the reader is the one who made it.",
  no: "The sender said not now to the request below; the reader is the one who made it.",
  meet: "The sender decided to meet the reader.",
  pass: "The sender decided not to go ahead with the reader this time.",
  closed: "The sender closed the request; the readers are people who were asked for it.",
};

function linesBetween(pair: PairState | undefined, from: CrossingNote["from"]) {
  return (pair?.lines ?? []).flatMap(line => {
    if (!line.text.trim() || line.kept || !["raised", "answered", "decided", "note"].includes(line.kind)) return [];
    return [`- ${line.from === from ? "The sender" : "The reader"}: ${line.text.trim()}`];
  });
}

/** What Harper last said to the sender and what they answered, oldest first; null when nobody is behind the call. */
async function lastExchange(admin: TalentAdminClient, store: ConnectionStore, said: CrossingNote["said"]) {
  let messages: Array<{ harper: boolean; text: string }> = [];
  if (said?.guestId) {
    messages = (await guestMails(store, said.guestId)).filter(mail => mail.from !== "notice").slice(-LAST_MESSAGES).map(mail => ({ harper: mail.from === "harper", text: mail.text }));
  } else if (said?.roomId) {
    messages = (await store.roomMessages(said.roomId, { limit: LAST_MESSAGES })).map(row => ({ harper: !row.authorId, text: row.body }));
  } else if (said?.conversationId && Number(said.userMessageId) > 0) {
    const { data, error } = await (admin as any).from("talent_messages").select("id,role,content")
      .eq("conversation_id", said.conversationId).lte("id", said.userMessageId).order("id", { ascending: false }).limit(LAST_MESSAGES);
    if (error) throw error;
    messages = ((data ?? []) as Array<{ role: string; content: string | null }>).reverse().map(row => ({ harper: row.role !== "user", text: row.content ?? "" }));
  }
  let from = messages.length;
  while (from > 0 && !messages[from - 1].harper) from--;
  if (from === messages.length) return null;
  return messages.slice(Math.max(0, from - 1)).map(item => `${item.harper ? "You" : "The sender"}: ${item.text.trim()}`).join("\n\n");
}

async function languageOf(admin: TalentAdminClient, store: ConnectionStore, reader: string) {
  const guest = await guestById(store, reader);
  if (guest) return getCareerPromptLanguageName(guest.locale ?? "ko");
  const { data } = await (admin as any).from("talent_setting").select("user_id,preferred_locale").eq("user_id", reader).limit(1);
  return getCareerPromptLanguageName(((data ?? []) as Array<{ preferred_locale: string | null }>)[0]?.preferred_locale ?? "ko");
}

/**
 * Why this person came to mind, as they will read it beside the request, in their own language. It is the one text
 * that would otherwise cross without the asker having read it, so it is worded like a note: from what the person
 * reads, their own profile and the draft. "" when it could not be written: they are asked without it.
 */
export async function wordReason(admin: TalentAdminClient, store: ConnectionStore, reason: { requestId: string; personId: string; draft: string }): Promise<string> {
  try {
    const [share, [card], language] = await Promise.all([
      store.readFile(requestFile(reason.requestId, SHARE_FILE)),
      readPersonCards(admin, store, [reason.personId]),
      languageOf(admin, store, reason.personId),
    ]);
    if (!share?.body.trim() || !card) return "";
    const user = [
      "## What the reader has read", share.body.trim(),
      "", "## The reader's profile", profileText(card) || (card.guest ? `${card.name ?? "(no name given)"}. Not on Harper; nothing else about them is on record here, so the draft is what is known.` : "(nothing written)"),
      "", "## The draft", reason.draft.trim() || "(nothing was written)",
    ].join("\n");
    return (await (held[OVERRIDE] ?? (input => writeWithModel(input, "career/connection:reason")))({ system: buildCrossingReasonPrompt(language), user })).trim();
  } catch (error) {
    console.warn("[connections] reason not written", { requestId: reason.requestId, error: error instanceof Error ? error.message : String(error) });
    return "";
  }
}

/**
 * The note as the other side will read it: "" when nothing in the draft is for them, null when it could not be
 * written. Never the draft itself.
 */
export async function wordNote(admin: TalentAdminClient, store: ConnectionStore, note: CrossingNote): Promise<string | null> {
  if (!note.draft.trim()) return "";
  try {
    const bundle = await loadRequest(store, note.requestId);
    if (!bundle) return "";
    const pair = bundle.pairs.find(item => item.personId === note.personId);
    const reader = note.from === "person" ? bundle.request.madeBy : note.personId ?? bundle.pairs[0]?.personId;
    // Nobody was reached: a closing reason stays the asking side's own record.
    if (!reader) return note.draft.trim();
    const [share, language, exchange] = await Promise.all([
      store.readFile(requestFile(note.requestId, SHARE_FILE)),
      languageOf(admin, store, reader),
      lastExchange(admin, store, note.said),
    ]);
    const why = note.from === "requester" && pair?.origin === "asked" ? pair.why.trim() : "";
    const lines = linesBetween(pair, note.from);
    // The person asked may have read an earlier text than the file has now; a note about the change is written from both.
    const now = share?.body.trim() ?? "";
    const changed = note.from === "requester" && pair && changedSince(pair, now);
    const user = [
      "## Where it stands", note.decision ? DECISIONS[note.decision] : "Nothing is decided yet.",
      "", "## What the reader has read", (changed ? pair.read.trim() : now) || "(nothing was written)", ...(why ? ["", `Why they came to mind: ${why}`] : []),
      ...(changed ? ["", "## What it says now, changed by the sender since; the reader has not been told", now] : []),
      "", "## Said between them so far", ...(lines.length ? lines : ["(nothing)"]),
      "", "## You and the sender, just now", exchange ?? "(they are not here; you wrote the draft from what they told you earlier)",
      "", "## The draft", note.draft.trim(),
    ].join("\n");
    const written = (await (held[OVERRIDE] ?? (input => writeWithModel(input, "career/connection:note")))({ system: buildCrossingNotePrompt(language), user })).trim();
    if (!written) return null;
    return /^["'`]*none[."'`]*$/i.test(written) ? "" : written;
  } catch (error) {
    console.warn("[connections] note not written", { requestId: note.requestId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
