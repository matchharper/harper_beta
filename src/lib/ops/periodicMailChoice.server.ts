import "server-only";

import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import type { PeriodicMailChoiceResponse } from "@/lib/ops/periodicMailChoice";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { UPDATE_METRICS_EMAILS_SQL } from "@/lib/ops/updateMetrics.sql";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * /ops/metrics/periodic-contact '메일 선택지 버튼': /ops/update-metrics의 같은 줄과 같은 집계(UPDATE_METRICS_EMAILS_SQL)를
 * KST 날짜 [from, to]에 대해 읽는다.
 */
export async function fetchPeriodicMailChoice(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
}): Promise<PeriodicMailChoiceResponse> {
  const excludedEmails = Array.from(
    new Set(
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const startMs = Date.parse(`${args.from}T00:00:00Z`) - KST_OFFSET_MS;
  const endMs = Math.min(Date.parse(`${args.to}T00:00:00Z`) - KST_OFFSET_MS + DAY_MS, Date.now());
  const days = await readOnly<PeriodicMailChoiceResponse["days"][number]>(UPDATE_METRICS_EMAILS_SQL, [
    new Date(startMs).toISOString(),
    new Date(endMs).toISOString(),
    excludedEmails,
  ]);
  return { days, filters: { from: args.from, to: args.to } };
}
