import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import { fetchPeriodicCadenceMetrics } from "@/lib/ops/periodicCadenceMetrics.server";
import {
  PERIODIC_MAIL_PRESET_DAYS,
  isPeriodicMailDateRange,
  periodicMailPresetRange,
} from "@/lib/ops/periodicMailMetrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * /ops/metrics/periodic-contact "주기 조절". 기간은 위 섹션과 같다: `days`는 오늘까지 최근 N일, 달력으로 고른 기간은
 * `from`·`to`(KST 날짜, 둘 다 포함).
 */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const from = params.get("from");
    const to = params.get("to");
    const days = Number(params.get("days"));
    const custom = isPeriodicMailDateRange(from, to);
    if (!custom && !(PERIODIC_MAIL_PRESET_DAYS as readonly number[]).includes(days)) {
      return NextResponse.json(
        { error: `기간은 ${PERIODIC_MAIL_PRESET_DAYS.join("·")}일 중 하나이거나 from·to 날짜여야 합니다.` },
        { status: 400 }
      );
    }
    const range = custom ? { from, to: to! } : periodicMailPresetRange(days);
    const excludedEmails = params.getAll("excludedEmail");
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () => fetchPeriodicCadenceMetrics({ excludedEmails, ...range }),
        force: params.get("refresh") === "1",
        key: `periodic-cadence-v2:${custom ? `${range.from}_${range.to}` : `last${days}d`}:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic cadence metrics");
  }
}
