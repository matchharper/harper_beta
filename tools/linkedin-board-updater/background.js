/*
 * Reads the LinkedIn Recruiter project reports for Ops' '업데이트 하기' button, in this Chrome's own Recruiter session.
 * It only reads: it opens each project's report in one popup window, reads the daily views and apply clicks and the
 * project's job list (the same reading as docs/scheduled/linkedin-jobs-board-sync-ko.md 2단계), then closes the window.
 * Saving is the Ops page's job, with its signed-in Ops session.
 */
const PORT_NAME = "linkedin-board";
const OPS_ORIGINS = new Set(["https://matchharper.com", "https://www.matchharper.com", "https://dev.matchharper.com"]);
const PROJECT_ID = /^\d{1,20}$/;
const SIGN_IN = /\/(login|checkpoint|uas|authwall|signup)\b|contract-chooser/;
const reportUrl = (id) => `https://www.linkedin.com/talent/reports/projects/${id}/jobs`;

let busy = false;

const isOpsOrigin = (origin) => OPS_ORIGINS.has(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
const send = (port, message) => {
  try {
    port.postMessage(message);
  } catch {
    // The Ops page went away; the read still ends and closes its window.
  }
};

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  const origin = port.sender?.origin || (port.sender?.url ? new URL(port.sender.url).origin : "");
  if (!isOpsOrigin(origin)) {
    port.disconnect();
    return;
  }
  const job = { stopped: false, windowId: null };
  port.onMessage.addListener((message) => {
    if (message?.type === "stop") job.stopped = true;
    if (message?.type !== "read") return;
    if (busy) {
      send(port, { type: "error", reason: "busy" });
      return;
    }
    busy = true;
    readAll(port, job, message.projects).finally(() => {
      busy = false;
    });
  });
  port.onDisconnect.addListener(() => {
    job.stopped = true;
  });
});

async function readAll(port, job, given) {
  const projects = (Array.isArray(given) ? given : [])
    .filter((project) => project && PROJECT_ID.test(String(project.id)))
    .slice(0, 300)
    .map((project) => ({ id: String(project.id), name: String(project.name || project.id).slice(0, 200) }));
  const reads = [];
  const misses = [];
  let stopped = null;
  if (projects.length) {
    let tabId;
    try {
      // A visible, focused window: a hidden tab may not draw the report chart the reading needs.
      const win = await chrome.windows.create({ url: "about:blank", type: "popup", width: 1280, height: 900, focused: true });
      job.windowId = win.id;
      tabId = win.tabs?.[0]?.id;
    } catch {
      send(port, { type: "error", reason: "window" });
      return;
    }
    try {
      for (let i = 0; i < projects.length; i += 1) {
        if (job.stopped) {
          stopped = "stopped";
          break;
        }
        const project = projects[i];
        send(port, { type: "progress", done: i, total: projects.length, name: project.name });
        let outcome = await readProject(tabId, project.id);
        // The runbook: when the days or the job list come back empty, open the report once more.
        if (outcome.kind === "empty") outcome = await readProject(tabId, project.id);
        if (outcome.kind === "signin" || outcome.kind === "gone") {
          stopped = outcome.kind === "signin" ? "signin" : "window";
          break;
        }
        if (outcome.kind === "read") reads.push({ id: project.id, days: outcome.days, periods: outcome.periods });
        else misses.push({ id: project.id, reason: outcome.reason || "리포트에서 숫자를 읽지 못했어요" });
      }
    } finally {
      const windowId = job.windowId;
      job.windowId = null;
      if (windowId != null) await chrome.windows.remove(windowId).catch(() => {});
    }
  }
  send(port, { type: "result", reads, misses, total: projects.length, stopped });
}

