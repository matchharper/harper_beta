import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import { opsTalentMetricsSnapshotRange } from "@/lib/ops/talentMetrics";
import { parseOpsTalentMetricsRange } from "@/lib/ops/talentMetricsServer";
import { fetchOpsUpdateMetrics } from "@/lib/ops/updateMetrics.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** 배포 후 실험중인 지표: daily values over the chosen range (the screen adds them into weeks). */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const from = req.nextUrl.searchParams.get("from") ?? "";
    const to = req.nextUrl.searchParams.get("to") ?? "";
    if (!from || !to) {
      return NextResponse.json(
        { error: "조회 시작일과 종료일이 필요합니다." },
        { status: 400 }
      );
    }
    const excludedEmails = req.nextUrl.searchParams.getAll("excludedEmail");
    // A quick range is kept as "the last N days", so a later day starts from the saved result.
    const range = opsTalentMetricsSnapshotRange(parseOpsTalentMetricsRange(from, to));
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () =>
          fetchOpsUpdateMetrics({ excludedEmails, ...range.resolve(Date.now()) }),
        force: req.nextUrl.searchParams.get("refresh") === "1",
        // v5 adds the 추천·지원 소요시간 rows (recommendation replies, apply requests); v6 the Userflow rows (signup
        // paths, login screens, Ashley mail clicks) and leaves members out of the landing rows, and the Google 채용 검색
        // 노출 rows; v7 the 둘러보기 rows and its 카드별 table. Old snapshots lack them. v9 (12/10) the /jobs 공고 카드
        // 가입 row, and the 로그인 and 앱 안 rows counted anew (the login screens landing-only, the card's screens in the
        // in-app row): a v8 result would show their old numbers under the new hints. v12 (12/11) the 둘러보기
        // 시작하기·전체 보기 people in place of its step rates, together with the v9 rows: v9~v11 results hold only
        // one of the two. v13 (12/16) the 정기 메일 rows.
        key: `update-metrics:v13:${range.key}:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load update metrics");
  }
}
