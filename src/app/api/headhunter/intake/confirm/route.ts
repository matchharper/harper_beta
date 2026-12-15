import { NextRequest, NextResponse } from "next/server";
import { confirmHeadhunterIntake } from "@/lib/headhunter/intake.server";

export const runtime = "nodejs";

/**
 * 확인 메일의 링크(/hire/confirm)에서 버튼을 누르면 온다. 링크를 여는 것만으로는 건을 열지 않는다: 메일을 훑는
 * 보안 프로그램이 링크를 먼저 열어 보기 때문이다.
 */
export async function POST(req: NextRequest) {
  const input = (await req.json().catch(() => ({}))) as { token?: unknown };
  const token = typeof input.token === "string" ? input.token.trim().toLowerCase() : "";
  try {
    const result = await confirmHeadhunterIntake(token);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === "expired" ? 410 : 404 });
    return NextResponse.json({ ok: true, company: result.company, email: result.email });
  } catch (error) {
    console.error("[headhunter/intake/confirm] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
