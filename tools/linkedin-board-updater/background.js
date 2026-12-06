/*
 * Reads the LinkedIn Recruiter screens for Ops' '업데이트 하기' button, in this Chrome's own Recruiter session. It only
 * reads, in one popup window: the Jobs list (1단계), each listed project's report (2단계: daily views and apply clicks
 * and the project's job list) and the job post (3단계: every one when the page asks, as it does since 12/6), the
 * same reading as docs/scheduled/linkedin-jobs-board-sync-ko.md. Then it closes the window. Saving is the Ops page's
 * job, with its signed-in Ops session. Turned on from the Ops page, it also presses the button by itself twice a day
 * (end of file).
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
    readAll(port, job, message.projects, { allPosts: message.allPosts === true }).finally(() => {
      busy = false;
    });
  });
  port.onDisconnect.addListener(() => {
    job.stopped = true;
  });
});

/** The Recruiter Jobs list, Open postings, newest first (the default "Last viewed by me" reorders while it is read). */
const LIST_URL = "https://www.linkedin.com/talent/jobs/promoted-basic-jobs/promoted-jobs?jobStatuses=%5B%22LISTED%22%5D&sortBy=NEWEST_FIRST";
const postUrl = (id) => `https://www.linkedin.com/talent/hire/${id}/job-post`;
/** More tries for a post that did not read the first time (it is opened up to 1 + POST_RETRIES times). */
const POST_RETRIES = 2;

/**
 * One press: the Jobs list first (posted day, deadline, cumulative views, slots: new and closed projects come from it),
 * then each listed project's report, the job post where the board's copy may be out of date, and one more try for the
 * reports that failed. The reports of the board's projects the list does not show are read too (the page sends them as
 * closed reads, so a project is closed on the day LinkedIn closed it).
 */
async function readAll(port, job, given, options = {}) {
  const known = new Map(
    (Array.isArray(given) ? given : [])
      .filter((project) => project && PROJECT_ID.test(String(project.id)))
      .slice(0, 300)
      .map((project) => [String(project.id), {
        id: String(project.id),
        name: String(project.name || project.id).slice(0, 200),
        posted: typeof project.posted === "string" ? project.posted : null,
        title: typeof project.title === "string" ? project.title : null,
      }]),
  );
  const reads = [];
  const misses = [];
  const posts = [];
  const postMisses = [];
  let list = null;
  let stopped = null;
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
    send(port, { type: "progress", done: 0, total: known.size, name: "공고 목록" });
    let listed = await readListOnce(tabId);
    // The runbook: when fewer rows come back than the list says it has, open it once more.
    if (listed.kind === "read" && listed.list.rows.length < listed.list.total) listed = await readListOnce(tabId);
    if (listed.kind === "signin" || listed.kind === "gone") stopped = listed.kind === "signin" ? "signin" : "window";
    else if (listed.kind === "read") list = listed.list;

    const whole = Boolean(list && list.total > 0 && list.rows.length === list.total);
    const targets = new Map();
    for (const row of list?.rows ?? []) targets.set(row.id, { id: row.id, name: row.project || known.get(row.id)?.name || row.id, row });
    // The board's projects the list does not show are read too: a list that did not come back whole closes nothing, and a
    // project that left the list gets closed on the day its report says LinkedIn closed it, not on the day of this read.
    for (const project of known.values()) if (!targets.has(project.id)) targets.set(project.id, { id: project.id, name: project.name, row: null });
    const order = [...targets.values()];

    const readOne = async (target) => {
      let outcome = await readProject(tabId, target.id);
      // The runbook: when the days or the job list come back empty, open the report once more.
      if (outcome.kind === "empty") outcome = await readProject(tabId, target.id);
      return outcome;
    };
    const retry = [];
    const postRetry = [];
    for (let i = 0; i < order.length && !stopped; i += 1) {
      if (job.stopped) {
        stopped = "stopped";
        break;
      }
      const target = order[i];
      send(port, { type: "progress", done: i, total: order.length, name: target.name });
      const outcome = await readOne(target);
      if (outcome.kind === "signin" || outcome.kind === "gone") {
        stopped = outcome.kind === "signin" ? "signin" : "window";
        break;
      }
      if (outcome.kind === "read") reads.push({ id: target.id, days: outcome.days, periods: outcome.periods });
      else retry.push({ target, reason: outcome.reason || "리포트에서 숫자를 읽지 못했어요" });
      // The Ops page asks for every listed post (allPosts), so an edit of the text alone is seen at the next update.
      if (target.row && (options.allPosts || needsPost(known.get(target.id), target.row))) {
        const post = await readPost(tabId, target.id);
        if (post.kind === "signin" || post.kind === "gone") {
          stopped = post.kind === "signin" ? "signin" : "window";
          break;
        }
        if (post.kind === "read") posts.push({ id: target.id, ...post.post });
        else postRetry.push(target);
      }
    }
    // One more try for the reports that failed, after the others: the first pages of a fresh window fail most.
    for (const { target, reason } of retry) {
      if (stopped || job.stopped) {
        stopped = stopped || "stopped";
        misses.push({ id: target.id, reason });
        continue;
      }
      send(port, { type: "progress", done: order.length, total: order.length, name: `${target.name} (다시)` });
      const outcome = await readOne(target);
      if (outcome.kind === "signin" || outcome.kind === "gone") {
        stopped = outcome.kind === "signin" ? "signin" : "window";
        misses.push({ id: target.id, reason });
      } else if (outcome.kind === "read") reads.push({ id: target.id, days: outcome.days, periods: outcome.periods });
      else misses.push({ id: target.id, reason: outcome.reason || reason });
    }
    // Up to POST_RETRIES more tries for the posts that did not read, after the others and a pause; the page shows the
    // ones still missing (their numbers are saved, their text stays the last one read).
    for (const target of postRetry) {
      let post = { kind: "miss" };
      for (let attempt = 0; attempt < POST_RETRIES && post.kind === "miss" && !stopped && !job.stopped; attempt += 1) {
        send(port, { type: "progress", done: order.length, total: order.length, name: `${target.name} 본문 (다시 ${attempt + 1})` });
        await new Promise((resolve) => setTimeout(resolve, 3000));
        post = await readPost(tabId, target.id);
        if (post.kind === "signin" || post.kind === "gone") stopped = post.kind === "signin" ? "signin" : "window";
      }
      if (post.kind === "read") posts.push({ id: target.id, ...post.post });
      else {
        if (job.stopped) stopped = stopped || "stopped";
        postMisses.push({ id: target.id, reason: "공고 본문을 읽지 못했어요" });
      }
    }
  } finally {
    const windowId = job.windowId;
    job.windowId = null;
    if (windowId != null) await chrome.windows.remove(windowId).catch(() => {});
  }
  send(port, { type: "result", reads, misses, posts, postMisses, list, total: known.size, stopped });
}

