/**
 * Whether a posting still takes applications, asked of its job site right before a run nobody waits on shows
 * Harper its candidates (the periodic run's list, a scheduled run's search result). The database's closed
 * marks come from the collectors, which read each source about once a day; of 1,075 postings recommended in
 * three days and still open in the database, 43 (4.0%) were already closed on their job site, each confirmed
 * closed by a second route (2026-12-11).
 *
 * Only job sites that answer the question themselves are asked: Greenhouse, Lever, Ashby, Workday, Workable
 * and Wanted. LinkedIn, sites that refuse the request and pages that answer 200 whether open or not are left
 * as the database has them, without a request.
 *
 * A posting is closed only when the site says this posting is gone while the employer's board is still
 * there. A renamed or removed board answers "not found" for every posting on it, open ones included
 * (jobs.eu.lever.co/pnlfin, 2026-12-11: the board page answered 404 while its postings were open in the
 * API). Timeouts, refusals and any other answer leave the posting as it was.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { JobPostingGoneError, readAtsPosting } from "../atsPostings";

export type PostingState = "closed" | "open" | "unknown";
export type PostingRef = { role_id: string; external_jd_url?: string | null };

/** One request's limit; a posting is asked at most two requests in a row. */
const REQUEST_TIMEOUT_MS = 4_000;
/** One posting's limit, whatever its job site's reader does. */
const POSTING_TIMEOUT_MS = 9_000;
const HEADERS = { "User-Agent": "HarperJobPostingReader/1.0" };
const part = encodeURIComponent;

async function request(fetcher: typeof fetch, url: string, accept: string) {
  return fetcher(url, { headers: { ...HEADERS, Accept: accept }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}
/** The answer's status alone; the body is not downloaded. */
async function statusOf(fetcher: typeof fetch, url: string, accept = "application/json") {
  const response = await request(fetcher, url, accept);
  void response.body?.cancel().catch(() => undefined);
  return response.status;
}
/** The posting's answer, and when it is "not found", whether the board it was on still answers. */
async function goneFromLiveBoard(fetcher: typeof fetch, posting: string, board: string, accept?: string): Promise<PostingState> {
  const status = await statusOf(fetcher, posting, accept);
  if (status === 200) return "open";
  if (status !== 404 && status !== 410) return "unknown";
  return (await statusOf(fetcher, board, accept)) === 200 ? "closed" : "unknown";
}

async function ask(raw: string, fetcher: typeof fetch): Promise<PostingState> {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  // The board's name stays as the URL writes it: Lever's API tells "Coda" from "coda".
  const path = url.pathname.split("/").filter(Boolean);
  if ((host === "job-boards.greenhouse.io" || host === "boards.greenhouse.io") && path[1]?.toLowerCase() === "jobs" && path[2]) {
    const board = `https://boards-api.greenhouse.io/v1/boards/${part(path[0])}`;
    return goneFromLiveBoard(fetcher, `${board}/jobs/${part(path[2])}`, board);
  }
  if ((host === "jobs.lever.co" || host === "jobs.eu.lever.co") && path[1]) {
    const board = `https://${host.replace("jobs.", "api.")}/v0/postings/${part(path[0])}`;
    return goneFromLiveBoard(fetcher, `${board}/${part(path[1])}`, `${board}?limit=1`);
  }
  if (host === "jobs.ashbyhq.com" && path[1]) {
    const board = `https://jobs.ashbyhq.com/${part(path[0])}`;
    return goneFromLiveBoard(fetcher, `${board}/${part(path[1])}`, board, "text/html");
  }
  if (host === "wanted.co.kr" && path[0]?.toLowerCase() === "wd" && /^\d+$/.test(path[1] ?? "")) {
    const response = await request(fetcher, `https://www.wanted.co.kr/api/v4/jobs/${path[1]}`, "application/json");
    if (response.status !== 200) return "unknown";
    const status = (await response.json())?.job?.status;
    return status === "close" ? "closed" : status === "active" ? "open" : "unknown";
  }
  // Workday and Workable: the reader a found posting is saved with; it answers null for any other site.
  try {
    return (await readAtsPosting(url.toString(), fetcher)) ? "open" : "unknown";
  } catch (error) {
    if (error instanceof JobPostingGoneError) return "closed";
    throw error;
  }
}

/** What the posting's own job site says. Never throws: a site that cannot be asked answers "unknown". */
export async function postingState(url: string, fetcher: typeof fetch = fetch): Promise<PostingState> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ask(url, fetcher),
      new Promise<PostingState>(resolve => { timer = setTimeout(() => resolve("unknown"), POSTING_TIMEOUT_MS); }),
    ]);
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Marks postings closed the way the collectors do, so every later read leaves them out. A row that changed
 * since it was read (another URL, already closed) is left alone.
 */
async function markClosed(admin: TalentAdminClient, roles: PostingRef[]) {
  const now = new Date().toISOString();
  await Promise.all(roles.map(async role => {
    const { error } = await (admin.from as any)("company_roles")
      .update({ status: "ended", is_expired: true, expired_at: now, updated_at: now })
      .eq("role_id", role.role_id).eq("source_type", "external").eq("external_jd_url", role.external_jd_url)
      .not("is_expired", "is", true);
    if (error) throw new Error(error.message);
  }));
}

/**
 * The roles among these whose job site says the posting is closed, asked together. They are marked closed
 * before this returns, so reads that follow (a search's ranking of its matching) count them as closed; a
 * mark that fails is tried again by the next run that meets the posting, and the caller still leaves the
 * role out of what it shows now.
 */
export async function findClosedPostings(admin: TalentAdminClient, roles: readonly PostingRef[],
  fetcher: typeof fetch = fetch): Promise<Set<string>> {
  const asked = roles.filter(role => role.role_id && role.external_jd_url);
  const states = await Promise.all(asked.map(role => postingState(role.external_jd_url!, fetcher)));
  const closed = asked.filter((_, index) => states[index] === "closed");
  if (closed.length)
    await markClosed(admin, closed).catch(error => console.warn("[career] closed postings not marked", { error: String(error) }));
  return new Set(closed.map(role => role.role_id));
}
