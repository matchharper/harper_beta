import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import {
  isOpsMetricSnapshotPending,
  OPS_METRIC_SNAPSHOT_POLL_MS,
  opsMetricSnapshotPollInterval,
  type OpsMetricSnapshotPending,
  type WithOpsMetricSnapshot,
} from "@/lib/ops/metricSnapshots";

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true }
    );
  });
}

/** Asks for a snapshot view until its first computation is saved; `refresh` only goes with the first ask. */
export async function fetchOpsMetricSnapshot<T>(path: string, params: URLSearchParams, signal: AbortSignal) {
  const search = new URLSearchParams(params);
  for (;;) {
    const result = await fetchWithInternalAuth<WithOpsMetricSnapshot<T> | OpsMetricSnapshotPending>(
      `${path}?${search.toString()}`,
      { signal }
    );
    if (!isOpsMetricSnapshotPending(result)) return result;
    search.delete("refresh");
    await wait(OPS_METRIC_SNAPSHOT_POLL_MS, signal);
  }
}

/**
 * A metrics view served from its last snapshot. While the server recomputes it the query keeps asking, and
 * `refresh` asks the server to recompute now. A view without a snapshot yet stays loading until its first one is
 * saved.
 */
export function useOpsMetricSnapshotQuery<T>(args: {
  enabled: boolean;
  params: URLSearchParams;
  path: string;
  queryKey: readonly unknown[];
}) {
  const forceRef = useRef(false);
  const query = useQuery({
    queryKey: args.queryKey,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams(args.params);
      if (forceRef.current) {
        forceRef.current = false;
        params.set("refresh", "1");
      }
      return fetchOpsMetricSnapshot<T>(args.path, params, signal);
    },
    enabled: args.enabled,
    gcTime: 15 * 60 * 1_000,
    placeholderData: (previousData) => previousData,
    refetchInterval: (current) => opsMetricSnapshotPollInterval(current.state.data),
    retry: false,
    staleTime: 2 * 60 * 1_000,
  });
  const refresh = () => {
    forceRef.current = true;
    return query.refetch();
  };
  return { ...query, refresh };
}
