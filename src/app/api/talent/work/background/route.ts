import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { setCareerBackgroundWorkEmail, stopCareerBackgroundWork } from "@/lib/career/backgroundWork/server";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("stop"), conversationId: z.string().uuid(), workId: z.string().uuid() }),
  z.object({ action: z.literal("email"), conversationId: z.string().uuid(), workId: z.string().uuid(), enabled: z.boolean() }),
]);

/** The background tab's controls: stop the work, or be emailed when it finishes. */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const admin = getTalentSupabaseAdmin();
  const { conversationId, workId } = parsed.data;
  const owned = await admin.from("talent_conversations").select("id").eq("user_id", user.id).eq("id", conversationId).maybeSingle();
  if (owned.error) return NextResponse.json({ error: "Conversation unavailable" }, { status: 503 });
  if (!owned.data) return NextResponse.json({ error: "Conversation unavailable" }, { status: 404 });
  const scope = { admin, userId: user.id, conversationId };
  try {
    if (parsed.data.action === "stop") {
      const work = await stopCareerBackgroundWork(scope, workId);
      return NextResponse.json({ status: work.status });
    }
    const saved = await setCareerBackgroundWorkEmail(scope, workId, parsed.data.enabled);
    return saved ? NextResponse.json(saved) : NextResponse.json({ error: "Work unavailable" }, { status: 404 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[career-work] Background control failed", { workId, action: parsed.data.action, error: message });
    return NextResponse.json({ error: message.startsWith("Work unavailable") ? "Work unavailable" : "Could not change the work" },
      { status: message.startsWith("Work unavailable") ? 404 : 500 });
  }
}
