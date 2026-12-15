import { supabase } from "@/lib/supabase";
import {
  isOpportunityShareToken,
  type OpportunityShareCtaBranch,
  type OpportunityShareCtaPlace,
  type OpportunitySharePageEvent,
  type OpportunitySharePageState,
} from "./shared";

/**
 * The share a browser left the share page for, kept until Career opens it: sign-up (/career/join → /career) does not
 * carry the token, so /career reads it here once signed in and onboarded (useOpportunityShareArrival).
 */
const PENDING_KEY = "harper:opportunity-share";
/** A press older than this no longer decides where Career opens. */
const PENDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type PendingOpportunityShare = { token: string; clickedAt: string };

export function rememberOpportunityShare(token: string) {
  try {
    window.localStorage.setItem(PENDING_KEY, JSON.stringify({ token, clickedAt: new Date().toISOString() }));
  } catch {
    // Storage blocked: Career opens on its own page, and the press is still in the share page's log.
  }
}

export function readPendingOpportunityShare(now = Date.now()): PendingOpportunityShare | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? "null") as Partial<PendingOpportunityShare> | null;
    const clickedAtMs = Date.parse(String(value?.clickedAt ?? ""));
    if (!value || !isOpportunityShareToken(value.token) || !Number.isFinite(clickedAtMs)) return null;
    if (now - clickedAtMs > PENDING_MAX_AGE_MS) return null;
    return { token: value.token, clickedAt: value.clickedAt as string };
  } catch {
    return null;
  }
}

export function forgetOpportunityShare(token: string) {
  try {
    const value = JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? "null") as { token?: string } | null;
    if (!value || value.token === token) window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing kept.
  }
}

/**
 * One event of the share page (/api/opportunity-share/event). A signed-in viewer sends their token so the log knows
 * who looked and whether they made the link; keepalive so a press that leaves the page still reports.
 */
export async function reportOpportunityShareEvent(args: {
  token: string;
  event: OpportunitySharePageEvent;
  state: OpportunitySharePageState;
  branch?: OpportunityShareCtaBranch;
  place?: OpportunityShareCtaPlace;
  visitorId?: string | null;
}): Promise<{ viewerIsSharer: boolean }> {
  try {
    const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const accessToken = data.session?.access_token ?? null;
    const response = await fetch("/api/opportunity-share/event", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify({
        token: args.token,
        event: args.event,
        state: args.state,
        ...(args.branch ? { branch: args.branch } : {}),
        ...(args.place ? { place: args.place } : {}),
        ...(args.visitorId ? { visitorId: args.visitorId.slice(0, 80) } : {}),
      }),
      keepalive: true,
    });
    const payload = (await response.json().catch(() => ({}))) as { viewerIsSharer?: boolean };
    return { viewerIsSharer: payload.viewerIsSharer === true };
  } catch {
    return { viewerIsSharer: false };
  }
}