/** A post is worth reading for a project the board does not know, a new posting, or a changed title. */
function needsPost(known, row) {
  return !known || known.posted !== row.posted || (Boolean(row.title) && known.title !== row.title);
}

async function readListOnce(tabId) {
  try {
    await open(tabId, LIST_URL);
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
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: readJobsList });
    if (!result || SIGN_IN.test(result.path || "")) return { kind: "signin" };
    return { kind: "read", list: { rows: result.rows || [], slots: result.slots || null, total: Number(result.total) || 0 } };
  } catch {
    return { kind: "miss" };
  }
}

async function readPost(tabId, id) {
  try {
    await open(tabId, postUrl(id));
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
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: readJobPost });
    if (!result || SIGN_IN.test(result.path || "")) return { kind: "signin" };
    // A text still being drawn is a failed read, not a short text.
    if (!result.settled || !result.body) return { kind: "miss" };
    return { kind: "read", post: { title: result.title || null, body: result.body, slug: result.slug || null } };
  } catch {
    return { kind: "miss" };
  }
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
  // A project older than about 90 days shows monthly points: switch the Date range to the last 30 days (the scheduled
  // sync does the same), which keeps the days the board needs to refresh.
  const daily = (kind) => labels().some((s) => new RegExp(`${kind} [\\d,]+ on [A-Z][a-z]{2} \\d`).test(s));
  if (views().length && !daily("views")) {
    const range = [...document.querySelectorAll("button")].find((b) => /Date range/.test(b.innerText));
    if (range && range.getAttribute("aria-expanded") !== "true") range.click();
    await sleep(1000);
    const last30 = [...document.querySelectorAll("label")].find((l) => l.innerText.trim() === "Last 30 days");
    if (last30) last30.click();
    await sleep(600);
    const update = [...document.querySelectorAll("button")].find((b) => /^Update\b/.test((b.innerText || "").trim()));
    if (update) update.click();
    const end = Date.now() + 12000;
    while (Date.now() < end && !daily("views")) await sleep(400);
    await settle(views, 4000);
  }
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

/**
 * Runs inside the Jobs list page (it must not use anything from this file): every page of Open postings, with each row's
 * project id, project name, title, posted day, days to its deadline and cumulative views, the slots in use and the list's
 * own count. The scheduled sync's list reading (docs/scheduled/linkedin-jobs-board-sync-ko.md), returned instead of kept.
 */
