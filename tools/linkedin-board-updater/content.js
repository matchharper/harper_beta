/*
 * Runs on Ops pages. Relays the '업데이트 하기' button's request to the extension's background (which reads the
 * Recruiter reports) and sends progress and the reads back to the page; also the automatic-update setting, and tells
 * the page when the background opened it for an automatic run. Only messages from this page's own window and
 * origin are accepted, and replies go only to that origin.
 */
(() => {
  const FROM_PAGE = "harper-ops-linkedin-board";
  const FROM_EXTENSION = "harper-linkedin-board-updater";
  const version = chrome.runtime.getManifest().version;
  let port = null;
  let keepAlive = null;

  const toPage = (message) => window.postMessage({ source: FROM_EXTENSION, version, ...message }, location.origin);
  const askBackground = (message) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (answer) => resolve(chrome.runtime.lastError ? null : answer));
    } catch {
      resolve(null);
    }
  });
  // Whether this tab is an automatic run (asked once: the background opened it for that) and the automatic-update setting.
  let hello = null;
  const ready = async () => {
    if (!hello) hello = askBackground({ type: "hello" });
    const answer = await hello;
    toPage({ type: "ready", autoRun: Boolean(answer?.autoRun), auto: answer?.auto ?? null, lastAuto: answer?.lastAuto ?? null });
  };

  const close = () => {
    if (keepAlive) clearInterval(keepAlive);
    keepAlive = null;
    port = null;
  };

  const start = (requestId, projects, allPosts) => {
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
    current.postMessage({ type: "read", projects, allPosts });
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== FROM_PAGE) return;
    if (data.type === "ping") void ready();
    else if (data.type === "read" && Array.isArray(data.projects)) start(String(data.requestId || ""), data.projects, data.allPosts === true);
    else if (data.type === "stop" && port) port.postMessage({ type: "stop" });
    else if (data.type === "auto-setting") {
      void askBackground({ type: "auto-setting", enabled: data.enabled === true })
        .then((answer) => toPage({ type: "auto-state", auto: answer?.auto ?? null, lastAuto: answer?.lastAuto ?? null }));
    } else if (data.type === "auto-done") {
      void askBackground({ type: "auto-done", ok: data.ok === true, note: typeof data.note === "string" ? data.note : null });
    }
  });

  void ready();
})();
