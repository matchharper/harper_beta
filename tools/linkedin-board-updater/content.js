/*
 * Runs on Ops pages. Relays the '업데이트 하기' button's request to the extension's background (which reads the
 * Recruiter reports) and sends progress and the reads back to the page. Only messages from this page's own window and
 * origin are accepted, and replies go only to that origin.
 */
(() => {
  const FROM_PAGE = "harper-ops-linkedin-board";
  const FROM_EXTENSION = "harper-linkedin-board-updater";
  const version = chrome.runtime.getManifest().version;
  let port = null;
  let keepAlive = null;

  const toPage = (message) => window.postMessage({ source: FROM_EXTENSION, version, ...message }, location.origin);

  const close = () => {
    if (keepAlive) clearInterval(keepAlive);
    keepAlive = null;
    port = null;
  };

  const start = (requestId, projects) => {
    if (port) {
      toPage({ type: "error", requestId, reason: "busy" });
      return;
    }
    try {
      port = chrome.runtime.connect({ name: "linkedin-board" });
    } catch {
      // The extension was reloaded or updated: this page holds an old copy of this script.
      toPage({ type: "error", requestId, reason: "reload" });
      return;
    }
    const current = port;
    current.onMessage.addListener((message) => {
      toPage({ ...message, requestId });
      if (message.type === "result" || message.type === "error") {
        current.disconnect();
        close();
      }
    });
    current.onDisconnect.addListener(() => {
      if (port === current) {
        toPage({ type: "error", requestId, reason: "disconnected" });
        close();
      }
    });
    // A message every 20s keeps the background service worker awake through a long read.
    keepAlive = setInterval(() => current.postMessage({ type: "keepalive" }), 20000);
    current.postMessage({ type: "read", projects });
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== FROM_PAGE) return;
    if (data.type === "ping") toPage({ type: "ready" });
    else if (data.type === "read" && Array.isArray(data.projects)) start(String(data.requestId || ""), data.projects);
    else if (data.type === "stop" && port) port.postMessage({ type: "stop" });
  });

  toPage({ type: "ready" });
})();
