import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import {
  SIGNUP_FUNNEL_MAX_DAYS,
  SIGNUP_FUNNEL_PRESET_WEEKS,
  signupFunnelPresetRange,
} from "@/lib/ops/signupFunnel";
import { fetchSignupFunnel } from "@/lib/ops/signupFunnel.server";
import { parseOpsTalentMetricsRange } from "@/lib/ops/talentMetricsServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * /ops/metrics/funnel. `weeks` asks for the last N weeks ending today (a preset: the snapshot rolls with the date);
 * otherwise `from` and `to` are fixed KST dates.
 */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const excludedEmails = params.getAll("excludedEmail");
    const weeks = Number(params.get("weeks"));
    let rangeKey: string;
    let resolve: () => { from: string; to: string };
    if (SIGNUP_FUNNEL_PRESET_WEEKS.includes(weeks)) {
      rangeKey = `last${weeks}w`;
      resolve = () => signupFunnelPresetRange(weeks);
    } else {
      const from = params.get("from") ?? "";
      const to = params.get("to") ?? "";
      if (!from || !to) {
        return NextResponse.json({ error: "조회 기간이 필요합니다." }, { status: 400 });
      }
      const range = parseOpsTalentMetricsRange(from, to);
      const days = (Date.parse(range.to) - Date.parse(range.from)) / DAY_MS + 1;
      if (days > SIGNUP_FUNNEL_MAX_DAYS) {
        return NextResponse.json(
          { error: `조회 기간은 최대 ${SIGNUP_FUNNEL_MAX_DAYS}일까지 가능합니다.` },
          { status: 400 }
        );
      }
      rangeKey = `${range.from}~${range.to}`;
      resolve = () => range;
    }
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () => fetchSignupFunnel({ excludedEmails, ...resolve() }),
        force: params.get("refresh") === "1",
        // v3: rows carry the entry path (e) and the response the visits before signup (pre).
        key: `signup-funnel-v3:${rangeKey}:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load signup funnel");
  }
}
