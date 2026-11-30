import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { CAREER_APPLICATION_DROP_MESSAGE_TYPE } from "@/lib/career/applicationProgress/build";

const Body = z.object({
  conversationId: z.string().uuid(),
  /** The panel row's id: a role id, or an opportunity id when the application has no role. */
  applicationId: z.string().trim().min(1).max(200),
});

/**
 * The person drops an application from the progress panel above the composer ("그만두기"). Saved as a hidden message
 * of the conversation, like a Stop's record; the panel leaves the application out until something follows for it
 * (applicationProgress/build.ts, drops). Nothing is sent to the company and no Harper turn starts.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "conversationId and applicationId are required" }, { status: 400 });
  const { conversationId, applicationId } = body.data;
  const admin = getTalentSupabaseAdmin();
  const owned = await admin.from("talent_conversations").select("id")
    .eq("id", conversationId).eq("user_id", user.id).maybeSingle();
  if (owned.error) return NextResponse.json({ error: "Conversation unavailable" }, { status: 503 });
  if (!owned.data) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  const saved = await admin.from("talent_messages").insert({
    user_id: user.id, conversation_id: conversationId, role: "user",
    message_type: CAREER_APPLICATION_DROP_MESSAGE_TYPE, content: "",
    payload: { hidden: true, applicationId },
  });
  if (saved.error) return NextResponse.json({ error: "Could not save" }, { status: 503 });
  return NextResponse.json({ ok: true });
}
