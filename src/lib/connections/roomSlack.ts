/**
 * A room linked to Slack channels, through the same Slack app a company's workspace installs (src/lib/org/slackHarper.ts).
 *
 * Two things pass through a linked channel. News of the room's requests that Harper says in the room's conversation
 * is posted there as well. And a member who may write in the room can call @Harper in the channel: what they wrote
 * becomes a message of the room's conversation, and Harper's answer goes to the room and to that Slack thread.
 * What members write on the web, and Harper's answers to it, stay on the web.
 *
 * It is kept in files that Harper's own file tools never reach:
 *   slack/<room id>                          the install: workspace, encrypted bot token, linked channels
 *   slack-channels/<team id>/<channel id>    whose body is the room id: how an event finds its room
 *   slack-seen/<team id>/<channel id>/<ts>   one per mention taken, so a delivery Slack repeats is taken once
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { parseCareerInlineUi } from "@/lib/career/inlineUi";
import { normalizeCareerPromptLocale } from "@/lib/career/promptLocale";
import { getSlackChannelNameError, normalizeSlackChannelName } from "@/lib/org/slackChannelCreation";
import { convertMarkdownLinksToSlackMrkdwn } from "@/lib/org/slackMessages";
import { readPersonCards } from "./people";
import { ConnectionError, SHARE_FILE, findRequest, requestFile } from "./requests";
import { loadRoom, normalizeEmail } from "./rooms";
import { roomCan, type RoomState } from "./state";
import { connectionStore } from "./store";
import { CONNECTIONS_AVAILABLE, StoreConflict, type ConnectionStore, type RoomMessage } from "./types";

/** What the room's settings page shows of its link to Slack. */
export type ScreenRoomSlack = {
  /** The Slack app is set up on this server. */
  available: boolean;
  connected: boolean;
  teamName: string | null;
  channels: Array<{ channelId: string; channelName: string | null; isPrivate: boolean; connectedAt: string }>;
  /** Only with `pick`: channels of that workspace that can be linked (those already linked anywhere are left out). Otherwise null. */
  pickable: Array<{ channelId: string; channelName: string | null; isPrivate: boolean }> | null;
  canCreateChannels: boolean;
};

type LinkedChannel = { channelId: string; channelName: string | null; isPrivate: boolean; connectedAt: string; connectedBy: string };

type Install = {
  teamId: string;
  teamName: string | null;
  botUserId: string;
  /** The bot's token, encrypted as a workspace's is. */
  token: string;
  scopes: string[];
  installedBy: string;
  installedAt: string;
  channels: LinkedChannel[];
};

const installPath = (roomId: string) => `slack/${roomId}`;
const teamIndex = (teamId: string) => `slack-channels/${teamId}/`;
const channelIndex = (teamId: string, channelId: string) => `${teamIndex(teamId)}${channelId}`;
const seenPath = (teamId: string, channelId: string, ts: string) => `slack-seen/${teamId}/${channelId}/${ts}`;

/** Loaded when a room has to do with Slack, and not before: it brings a company workspace's whole Slack code with it. */
const slack = () => import("@/lib/org/slackHarper");

const text = (value: unknown) => String(value ?? "").trim();

const REFUSALS: Record<string, string> = {
  token_revoked: "Slack no longer accepts Harper in that workspace. Connect Slack to the room again.",
  invalid_auth: "Slack no longer accepts Harper in that workspace. Connect Slack to the room again.",
  account_inactive: "Slack no longer accepts Harper in that workspace. Connect Slack to the room again.",
  channel_not_found: "That Slack channel could not be found.",
  is_archived: "That Slack channel is archived.",
  method_not_supported_for_channel_type: "That kind of Slack channel cannot be linked.",
  missing_scope: "Harper is not allowed to do that in the Slack workspace. Connect Slack again to allow it.",
  name_taken: "A Slack channel with that name is already there.",
  restricted_action: "That Slack workspace does not let Harper make channels.",
  cannot_create_channel: "That Slack workspace does not let Harper make channels.",
  ratelimited: "Slack is taking too many requests just now. Try again in a moment.",
};

