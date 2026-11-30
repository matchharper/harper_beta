import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import { scheduleCareerCompletionEmail } from "@/lib/career/background/replyCompletionEmail";
import { careerReplyInvocationId, changeCareerReplyRequest, readCareerReplyInvocation } from "@/lib/career/background/replyEmailChoice";

const notFound = () => NextResponse.json({ error: "Reply not found" }, { status: 404 });

/** Reads the signed-in person's email choice for one reply. Off unless they turned it on. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const invocationId = careerReplyInvocationId(req.nextUrl.searchParams.get("replyId"));
  if (!invocationId) return NextResponse.json({ error: "replyId is required" }, { status: 400 });
  try {
    const invocation = await readCareerReplyInvocation({ admin: getTalentSupabaseAdmin(), userId: user.id }, invocationId);
    return invocation ? NextResponse.json({ enabled: invocation.request.completionEmail === true }) : notFound();
  } catch (error) {
    console.error("[career-reply-email] could not read", { invocationId, error: String((error as Error)?.message ?? error) });
    return NextResponse.json({ error: "Could not read" }, { status: 500 });
  }
}

/** Turns the email for an unseen finished reply on or off. */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { replyId?: unknown; enabled?: unknown } | null;
  const invocationId = careerReplyInvocationId(body?.replyId);
  if (!invocationId || typeof body?.enabled !== "boolean")
    return NextResponse.json({ error: "replyId and enabled are required" }, { status: 400 });
  const enabled = body.enabled;
  try {
    const owner = { admin: getTalentSupabaseAdmin(), userId: user.id };
    const saved = await changeCareerReplyRequest(owner, invocationId, request => ({ ...request, completionEmail: enabled }));
    if (!saved) return notFound();
    // The reply can finish while they press the switch.
    if (enabled) await scheduleCareerCompletionEmail(owner, invocationId, "switched_on");
    return NextResponse.json({ enabled });
  } catch (error) {
    console.error("[career-reply-email] could not save", { invocationId, error: String((error as Error)?.message ?? error) });
    return NextResponse.json({ error: "Could not save" }, { status: 500 });
  }
}
