import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import { fetchPeriodicMailChoice } from "@/lib/ops/periodicMailChoice.server";
import { isPeriodicMailDateRange } from "@/lib/ops/periodicMailMetrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** /ops/metrics/periodic-contact '메일 선택지 버튼'. 기간은 위 섹션이 읽은 `from`·`to`(KST 날짜, 둘 다 포함)다. */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const from = params.get("from");
    const to = params.get("to");
    if (!isPeriodicMailDateRange(from, to)) {
      return NextResponse.json({ error: "from·to 날짜가 필요합니다." }, { status: 400 });
    }
    const excludedEmails = params.getAll("excludedEmail");
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () => fetchPeriodicMailChoice({ excludedEmails, from, to: to! }),
        force: params.get("refresh") === "1",
        key: `periodic-mail-choice-v2:${from}_${to}:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic mail choice metrics");
  }
}
