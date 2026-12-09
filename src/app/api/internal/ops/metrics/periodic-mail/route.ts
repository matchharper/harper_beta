import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import {
  PERIODIC_MAIL_PRESET_DAYS,
  periodicMailPresetRange,
} from "@/lib/ops/periodicMailMetrics";
import { fetchPeriodicMailMetrics } from "@/lib/ops/periodicMailMetrics.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** /ops/metrics/archived의 "정기 실행과 메일". `days`는 오늘까지 최근 N일(스냅샷이 날짜와 함께 굴러간다). */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const days = Number(params.get("days"));
    if (!(PERIODIC_MAIL_PRESET_DAYS as readonly number[]).includes(days)) {
      return NextResponse.json(
        { error: `기간은 ${PERIODIC_MAIL_PRESET_DAYS.join("·")}일 중 하나입니다.` },
        { status: 400 }
      );
    }
    const excludedEmails = params.getAll("excludedEmail");
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () => fetchPeriodicMailMetrics({ excludedEmails, ...periodicMailPresetRange(days) }),
        force: params.get("refresh") === "1",
        key: `periodic-mail-v2:last${days}d:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic mail metrics");
  }
}
