import { browserRunAwaitsVerification, browserRunSubmission } from "./submissionReceipt";

/**
 * Where a browser run stopped short of its task, as the browser agent reports it (runOutputSchema `stoppedAt`, kept as
 * given and read case-insensitively). sign_in: a page asking the applicant to sign in, sign up or choose an account,
 * which the browser is not past, while the task needed it past. sign_in_as_asked: such a page where the task asked to
 * stop there or only to look. posting_closed: the posting is closed, removed or takes no more applications.
 */
export type BrowserRunStop = "sign_in" | "sign_in_as_asked" | "posting_closed";
const STOPS: readonly string[] = ["sign_in", "sign_in_as_asked", "posting_closed"];

export function browserRunStop(result: Record<string, unknown>): BrowserRunStop | null {
  const value = typeof result.stoppedAt === "string" ? result.stoppedAt.trim().toLowerCase() : "";
  return STOPS.includes(value) ? value as BrowserRunStop : null;
}

/**
 * Job platforms and aggregators: an application there can often go through the company's own careers page or ATS
 * instead, which the application skill looks for first (Wanted, Remember, JobKorea, Saramin, Jumpit, LinkedIn,
 * JobStreet and the like). 12/5-12/10: most runs that stopped at a sign-up or sign-in here were Harper looking for
 * that route, not applying.
 */
const JOB_PLATFORM_HOST = /(^|\.)(wanted\.co\.kr|wanted\.jobs|rememberapp\.co\.kr|remember\.co\.kr|jobkorea\.co\.kr|saramin\.co\.kr|jumpit\.co\.kr|rallit\.com|groupby\.kr|catch\.co\.kr|incruit\.com|linkedin\.com|jobstreet\.[a-z.]+|jobsdb\.com|seek\.com(\.au)?|indeed\.com|glassdoor\.[a-z.]+)$/;
/** A sign-in provider's own page says nothing about whose site it signs into: the run's starting page does. */
const SIGN_IN_PROVIDER_HOST = /(^|\.)(accounts\.google\.com|accounts\.kakao\.com|kauth\.kakao\.com|nid\.naver\.com|appleid\.apple\.com|login\.microsoftonline\.com)$/;

function hostOf(url: unknown) {
  if (typeof url !== "string" || !url.trim()) return undefined;
  try { return new URL(url).hostname.toLowerCase(); } catch { return undefined; }
}

/** Whether the sign-in the run stopped at belongs to a job platform, by the page it ended on (else the one it started at). */
export function signInOnJobPlatform(request: Record<string, unknown>, result: Record<string, unknown>) {
  const ended = hostOf(result.url);
  const host = ended && !SIGN_IN_PROVIDER_HOST.test(ended) ? ended : hostOf(request.url);
  return Boolean(host && JOB_PLATFORM_HOST.test(host));
}

/**
 * A run for an application that ends at a sign-in or account page hands its browser to the person, whatever the
 * browser agent answered for needsUser: only they can sign in (Harper never handles a password), so a browser kept
 * with Harper there waits for no one. 11/24-12/07: 120 applications ended at a sign-in or account page; 76 of those
 * runs stopped there without handing over (the agent reports an account choice the task didn't settle), and in 41
 * nothing handed the browser over afterwards. One exception: a run that was only looking and stopped at a job
 * platform's sign-in keeps the browser, because Harper first looks for the company's own posting, and asking the
 * person to sign up on a platform before that could be for nothing. A run that submitted or may have, one waiting at
 * a verification screen (a code Harper supplies), one tied to no application and one that did not complete keep their
 * own answer.
 */
export function withSignInHandover(
  run: { status?: string; request: Record<string, unknown> },
  result: Record<string, unknown>,
): Record<string, unknown> {
  if (run.status !== "completed" || result.needsUser === true) return result;
  const stop = browserRunStop(result);
  if (stop !== "sign_in" && (stop !== "sign_in_as_asked" || signInOnJobPlatform(run.request, result))) return result;
  if (!Array.isArray(run.request.role_refs) || !run.request.role_refs.length) return result;
  const receipt = browserRunSubmission(result);
  if (receipt === "yes" || receipt === "unclear" || browserRunAwaitsVerification(result)) return result;
  return { ...result, needsUser: true, handedOver: "sign_in" };
}
