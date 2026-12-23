import { useEffect } from "react";
import { supabase } from "@/lib/supabase";
import {
  isHarperApp,
  onHarperAppEvent,
  requestHarperAppPushToken,
} from "@/lib/harperApp";

/** Matches CAREER_APP_OPEN_SECONDS: three missed reports and the app counts as closed. */
const HEARTBEAT_MS = 60_000;

/** The token this page registered, removed again on sign-out. */
let registeredPushToken: string | null = null;

function reportDevice(
  accessToken: string,
  body: { token: string; platform?: string | null; open?: boolean },
  method: "POST" | "DELETE" = "POST"
) {
  return fetch("/api/talent/app-device", {
    method,
    keepalive: true,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/**
 * Inside the Harper app: registers the phone's push token and reports whether
 * the app is open. Harper's messages are pushed only while it is closed.
 */
export function useHarperAppDevice(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !isHarperApp()) return;
    let stopped = false;
    let accessToken: string | null = null;
    let device: { token: string; platform: string | null } | null = null;
    let timer: number | undefined;

    // Synchronous with the token in hand, so a close can leave as the app goes to the background.
    const send = (open: boolean) => {
      if (!accessToken || !device) return;
      void reportDevice(accessToken, { ...device, open }).catch(() => {
        // A missed open is retried by the next report; a missed close ages out on the server.
      });
    };
    const setOpen = (open: boolean) => {
      window.clearInterval(timer);
      timer = open ? window.setInterval(() => send(true), HEARTBEAT_MS) : undefined;
      send(open);
    };

    // The token is asked for once someone is signed in, whether at load or later on this page.
    let tokenRequested = false;
    const register = async () => {
      if (!accessToken || tokenRequested) return;
      tokenRequested = true;
      const result = await requestHarperAppPushToken();
      if (stopped || !result) return;
      device = result;
      registeredPushToken = result.token;
      setOpen(document.visibilityState !== "hidden");
    };

    const { data: auth } = supabase.auth.onAuthStateChange((_event, session) => {
      const previous = accessToken;
      accessToken = session?.access_token ?? null;
      if (previous || !accessToken) return;
      // Another account signed in on this phone takes the device over.
      if (device) setOpen(document.visibilityState !== "hidden");
      else void register();
    });
    void supabase.auth.getSession().then(({ data }) => {
      accessToken = data.session?.access_token ?? null;
      void register();
    });

    const offAppEvents = onHarperAppEvent((event) => {
      if (event.type === "app_state") setOpen(event.state === "active");
    });
    const onVisibility = () => setOpen(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      // Leaving Career inside the app is not closing the app.
      stopped = true;
      window.clearInterval(timer);
      offAppEvents();
      document.removeEventListener("visibilitychange", onVisibility);
      auth.subscription.unsubscribe();
    };
  }, [enabled]);
}

/** Before signing out in the app, stop this phone's notifications for the account. */
export async function unregisterHarperAppDevice() {
  const token = registeredPushToken;
  if (!token || !isHarperApp()) return;
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (!accessToken) return;
  registeredPushToken = null;
  await Promise.race([
    reportDevice(accessToken, { token }, "DELETE").catch(() => undefined),
    // Signing out never waits long on this.
    new Promise((resolve) => window.setTimeout(resolve, 3_000)),
  ]);
}