async function readJobsList() {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const grab = () => {
    const out = [];
    for (const a of document.querySelectorAll("a[href]")) {
      const m = new URL(a.href, location.origin).pathname.match(/^\/talent\/hire\/(\d+)\/job-post$/);
      if (!m) continue;
      let el = a;
      while (el && !(/Views:/.test(el.innerText || "") && /Project:/.test(el.innerText || ""))) el = el.parentElement;
      if (!el || (el.innerText.match(/Project:/g) || []).length > 1) continue;
      const t = el.innerText;
      const p = t.match(/Posted:\s*(\d+)\/(\d+)\/(\d{4})/) || [];
      const exp = (t.match(/Expiring in (\d+) day/) || [])[1];
      const views = (t.match(/Views:\s*([\d,]+)/) || [])[1];
      out.push({
        id: m[1],
        title: a.innerText.trim(),
        posted: p[3] ? `${p[3]}-${p[1].padStart(2, "0")}-${p[2].padStart(2, "0")}` : null,
        expDays: exp ? Number(exp) : null,
        listViews: views ? Number(views.replace(/,/g, "")) : null,
        project: ((t.match(/Project:\s*(.+)/) || [])[1] || "").trim(),
      });
    }
    return out;
  };
  // Wait until the rows have drawn: the same count three looks in a row.
  const settle = async () => {
    let last = -1;
    let same = 0;
    for (let i = 0; i < 40 && same < 3; i += 1) {
      await wait(300);
      const count = grab().length;
      same = count > 0 && count === last ? same + 1 : 0;
      last = count;
    }
    return grab();
  };
  const rows = {};
  for (const row of await settle()) rows[row.id] = row;
  for (let i = 0; i < 10; i += 1) {
    const next = [...document.querySelectorAll("a,button")].find((e) => /Go to next page/i.test(e.getAttribute("aria-label") || "") || /Go to next page/.test(e.innerText || ""));
    if (!next || next.getAttribute("aria-disabled") === "true" || next.disabled) break;
    const first = (grab()[0] || {}).id;
    next.click();
    for (let k = 0; k < 30; k += 1) {
      await wait(300);
      const g = grab();
      if (g.length && g[0].id !== first) break;
    }
    for (const row of await settle()) rows[row.id] = row;
  }
  const s = document.body.innerText.match(/(\d+) of (\d+) job slots in use/) || [];
  return {
    path: location.pathname,
    rows: Object.values(rows),
    slots: s[1] ? { used: Number(s[1]), total: Number(s[2]) } : null,
    total: Number((document.body.innerText.match(/(\d+)\s+JOBS/i) || [])[1] || 0),
  };
}

/** Runs inside a job post page: the title LinkedIn shows, the full description and the Harper page it applies to. */
async function readJobPost() {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const textOf = () => {
    const desc = document.querySelector(".job-preview__description");
    return desc ? desc.innerText.replace(/^\s*About the job\s*/i, "").trim() : "";
  };
  // LinkedIn draws the text after the page has loaded, so the text is read only once it has stopped changing for 1.5 s.
  // Text that never settles is not returned (the read counts as failed and is tried again), never a part of it.
  const end = Date.now() + 25000;
  let body = "";
  let since = Date.now();
  let settled = false;
  while (Date.now() < end) {
    const now = textOf();
    if (now !== body) {
      body = now;
      since = Date.now();
    } else if (body && document.readyState === "complete" && Date.now() - since >= 1500) {
      settled = true;
      break;
    }
    await wait(300);
  }
  const slugs = [...document.querySelectorAll("a[href]")]
    .map((a) => {
      try {
        const u = new URL(a.href);
        return /matchharper\.com$/.test(u.host) ? u.pathname : "";
      } catch {
        return "";
      }
    })
    .filter((p) => p.startsWith("/jobs/"))
    .map((p) => p.split("/")[2]);
  const title = document.body.innerText.match(/Job title is “([^”]+)”/);
  return { path: location.pathname, settled, body: settled ? body : null, slug: slugs[0] || null, title: title ? title[1] : null };
}

// ---------- 자동 업데이트: Ops에서 켠 Chrome에서만, 아침·저녁 9시 무렵 (KST) ----------
// The extension opens the Ops page in a background tab at the run time and the page presses its own '업데이트 하기' (the
// same read and save as a press), then the tab is closed. A Chrome that was not running then catches up at its next
// start. Nothing runs unless it was turned on from the Ops page in this Chrome, so teammates' Chromes do not all run it.
const AUTO_ALARM = "board-auto";
const AUTO_TIMEOUT_ALARM = "board-auto-timeout";
/** KST hour and minute of the two daily runs (the times the scheduled sync used). */
const AUTO_TIMES = [[8, 47], [20, 47]];
const AUTO_TIMEOUT_MIN = 40;
/** At Chrome's start, a run is due when the last one started longer ago than this (the computer was off at run time). */
const AUTO_CATCH_UP_HOURS = 11;
const AUTO_CATCH_UP_DELAY_MIN = 2;
const KST_MS = 9 * 3600e3;

