import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/router";
import { useEffect, useRef } from "react";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import {
  forgetOpportunityShare,
  readPendingOpportunityShare,
} from "@/lib/opportunityShare/client";

/**
 * Whether the page already shows the shared target: the button of a signed-in viewer links there itself, and the
 * history panel may have swapped ?id= for ?posting= (a posting that is not one of theirs) by the time this runs.
 */
function showing(href: string) {
  const target = new URL(href, window.location.origin).searchParams;
  const here = new URLSearchParams(window.location.search);
  const roleId = target.get("id");
  const company = target.get("company");
  if (roleId) return here.get("id") === roleId || here.get("posting") === roleId;
  if (company) return here.get("company") === company;
  return window.location.pathname === new URL(href, window.location.origin).pathname;
}

/**
 * Someone who pressed a share page's button (/o/<token>) and is now signed in and onboarded: Career opens the shared
 * opportunity, as a Harper GTM mail's posting opens after sign-up (useGtmInviteClaim), and the server logs the
 * arrival (opportunity_share_signup for an account made after the press, otherwise opportunity_share_open).
 */
export function useOpportunityShareArrival({ user, ready }: { user: User | null; ready: boolean }) {
  const router = useRouter();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !user || typeof window === "undefined") return;
    const pending = readPendingOpportunityShare();
    if (!pending || handled.current === pending.token) return;
    handled.current = pending.token;
    void fetchWithInternalAuth<{ href?: string | null }>("/api/talent/opportunities/share/arrive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pending),
    })
      .then(({ href }) => {
        forgetOpportunityShare(pending.token);
        if (href && !showing(href)) void router.push(href);
      })
      .catch((error: { status?: number }) => {
        // Signed out meanwhile: try again at the next sign-in. Anything else will not get better by retrying.
        if (error?.status === 401) handled.current = null;
        else forgetOpportunityShare(pending.token);
      });
  }, [ready, router, user]);
}
