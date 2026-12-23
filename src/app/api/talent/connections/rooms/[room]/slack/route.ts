import { NextRequest, NextResponse } from "next/server";
import { ConnectionError } from "@/lib/connections/requests";
import { roomBySlug } from "@/lib/connections/rooms";
import {
  addRoomSlackChannel, createRoomSlackChannel, disconnectRoomSlack, removeRoomSlackChannel, roomSlackAuthorizeUrl, roomSlackStatus,
} from "@/lib/connections/roomSlack";
import { screenSession, writerRoom } from "@/lib/connections/screens";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

type Context = { params: Promise<{ room: string }> };

type Input =
  /** `returnTo`: the page of the room that Slack's install comes back to. */
  | { action: "connect"; returnTo?: string }
  | { action: "add_channel"; channelId: string }
  | { action: "create_channel"; name: string }
  | { action: "remove_channel"; channelId: string };

async function open(req: NextRequest, context: Context) {
  const user = await getRequestUser(req);
  if (!user) return { failed: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const admin = getTalentSupabaseAdmin();
  const session = await screenSession(admin, user.id);
  if (!session) return { failed: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { user, admin, session, slug: decodeURIComponent((await context.params).room) };
}

const refused = (error: unknown) => {
  if (error instanceof ConnectionError) return NextResponse.json({ error: error.message }, { status: 409 });
  throw error;
};

/**
 * The room's link to Slack, as any member sees it. `?pick=1` also lists the channels that can be linked, which asks
 * Slack; without it nothing outside is called.
 */
export async function GET(req: NextRequest, context: Context) {
  const at = await open(req, context);
  if ("failed" in at) return at.failed;
  const room = await roomBySlug(at.session.store, at.user.id, at.slug);
  if (!room) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    return NextResponse.json(await roomSlackStatus(at.admin, at.session.store, room, { pick: req.nextUrl.searchParams.get("pick") === "1" }));
  } catch (error) {
    return refused(error);
  }
}

/** A change to the link, by an owner or admin of the room. `connect` answers with where Slack's install page is; the rest with the link as it is now. */
export async function POST(req: NextRequest, context: Context) {
  const at = await open(req, context);
  if ("failed" in at) return at.failed;
  const { admin, session, user } = at;
  try {
    const room = await writerRoom(session, at.slug);
    const input = (await req.json()) as Input;
    if (input.action === "connect")
      return NextResponse.json({ authorizeUrl: await roomSlackAuthorizeUrl({ origin: req.nextUrl.origin, roomId: room.id, userId: user.id, returnTo: input.returnTo }) });
    if (input.action === "add_channel") await addRoomSlackChannel(admin, session.store, { room, actorId: user.id, channelId: String(input.channelId ?? "") });
    else if (input.action === "create_channel") await createRoomSlackChannel(admin, session.store, { room, actorId: user.id, name: String(input.name ?? ""), email: user.email });
    else if (input.action === "remove_channel") await removeRoomSlackChannel(session.store, { room, actorId: user.id, channelId: String(input.channelId ?? "") });
    else throw new ConnectionError("That is not something a room's link to Slack does.");
    return NextResponse.json(await roomSlackStatus(admin, session.store, room));
  } catch (error) {
    return refused(error);
  }
}

/** The room forgets Slack: its channels and the access it kept. */
export async function DELETE(req: NextRequest, context: Context) {
  const at = await open(req, context);
  if ("failed" in at) return at.failed;
  try {
    const room = await writerRoom(at.session, at.slug);
    await disconnectRoomSlack(at.session.store, { room });
    return NextResponse.json(await roomSlackStatus(at.admin, at.session.store, room));
  } catch (error) {
    return refused(error);
  }
}
