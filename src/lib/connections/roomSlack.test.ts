/**
 * A room's link to Slack, followed the way it is used: an owner connects a Slack workspace, links channels, Harper's
 * news of the room's requests goes to them, and a member calls @Harper there. Slack itself is a fake `fetch`; the
 * signing, encryption and API calls are the real ones a company's workspace uses (src/lib/org/slackHarper.ts).
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import Module from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { formatCareerInlineUiReference } from "@/lib/career/inlineUi";
import { LocalConnectionStore } from "./localStore";
import { ConnectionError, SHARE_FILE, makeRequest, requestFile } from "./requests";
import { acceptInvites, inviteToRoom, makeRoom, setRoomRole } from "./rooms";
import { setConnectionStore, turnConnectionsOn } from "./store";
import type { RoomMessage } from "./types";

// Next.js replaces `server-only` in a build; here it is nothing, so the workspace's Slack code loads as it is.
const nodeModule = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const load = nodeModule._load;
nodeModule._load = function (this: unknown, name: string, ...rest: unknown[]) {
  return name === "server-only" ? {} : load.call(this, name, ...rest);
};
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test", SUPABASE_SERVICE_ROLE_KEY: "test",
  SLACK_HARPER_APP_CLIENT_ID: "client-id", SLACK_HARPER_APP_CLIENT_SECRET: "client-secret", SLACK_HARPER_APP_APP_ID: "A_HARPER",
});

const ARA = "aaaaaaaa-0000-4000-a000-000000000001"; // makes the room: its owner
const BORA = "bbbbbbbb-0000-4000-a000-000000000002"; // admin
const CHAN = "cccccccc-0000-4000-a000-000000000003"; // viewer
const EMAIL: Record<string, string> = { [ARA]: "ara@acme.test", [BORA]: "bora@mail.test", [CHAN]: "chan@mail.test" };
const SLACK_USER: Record<string, { email: string; tz: string; locale: string }> = {
  U_ARA: { email: "Ara@Acme.test", tz: "Asia/Seoul", locale: "ko-KR" },
  U_CHAN: { email: EMAIL[CHAN], tz: "Asia/Seoul", locale: "ko-KR" },
  U_OUT: { email: "stranger@else.test", tz: "America/New_York", locale: "en-US" },
};
const CHANNELS = [
  { id: "C_GENERAL", name: "general", is_private: false },
  { id: "C_HIRING", name: "hiring", is_private: false },
  { id: "C_ORG", name: "acme-recruiting", is_private: false },
  { id: "C_SECRET", name: "founders", is_private: true },
];

type Call = { method: string; token: string; [key: string]: string };

/** Slack, as far as these calls go. `calls` is everything that was asked of it. */
function fakeSlack() {
  const calls: Call[] = [];
  const answer = (method: string, body: URLSearchParams): Record<string, unknown> => {
    switch (method) {
      case "oauth.v2.access":
        return body.get("code") === "good-code"
          ? { ok: true, access_token: "xoxb-secret-token", bot_user_id: "U_HARPER", app_id: "A_HARPER", scope: "chat:write,channels:join,channels:manage,users:read.email", team: { id: "T_ACME", name: "Acme" } }
          : { ok: false, error: "invalid_code" };
      case "conversations.list": return { ok: true, channels: CHANNELS };
      case "conversations.info": {
        const channel = CHANNELS.find(item => item.id === body.get("channel"));
        return channel ? { ok: true, channel } : { ok: false, error: "channel_not_found" };
      }
      case "conversations.create": return { ok: true, channel: { id: "C_NEW", name: body.get("name"), is_private: false } };
      case "users.lookupByEmail": return { ok: true, user: { id: "U_ARA" } };
      case "users.info": {
        const user = SLACK_USER[body.get("user") ?? ""];
        return user ? { ok: true, user: { id: body.get("user"), tz: user.tz, locale: user.locale, profile: { email: user.email } } } : { ok: false, error: "user_not_found" };
      }
      default: return { ok: true, ts: "1700000000.000900" };
    }
  };
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: { body?: URLSearchParams; headers?: Record<string, string> }) => {
    const method = String(url).replace("https://slack.com/api/", "");
    assert.ok(!method.startsWith("http"), `only Slack is called here, not ${String(url)}`);
    const body = init?.body ?? new URLSearchParams();
    calls.push({ method, token: (init?.headers?.Authorization ?? "").replace("Bearer ", ""), ...Object.fromEntries(body) });
    return new Response(JSON.stringify(answer(method, body)), { status: 200 });
  }) as typeof fetch;
  return { calls, of: (method: string) => calls.filter(call => call.method === method), restore: () => { globalThis.fetch = real; } };
}

