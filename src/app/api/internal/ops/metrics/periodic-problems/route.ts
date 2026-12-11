import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import {
  PERIODIC_MAIL_PRESET_DAYS,
  isPeriodicMailDateRange,
  periodicMailPresetRange,
} from "@/lib/ops/periodicMailMetrics";
import { fetchPeriodicProblems } from "@/lib/ops/periodicProblems.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** /ops/metrics/periodic-contact "문제 상황". 기간은 정기 실행 지표와 같은 방식(최근 N일 또는 from·to)으로 받는다. */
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
    const result = await readOpsMetricSnapshotForRoute({
      compute: (previous) => fetchPeriodicProblems({ excludedEmails, previous, ...range }),
      force: params.get("refresh") === "1",
      key: `periodic-problems-v2:${custom ? `${range.from}_${range.to}` : `last${days}d`}:${opsMetricExclusionKey(excludedEmails)}`,
    });
    // 다시 만든 후보 fit은 다음 집계가 이어 쓰려고 저장만 하고 화면에는 보내지 않는다.
    if ("strongFits" in result) {
      const { strongFits: _kept, ...shown } = result;
      return NextResponse.json(shown);
    }
    return NextResponse.json(result);
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic problems");
  }
}
