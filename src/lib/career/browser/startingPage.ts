/**
 * Where a run with no starting URL begins, when this browser has nothing of this application open.
 *
 * Without a URL a run continues on the page its browser has open (earlierPagesOfThisBrowser in tool.ts). That holds for
 * the application the browser worked on, not for a new browser, which opens on a blank page, nor for a browser Harper
 * moved on to another posting (kept for its login): 11/24~12/10, 47 first submit runs in a new browser had neither a URL
 * nor a link in the task, and 12 went in; 34 submit runs went on in a browser whose last application was another one,
 * and 7 went in (a reply: "my first attempt used the wrong browser session", still on the other posting). Harper's
 * earlier work on the application in other browsers, or else its posting, says where it is. The browser still checks
 * the page against the task, as it does for any page.
 */

type RunPages = { request?: Record<string, unknown> | null; result?: Record<string, unknown> | null };

export type ApplicationPages = { start?: string; last?: string; posting?: string };

const runRoles = (run: RunPages) => Array.isArray(run.request?.role_refs) ? run.request.role_refs.map(String).filter(Boolean) : [];

/** A page a browser can open again: an http(s) address, not a blank page. */
export function openablePage(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\/\S+$/i.test(text) ? text : "";
}

/**
 * What this browser holds for the application with these roles. `runs`: this browser's earlier runs, newest first.
 * new: no earlier run. other: its latest run that named roles was for none of these. same: otherwise, including a run
 * that names no role (it continues where the browser is, as before).
 */
export function browserApplicationState(runs: RunPages[], roleRefs: string[]): "new" | "same" | "other" {
  if (!runs.length) return "new";
  const named = runs.find(run => runRoles(run).length);
  if (!roleRefs.length || !named) return "same";
  return runRoles(named).some(role => roleRefs.includes(role)) ? "same" : "other";
}

/** The page the other application left this browser on, for the browser to recognize it. */
export function otherApplicationPage(runs: RunPages[]) {
  const named = runs.find(run => runRoles(run).length);
  return named ? openablePage(named.result?.url) || openablePage(named.request?.url) : "";
}

/**
 * Pages of this application from Harper's earlier runs in other browsers (newest first): where its latest work started
 * and the last page it showed.
 */
export function applicationPagesFromRuns(runs: RunPages[], roleRefs: string[]): ApplicationPages {
  const own = runs.filter(run => runRoles(run).some(role => roleRefs.includes(role)));
  const start = own.map(run => openablePage(run.request?.url)).find(Boolean);
  const last = own.map(run => openablePage(run.result?.url)).find(Boolean);
  return { ...(start ? { start } : {}), ...(last ? { last } : {}) };
}

function pagesText(pages: ApplicationPages) {
  const work = [pages.start ? `started at ${pages.start}` : "", pages.last && pages.last !== pages.start ? `last showed ${pages.last}` : ""]
    .filter(Boolean).join(" and ");
  if (work) return `Harper's earlier work on it ${work}`;
  return pages.posting ? `its posting is at ${pages.posting}` : "";
}

/** The line a run without a starting URL gets in place of continuing on this browser's open page. */
export function startingPageLine(state: "new" | "other", pages: ApplicationPages, otherPage = "") {
  const where = pagesText(pages);
  if (state === "new")
    return where ? `No starting URL was given, and this browser starts on a blank page. For this application, ${where}.` : "";
  return [
    `No starting URL was given. The page this browser has open may be another application it worked on${otherPage ? ` (${otherPage})` : ""}:`,
    where ? `unless it is this application's page, go to this application: ${where}.` : "unless it is this application's page, find this application's own page first.",
  ].join(" ");
}
