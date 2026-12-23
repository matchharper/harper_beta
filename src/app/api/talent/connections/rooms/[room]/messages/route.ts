import { after, NextRequest, NextResponse } from "next/server";
import { runRoomReply } from "@/lib/career/harper/roomTurn";
import { ConnectionError } from "@/lib/connections/requests";
import { namedMessages, screenRoomMessages, screenSession, writerRoom } from "@/lib/connections/screens";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

/** Harper's reply runs after the response is sent; a reply with several tool calls takes a while. */
export const maxDuration = 300;

type Context = { params: Promise<{ room: string }> };

/** The room's conversation, oldest first; `?after=<message id>` returns only what came later. */
export async function GET(req: NextRequest, context: Context) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const session = await screenSession(getTalentSupabaseAdmin(), user.id);
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const slug = decodeURIComponent((await context.params).room);
    return NextResponse.json({ messages: await screenRoomMessages(session, slug, req.nextUrl.searchParams.get("after") ?? undefined) });
  } catch (error) {
    if (error instanceof ConnectionError) return NextResponse.json({ error: error.message }, { status: 404 });
    throw error;
  }
}

/** A member's message. It is stored and returned at once; Harper's reply, if any, arrives as a later message. */
export async function POST(req: NextRequest, context: Context) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getTalentSupabaseAdmin();
  const session = await screenSession(admin, user.id);
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const input = (await req.json()) as { body?: unknown; locale?: unknown; timeZone?: unknown };
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!body) return NextResponse.json({ error: "A message needs words." }, { status: 400 });
  // Speaking in a room is how its Harper is asked to act, so a viewer reads the conversation and does not write in it.
  const room = await writerRoom(session, decodeURIComponent((await context.params).room)).catch(error => {
    if (error instanceof ConnectionError) return null;
    throw error;
  });
  if (!room) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const message = await session.store.addRoomMessage({ roomId: room.id, authorId: user.id, body });
  after(() => runRoomReply({
    admin, roomId: room.id, personId: user.id,
    locale: typeof input.locale === "string" ? input.locale : null,
    timeZone: typeof input.timeZone === "string" ? input.timeZone : null,
  }));
  return NextResponse.json({ message: (await namedMessages(session, [message]))[0] });
}
