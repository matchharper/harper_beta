/**
 * Harper's reply in a room's conversation (src/lib/connections, rooms).
 *
 * A room turn is the run of the member who just wrote, kept to that room's folder: the workspace shows only
 * `rooms/<room>/` (scope.within), the tools are the file tools and the ones that work a request, and the input is
 * the room's own files and conversation. Nothing of any member's own files, conversation or career is read, so
 * nothing of it can surface in front of the other members.
 *
 * The conversation is `harper_room_messages` (the connections store), apart from each member's own conversation
 * with Harper. One member message starts one run; Harper may stay silent (PASS) when members talk to each other.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import { readPersonCards } from "@/lib/connections/people";
import { loadRoom } from "@/lib/connections/rooms";
import { connectionStore, connectionsOn } from "@/lib/connections/store";
import type { RoomMessage } from "@/lib/connections/types";
import { getCareerPromptLanguageName, normalizeCareerPromptLocale } from "@/lib/career/promptLocale";
import { buildRoomPrompt, buildRoomReplyCheck } from "@/lib/career/prompts/mainPrompts";
import { renderSkillBodies } from "@/lib/career/skills";
import { DEFAULT_CAREER_TEXT_CHAT_MODEL, careerTextAssistantModelOptions } from "@/lib/career/textChatModelConfig";
import { OffloadStore, WorkspaceSession, type WorkspaceScope } from "@/lib/career/workspace";
import { readRoomCore } from "@/lib/career/workspace/adapters/connections";
import { deliverWakes } from "./connectionWakes";
import { executeHarperTool, resolveHarperTools, type HarperToolContext } from "./tools/registry";

/** What Harper can do in a room: the room's files, and its requests. */
export const ROOM_TOOL_NAMES = ["read", "write", "edit", "search", "answer_person", "pass_note", "set_meeting", "set_request"] as const;
/** What the run that looks for a room's request has besides: never in a reply to a member (tools/connections.ts APART). */
const LOOKING_TOOL_NAMES = ["find_people", "ask_people"] as const;

/** The skills a room turn starts with: how a room works, and how a request is taken and worked. */
const ROOM_SKILLS = ["rooms", "people-request", "hiring", "hiring-people"] as const;

/** The latest messages a turn reads. Older ones are not summarized yet: what must last belongs in ROOM.md. */
const HISTORY_MESSAGES = 60;

/** Harper's way of staying out of a conversation between members (prompts/connections/room.md). */
const SILENT = /^\s*PASS[.!]?\s*$/i;
/** One room reply: the steps that may call tools and the calls in all, and how long it may run (the route allows 300 s). */
const ROOM_TOOL_BUDGET = { steps: 16, calls: 40 };
const ROOM_REPLY_TIMEOUT_MS = 270_000;

export type RoomTurnInput = {
  systemBlocks: Array<{ key: string; text: string; cacheable: boolean }>;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  tools: TalentChatTool[];
};

type RoomTurnArgs = {
  admin: TalentAdminClient;
  roomId: string;
  /** The member whose message this run answers; for a notice, a member whose view of the room the run has. */
  personId: string;
  /**
   * News of one of the room's requests, when no member wrote: Harper speaks first (connectionWakes.ts tellRoom).
   * No member is behind such a turn, so nothing that needs a member's word is done in it.
   */
  notice?: string;
  /** The notice is a member's yes to a request's SHARE.md: this run looks for people and asks them (connectionWakes.ts lookForRoom). */
  looking?: boolean;
  locale?: string | null;
  timeZone?: string | null;
};

/** How a notice reaches the model: as the last message, marked as not a member's (prompts/connections/room.md). */
const noticeMessage = (notice: string) => `[Notice, not written by a member] ${notice}`;

/** The conversation as the model reads it: each member message under its writer's name, consecutive ones joined. */
export function roomTranscript(messages: readonly RoomMessage[], nameOf: (personId: string) => string): RoomTurnInput["messages"] {
  const turns: RoomTurnInput["messages"] = [];
  for (const message of messages) {
    const role = message.authorId ? "user" as const : "assistant" as const;
    const content = message.authorId ? `${nameOf(message.authorId)}: ${message.body}` : message.body;
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else turns.push({ role, content });
  }
  // The model's input starts with a member's message.
  while (turns[0]?.role === "assistant") turns.shift();
  return turns;
}

/** Text that ends the input; after a member's unanswered message it joins that turn, so roles still alternate. */
function atEnd(turns: RoomTurnInput["messages"], text: string | undefined): RoomTurnInput["messages"] {
  if (!text?.trim()) return turns;
  const last = turns.at(-1);
  if (last?.role === "user") return [...turns.slice(0, -1), { role: "user", content: `${last.content}\n\n${text.trim()}` }];
  return [...turns, { role: "user", content: text.trim() }];
}

/** A notice goes after the last message, and the reply check is what the model reads last. */
function withNotice(turns: RoomTurnInput["messages"], notice: string | undefined, replyCheck: string): RoomTurnInput["messages"] {
  const told = atEnd(turns, notice?.trim() ? noticeMessage(notice.trim()) : undefined);
  return told.length ? atEnd(told, replyCheck) : told;
}