/** The next run time after now (at least a minute ahead), in ms. */
function nextAutoAt(now = Date.now()) {
  const kst = new Date(now + KST_MS);
  const midnight = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - KST_MS;
  const times = [];
  for (const day of [0, 1]) for (const [h, m] of AUTO_TIMES) times.push(midnight + day * 86400e3 + (h * 60 + m) * 60e3);
  return times.filter((t) => t > now + 60e3).sort((a, b) => a - b)[0];
}

async function autoState() {
  const { auto = null, lastAuto = null } = await chrome.storage.local.get(["auto", "lastAuto"]);
  return { auto: { enabled: Boolean(auto?.enabled), origin: auto?.origin ?? null }, lastAuto };
}

/** Sets the next run: soon when a run is overdue at Chrome's start (or right after turning it on), else the next time. */
async function planAuto({ catchUp }) {
  const { auto, lastAuto } = await autoState();
  if (!auto.enabled) {
    await chrome.alarms.clear(AUTO_ALARM);
    return;
  }
  const now = Date.now();
  const overdue = catchUp && (!lastAuto?.startedAt || now - Date.parse(lastAuto.startedAt) > AUTO_CATCH_UP_HOURS * 3600e3);
  await chrome.alarms.create(AUTO_ALARM, { when: overdue ? now + AUTO_CATCH_UP_DELAY_MIN * 60e3 : nextAutoAt(now) });
}

async function recordAuto(entry) {
  await chrome.storage.local.set({ lastAuto: { ...entry, endedAt: new Date().toISOString() } });
}

async function runAuto(reason) {
  const { auto } = await autoState();
  if (!auto.enabled || !auto.origin || !isOpsOrigin(auto.origin)) return;
  const { autoTab = null } = await chrome.storage.session.get("autoTab");
  if (autoTab) return;
  const startedAt = new Date().toISOString();
  if (busy) {
    await recordAuto({ startedAt, reason, ok: false, note: "busy" });
    return;
  }
  let tab;
  try {
    tab = await chrome.tabs.create({ url: `${auto.origin}/ops/gtm-plays?tab=6`, active: false });
  } catch {
    await recordAuto({ startedAt, reason, ok: false, note: "tab" });
    return;
  }
  await chrome.storage.session.set({ autoTab: { tabId: tab.id, startedAt, reason } });
  await chrome.alarms.create(AUTO_TIMEOUT_ALARM, { when: Date.now() + AUTO_TIMEOUT_MIN * 60e3 });
}

async function finishAuto({ ok, note, closeTab = true }) {
  const { autoTab = null } = await chrome.storage.session.get("autoTab");
  if (!autoTab) return;
  await chrome.storage.session.remove("autoTab");
  await chrome.alarms.clear(AUTO_TIMEOUT_ALARM);
  await recordAuto({ startedAt: autoTab.startedAt, reason: autoTab.reason, ok, note });
  if (closeTab) await chrome.tabs.remove(autoTab.tabId).catch(() => {});
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_ALARM) runAuto("schedule").finally(() => planAuto({ catchUp: false }));
  else if (alarm.name === AUTO_TIMEOUT_ALARM) finishAuto({ ok: false, note: "timeout" });
});
chrome.runtime.onStartup.addListener(() => {
  planAuto({ catchUp: true });
});
chrome.runtime.onInstalled.addListener(() => {
  planAuto({ catchUp: false });
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { autoTab = null } = await chrome.storage.session.get("autoTab");
  if (autoTab && autoTab.tabId === tabId) await finishAuto({ ok: false, note: "tab-closed", closeTab: false });
});

// The Ops page (through content.js): whether this tab is an automatic run, the setting, and a run's end.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const origin = sender.origin || (sender.url ? new URL(sender.url).origin : "");
  if (!isOpsOrigin(origin)) return false;
  (async () => {
    const { autoTab = null } = await chrome.storage.session.get("autoTab");
    const mine = Boolean(autoTab && sender.tab && sender.tab.id === autoTab.tabId);
    if (message?.type === "auto-setting") {
      await chrome.storage.local.set({ auto: { enabled: message.enabled === true, origin } });
      await planAuto({ catchUp: message.enabled === true });
    } else if (message?.type === "auto-done" && mine) {
      await finishAuto({ ok: message.ok === true, note: typeof message.note === "string" ? message.note.slice(0, 300) : null });
    }
    reply({ autoRun: message?.type === "hello" && mine, ...(await autoState()) });
  })().catch(() => reply(null));
  return true;
});
