import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { fetchCareerThemeAb } from "@/lib/ops/careerThemeExperiment.server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    return NextResponse.json(
      await fetchCareerThemeAb({ excludedEmails: req.nextUrl.searchParams.getAll("exclude") })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load the Career theme A/B");
  }
}
