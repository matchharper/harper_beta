import Head from "next/head";
import { useRouter } from "next/router";
import { useEffect, useRef } from "react";
import { FaceLoading } from "@/components/ui/face-loading";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerAuth } from "@/hooks/career/useCareerAuth";
import { SIGNUP_KEPT_QUERY, signupDestination } from "@/lib/career/signupDestination";

type Status = { needsOnboarding?: boolean; signedUpFromJobs?: boolean; signupJobSlug?: string | null };

/**
 * /career/onboarding was the 5-step signup form, gone since 12/10 (Shaun: no way in may lead to it). The address stays
 * for links already sent (Harper's emails, a calendar invite) and only forwards: someone who finished signing up to
 * /career with what the link carried, anyone else to where signup happens now (signupDestination.ts: the posting's
 * card for /jobs, /career/join otherwise, which reopens where they stopped).
 */
export default function CareerOnboardingForward() {
  const router = useRouter();
  const { user, authLoading } = useCareerAuth();
  const { fetchWithAuth } = useCareerApi();
  const forwarded = useRef(false);

  useEffect(() => {
    if (!router.isReady || authLoading || forwarded.current) return;
    forwarded.current = true;
    const go = (pathname: string, query: Record<string, string>) =>
      void router.replace({ pathname, query: Object.keys(query).length > 0 ? query : undefined });
    const run = async () => {
      if (!user) {
        const destination = signupDestination({ query: router.query });
        return go(destination.pathname, destination.query);
      }
      const status = await fetchWithAuth("/api/talent/onboarding/status")
        .then((response) => (response.ok ? (response.json() as Promise<Status>) : null))
        .catch(() => null);
      if (status && status.needsOnboarding !== true) {
        const kept: Record<string, string> = {};
        for (const key of SIGNUP_KEPT_QUERY) {
          const value = router.query[key];
          const text = (Array.isArray(value) ? value[0] : value)?.trim();
          if (text) kept[key] = text;
        }
        return go("/career", kept);
      }
      const destination = signupDestination({
        query: router.query,
        signedUpFromJobs: status?.signedUpFromJobs === true,
        signupJobSlug: status?.signupJobSlug ?? null,
      });
      return go(destination.pathname, destination.query);
    };
    void run();
  }, [authLoading, fetchWithAuth, router, user]);

  return (
    <>
      <Head>
        <title>Harper</title>
        <meta key="robots" name="robots" content="noindex,nofollow" />
      </Head>
      <main className="flex min-h-svh items-center justify-center">
        <FaceLoading />
      </main>
    </>
  );
}
