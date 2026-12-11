import dynamic from "next/dynamic";
import Head from "next/head";
import OpsShell from "@/components/ops/OpsShell";

const OpsPeriodicProblems = dynamic(
  () => import("@/components/ops/metrics/OpsPeriodicProblems"),
  { ssr: false }
);
const OpsPeriodicMailMetrics = dynamic(
  () => import("@/components/ops/metrics/OpsPeriodicMailMetrics"),
  { ssr: false }
);
const OpsPeriodicContactMix = dynamic(
  () => import("@/components/ops/metrics/OpsPeriodicContactMix"),
  { ssr: false }
);
const OpsPeriodicCadence = dynamic(
  () => import("@/components/ops/metrics/OpsPeriodicCadence"),
  { ssr: false }
);

export default function OpsPeriodicContactMetricsPage() {
  return (
    <>
      <Head>
        <title>정기적 선제 연락 · Harper Ops</title>
        <meta content="Harper periodic check-in runs, emails and reactions" name="description" />
      </Head>
      <OpsShell compactHeader title="정기적 선제 연락">
        <OpsPeriodicProblems />
        <OpsPeriodicMailMetrics />
        <OpsPeriodicContactMix />
        <OpsPeriodicCadence />
      </OpsShell>
    </>
  );
}