async function readProject(tabId, id) {
  try {
    await open(tabId, reportUrl(id));
  } catch {
    return { kind: "gone" };
  }
  let url = "";
  try {
    url = (await chrome.tabs.get(tabId)).url || "";
  } catch {
    return { kind: "gone" };
  }
  if (!url.startsWith("https://www.linkedin.com/") || SIGN_IN.test(url)) return { kind: "signin" };
  if (!url.includes(`/reports/projects/${id}`)) return { kind: "miss", reason: "리포트가 열리지 않았어요" };
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: readReport });
  } catch {
    return { kind: "empty", reason: "리포트를 읽지 못했어요" };
  }
  if (!result || SIGN_IN.test(result.path || "")) return { kind: "signin" };
  if (!Object.keys(result.days || {}).length || !(result.periods || []).length) {
    return { kind: "empty", reason: "리포트에서 숫자를 읽지 못했어요" };
  }
  return { kind: "read", days: result.days, periods: result.periods };
}

/** Opens a URL in the tab and waits for LinkedIn's page to load (30s at most: the reading waits for the chart itself). */
function open(tabId, url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      callback();
    };
    const onUpdated = (id, info, tab) => {
      if (id === tabId && info.status === "complete" && (tab?.url || "").startsWith("https://www.linkedin.com/")) finish(resolve);
    };
    const onRemoved = (id) => {
      if (id === tabId) finish(() => reject(new Error("closed")));
    };
    const timer = setTimeout(() => finish(resolve), 30000);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.update(tabId, { url }).catch((error) => finish(() => reject(error)));
  });
}

/**
 * Runs inside the report page (it must not use anything from this file). The runbook's script, waiting for each part
 * of the page to appear instead of waiting fixed times.
 */
async function readReport() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const labels = () => [...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).filter((s) => /^\d+\. Total .* on /.test(s));
  const views = () => labels().filter((s) => s.includes("views"));
  const clicks = () => labels().filter((s) => s.includes("apply clicks"));
  // Wait until the chart has drawn: some points, and the same number on two looks in a row.
  const settle = async (pick, ms) => {
    const end = Date.now() + ms;
    let last = -1;
    while (Date.now() < end) {
      const count = pick().length;
      if (count > 0 && count === last) return;
      last = count;
      await sleep(400);
    }
  };
  const M = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const now = new Date();
  const iso = (s) => {
    const m = s.match(/ on ([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?/);
    if (!m) return null;
    const mon = M[m[1]];
    let y = m[3] ? Number(m[3]) : now.getUTCFullYear();
    if (!m[3] && mon > now.getUTCMonth() + 1) y -= 1;
    return `${y}-${String(mon).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`;
  };
  const num = (s) => Number(((s.match(/(?:views|clicks) ([\d,]+) on/) || [])[1] || "0").replace(/,/g, ""));

  await settle(views, 20000);
  const viewed = {};
  for (const s of views()) { const d = iso(s); if (d) viewed[d] = num(s); }

  const tab = [...document.querySelectorAll("button,[role=tab],a,li,div")].filter((e) => { const t = e.innerText || ""; return t.includes("Total apply clicks") && t.length < 40; }).pop();
  if (tab) {
    tab.click();
    await settle(clicks, 8000);
  }
  const clicked = {};
  for (const s of clicks()) { const d = iso(s); if (d) clicked[d] = num(s); }

  const button = [...document.querySelectorAll("button")].find((x) => /Job data in view/.test(x.innerText));
  if (button) {
    button.click();
    const end = Date.now() + 6000;
    while (Date.now() < end && !/(Open|Closed)\s*\n\s*Posted \d+\/\d+\/\d+/.test(document.body.innerText)) await sleep(300);
  }
  const text = document.body.innerText;
  const start = text.indexOf("Selected");
  const seg = start >= 0 ? text.slice(start, text.indexOf("Total views", start)) : "";
  const toIso = (s) => { const [m, d, y] = s.split("/").map(Number); return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; };
  const periods = [];
  const re = /(Open|Closed)\s*\n\s*Posted (\d+\/\d+\/\d+)(?:\s*\n\s*Closed (\d+\/\d+\/\d+))?/g;
  let m;
  while ((m = re.exec(seg))) periods.push([toIso(m[2]), m[3] ? toIso(m[3]) : null]);
  return {
    path: location.pathname,
    days: Object.fromEntries(Object.keys(viewed).sort().map((d) => [d, [viewed[d], clicked[d] ?? 0]])),
    periods,
  };
}
