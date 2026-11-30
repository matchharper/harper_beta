import Head from "next/head";
import OpsShell from "@/components/ops/OpsShell";
import OpsTalentHealthWorkspace from "@/components/ops/metrics/health/OpsTalentHealthWorkspace";

export default function OpsTalentMetricsPage() {
  return (
    <>
      <Head>
        <title>Talent 지표 · Harper Ops</title>
        <meta
          content="Harper talent product and mutual connection metrics"
          name="description"
        />
      </Head>
      <OpsShell compactHeader title="Talent 지표">
        <OpsTalentHealthWorkspace />
      </OpsShell>
    </>
  );
}
