import dynamic from "next/dynamic";
import Head from "next/head";
import OpsShell from "@/components/ops/OpsShell";
import OpsTalentMetricsWorkspace from "@/components/ops/metrics/OpsTalentMetricsWorkspace";

const OpsPeriodicMailMetrics = dynamic(
  () => import("@/components/ops/metrics/OpsPeriodicMailMetrics"),
  { ssr: false }
);

/** The Talent 지표 page before the 11/25 redesign, kept as it was. */
export default function OpsArchivedTalentMetricsPage() {
  return (
    <>
      <Head>
        <title>Archived Talent 지표 · Harper Ops</title>
        <meta
          content="Harper talent product and mutual connection metrics (previous version)"
          name="description"
        />
      </Head>
      <OpsShell compactHeader title="Archived Talent 지표">
        <OpsTalentMetricsWorkspace />
        <OpsPeriodicMailMetrics />
      </OpsShell>
    </>
  );
}