async function setup() {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-room-slack-")));
  setConnectionStore(store);
  for (const person of [ARA, BORA, CHAN]) await turnConnectionsOn(store, person);
  const fake = new FakeAdmin({
    talent_users: [
      { user_id: ARA, name: "Ara Kim", email: EMAIL[ARA], headline: "Founder at Acme", location: "Seoul" },
      { user_id: BORA, name: "Bora Lee", email: EMAIL[BORA], headline: "Product designer", location: "Seoul" },
      { user_id: CHAN, name: "Chan Park", email: EMAIL[CHAN], headline: "Advisor", location: "Busan" },
    ],
    talent_setting: [ARA, BORA, CHAN].map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [], preferred_locale: "ko" })),
    talent_experiences: [],
    talent_educations: [],
    // A company's workspace on Harper already uses this channel of the same Slack workspace.
    company_slack_channels: [{ slack_team_id: "T_ACME", slack_channel_id: "C_ORG", company_workspace_id: "w1" }],
  });
  const admin = fake.asClient();
  const room = await makeRoom(store, { name: "Acme hiring", actorId: ARA });
  await inviteToRoom(store, { roomId: room.id, actorId: ARA, email: EMAIL[BORA] });
  await inviteToRoom(store, { roomId: room.id, actorId: ARA, email: EMAIL[CHAN], role: "viewer" });
  for (const person of [BORA, CHAN]) await acceptInvites(store, { personId: person, email: EMAIL[person] });
  const [slack, harper] = await Promise.all([import("./roomSlack"), import("@/lib/org/slackHarper")]);
  const stateOf = (url: string) => new URL(url).searchParams.get("state")!;
  const connect = async (userId = ARA) => {
    const url = await slack.roomSlackAuthorizeUrl({ origin: "http://localhost:3000", roomId: room.id, userId, returnTo: `/career/rooms/${room.slug}/settings` });
    return slack.completeRoomSlackOAuth(admin, { code: "good-code", origin: "http://localhost:3000", state: stateOf(url) });
  };
  return { store, admin, fake, room, slack, harper, stateOf, connect };
}

test("an owner connects Slack to a room; the token is kept encrypted and the state says which room", async () => {
  const { store, admin, room, slack, harper, stateOf, connect } = await setup();
  const api = fakeSlack();
  try {
    assert.deepEqual(await slack.roomSlackStatus(admin, store, room), { available: true, connected: false, teamName: null, channels: [], pickable: null, canCreateChannels: false });
    assert.deepEqual(api.calls, [], "reading the link asks Slack nothing");

    const url = await slack.roomSlackAuthorizeUrl({ origin: "http://localhost:3000", roomId: room.id, userId: ARA, returnTo: `/career/rooms/${room.slug}/settings?tab=1` });
    assert.equal(new URL(url).origin + new URL(url).pathname, "https://slack.com/oauth/v2/authorize");
    assert.equal(new URL(url).searchParams.get("redirect_uri"), "http://localhost:3000/api/org/slack/callback");
    assert.deepEqual(harper.readHarperSlackRoomState(stateOf(url)), { expired: false, returnTo: `/career/rooms/${room.slug}/settings?tab=1`, roomId: room.id, userId: ARA });
    // It returns to a page of the rooms, whatever was asked for; and a workspace's reader does not take a room's state.
    const elsewhere = await slack.roomSlackAuthorizeUrl({ origin: "http://localhost:3000", roomId: room.id, userId: ARA, returnTo: "https://evil.test/career/rooms/x" });
    assert.equal(harper.readHarperSlackRoomState(stateOf(elsewhere))?.returnTo, "/career/rooms");
    assert.throws(() => harper.readHarperSlackStateReturnTo(stateOf(url)));
    assert.equal(harper.readHarperSlackRoomState(`${stateOf(url).split(".")[0]}.forged`), null);

    assert.equal(await connect(), `/career/rooms/${room.slug}/settings`);
    assert.equal(slack.roomSlackReturnPath(`/career/rooms/${room.slug}/settings`, "connected"), `/career/rooms/${room.slug}/settings?slack=connected`);
    const kept = (await store.readFile(`slack/${room.id}`))!.body;
    assert.ok(!kept.includes("xoxb-secret-token"), "the token is not kept as it came");
    assert.equal(harper.decryptHarperSlackToken(JSON.parse(kept).token), "xoxb-secret-token");
    assert.deepEqual(await slack.roomSlackStatus(admin, store, room), { available: true, connected: true, teamName: "Acme", channels: [], pickable: null, canCreateChannels: true });

    // Someone who only reads the room does not connect it, and neither does a code Slack does not know.
    await assert.rejects(connect(CHAN), ConnectionError);
    const again = await slack.roomSlackAuthorizeUrl({ origin: "http://localhost:3000", roomId: room.id, userId: BORA });
    await assert.rejects(slack.completeRoomSlackOAuth(admin, { code: "bad-code", origin: "http://localhost:3000", state: stateOf(again) }), ConnectionError);
    await assert.rejects(slack.completeRoomSlackOAuth(admin, { code: "good-code", origin: "http://localhost:3000", state: "not-a-state" }), /expired/);
  } finally {
    api.restore();
  }
});

