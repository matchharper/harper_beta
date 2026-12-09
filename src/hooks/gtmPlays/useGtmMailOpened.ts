import { useEffect } from "react";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Set on /career?gtm=… by a mail's button that has no page of its own (a coaching mail: /jobs/invite redirects): the
 * sign-in page it lands on counts the click instead (gtmMailOpenedFromNext).
 */
export const GTM_OPEN_PARAM = "gtm_open";

/** The mail to count from a sign-in page's next path, when its button had no page of its own (else null). */
export function gtmMailOpenedFromNext(nextPath: string): string | null {
  try {
    const params = new URL(nextPath, "https://harper.local").searchParams;
    const id = params.get("gtm");
    return params.get(GTM_OPEN_PARAM) === "1" && id && UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}
const SHOWN_MS = 1_000;

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data.session?.access_token;
  // Signed-in Harper staff are not counted; the server reads who it is from this.
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function report(mailId: string, step: "open" | "cta" = "open") {
  void authHeaders().then((headers) =>
    fetch("/api/gtm/opened", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ mailId, step }),
      keepalive: true,
    }).catch(() => undefined)
  );
}

function mailIdFromUrl() {
  try {
    return new URL(window.location.href).searchParams.get("gtm");
  } catch {
    return null;
  }
}

/**
 * A Harper page opened from a GTM mail's button tells the mail it was opened ("클릭" on the Ops screen): once per
 * page view, after the page has been on screen for a second. It runs in the browser only, so mail scanners that
 * fetch the link are not counted. `mailId` undefined: the ?gtm= value in the address when the page opened.
 */
export function useGtmMailOpened(mailId?: string | null) {
  useEffect(() => {
    const id = mailId === undefined ? mailIdFromUrl() : mailId;
    if (!id || !UUID.test(id)) return;
    let timer: number | null = null;
    let done = false;
    const stop = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const watch = () => {
      if (done) return;
      if (document.visibilityState !== "visible") {
        stop();
        return;
      }
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (done || document.visibilityState !== "visible") return;
        done = true;
        document.removeEventListener("visibilitychange", watch);
        report(id);
      }, SHOWN_MS);
    };
    watch();
    document.addEventListener("visibilitychange", watch);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", watch);
    };
  }, [mailId]);
}

/**
 * The page a GTM mail's button opens tells the mail its start button was pressed: the first click on any link to
 * /career/join (본문 버튼, 위 막대의 시작하기·로그인, 푸터) in this page view. The mail keeps only the first press.
 */
export function useGtmMailCta(mailId: string | null) {
  useEffect(() => {
    if (!mailId || !UUID.test(mailId)) return;
    let done = false;
    const onClick = (event: MouseEvent) => {
      if (done) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!link) return;
      try {
        if (new URL(link.getAttribute("href") ?? "", window.location.href).pathname !== "/career/join") return;
      } catch {
        return;
      }
      done = true;
      report(mailId, "cta");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [mailId]);
}
