import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";

type DeviceBody = { token?: unknown; platform?: unknown; open?: unknown };

const readToken = (body: DeviceBody | null) =>
  typeof body?.token === "string" ? body.token.trim() : "";

/**
 * The Harper app reports its push token and whether it is open. Harper's chat
 * messages are pushed to the phone only while the app is closed.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as DeviceBody | null;
  const token = readToken(body);
  if (!token) return NextResponse.json({ error: "token is required" }, { status: 400 });
  // Not yet in the generated database types.
  const devices = (getTalentSupabaseAdmin() as any).from("career_app_devices");
  const now = new Date().toISOString();
  const { error } =
    body?.open === false
      ? await devices.update({ closed_at: now }).eq("push_token", token).eq("user_id", user.id)
      : await devices.upsert(
          {
            push_token: token,
            user_id: user.id,
            platform: typeof body?.platform === "string" ? body.platform : null,
            seen_at: now,
            closed_at: null,
          },
          { onConflict: "push_token" }
        );
  if (error) {
    console.error("[career-app-device] could not record", { error: error.message });
    return NextResponse.json({ error: "Could not record" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

/** Signing out of the app stops its notifications. */
export async function DELETE(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const token = readToken((await req.json().catch(() => null)) as DeviceBody | null);
  if (!token) return NextResponse.json({ error: "token is required" }, { status: 400 });
  const { error } = await (getTalentSupabaseAdmin() as any)
    .from("career_app_devices")
    .delete()
    .eq("push_token", token)
    .eq("user_id", user.id);
  if (error) {
    console.error("[career-app-device] could not remove", { error: error.message });
    return NextResponse.json({ error: "Could not remove" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
