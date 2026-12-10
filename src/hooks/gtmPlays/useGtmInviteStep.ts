import { useEffect } from "react";
import { supabase } from "@/lib/supabase";
import type { InviteStep } from "@/lib/gtmPlays/inviteSteps";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A step on a candidate mail's page or the sign-in after it, kept for the mail (/api/gtm/invite-step). Fire and
 * forget (keepalive, so a click that leaves the page still reports); a signed-in viewer sends their token so Harper
 * staff are not counted. Nothing is reported for a value that is not a mail id.
 */
export function reportGtmInviteStep(mailId: string | null | undefined, step: InviteStep, extra: { item?: number; reason?: string } = {}) {
  if (typeof window === "undefined" || !mailId || !UUID.test(mailId)) return;
  void supabase.auth.getSession()
    .then(({ data }) => data.session?.access_token ?? null)
    .catch(() => null)
    .then((token) => fetch("/api/gtm/invite-step", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ mailId, step, ...extra }),
      keepalive: true,
    }))
    .catch(() => undefined);
}

/** The step reported once when a page with it opens (detail_open, login_reached). */
export function useGtmInviteStepOnOpen(mailId: string | null | undefined, step: InviteStep, extra: { item?: number; reason?: string } = {}) {
  const { item, reason } = extra;
  useEffect(() => {
    reportGtmInviteStep(mailId, step, { ...(item ? { item } : {}), ...(reason ? { reason } : {}) });
  }, [mailId, step, item, reason]);
}
