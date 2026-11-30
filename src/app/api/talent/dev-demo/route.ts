import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { careerDemoAccount, type CareerDemoAction } from "@/lib/career/demo/demoContract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Local demo only: replays fixtures captured from real runs of this account.
export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const account = careerDemoAccount(user);
  if (!account) {
    return NextResponse.json({ error: "데모 계정에서만 쓸 수 있어요." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as { action?: CareerDemoAction };
  try {
    switch (body.action) {
      case "status": {
        const { readCareerDemoStatus } = await import("@/lib/career/demo/demoFixtures.server");
        return NextResponse.json({ ok: true, status: await readCareerDemoStatus() });
      }
      case "reset": {
        const { resetCareerDemo } = await import("@/lib/career/demo/demoReset.server");
        return NextResponse.json({ ok: true, result: await resetCareerDemo(account) });
      }
      case "skip_recommendation": {
        const { skipCareerDemoRecommendation } = await import("@/lib/career/demo/demoRecommendation.server");
        return NextResponse.json({ ok: true, result: await skipCareerDemoRecommendation(account.id) });
      }
      case "finish_application": {
        const { finishCareerDemoApplication } = await import("@/lib/career/demo/demoApplication.server");
        return NextResponse.json({ ok: true, result: await finishCareerDemoApplication(account, req.nextUrl.origin) });
      }
      default:
        return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch (error) {
    console.error("[career-demo]", body.action, error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "데모 작업에 실패했어요." },
      { status: 500 }
    );
  }
}
