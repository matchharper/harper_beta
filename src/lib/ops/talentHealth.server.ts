import "server-only";

import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import type { OpsTalentMetricInterval } from "@/lib/ops/talentMetrics";
import {
  buildTalentHealth,
  type TalentHealthActivityRow,
  type TalentHealthApplicationRow,
  type TalentHealthResponse,
  type TalentHealthSeriesRow,
} from "@/lib/ops/talentHealth";
import {
  TALENT_HEALTH_ACTIVITY_SQL,
  TALENT_HEALTH_APPLICATIONS_SQL,
  TALENT_HEALTH_PENDING_SQL,
  TALENT_HEALTH_SERIES_SQL,
} from "@/lib/ops/talentHealth.sql";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { parseOpsTalentMetricsRange } from "@/lib/ops/talentMetricsServer";

export async function fetchTalentHealth(args: {
  excludedEmails?: string[];
  from: string;
  interval: OpsTalentMetricInterval;
  to: string;
}): Promise<TalentHealthResponse> {
  const range = parseOpsTalentMetricsRange(args.from, args.to);
  const excludedEmails = Array.from(
    new Set(
      // Test accounts never count as talents.
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const generatedAt = new Date();
  const period = [range.from, range.to, args.interval, excludedEmails];
  const [series, activity, applications, pending] = await Promise.all([
    readOnly<TalentHealthSeriesRow>(TALENT_HEALTH_SERIES_SQL, period),
    readOnly<TalentHealthActivityRow>(TALENT_HEALTH_ACTIVITY_SQL, period),
    readOnly<TalentHealthApplicationRow>(TALENT_HEALTH_APPLICATIONS_SQL, [excludedEmails]),
    readOnly<{ since: string }>(TALENT_HEALTH_PENDING_SQL, [excludedEmails]),
  ]);
  return buildTalentHealth({
    activity,
    applications,
    filters: { from: range.from, interval: args.interval, to: range.to },
    generatedAt,
    pending,
    series,
  });
}
