import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import { fetchPeriodicUnmailedCandidates } from "@/lib/ops/periodicUnmailedCandidates.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * /ops/metrics/periodic-contact "메일을 받지 않은 사람": 최근 72시간 메일 없이 끝난 정기 실행이 입력으로 받은 기본 후보.
 * 기간은 화면 기간과 상관없이 지금부터 거꾸로 72시간이다.
 */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const excludedEmails = params.getAll("excludedEmail");
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: (previous) => fetchPeriodicUnmailedCandidates({ excludedEmails, previous }),
        force: params.get("refresh") === "1",
        key: `periodic-unmailed-candidates-v1:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load periodic unmailed candidates");
  }
}
