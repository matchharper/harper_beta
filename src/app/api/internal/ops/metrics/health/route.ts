import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalApiUser,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { opsMetricExclusionKey } from "@/lib/ops/metricSnapshots";
import { readOpsMetricSnapshotForRoute } from "@/lib/ops/metricSnapshots.server";
import type { OpsTalentMetricInterval } from "@/lib/ops/talentMetrics";
import { TALENT_HEALTH_PRESETS, talentHealthPresetRange } from "@/lib/ops/talentHealth";
import { fetchTalentHealth } from "@/lib/ops/talentHealth.server";
import { parseOpsTalentMetricsRange } from "@/lib/ops/talentMetricsServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function readInterval(value: string | null): OpsTalentMetricInterval {
  if (value === "day" || value === "month") return value;
  return "week";
}

/**
 * /ops/metrics. `count` asks for the last N units ending today (a preset: the snapshot rolls with the date);
 * otherwise `from` and `to` are fixed dates.
 */
export async function GET(req: NextRequest) {
  try {
    await requireInternalApiUser(req);
    const params = req.nextUrl.searchParams;
    const interval = readInterval(params.get("interval"));
    const excludedEmails = params.getAll("excludedEmail");
    const count = Number(params.get("count"));
    const preset = TALENT_HEALTH_PRESETS[interval].includes(count) ? count : null;
    let rangeKey: string;
    let resolve: () => { from: string; to: string };
    if (preset) {
      rangeKey = `last${preset}`;
      resolve = () => talentHealthPresetRange(interval, preset);
    } else {
      const from = params.get("from") ?? "";
      const to = params.get("to") ?? "";
      if (!from || !to) {
        return NextResponse.json({ error: "조회 기간이 필요합니다." }, { status: 400 });
      }
      const range = parseOpsTalentMetricsRange(from, to);
      rangeKey = `${range.from}~${range.to}`;
      resolve = () => range;
    }
    return NextResponse.json(
      await readOpsMetricSnapshotForRoute({
        compute: () => fetchTalentHealth({ excludedEmails, interval, ...resolve() }),
        force: params.get("refresh") === "1",
        key: `talent-health:${interval}:${rangeKey}:${opsMetricExclusionKey(excludedEmails)}`,
      })
    );
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to load talent metrics");
  }
}