function roomScope(args: RoomTurnArgs, slug: string): WorkspaceScope {
  return {
    admin: args.admin,
    userId: args.personId,
    locale: normalizeCareerPromptLocale(args.locale),
    timeZone: args.timeZone || "Asia/Seoul",
    // Harper posting news has no member behind it: that run is unattended, as a background run is.
    runKind: args.notice ? "background" : "chat",
    provenance: { externalRead: false, sourceRefs: [] },
    connections: true,
    inlineViews: true,
    within: `rooms/${slug}/`,
  };
}

/** Everything the model receives for one room turn. Null when the person is not a member or has no rooms. */
export async function prepareRoomTurn(args: RoomTurnArgs): Promise<{ input: RoomTurnInput; scope: WorkspaceScope; workspace: WorkspaceSession; offloads: OffloadStore } | null> {
  if (!(await connectionsOn(args.admin, args.personId))) return null;
  const store = await connectionStore(args.admin);
  const room = await loadRoom(store, args.roomId);
  if (!room || !room.members.has(args.personId)) return null;
  const scope = roomScope(args, room.slug);
  const [core, recent] = await Promise.all([
    readRoomCore(scope, room.id),
    store.roomMessages(room.id, { limit: HISTORY_MESSAGES }),
  ]);
  if (!core) return null;
  const writers = await readPersonCards(args.admin, store, [...new Set(recent.flatMap(message => (message.authorId ? [message.authorId] : [])))]);
  const names = new Map(writers.map(card => [card.personId, card.name || card.email || card.ref]));
  const offloads = new OffloadStore(`room:${room.id}:${crypto.randomUUID()}`);
  const workspace = new WorkspaceSession(scope, { offloads });
  const looking = Boolean(args.notice && args.looking);
  const all = resolveHarperTools({ channel: looking ? "background" : "web_chat", delegated: false, connections: true }).tools;
  const allowed = new Set<string>([...ROOM_TOOL_NAMES, ...(looking ? LOOKING_TOOL_NAMES : [])]);
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: scope.timeZone, dateStyle: "full", timeStyle: "short" }).format(new Date());
  return {
    scope,
    workspace,
    offloads,
    input: {
      systemBlocks: [
        { key: "room", cacheable: true, text: buildRoomPrompt({ roomFolder: scope.within!, outputLanguage: getCareerPromptLanguageName(scope.locale) }) },
        { key: "room_skills", cacheable: true, text: `## Skills\n\n${renderSkillBodies(ROOM_SKILLS, undefined, true)}` },
        { key: "room_files", cacheable: false, text: `## The room now\n\nIt is ${now} (${scope.timeZone}).\n\n${core.text}` },
      ],
      messages: withNotice(roomTranscript(recent, id => names.get(id) ?? "A member"), args.notice, buildRoomReplyCheck(getCareerPromptLanguageName(scope.locale))),
      tools: all.filter(tool => allowed.has(tool.function.name)),
    },
  };
}

/**
 * Runs Harper's reply to the room's latest member message and posts it. Returns the posted message, or null when
 * Harper stayed silent or the turn could not run. Never throws: the member's message is already in the room.
 */
export async function runRoomReply(args: RoomTurnArgs): Promise<RoomMessage | null> {
  try {
    return await runRoomTurn(args);
  } catch (error) {
    console.warn("[room-turn] reply failed", { roomId: args.roomId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/** The same turn for a caller that can start it again: a failure is thrown, and null means Harper stayed silent. */
export async function runRoomTurn(args: RoomTurnArgs): Promise<RoomMessage | null> {
  const prepared = await prepareRoomTurn(args);
  if (!prepared || !prepared.input.messages.length) return null;
  const { input, workspace, offloads } = prepared;
  const context = {
    admin: args.admin,
    userId: args.personId,
    workspace,
    offloads,
    harperChannel: args.notice && args.looking ? "background" : "web_chat",
    delegated: false,
    memberPresent: !args.notice,
    afterReply: [],
    responseLocale: prepared.scope.locale,
  } as unknown as HarperToolContext;
  const allowed = new Set(input.tools.map(tool => tool.function.name));
  try {
    const { runCareerChatAssistant } = await import("@/lib/career/llm");
    const reply = await runCareerChatAssistant({
      ...careerTextAssistantModelOptions(DEFAULT_CAREER_TEXT_CHAT_MODEL),
      systemBlocks: input.systemBlocks,
      messages: input.messages,
      tools: input.tools,
      // Taking a request is several steps (read the room's files, write the two files), and so is looking for people.
      toolBudget: ROOM_TOOL_BUDGET,
      abortSignal: AbortSignal.timeout(ROOM_REPLY_TIMEOUT_MS),
      responseLocale: prepared.scope.locale,
      usageLabel: "career/room:reply",
      executeTool: async call => {
        if (!allowed.has(call.name)) return { ok: false, status: "not_done", modelOutput: `Not done: ${call.name} is not available in a room.` };
        return executeHarperTool(call.name, call.input, { ...context, toolCallId: call.callId } as HarperToolContext);
      },
    });
    const text = (typeof reply === "string" ? reply : String((reply as { content?: unknown } | null)?.content ?? "")).trim();
    const store = await connectionStore(args.admin);
    return !text || SILENT.test(text) ? null : await store.addRoomMessage({ roomId: args.roomId, authorId: null, body: text });
  } finally {
    // After the reply is in the room, and also when it could not be written: what the member said yes to is recorded.
    if (context.afterReply?.length) await deliverWakes(args.admin, context.afterReply);
  }
}
