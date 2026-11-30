import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOpsMetricSnapshotQuery } from "@/hooks/ops/useOpsMetricSnapshotQuery";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type { OpsTalentMetricInterval } from "@/lib/ops/talentMetrics";
import type {
  OpsMetricAnnotation,
  OpsMetricAnnotationInput,
  TalentHealthResponse,
} from "@/lib/ops/talentHealth";

/** A preset (`count` units ending today) or fixed dates. */
export type TalentHealthPeriod =
  | { count: number; type: "preset" }
  | { from: string; to: string; type: "custom" };

export function useOpsTalentHealth(
  enabled: boolean,
  args: { excludedEmails: string[]; interval: OpsTalentMetricInterval; period: TalentHealthPeriod }
) {
  const params = new URLSearchParams({ interval: args.interval });
  if (args.period.type === "preset") {
    params.set("count", String(args.period.count));
  } else {
    params.set("from", args.period.from);
    params.set("to", args.period.to);
  }
  for (const value of args.excludedEmails) params.append("excludedEmail", value);
  return useOpsMetricSnapshotQuery<TalentHealthResponse>({
    enabled,
    params,
    path: "/api/internal/ops/metrics/health",
    queryKey: ["ops-talent-health", params.toString()],
  });
}

const ANNOTATIONS_PATH = "/api/internal/ops/metrics/annotations";
const ANNOTATIONS_KEY = ["ops-metric-annotations", "talent"];

export function useOpsMetricAnnotations(enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    enabled,
    queryFn: () =>
      fetchWithInternalAuth<{ annotations: OpsMetricAnnotation[] }>(ANNOTATIONS_PATH).then(
        (payload) => payload.annotations
      ),
    queryKey: ANNOTATIONS_KEY,
    retry: false,
    staleTime: 60 * 1_000,
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ANNOTATIONS_KEY });
  const send = (method: "POST" | "PATCH", body: unknown) =>
    fetchWithInternalAuth(ANNOTATIONS_PATH, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method,
    });
  const create = useMutation({
    mutationFn: (input: OpsMetricAnnotationInput) => send("POST", input),
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: (input: Partial<OpsMetricAnnotationInput> & { id: string }) => send("PATCH", input),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      fetchWithInternalAuth(`${ANNOTATIONS_PATH}?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });
  return { create, query, remove, update };
}
