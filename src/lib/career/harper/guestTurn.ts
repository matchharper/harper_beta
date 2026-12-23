/**
 * Harper's mail thread with someone who is not a member (src/lib/connections/guests.ts).
 *
 * A guest has a Harper of their own, like anyone a request reaches: this run. It is woken the way a member's Harper
 * is, with what happened (connectionWakes.ts), and by the guest's own mail (guestInbound.ts). Its input is the
 * requests that reached them, as the same text a member's Harper reads in asks/, and the mail thread. Its final text
 * is the next mail. Nothing of the asking side is here beyond what those files show, so the boundary between two
 * people is the same as between two members.
 *
 * A guest's own mail is their word: a yes is recorded only in the run that answers a mail of theirs
 * (tools/connections.ts theirWord).
 *
 * Mail goes out only from a production build (guests.ts guestMailGoesOut); elsewhere it is kept in the thread.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import { isUndeliverableEmail } from "@/lib/testAccounts";
import { GUEST_UNSUBSCRIBE_SUBJECT } from "@/lib/connections/guestAddress";
import { addGuestMail, guestById, guestMailGoesOut, guestMails, guestReplyAddress, markGuestMail, putOnStopList, stopGuest, type Guest, type GuestMail } from "@/lib/connections/guests";
import { connectionStore } from "@/lib/connections/store";
import { StoreConflict, type ConnectionStore } from "@/lib/connections/types";
import { askViews, renderAskFile } from "@/lib/connections/views";
import { formatEventTime } from "@/lib/career/events/render";
import { getCareerPromptLanguageName, normalizeCareerPromptLocale } from "@/lib/career/promptLocale";
import { buildGuestPrompt } from "@/lib/career/prompts/mainPrompts";
import { renderSkillBodies } from "@/lib/career/skills";
import { DEFAULT_CAREER_TEXT_CHAT_MODEL, careerTextAssistantModelOptions } from "@/lib/career/textChatModelConfig";
import { OffloadStore, WorkspaceSession, type WorkspaceScope } from "@/lib/career/workspace";
import { deliverWakes } from "./connectionWakes";
import { executeHarperTool, resolveHarperTools, type HarperToolContext } from "./tools/registry";

/** What Harper can do for a guest: answer for them, carry their words, set the meeting. */
export const GUEST_TOOL_NAMES = ["answer_ask", "pass_note", "set_meeting"] as const;
const STOP_TOOL: TalentChatTool = {
  type: "function",
  function: {
    name: "stop_mail",
    description: "They asked not to be written to. After this nothing goes to their address, for this request or any other; the mail you write in this reply is the last and only confirms it.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
};

const SILENT = /^\s*PASS[.!]?\s*$/i;
const GUEST_TOOL_BUDGET = { steps: 8, calls: 16 };
const GUEST_REPLY_TIMEOUT_MS = 240_000;

export type GuestOutgoing = { to: string; replyTo: string; subject: string; text: string; headers: Record<string, string>; idempotencyKey: string };

/** Tests and evaluation runs take the writing or the sending. Kept on globalThis like the wake delivery override. */
const OVERRIDE = Symbol.for("harper.connections.guestTurn");
type Override = { write?: (input: GuestTurnInput, tools: GuestToolCall) => Promise<string>; send?: (mail: GuestOutgoing) => Promise<void> };
type GuestToolCall = (name: string, input: Record<string, unknown>) => Promise<{ ok: boolean; modelOutput: string }>;
const held = globalThis as unknown as Record<symbol, Override | null | undefined>;
export function setGuestTurn(override: Override | null) {
  held[OVERRIDE] = override;
}

export type GuestTurnInput = {
  systemBlocks: Array<{ key: string; text: string; cacheable: boolean }>;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  tools: TalentChatTool[];
};

export type GuestTurnArgs = {
  admin: TalentAdminClient;
  guestId: string;
  /** What makes this turn count once: a wake's key, or the mail job that brought their reply. */
  key: string;
  /** What happened, when no mail of theirs started this turn (connectionWakes.ts describeWake). */
  notice?: string;
  /** Their mail that started this turn. It enters the thread when the turn begins, so it is the last thing in it. */
  mail?: Pick<GuestMail, "subject" | "text" | "messageId" | "sender">;
};

/** A turn that waited this long for the one before it gives up, and its queue or mail job brings it back. */
const TURN_WAIT_MS = 150_000;
const TURN_POLL_MS = 500;

/**
 * One turn at a time for a guest. Two things can come for them at once (their reply and a note from the other side):
 * each turn writes a mail from the thread as it finds it, so the second starts when the first has put its mail there.
 * Returns what gives the turn back, or null when the other turn did not end in time.
 */
async function takeTurn(store: ConnectionStore, guestId: string, key: string): Promise<(() => Promise<void>) | null> {
  const path = `guest-busy/${guestId}`;
  const deadline = Date.now() + TURN_WAIT_MS;
  for (;;) {
    const file = await store.readFile(path);
    const busy = file ? JSON.parse(file.body) as { key: string; until: number } : null;
    if (!busy || busy.until <= Date.now()) {
      try {
        const mine = await store.writeFile(path, JSON.stringify({ key, until: Date.now() + GUEST_REPLY_TIMEOUT_MS + 60_000 }), file ? file.revision : null, null);
        return async () => { await store.deleteFile(path, mine.revision).catch(() => undefined); };
      } catch (error) {
        if (!(error instanceof StoreConflict)) throw error;
      }
    }
    if (Date.now() >= deadline) return null;
    await new Promise(resolve => setTimeout(resolve, TURN_POLL_MS));
  }
}

const noticeMessage = (text: string) => `[Notice, not written by this person] ${text}`;

const bare = (subject: string) => subject.replace(/^(\s*re\s*:\s*)+/i, "").trim();
const asReply = (subject: string) => (/^\s*re\s*:/i.test(subject) ? subject.trim() : `Re: ${subject.trim()}`);

/**
 * The thread as the model reads it: their mails as the user, Harper's as the assistant, notices marked as nobody's.
 * A mail of Harper's shows its subject only where it began one, which is how Harper writes it (parseGuestMail).
 */
export function guestTranscript(mails: readonly GuestMail[]): GuestTurnInput["messages"] {
  const turns: GuestTurnInput["messages"] = [];
  let under = "";
  for (const mail of mails) {
    const role = mail.from === "harper" ? "assistant" as const : "user" as const;
    const begins = mail.from === "harper" && bare(mail.subject) !== under;
    if (mail.from === "harper") under = bare(mail.subject);
    const content = mail.from === "notice" ? noticeMessage(mail.text)
      : mail.from === "harper" ? `${begins ? `Subject: ${mail.subject}\n\n` : ""}${mail.text}`
        : `${mail.sender ? `(sent from ${mail.sender}) ` : ""}${mail.text}`;
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else turns.push({ role, content });
  }
  while (turns[0]?.role === "assistant") turns.shift();
  return turns;
}

function guestScope(admin: TalentAdminClient, guest: Guest): WorkspaceScope {
  return {
    admin, userId: guest.id, locale: normalizeCareerPromptLocale(guest.locale), timeZone: guest.timeZone || "Asia/Seoul",
    runKind: "background", provenance: { externalRead: false, sourceRefs: [] }, connections: true,
  };
}

/** Every mail that went to them and came back, with when: what Harper has to go on about how they take its mail. */
export function mailSoFar(mails: readonly GuestMail[], clock: (value: string) => string): string {
  const lines = mails.filter(mail => mail.from !== "notice").map(mail => mail.from === "guest"
    ? `- ${clock(mail.at)} · they wrote to you`
    : `- ${clock(mail.at)} · you wrote to them: ${mail.subject}${mail.delivery === "failed" ? " (it did not go out)" : ""}`);
  const theirs = mails.some(mail => mail.from === "guest");
  return [
    "## Mail with this person so far",
    lines.length ? lines.join("\n") : "No mail has gone to them yet.",
    lines.length && !theirs ? "Nothing has come back from them." : "",
  ].filter(Boolean).join("\n");
}

/** Everything the model receives for one turn with a guest. */
export async function prepareGuestTurn(admin: TalentAdminClient, guest: Guest, now: Date = new Date()): Promise<GuestTurnInput> {
  const store = await connectionStore(admin);
  const scope = guestScope(admin, guest);
  const clock = (value: string) => formatEventTime(value, scope.timeZone);
  const [asks, mails] = await Promise.all([askViews(admin, store, guest.id), guestMails(store, guest.id)]);
  const all = resolveHarperTools({ channel: "email", delegated: false, connections: true }).tools;
  const allowed = new Set<string>(GUEST_TOOL_NAMES);
  const language = getCareerPromptLanguageName(scope.locale);
  return {
    systemBlocks: [
      { key: "guest", cacheable: true, text: buildGuestPrompt(language) },
      { key: "guest_skills", cacheable: true, text: `## Skills\n\n${renderSkillBodies(["outside-people"])}` },
      {
        key: "guest_requests", cacheable: false,
        text: [
          "## The requests that reached this person",
          `It is ${clock(now.toISOString())} (${scope.timeZone}). Times below are in that time zone, which is the one you have for them: the asking side's, until they say their own.`,
          `Their name as it was given to you: ${guest.name ?? "(none)"}. Their address: ${guest.email}. You have the address from the asking side of the first request below: they named this person, or you found the address for that request.`,
          mailSoFar(mails, clock),
          ...asks.map(view => renderAskFile(view, clock, now)),
        ].join("\n\n"),
      },
    ],
    messages: guestTranscript(mails),
    tools: [...all.filter(tool => allowed.has(tool.function.name)), STOP_TOOL],
  };
}

/** The model's text as a mail: a first line `Subject: …` is the subject, the rest the body. */
export function parseGuestMail(text: string): { subject: string | null; body: string } {
  const lines = text.replace(/\r\n/g, "\n").trim().split("\n");
  const first = /^\s*(?:subject|제목)\s*[:：]\s*(.+)$/i.exec(lines[0] ?? "");
  if (!first) return { subject: null, body: lines.join("\n").trim() };
  return { subject: first[1].replace(/^[*_`\s]+|[*_`\s]+$/g, ""), body: lines.slice(1).join("\n").trim() };
}

const footer = (locale: string | null) => (locale ?? "ko").startsWith("ko")
  ? "Harper에게서 더 받고 싶지 않으시면 이 메일에 '수신거부'라고만 답장해 주세요. 다시 연락드리지 않아요."
  : "If you would rather not hear from Harper again, reply with \"unsubscribe\" and I won't write again.";

async function sendByMail(mail: GuestOutgoing) {
  const [{ sendResendEmail }, { renderReplyEmail }] = await Promise.all([import("@/lib/email/send"), import("@/lib/email/runtime/format")]);
  const rendered = renderReplyEmail(mail.text);
  const sent = await sendResendEmail({
    to: mail.to, replyTo: mail.replyTo, subject: mail.subject, text: rendered.text, html: rendered.html, headers: mail.headers,
    idempotencyKey: mail.idempotencyKey, mailKind: "service-notice", signal: AbortSignal.timeout(60_000),
  });
  if (!sent.id) throw new Error("Email provider returned no receipt");
}

/**
 * Sends one mail of the thread and keeps it there. A mail to a test address, or from a build that does not write
 * to guests, is kept and not sent. Returns how it went.
 */
async function deliver(admin: TalentAdminClient, guest: Guest, mail: GuestMail, thread: readonly GuestMail[]): Promise<GuestMail["delivery"]> {
  const store = await connectionStore(admin);
  const send = held[OVERRIDE]?.send ?? (guestMailGoesOut() && !isUndeliverableEmail(guest.email) ? sendByMail : null);
  if (!send) return "recorded";
  const replyTo = guestReplyAddress(guest.token);
  const theirs = [...thread].reverse().find(item => item.from === "guest" && item.messageId)?.messageId;
  try {
    await send({
      to: guest.email, replyTo, subject: mail.subject, text: `${mail.text}\n\n—\n${footer(guest.locale)}`,
      headers: {
        "List-Unsubscribe": `<mailto:${replyTo}?subject=${GUEST_UNSUBSCRIBE_SUBJECT}>`,
        ...(theirs ? { "In-Reply-To": theirs, References: theirs } : {}),
      },
      idempotencyKey: `guest-mail:${guest.id}:${mail.key}`,
    });
    await markGuestMail(store, guest.id, mail.key, { delivery: "sent", messageId: null });
    return "sent";
  } catch (error) {
    await markGuestMail(store, guest.id, mail.key, { delivery: "failed", messageId: null });
    throw error;
  }
}

/**
 * Runs Harper for a guest once and sends what it wrote. Returns the mail, or null when Harper stayed silent, the
 * guest asked for no more mail, or this turn already ran. Throws when the turn or the sending failed, so its caller
 * (the queue, the mail job) tries again; a mail that was written is then sent as it stands, not written anew.
 */
export async function runGuestTurn(args: GuestTurnArgs): Promise<GuestMail | null> {
  const store = await connectionStore(args.admin);
  const giveBack = await takeTurn(store, args.guestId, args.key);
  if (!giveBack) throw new Error("guest_turn_busy");
  try {
    return await theTurn(args, store);
  } finally {
    await giveBack();
  }
}

async function theTurn(args: GuestTurnArgs, store: ConnectionStore): Promise<GuestMail | null> {
  const { admin } = args;
  const guest = await guestById(store, args.guestId);
  if (!guest || guest.stoppedAt) return null;
  const now = new Date();
  const inKey = `in:${args.key}`;
  if (args.notice) await addGuestMail(store, guest.id, { at: now.toISOString(), from: "notice", subject: "", text: args.notice, messageId: null, key: inKey });
  else if (args.mail) await addGuestMail(store, guest.id, { at: now.toISOString(), from: "guest", ...args.mail, key: inKey });
  const outKey = `out:${args.key}`;
  const before = await guestMails(store, guest.id);
  const written = before.find(mail => mail.key === outKey);
  if (written) {
    // This turn ran before. A mail that did not go is sent now; anything else is done.
    if (written.from !== "harper" || written.delivery !== "failed") return null;
    await deliver(admin, guest, written, before);
    return written;
  }
  const input = await prepareGuestTurn(admin, guest, now);
  if (!input.messages.length) return null;
  const scope = guestScope(admin, guest);
  const offloads = new OffloadStore(`guest:${guest.id}:${crypto.randomUUID()}`);
  // A turn their own mail started: their word stands behind what this run does for them. A turn a notice started is Harper's own.
  const answersThem = !args.notice && before.at(-1)?.from === "guest" && before.at(-1)?.key === inKey;
  const context = {
    admin, userId: guest.id, workspace: new WorkspaceSession(scope, { offloads }), offloads, harperChannel: "email",
    delegated: false, memberPresent: answersThem, guestThread: true, afterReply: [], responseLocale: scope.locale,
  } as unknown as HarperToolContext;
  const allowed = new Set(input.tools.map(tool => tool.function.name));
  const call: GuestToolCall = async (name, toolInput) => {
    if (!allowed.has(name)) return { ok: false, modelOutput: `Not done: ${name} is not available here.` };
    if (name === "stop_mail") {
      await stopGuest(store, guest);
      await putOnStopList(admin, guest.email);
      return { ok: true, modelOutput: "Done: nothing more goes to their address after the mail you write now." };
    }
    return executeHarperTool(name, toolInput, context) as Promise<{ ok: boolean; modelOutput: string }>;
  };
  let text: string;
  try {
    if (held[OVERRIDE]?.write) text = await held[OVERRIDE]!.write!(input, call);
    else {
      const { runCareerChatAssistant } = await import("@/lib/career/llm");
      const reply = await runCareerChatAssistant({
        ...careerTextAssistantModelOptions(DEFAULT_CAREER_TEXT_CHAT_MODEL),
        systemBlocks: input.systemBlocks, messages: input.messages, tools: input.tools,
        toolBudget: GUEST_TOOL_BUDGET, abortSignal: AbortSignal.timeout(GUEST_REPLY_TIMEOUT_MS),
        responseLocale: scope.locale, usageLabel: "career/guest:mail",
        executeTool: async toolCall => call(toolCall.name, toolCall.input as Record<string, unknown>),
      } as Parameters<typeof runCareerChatAssistant>[0]);
      text = typeof reply === "string" ? reply : String((reply as { content?: unknown } | null)?.content ?? "");
    }
  } finally {
    if (context.afterReply?.length) await deliverWakes(admin, context.afterReply);
  }
  const parsed = parseGuestMail(text);
  const silent = !parsed.body || SILENT.test(text.trim());
  // Kept either way, so the same wake or mail never runs this turn twice.
  // An answer to their mail stays in the conversation they answered in. Otherwise a subject Harper wrote begins a new
  // one (a request that should not read as a reply to mail they let pass), and without one the last subject goes on.
  const theirs = answersThem && bare(before.at(-1)!.subject) ? before.at(-1)!.subject : "";
  const last = [...before].reverse().find(mail => mail.from === "harper" && mail.subject)?.subject;
  const begins = !silent && !answersThem && Boolean(parsed.subject) && bare(parsed.subject!) !== bare(last ?? "");
  const asks = silent || theirs || last || parsed.subject ? [] : await askViews(admin, store, guest.id);
  const subject = theirs ? asReply(theirs) : begins || !last ? parsed.subject
    ?? asks[0]?.shareText.split("\n").map(line => line.replace(/^[#\-*\s]+/, "").trim()).find(Boolean)?.slice(0, 120) ?? "Harper"
    : asReply(last);
  const mail: GuestMail = {
    at: new Date().toISOString(), from: silent ? "notice" : "harper", subject: silent ? "" : subject,
    text: silent ? "You wrote no mail for the above." : parsed.body, messageId: null, key: outKey,
    ...(silent ? {} : { delivery: "recorded" as const }),
  };
  if (!(await addGuestMail(store, guest.id, mail)) || silent) return null;
  const delivery = await deliver(admin, guest, mail, begins ? [] : before);
  return { ...mail, delivery };
}