/** What Slack refused, in words the page can show. Anything else is thrown as it came. */
async function refusedBySlack(error: unknown): Promise<never> {
  const { HarperSlackError } = await slack();
  if (!(error instanceof HarperSlackError)) throw error;
  const code = error.code ?? "";
  throw new ConnectionError(REFUSALS[code] ?? (code.startsWith("invalid_name") ? "That name cannot be a Slack channel's." : `Slack refused it${code ? ` (${code})` : ""}.`));
}

async function api(token: string, method: string, body: Record<string, unknown> = {}) {
  const { slackApi } = await slack();
  return slackApi(token, method, body).catch(refusedBySlack);
}

async function readInstall(store: ConnectionStore, roomId: string): Promise<{ install: Install; revision: number } | null> {
  const file = await store.readFile(installPath(roomId));
  if (!file) return null;
  try {
    const install = JSON.parse(file.body) as Install;
    return { install: { ...install, scopes: install.scopes ?? [], channels: install.channels ?? [] }, revision: file.revision };
  } catch {
    return null;
  }
}

async function writeInstall(store: ConnectionStore, roomId: string, install: Install, revision: number | null, by: string) {
  try {
    await store.writeFile(installPath(roomId), JSON.stringify(install), revision, by);
  } catch (error) {
    if (error instanceof StoreConflict) throw new ConnectionError("The room's link to Slack changed meanwhile; try again.");
    throw error;
  }
}

async function tokenOf(install: Install) {
  return (await slack()).decryptHarperSlackToken(install.token);
}

/** Channels of that Slack workspace a company's workspace on Harper already uses: there Harper answers for the company. */
async function companyChannels(admin: TalentAdminClient, teamId: string, channelId?: string): Promise<Set<string>> {
  let query = (admin as any).from("company_slack_channels").select("slack_channel_id").eq("slack_team_id", teamId);
  if (channelId) query = query.eq("slack_channel_id", channelId);
  const { data, error } = await query;
  if (error) throw error;
  return new Set(((data ?? []) as Array<{ slack_channel_id: string }>).map(row => row.slack_channel_id));
}

export async function roomSlackStatus(admin: TalentAdminClient, store: ConnectionStore, room: Pick<RoomState, "id">, options: { pick?: boolean } = {}): Promise<ScreenRoomSlack> {
  const [{ harperSlackAppConfigured }, held] = await Promise.all([slack(), readInstall(store, room.id)]);
  const install = held?.install ?? null;
  const status: ScreenRoomSlack = {
    available: harperSlackAppConfigured(),
    connected: Boolean(install),
    teamName: install?.teamName ?? null,
    channels: (install?.channels ?? []).map(({ channelId, channelName, isPrivate, connectedAt }) => ({ channelId, channelName, isPrivate, connectedAt })),
    pickable: null,
    canCreateChannels: install?.scopes.includes("channels:manage") ?? false,
  };
  if (!options.pick || !install) return status;
  const { listHarperSlackChannels } = await slack();
  const [all, elsewhere, company] = await Promise.all([
    listHarperSlackChannels(await tokenOf(install)).catch(refusedBySlack),
    store.listFiles(teamIndex(install.teamId)),
    companyChannels(admin, install.teamId),
  ]);
  const taken = new Set([...elsewhere.map(file => file.path.slice(teamIndex(install.teamId).length)), ...company]);
  return {
    ...status,
    pickable: all.filter(channel => !taken.has(channel.channelId)).map(({ channelId, channelName, isPrivate }) => ({ channelId, channelName, isPrivate })),
  };
}

/** Where Slack's install page is, for a member who may change the room. It comes back to `returnTo`, a page of the rooms. */
export async function roomSlackAuthorizeUrl(args: { origin: string; roomId: string; userId: string; returnTo?: string | null }): Promise<string> {
  const { harperSlackAppConfigured, createHarperSlackRoomAuthorizeUrl } = await slack();
  if (!harperSlackAppConfigured()) throw new ConnectionError("Slack is not set up on this server.");
  return createHarperSlackRoomAuthorizeUrl(args);
}