test("channels are linked one room at a time, and never one a company's workspace uses", async () => {
  const { store, admin, room, slack, connect } = await setup();
  const api = fakeSlack();
  try {
    await assert.rejects(slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_GENERAL" }), /Connect Slack/);
    await connect();
    const other = await makeRoom(store, { name: "Side project", actorId: BORA });
    await slack.completeRoomSlackOAuth(admin, {
      code: "good-code", origin: "http://localhost:3000",
      state: new URL(await slack.roomSlackAuthorizeUrl({ origin: "http://localhost:3000", roomId: other.id, userId: BORA })).searchParams.get("state")!,
    });
    await slack.addRoomSlackChannel(admin, store, { room: other, actorId: BORA, channelId: "C_HIRING" });

    // What can be picked: not the company's channel, not the other room's.
    assert.deepEqual((await slack.roomSlackStatus(admin, store, room, { pick: true })).pickable, [
      { channelId: "C_GENERAL", channelName: "general", isPrivate: false }, { channelId: "C_SECRET", channelName: "founders", isPrivate: true },
    ]);
    await assert.rejects(slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_HIRING" }), /another room/);
    await assert.rejects(slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_ORG" }), /company/);
    await assert.rejects(slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_GONE" }), /could not be found/);

    api.calls.length = 0;
    await slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_GENERAL" });
    await slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_SECRET" });
    await slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_GENERAL" });
    // Harper joins a public channel itself; a private one it was already invited to.
    assert.deepEqual(api.of("conversations.join").map(call => call.channel), ["C_GENERAL"]);
    assert.ok(api.calls.every(call => call.token === "xoxb-secret-token"));
    // The people in the channel are told what Harper is there for, once per channel.
    assert.deepEqual(api.of("chat.postMessage").map(call => [call.channel, call.text.includes("Acme hiring"), call.text.includes("<@U_HARPER>")]), [["C_GENERAL", true, true], ["C_SECRET", true, true]]);
    assert.deepEqual((await slack.roomSlackStatus(admin, store, room)).channels.map(channel => [channel.channelId, channel.channelName, channel.isPrivate]), [
      ["C_GENERAL", "general", false], ["C_SECRET", "founders", true],
    ]);
    assert.equal((await store.readFile("slack-channels/T_ACME/C_GENERAL"))?.body, room.id);

    // A new channel: made in Slack, linked, and the member who asked is invited to it.
    await assert.rejects(slack.createRoomSlackChannel(admin, store, { room, actorId: ARA, name: "Hiring Room" }), ConnectionError);
    await slack.createRoomSlackChannel(admin, store, { room, actorId: ARA, name: "#acme-hiring-room", email: EMAIL[ARA] });
    assert.deepEqual(api.of("conversations.create").map(call => [call.name, call.is_private]), [["acme-hiring-room", "false"]]);
    assert.deepEqual(api.of("conversations.invite").map(call => [call.channel, call.users]), [["C_NEW", "U_ARA"]]);
    assert.equal((await store.readFile("slack-channels/T_ACME/C_NEW"))?.body, room.id);

    // Taking one away leaves the rest; forgetting Slack leaves nothing, and Slack is not asked to revoke the bot.
    await slack.removeRoomSlackChannel(store, { room, actorId: BORA, channelId: "C_SECRET" });
    assert.equal(await store.readFile("slack-channels/T_ACME/C_SECRET"), null);
    assert.deepEqual((await slack.roomSlackStatus(admin, store, room)).channels.map(channel => channel.channelId), ["C_GENERAL", "C_NEW"]);
    await slack.disconnectRoomSlack(store, { room });
    assert.deepEqual(await slack.roomSlackStatus(admin, store, room), { available: true, connected: false, teamName: null, channels: [], pickable: null, canCreateChannels: false });
    assert.deepEqual((await store.listFiles("slack-channels/T_ACME/")).map(file => [file.path, file.body]), [["slack-channels/T_ACME/C_HIRING", other.id]]);
    assert.equal(await store.readFile(`slack/${room.id}`), null);
    assert.deepEqual(api.of("auth.revoke"), []);
  } finally {
    api.restore();
  }
});

test("news of the room's requests goes to every linked channel, in Slack's marks and with the request's text", async () => {
  const { store, admin, room, slack, connect } = await setup();
  const api = fakeSlack();
  try {
    // A room without Slack: nothing is loaded or called.
    await slack.postRoomNewsToSlack(store, room.id, "Bora said yes.");
    assert.deepEqual(api.calls, []);

    await connect();
    await slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_GENERAL" });
    await slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_SECRET" });
    const request = await makeRequest(store, { home: { kind: "room", id: room.id }, actorId: ARA, slug: "brand-designer" });
    await store.writeFile(requestFile(request.id, SHARE_FILE), "Brand designer for two weeks\n\nRemote, 3M KRW.", null, ARA);
    api.calls.length = 0;
    await slack.postRoomNewsToSlack(store, room.id, [
      "## One person said yes", "**Bora Lee** would like to talk. [Her page](https://example.com/bora)",
      formatCareerInlineUiReference({ type: "share", request: `rooms/${room.slug}/requests/brand-designer/` }),
    ].join("\n"));
    const posted = api.of("chat.postMessage");
    assert.deepEqual(posted.map(call => call.channel), ["C_GENERAL", "C_SECRET"]);
    assert.equal(posted[0].text, "*One person said yes*\n*Bora Lee* would like to talk. <https://example.com/bora|Her page>\n\n> Brand designer for two weeks\n> \n> Remote, 3M KRW.");
    assert.equal(posted[0].thread_ts, undefined);
  } finally {
    api.restore();
  }
});

test("a member who may write is heard when they call @Harper in a linked channel; nobody else is", async () => {
  const { store, admin, fake, room, slack, connect } = await setup();
  const api = fakeSlack();
  try {
    await connect();
    await slack.addRoomSlackChannel(admin, store, { room, actorId: ARA, channelId: "C_GENERAL" });
    const envelope = (user: string, ts: string, text = "<@U_HARPER> 디자이너 요청 어떻게 됐어요? &lt;급함&gt;", channel = "C_GENERAL") =>
      ({ team_id: "T_ACME", event: { type: "app_mention", channel, user, text, ts } });

    // Only an @Harper in a channel linked to a room, and to no company's workspace, is the room's.
    assert.equal(await slack.roomMentionOf(admin, envelope("U_ARA", "1.1", "hi", "C_HIRING")), null);
    assert.equal(await slack.roomMentionOf(admin, { team_id: "T_ACME", event: { type: "message", channel: "C_GENERAL", user: "U_ARA", text: "hi", ts: "1.1" } }), null);
    assert.equal(await slack.roomMentionOf(admin, { team_id: "T_ACME", event: { type: "app_mention", channel: "C_GENERAL", user: "U_ARA", bot_id: "B1", text: "hi", ts: "1.1" } }), null);
    const mention = await slack.roomMentionOf(admin, envelope("U_ARA", "1700000001.000100"));
    assert.deepEqual(mention, { roomId: room.id, teamId: "T_ACME", channelId: "C_GENERAL", userId: "U_ARA", text: "<@U_HARPER> 디자이너 요청 어떻게 됐어요? &lt;급함&gt;", ts: "1700000001.000100", threadTs: null });

    const turns: Array<{ personId: string; locale?: string | null; timeZone?: string | null }> = [];
    let answer: string | null = "두 분께 여쭤봤고, **한 분**이 좋다고 하셨어요.";
    const reply = async (args: { roomId: string; personId: string; locale?: string | null; timeZone?: string | null }): Promise<RoomMessage | null> => {
      turns.push({ personId: args.personId, locale: args.locale, timeZone: args.timeZone });
      return answer === null ? null : store.addRoomMessage({ roomId: args.roomId, authorId: null, body: answer });
    };
    const conversation = async () => (await store.roomMessages(room.id)).map(message => [message.authorId, message.body]);

    // The owner: her words are the room's, Harper answers there and in the Slack thread.
    api.calls.length = 0;
    assert.equal(await slack.takeRoomSlackMention(admin, mention!, reply), "replied");
    assert.deepEqual(await conversation(), [[ARA, "디자이너 요청 어떻게 됐어요? <급함>"], [null, answer]]);
    assert.deepEqual(turns, [{ personId: ARA, locale: "ko", timeZone: "Asia/Seoul" }]);
    assert.deepEqual(api.of("chat.postMessage").map(call => [call.channel, call.thread_ts, call.text]), [["C_GENERAL", "1700000001.000100", "두 분께 여쭤봤고, *한 분*이 좋다고 하셨어요."]]);
    // Slack delivers the same event again: it is taken once.
    assert.equal(await slack.takeRoomSlackMention(admin, mention!, reply), "repeated");
    assert.equal((await conversation()).length, 2);

    // A viewer, and someone who is not in the room: told so to themselves only, and nothing reaches the room.
    api.calls.length = 0;
    assert.equal(await slack.takeRoomSlackMention(admin, (await slack.roomMentionOf(admin, envelope("U_CHAN", "1700000002.000100")))!, reply), "refused");
    assert.equal(await slack.takeRoomSlackMention(admin, (await slack.roomMentionOf(admin, envelope("U_OUT", "1700000003.000100")))!, reply), "refused");
    assert.deepEqual(api.of("chat.postEphemeral").map(call => [call.user, /조회자/.test(call.text), /only to members/.test(call.text)]), [["U_CHAN", true, false], ["U_OUT", false, true]]);
    assert.deepEqual(api.of("chat.postMessage"), []);
    assert.equal((await conversation()).length, 2);
    assert.equal(turns.length, 1);

    // The viewer is made an admin: now they are heard, in the thread they wrote in. Harper may also stay silent.
    await setRoomRole(store, { roomId: room.id, actorId: ARA, personId: CHAN, role: "admin" });
    answer = null;
    const inThread = { ...(await slack.roomMentionOf(admin, { team_id: "T_ACME", event: { type: "app_mention", channel: "C_GENERAL", user: "U_CHAN", text: "<@U_HARPER> 고마워요", ts: "1700000004.000100", thread_ts: "1700000001.000100" } }))! };
    assert.equal(inThread.threadTs, "1700000001.000100");
    assert.equal(await slack.takeRoomSlackMention(admin, inThread, reply), "silent");
    assert.deepEqual((await conversation()).at(-1), [CHAN, "고마워요"]);
    answer = "네.";
    assert.equal(await slack.takeRoomSlackMention(admin, { ...inThread, ts: "1700000005.000100" }, reply), "replied");
    assert.equal(api.of("chat.postMessage").at(-1)?.thread_ts, "1700000001.000100");

    // A company's workspace links the same channel later: from then on the company's Harper answers there.
    fake.tables.company_slack_channels.push({ slack_team_id: "T_ACME", slack_channel_id: "C_GENERAL", company_workspace_id: "w1" });
    assert.equal(await slack.roomMentionOf(admin, envelope("U_ARA", "1700000006.000100")), null);
    fake.tables.company_slack_channels.pop();

    // The room forgets Slack: the channel finds no room, and a mention already on its way does nothing.
    await slack.disconnectRoomSlack(store, { room });
    assert.equal(await slack.roomMentionOf(admin, envelope("U_ARA", "1700000007.000100")), null);
    assert.equal(await slack.takeRoomSlackMention(admin, { ...mention!, ts: "1700000008.000100" }, reply), "not_linked");
  } finally {
    api.restore();
  }
});
