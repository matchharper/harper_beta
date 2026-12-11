import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import {
  PERIODIC_CONTACT_MIX_PRESET_DAYS,
  periodicContactMixRange,
} from "@/lib/ops/periodicContactMix";
import { fetchPeriodicContactMix } from "@/lib/ops/periodicContactMix.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** /ops/metrics/periodic-contact "메일 갈래". `days`는 오늘(KST)까지 최근 N일이다. */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const days = Number(params.get("days"));
    if (!(PERIODIC_CONTACT_MIX_PRESET_DAYS as readonly number[]).includes(days)) {
      return NextResponse.json(
        { error: `기간은 ${PERIODIC_CONTACT_MIX_PRESET_DAYS.join("·")}일 중 하나여야 합니다.` },
        { status: 400 }
      );
    }
    const excludedEmails = params.getAll("excludedEmail");
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () => fetchPeriodicContactMix({ excludedEmails, ...periodicContactMixRange(days) }),
        force: params.get("refresh") === "1",
        key: `periodic-contact-mix-v1:last${days}d:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic contact mix");
  }
}