/** The page the install returns to, with how it ended: ?slack=connected | cancelled | error. */
export function roomSlackReturnPath(returnTo: string, result: "connected" | "cancelled" | "error") {
  const url = new URL(returnTo, "https://harper.local");
  url.searchParams.set("slack", result);
  return `${url.pathname}${url.search}`;
}

/**
 * Slack sent the member back with a code: the room keeps the bot's token. The state says which room and who started
 * it; that person must still be a member who may change the room. Returns the page to go back to.
 */
export async function completeRoomSlackOAuth(admin: TalentAdminClient, args: { code: string; origin: string; state: string }): Promise<string> {
  const { readHarperSlackRoomState, exchangeHarperSlackOAuthCode, encryptHarperSlackToken } = await slack();
  const state = readHarperSlackRoomState(args.state);
  if (!state || state.expired) throw new ConnectionError("That link to Slack has expired. Start it again from the room.");
  const store = await connectionStore(admin);
  const room = await loadRoom(store, state.roomId);
  if (!room || !roomCan(room.roles.get(state.userId)).write) throw new ConnectionError("That room does not exist.");
  const granted = await exchangeHarperSlackOAuthCode(args).catch(refusedBySlack);
  const held = await readInstall(store, room.id);
  const sameTeam = held?.install.teamId === granted.teamId;
  // Another Slack workspace than before: the channels linked so far are not this one's.
  if (held && !sameTeam) await unlinkChannels(store, held.install, held.install.channels.map(channel => channel.channelId));
  await writeInstall(store, room.id, {
    teamId: granted.teamId,
    teamName: granted.teamName,
    botUserId: granted.botUserId,
    token: encryptHarperSlackToken(granted.token),
    scopes: granted.scopes,
    installedBy: state.userId,
    installedAt: new Date().toISOString(),
    channels: sameTeam ? held!.install.channels : [],
  }, held?.revision ?? null, state.userId);
  return state.returnTo;
}

async function unlinkChannels(store: ConnectionStore, install: Install, channelIds: readonly string[]) {
  for (const channelId of channelIds) await store.deleteFile(channelIndex(install.teamId, channelId));
}

async function needInstall(store: ConnectionStore, roomId: string) {
  const held = await readInstall(store, roomId);
  if (!held) throw new ConnectionError("Connect Slack to the room first.");
  return held;
}

/** What Harper says in a channel when it is linked, so the people there know what it is in the channel for. */
async function sayLinked(admin: TalentAdminClient, install: Install, room: Pick<RoomState, "name">, channelId: string, actorId: string) {
  const { data } = await (admin as any).from("talent_setting").select("preferred_locale").eq("user_id", actorId).maybeSingle()
    .then((result: { data: { preferred_locale?: string | null } | null }) => result, () => ({ data: null }));
  const harper = `<@${install.botUserId}>`;
  const words = normalizeCareerPromptLocale(data?.preferred_locale) === "en"
    ? `This channel is now linked to the room "${room.name}" on Harper. News of the room's requests is posted here too, and ${harper} answers here as in the room.`
    : `이 채널이 Harper의 "${room.name}" 방과 연결됐어요. 방의 요청 소식을 여기에도 알려 드리고, ${harper}를 부르면 방에서처럼 답해요.`;
  await api(await tokenOf(install), "chat.postMessage", { channel: channelId, text: words })
    .catch(error => console.warn("[room-slack] the linked channel was not told", { channelId, error: error instanceof Error ? error.message : String(error) }));
}

/** Records a channel as the room's. The index file is made first and only once: a channel belongs to one room. */
async function link(admin: TalentAdminClient, store: ConnectionStore, args: { room: Pick<RoomState, "id" | "name">; actorId: string; channel: Omit<LinkedChannel, "connectedAt" | "connectedBy"> }) {
  const { room, actorId, channel } = args;
  const { install, revision } = await needInstall(store, room.id);
  try {
    await store.writeFile(channelIndex(install.teamId, channel.channelId), room.id, null, actorId);
  } catch (error) {
    if (!(error instanceof StoreConflict)) throw error;
    if ((await store.readFile(channelIndex(install.teamId, channel.channelId)))?.body !== room.id) throw new ConnectionError("That channel is already linked to another room.");
  }
  await writeInstall(store, room.id, {
    ...install,
    channels: [...install.channels.filter(item => item.channelId !== channel.channelId), { ...channel, connectedAt: new Date().toISOString(), connectedBy: actorId }],
  }, revision, actorId);
  await sayLinked(admin, install, room, channel.channelId, actorId);
}

