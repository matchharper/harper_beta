/**
 * The Harper phone app shows this site in a WebView (harper_beta/mobile). The page
 * asks the app for what a WebView cannot do itself: Google sign-in, saving a file,
 * the push token. The app answers through `harper-app` window events.
 */

/** The app appends this to the WebView's user agent. */
const HARPER_APP_UA = /\bHarperApp\//;

/**
 * Query flag for a page that must come back into the app. Google sign-in and the
 * Gmail connection run in the phone's sign-in browser, outside the app; when their
 * return page carries this flag, the document head hands the URL to the app
 * (`harper://open?url=…`) before any script reads it.
 */
export const HARPER_APP_HANDOFF_PARAM = "app_handoff";
export const HARPER_APP_SCHEME = "harper";

export type HarperAppEvent =
  | { type: "push_token"; token: string | null; platform: string | null }
  | { type: "app_state"; state: "active" | "background" };

type HarperAppRequest =
  | { type: "open_auth"; url: string }
  | { type: "save_file"; name: string; mimeType: string; base64: string }
  | { type: "push_token" };

type ReactNativeWebViewWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
};

export function isHarperApp(userAgent?: string) {
  const ua =
    userAgent ?? (typeof navigator === "undefined" ? "" : navigator.userAgent);
  return HARPER_APP_UA.test(ua);
}

function postToHarperApp(request: HarperAppRequest) {
  const bridge = (window as ReactNativeWebViewWindow).ReactNativeWebView;
  if (!bridge) return false;
  bridge.postMessage(JSON.stringify(request));
  return true;
}

export function onHarperAppEvent(listener: (event: HarperAppEvent) => void) {
  const handle = (event: Event) => {
    const detail = (event as CustomEvent<HarperAppEvent>).detail;
    if (detail && typeof detail.type === "string") listener(detail);
  };
  window.addEventListener("harper-app", handle);
  return () => window.removeEventListener("harper-app", handle);
}

/** Marks a same-site return URL so the sign-in browser hands it back to the app. */
export function withHarperAppHandoff(url: string) {
  const next = new URL(url, window.location.origin);
  next.searchParams.set(HARPER_APP_HANDOFF_PARAM, "1");
  return next.toString();
}

/** Opens a sign-in page (Google, Gmail) in the phone's sign-in browser. */
export function openHarperAppAuth(url: string) {
  return postToHarperApp({ type: "open_auth", url });
}

/** Goes to a Google authorization page: in this tab, or in the app's sign-in browser. */
export function openGoogleAuthorization(url: string) {
  if (!isHarperApp() || !openHarperAppAuth(url)) window.location.assign(url);
}

/** Hands a file to the app's share sheet; a WebView ignores `<a download>`. */
export async function saveFileInHarperApp(blob: Blob, name: string) {
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return postToHarperApp({
    type: "save_file",
    name,
    mimeType: blob.type || "application/octet-stream",
    base64,
  });
}

/** Asks the app for its push token; null when notifications are off or unavailable. */
export function requestHarperAppPushToken(timeoutMs = 30_000) {
  return new Promise<{ token: string; platform: string | null } | null>(
    (resolve) => {
      let stop = () => {};
      const timer = window.setTimeout(() => {
        stop();
        resolve(null);
      }, timeoutMs);
      stop = onHarperAppEvent((event) => {
        if (event.type !== "push_token") return;
        window.clearTimeout(timer);
        stop();
        resolve(event.token ? { token: event.token, platform: event.platform } : null);
      });
      if (!postToHarperApp({ type: "push_token" })) {
        window.clearTimeout(timer);
        stop();
        resolve(null);
      }
    }
  );
}
