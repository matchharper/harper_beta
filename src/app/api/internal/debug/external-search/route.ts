import { NextRequest, NextResponse } from "next/server";
import {
  InternalApiError,
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { searchFitOptions } from "@/lib/ops/externalFitPlaygroundServer";
import { runSearchOpportunitiesDebug } from "@/lib/ops/searchOpportunitiesDebug";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

function json(data: unknown) {
  return NextResponse.json(data, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
function failure(error: unknown) {
  const response = toInternalApiErrorResponse(
    error,
    "검색하지 못했습니다."
  );
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const query = (req.nextUrl.searchParams.get("q") ?? "").trim();
    if (query.length > 120)
      throw new InternalApiError(400, "검색어는 120자까지 입력하세요.");
    return json(await searchFitOptions("talents", query, 0));
  } catch (error) {
    return failure(error);
  }
}
export async function POST(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    return json(
      await runSearchOpportunitiesDebug(await req.json().catch(() => null))
    );
  } catch (error) {
    return failure(error);
  }
}