/** Links a channel of the connected Slack workspace to the room. Harper joins a public channel by itself; a private one has to invite it first. */
export async function addRoomSlackChannel(admin: TalentAdminClient, store: ConnectionStore, args: { room: Pick<RoomState, "id" | "name">; actorId: string; channelId: string }): Promise<void> {
  const channelId = text(args.channelId);
  if (!channelId) throw new ConnectionError("Choose a channel.");
  const { install } = await needInstall(store, args.room.id);
  if (install.channels.some(channel => channel.channelId === channelId)) return;
  const [elsewhere, company] = await Promise.all([store.readFile(channelIndex(install.teamId, channelId)), companyChannels(admin, install.teamId, channelId)]);
  if (elsewhere && elsewhere.body !== args.room.id) throw new ConnectionError("That channel is already linked to another room.");
  if (company.has(channelId)) throw new ConnectionError("That channel is already linked to a company's workspace on Harper.");
  const token = await tokenOf(install);
  const info = (await api(token, "conversations.info", { channel: channelId })).channel ?? {};
  const isPrivate = Boolean(info.is_private);
  if (!isPrivate) await api(token, "conversations.join", { channel: channelId });
  await link(admin, store, { room: args.room, actorId: args.actorId, channel: { channelId, channelName: text(info.name) || null, isPrivate } });
}

/** Makes a public channel in the connected Slack workspace and links it; the member who asked is invited to it. */
export async function createRoomSlackChannel(admin: TalentAdminClient, store: ConnectionStore, args: { room: Pick<RoomState, "id" | "name">; actorId: string; name: string; email?: string | null }): Promise<void> {
  const name = normalizeSlackChannelName(args.name);
  const wrong = getSlackChannelNameError(name, "en");
  if (wrong) throw new ConnectionError(wrong);
  const { install } = await needInstall(store, args.room.id);
  if (!install.scopes.includes("channels:manage")) throw new ConnectionError(REFUSALS.missing_scope);
  const token = await tokenOf(install);
  const made = (await api(token, "conversations.create", { is_private: false, name })).channel ?? {};
  const channelId = text(made.id);
  if (!channelId) throw new ConnectionError("Slack made the channel and did not say which; link it from the list of channels.");
  await link(admin, store, { room: args.room, actorId: args.actorId, channel: { channelId, channelName: text(made.name) || name, isPrivate: Boolean(made.is_private) } });
  const email = normalizeEmail(args.email ?? "");
  if (!email) return;
  // Without this the member who made it would have to look for the channel in Slack and join it.
  try {
    const found = await api(token, "users.lookupByEmail", { email });
    if (found.user?.id) await api(token, "conversations.invite", { channel: channelId, users: found.user.id });
  } catch (error) {
    console.warn("[room-slack] the member was not invited to the new channel", { channelId, error: error instanceof Error ? error.message : String(error) });
  }
}

/** The channel is the room's no longer. Harper stays a member of it in Slack and does nothing there. */
export async function removeRoomSlackChannel(store: ConnectionStore, args: { room: Pick<RoomState, "id">; actorId: string; channelId: string }): Promise<void> {
  const held = await readInstall(store, args.room.id);
  const channelId = text(args.channelId);
  if (!held || !held.install.channels.some(channel => channel.channelId === channelId)) return;
  await unlinkChannels(store, held.install, [channelId]);
  await writeInstall(store, args.room.id, { ...held.install, channels: held.install.channels.filter(channel => channel.channelId !== channelId) }, held.revision, args.actorId);
}

/**
 * The room forgets Slack: its channels and the token it kept. The token is not revoked at Slack: a company's
 * workspace or another room linked to the same Slack workspace has the same bot.
 */
