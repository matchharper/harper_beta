import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { fetchPeriodicCadencePerson } from "@/lib/ops/periodicCadenceMetrics.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 주기를 바꾼 사람 한 명의 그때 앞뒤 띠. 펼칠 때 한 번 읽고 스냅샷은 두지 않는다. */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const userId = req.nextUrl.searchParams.get("userId") ?? "";
    const at = req.nextUrl.searchParams.get("at") ?? "";
    if (!UUID.test(userId) || Number.isNaN(Date.parse(at))) {
      return NextResponse.json({ error: "userId와 at이 필요합니다." }, { status: 400 });
    }
    return NextResponse.json(await fetchPeriodicCadencePerson({ at, userId }));
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic cadence person");
  }
}
