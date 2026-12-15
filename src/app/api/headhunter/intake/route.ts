import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createHeadhunterIntake } from "@/lib/headhunter/intake.server";

export const runtime = "nodejs";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** 접속지를 그대로 적지 않고 해시로 둔다: 같은 곳에서 온 제출을 세는 데만 쓴다. */
function clientIpHash(req: NextRequest): string | null {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "";
  return ip ? createHash("sha256").update(`headhunter-intake:${ip}`).digest("hex").slice(0, 32) : null;
}

/** /hire의 요청 제출. 확인 링크를 메일로 보내고, 링크를 눌러야 건이 열린다(lib/headhunter/intake.server.ts). */
export async function POST(req: NextRequest) {
  let input: Record<string, unknown>;
  try {
    input = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const result = await createHeadhunterIntake({
      name: text(input.name), email: text(input.email), company: text(input.company), request: text(input.request),
      ipHash: clientIpHash(req), localId: text(input.visitorId).slice(0, 120) || null,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === "too_many_requests" ? 429 : 400 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[headhunter/intake] failed", error);
    return NextResponse.json({ error: "delivery_failed" }, { status: 502 });
  }
}