export async function disconnectRoomSlack(store: ConnectionStore, args: { room: Pick<RoomState, "id"> }): Promise<void> {
  const held = await readInstall(store, args.room.id);
  if (!held) return;
  await unlinkChannels(store, held.install, held.install.channels.map(channel => channel.channelId));
  await store.deleteFile(installPath(args.room.id));
}

// --- what goes to Slack ---------------------------------------------------------

/**
 * A message of the room's conversation as Slack shows it: Markdown's bold, headings and links in Slack's marks, and
 * the text of a request, which the room's page shows as a card, quoted in its place.
 */
async function forSlack(store: ConnectionStore, roomId: string, body: string): Promise<string> {
  const marks = (written: string) => convertMarkdownLinksToSlackMrkdwn(written)
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/\*\*(.+?)\*\*/g, "*$1*");
  const parts = await Promise.all(parseCareerInlineUi(body).map(async part => {
    if (part.kind === "text") return marks(part.content);
    if (part.kind !== "ui" || part.reference.type !== "share") return "";
    const name = part.reference.request.split("/").filter(Boolean).at(-1) ?? "";
    const request = name ? await findRequest(store, { kind: "room", id: roomId }, name) : null;
    const share = request ? await store.readFile(requestFile(request.request.id, SHARE_FILE)) : null;
    return share?.body.trim() ? marks(share.body.trim()).split("\n").map(line => `> ${line}`).join("\n") : "";
  }));
  return parts.filter(Boolean).join("\n\n");
}

/**
 * News of a request that Harper just said in the room's conversation, posted to every channel the room is linked
 * to. Never throws: the news is in the room already, and a channel Slack refuses does not keep the others from it.
 */
export async function postRoomNewsToSlack(store: ConnectionStore, roomId: string, body: string): Promise<void> {
  try {
    const held = await readInstall(store, roomId);
    if (!held?.install.channels.length) return;
    const [token, words] = await Promise.all([tokenOf(held.install), forSlack(store, roomId, body)]);
    if (!words) return;
    for (const channel of held.install.channels) {
      await api(token, "chat.postMessage", { channel: channel.channelId, text: words })
        .catch(error => console.warn("[room-slack] news was not posted", { roomId, channelId: channel.channelId, error: error instanceof Error ? error.message : String(error) }));
    }
  } catch (error) {
    console.warn("[room-slack] news was not posted", { roomId, error: error instanceof Error ? error.message : String(error) });
  }
}

// --- what comes from Slack ------------------------------------------------------

/** Someone called @Harper in a channel that is linked to a room. */
export type RoomSlackMention = { roomId: string; teamId: string; channelId: string; userId: string; text: string; ts: string; threadTs: string | null };

type SlackEnvelope = {
  team_id?: unknown;
  event?: { type?: unknown; subtype?: unknown; bot_id?: unknown; channel?: unknown; user?: unknown; text?: unknown; ts?: unknown; thread_ts?: unknown };
};

/**
 * The event as a room's mention: an @Harper in a channel linked to a room and to no company's workspace. Null for
 * every other event, which goes where it always went. A company's channel comes first: there Harper answers for the company.
 */
export async function roomMentionOf(admin: TalentAdminClient, envelope: SlackEnvelope): Promise<RoomSlackMention | null> {
  const event = envelope.event;
  if (!CONNECTIONS_AVAILABLE || event?.type !== "app_mention" || event.subtype || event.bot_id) return null;
  const [teamId, channelId, userId, ts] = [text(envelope.team_id), text(event.channel), text(event.user), text(event.ts)];
  if (!teamId || !channelId || !userId || !ts) return null;
  const store = await connectionStore(admin);
  const roomId = (await store.readFile(channelIndex(teamId, channelId)))?.body.trim();
  if (!roomId || (await companyChannels(admin, teamId, channelId)).has(channelId)) return null;
  return { roomId, teamId, channelId, userId, text: String(event.text ?? ""), ts, threadTs: text(event.thread_ts) || null };
}

