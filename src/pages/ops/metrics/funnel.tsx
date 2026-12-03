import Head from "next/head";
import OpsShell from "@/components/ops/OpsShell";
import OpsSignupFunnelWorkspace from "@/components/ops/metrics/funnel/OpsSignupFunnelWorkspace";

export default function OpsSignupFunnelPage() {
  return (
    <>
      <Head>
        <title>가입 퍼널 · Harper Ops</title>
        <meta content="Harper talent signup funnel by entry path" name="description" />
      </Head>
      <OpsShell compactHeader title="가입 퍼널">
        <OpsSignupFunnelWorkspace />
      </OpsShell>
    </>
  );
}
