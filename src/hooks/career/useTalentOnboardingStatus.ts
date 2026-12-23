import { useEffect } from "react";
import { useRouter } from "next/router";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { getRoomFromPath } from "@/components/career/CareerWorkspaceNav";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { SIGNUP_KEPT_QUERY, signupDestination } from "@/lib/career/signupDestination";

type OnboardingStatus = {
  needsOnboarding: boolean;
  /** The saved onboarding flag, so workspace reads can start before the session arrives. */
  isOnboardingDone?: boolean;
  /** Their first signup came from /jobs: they finish signup on the /jobs side, not /career/join. */
  signedUpFromJobs?: boolean;
  /** The /jobs posting their first signup came from, when known. */
  signupJobSlug?: string | null;
};

const getSingleQueryParam = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export const talentOnboardingStatusQueryKey = (userId?: string | null) =>
  ["talentOnboardingStatus", userId?.trim() || "anonymous"] as const;

export function talentOnboardingStatusQueryOptions(
  fetchWithAuth: (url: string, init?: RequestInit) => Promise<Response>,
  enabled: boolean,
  userId?: string | null
) {
  return queryOptions({
    queryKey: talentOnboardingStatusQueryKey(userId),
    queryFn: async (): Promise<OnboardingStatus> => {
      const response = await fetchWithAuth("/api/talent/onboarding/status");
      if (!response.ok) {
        return { needsOnboarding: false };
      }
      const payload = (await response.json().catch(() => ({}))) as {
        isOnboardingDone?: boolean;
        needsOnboarding?: boolean;
        signedUpFromJobs?: boolean;
        signupJobSlug?: string | null;
      };
      return {
        isOnboardingDone: payload.isOnboardingDone === true,
        needsOnboarding: payload.needsOnboarding === true,
        signedUpFromJobs: payload.signedUpFromJobs === true,
        signupJobSlug: typeof payload.signupJobSlug === "string" && payload.signupJobSlug.trim() ? payload.signupJobSlug.trim() : null,
      };
    },
    enabled,
    refetchOnMount: "always",
    staleTime: 0,
  });
}

export function useTalentOnboardingStatus(
  enabled: boolean,
  userId?: string | null
) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery(
    talentOnboardingStatusQueryOptions(fetchWithAuth, enabled, userId)
  );
}

export function useTalentOnboardingRedirect({
  enabled,
  userId,
}: {
  emailOnboardingToken?: string | null;
  enabled: boolean;
  inviteToken: string | null;
  mail: string | null;
  userId?: string | null;
}) {
  const router = useRouter();
  const statusQuery = useTalentOnboardingStatus(enabled, userId);
  const needsOnboarding =
    statusQuery.isSuccess &&
    statusQuery.isFetchedAfterMount &&
    statusQuery.data?.needsOnboarding === true;
  const signedUpFromJobs = statusQuery.data?.signedUpFromJobs === true;
  const signupJobSlug = statusQuery.data?.signupJobSlug ?? null;
  // The address, as one value for the effect (the destination reads only what signup carries on).
  const addressQuery = JSON.stringify(
    Object.fromEntries(
      SIGNUP_KEPT_QUERY.map((key) => [
        key,
        (key === "room" ? getRoomFromPath(router.asPath)?.room : getSingleQueryParam(router.query[key])?.trim()) || "",
      ] as const)
        .filter(([, value]) => value)
    )
  );

  useEffect(() => {
    if (!needsOnboarding) return;
    // Someone who left sign-up finishes it where everyone signs up now (12/10: the 5-step form is gone): the posting's
    // card for /jobs, /career/join for the rest (signupDestination.ts).
    const destination = signupDestination({
      query: JSON.parse(addressQuery) as Record<string, string>,
      signedUpFromJobs,
      signupJobSlug,
    });
    void router.replace({
      pathname: destination.pathname,
      query: Object.keys(destination.query).length > 0 ? destination.query : undefined,
    });
  }, [addressQuery, needsOnboarding, router, signedUpFromJobs, signupJobSlug]);

  return {
    // A cached "done" status is enough to open the workspace; a cached "needs onboarding" waits for this mount's
    // fetch, because onboarding may have finished since it was cached. A status that cannot be read opens the
    // workspace, as an error response already does in the query above.
    isOnboardingDone:
      statusQuery.data?.needsOnboarding === false || statusQuery.isError,
    isOnboardingStatusReady:
      statusQuery.isSuccess && statusQuery.isFetchedAfterMount,
    needsOnboarding,
    savedOnboardingDone: statusQuery.data?.isOnboardingDone === true,
  };
}