/** What a member wrote, without the call to Harper and with Slack's escapes undone. */
const spoken = (written: string, botUserId: string) => written
  .replaceAll(`<@${botUserId}>`, " ")
  .replace(/<(https?:[^|>\s]+)\|([^>]+)>/g, "$2 ($1)")
  .replace(/<(https?:[^>\s]+)>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  .replace(/[ \t]+/g, " ").trim();

type RoomReply = (args: { admin: TalentAdminClient; roomId: string; personId: string; locale?: string | null; timeZone?: string | null }) => Promise<RoomMessage | null>;

/**
 * Takes a mention. Only a member who may write in the room is heard: their words go into the room's conversation as
 * theirs, Harper answers as it does on the room's page, and the answer is posted in the Slack thread too. Anyone
 * else is told so, to themselves only, and nothing reaches the room.
 * `reply` is the room's turn (career/harper/roomTurn.ts runRoomReply), given by a test.
 */
export async function takeRoomSlackMention(
  admin: TalentAdminClient, mention: RoomSlackMention, reply?: RoomReply,
): Promise<"replied" | "silent" | "refused" | "repeated" | "not_linked"> {
  const store = await connectionStore(admin);
  const [held, room] = await Promise.all([readInstall(store, mention.roomId), loadRoom(store, mention.roomId)]);
  const install = held?.install;
  if (!room || !install || install.teamId !== mention.teamId || !install.channels.some(channel => channel.channelId === mention.channelId)) return "not_linked";
  try {
    await store.writeFile(seenPath(mention.teamId, mention.channelId, mention.ts), "", null, null);
  } catch (error) {
    if (error instanceof StoreConflict) return "repeated";
    throw error;
  }
  const token = await tokenOf(install);
  const who = (await api(token, "users.info", { user: mention.userId, include_locale: true })).user as { tz?: string; locale?: string; profile?: { email?: string } } | undefined;
  const email = normalizeEmail(who?.profile?.email ?? "");
  const cards = email ? await readPersonCards(admin, store, [...room.members.keys()]) : [];
  const member = cards.find(card => !card.deleted && normalizeEmail(card.email ?? "") === email);
  const { data: setting } = member
    ? await (admin as any).from("talent_setting").select("preferred_locale").eq("user_id", member.personId).maybeSingle()
      .then((result: { data: { preferred_locale?: string | null } | null }) => result, () => ({ data: null }))
    : { data: null };
  // Their own setting on Harper, or for someone Harper does not know, the language their Slack is in.
  const locale = setting?.preferred_locale ?? who?.locale ?? null;
  if (!member || !roomCan(room.roles.get(member.personId)).write) {
    const english = normalizeCareerPromptLocale(locale) === "en";
    const told = member
      ? english ? `You are a viewer of the room "${room.name}", so you can read it but not ask Harper here.` : `"${room.name}" 방의 조회자라서 여기서 Harper에게 물을 수 없어요.`
      : english ? `Harper answers here only to members of the room "${room.name}". The email of your Slack account is not a member's.` : `여기서 Harper는 "${room.name}" 방 멤버에게만 답해요. Slack 계정의 이메일이 방 멤버의 이메일과 달라요.`;
    // The refusal stands whether or not Slack delivers the explanation.
    await api(token, "chat.postEphemeral", { channel: mention.channelId, user: mention.userId, text: told, ...(mention.threadTs ? { thread_ts: mention.threadTs } : {}) })
      .catch(error => console.warn("[room-slack] the refusal was not said", { error: error instanceof Error ? error.message : String(error) }));
    return "refused";
  }
  const body = spoken(mention.text, install.botUserId);
  if (!body) return "silent";
  await store.addRoomMessage({ roomId: room.id, authorId: member.personId, body });
  const run = reply ?? (await import("@/lib/career/harper/roomTurn")).runRoomReply;
  const answer = await run({ admin, roomId: room.id, personId: member.personId, locale, timeZone: text(who?.tz) || null });
  const words = answer ? await forSlack(store, room.id, answer.body) : "";
  if (!words) return "silent";
  await api(token, "chat.postMessage", { channel: mention.channelId, thread_ts: mention.threadTs ?? mention.ts, text: words });
  return "replied";
}
