import assert from "node:assert/strict";
import test from "node:test";
import { findClosedPostings, postingState } from "./postingLiveness";

/** A job site that answers each URL with a status (and body); a URL it was not given fails the test. */
function site(answers: Record<string, number | { status: number; body: unknown }>) {
  const asked: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const answer = answers[url];
    if (answer === undefined) throw new Error(`unexpected request: ${url}`);
    const { status, body } = typeof answer === "number" ? { status: answer, body: {} } : answer;
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { asked, fetcher };
}

const GREENHOUSE = "https://boards-api.greenhouse.io/v1/boards/acme";

test("a posting is closed when its job site says it is gone and the employer's board still answers", async () => {
  const greenhouse = site({ [`${GREENHOUSE}/jobs/11`]: 200, [`${GREENHOUSE}/jobs/12`]: 404, [GREENHOUSE]: 200 });
  assert.equal(await postingState("https://job-boards.greenhouse.io/acme/jobs/11?gh_src=x", greenhouse.fetcher), "open");
  // An open posting costs one request.
  assert.deepEqual(greenhouse.asked, [`${GREENHOUSE}/jobs/11`]);
  assert.equal(await postingState("https://boards.greenhouse.io/acme/jobs/12", greenhouse.fetcher), "closed");

  // Lever's API tells the board "Coda" from "coda", so the name stays as the URL writes it.
  const lever = site({
    "https://api.lever.co/v0/postings/Coda/aaa": 200,
    "https://api.lever.co/v0/postings/Coda/bbb": 404, "https://api.lever.co/v0/postings/Coda?limit=1": 200,
    "https://api.eu.lever.co/v0/postings/acme/ccc": 200,
  });
  assert.equal(await postingState("https://jobs.lever.co/Coda/aaa", lever.fetcher), "open");
  assert.equal(await postingState("https://jobs.lever.co/Coda/bbb/apply", lever.fetcher), "closed");
  assert.equal(await postingState("https://jobs.eu.lever.co/acme/ccc", lever.fetcher), "open");

  const ashby = site({ "https://jobs.ashbyhq.com/acme/1f": 404, "https://jobs.ashbyhq.com/acme": 200, "https://jobs.ashbyhq.com/acme/2f": 200 });
  assert.equal(await postingState("https://jobs.ashbyhq.com/acme/1f?utm_source=x", ashby.fetcher), "closed");
  assert.equal(await postingState("https://jobs.ashbyhq.com/acme/2f", ashby.fetcher), "open");

  const wanted = site({
    "https://www.wanted.co.kr/api/v4/jobs/1": { status: 200, body: { job: { status: "close" } } },
    "https://www.wanted.co.kr/api/v4/jobs/2": { status: 200, body: { job: { status: "active" } } },
    "https://www.wanted.co.kr/api/v4/jobs/3": { status: 200, body: { job: { status: "draft" } } },
    "https://www.wanted.co.kr/api/v4/jobs/4": 429,
  });
  assert.equal(await postingState("https://www.wanted.co.kr/wd/1?client_id=abc", wanted.fetcher), "closed");
  assert.equal(await postingState("https://www.wanted.co.kr/wd/2", wanted.fetcher), "open");
  assert.equal(await postingState("https://www.wanted.co.kr/wd/3", wanted.fetcher), "unknown");
  assert.equal(await postingState("https://www.wanted.co.kr/wd/4", wanted.fetcher), "unknown");

  const workday = "https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/Careers/job/Seoul";
  const cxs = site({
    [`${workday}/Engineer_R1`]: { status: 200, body: { jobPostingInfo: { title: "Engineer", canApply: false } } },
    [`${workday}/Engineer_R2`]: { status: 200, body: { jobPostingInfo: { title: "Engineer" } } },
    [`${workday}/Engineer_R3`]: 500,
  });
  assert.equal(await postingState("https://acme.wd1.myworkdayjobs.com/Careers/job/Seoul/Engineer_R1", cxs.fetcher), "closed");
  assert.equal(await postingState("https://acme.wd1.myworkdayjobs.com/Careers/job/Seoul/Engineer_R2", cxs.fetcher), "open");
  assert.equal(await postingState("https://acme.wd1.myworkdayjobs.com/Careers/job/Seoul/Engineer_R3", cxs.fetcher), "unknown");
});

test("a board that is gone, a refusal or a failed request leaves the posting as it was", async () => {
  // Every posting of a renamed or removed board answers "not found", the open ones too.
  const renamed = site({ [`${GREENHOUSE}/jobs/11`]: 404, [GREENHOUSE]: 404,
    "https://jobs.ashbyhq.com/acme/1f": 404, "https://jobs.ashbyhq.com/acme": 404,
    "https://api.lever.co/v0/postings/acme/aaa": 404, "https://api.lever.co/v0/postings/acme?limit=1": 404 });
  assert.equal(await postingState("https://job-boards.greenhouse.io/acme/jobs/11", renamed.fetcher), "unknown");
  assert.equal(await postingState("https://jobs.ashbyhq.com/acme/1f", renamed.fetcher), "unknown");
  assert.equal(await postingState("https://jobs.lever.co/acme/aaa", renamed.fetcher), "unknown");

  const refused = site({ [`${GREENHOUSE}/jobs/11`]: 403, [`${GREENHOUSE}/jobs/12`]: 404, [GREENHOUSE]: 429 });
  assert.equal(await postingState("https://job-boards.greenhouse.io/acme/jobs/11", refused.fetcher), "unknown");
  assert.equal(await postingState("https://job-boards.greenhouse.io/acme/jobs/12", refused.fetcher), "unknown");

  const down = (async () => { throw new Error("network down"); }) as unknown as typeof fetch;
  assert.equal(await postingState("https://job-boards.greenhouse.io/acme/jobs/11", down), "unknown");
  assert.equal(await postingState("not a url", down), "unknown");
});

test("job sites that do not answer the question are not asked", async () => {
  const none = site({});
  for (const url of ["https://www.linkedin.com/jobs/view/4321", "https://career.rememberapp.co.kr/job/posting/1",
    "https://acme.career.greetinghr.com/o/1", "https://careers.acme.com/jobs/1"])
    assert.equal(await postingState(url, none.fetcher), "unknown");
  assert.deepEqual(none.asked, []);
});

test("closed postings are marked the way the collectors mark them, and the others are left alone", async () => {
  const updates: Array<{ values: Record<string, unknown>; filters: string[] }> = [];
  const admin = { from: (table: string) => ({ update: (values: Record<string, unknown>) => {
    const filters = [table];
    const query: any = { eq: (k: string, v: unknown) => { filters.push(`${k}=${v}`); return query; },
      not: (k: string, op: string, v: unknown) => { filters.push(`${k} not ${op} ${v}`); return query; },
      then: (resolve: (value: { error: null }) => void) => { updates.push({ values, filters }); resolve({ error: null }); } };
    return query;
  } }) } as any;
  const board = site({ [`${GREENHOUSE}/jobs/11`]: 200, [`${GREENHOUSE}/jobs/12`]: 404, [GREENHOUSE]: 200 });
  const closed = await findClosedPostings(admin, [
    { role_id: "open", external_jd_url: "https://job-boards.greenhouse.io/acme/jobs/11" },
    { role_id: "gone", external_jd_url: "https://job-boards.greenhouse.io/acme/jobs/12" },
    { role_id: "linkedin", external_jd_url: "https://www.linkedin.com/jobs/view/1" },
    { role_id: "no-url", external_jd_url: null },
  ], board.fetcher);
  assert.deepEqual([...closed], ["gone"]);
  assert.equal(updates.length, 1);
  assert.deepEqual({ status: updates[0].values.status, is_expired: updates[0].values.is_expired }, { status: "ended", is_expired: true });
  assert.equal(updates[0].values.expired_at, updates[0].values.updated_at);
  assert.deepEqual(updates[0].filters, ["company_roles", "role_id=gone", "source_type=external",
    "external_jd_url=https://job-boards.greenhouse.io/acme/jobs/12", "is_expired not is true"]);

  // A mark that cannot be written still leaves the posting out of this read.
  const readOnly = { from: () => ({ update: () => { throw new Error("read-only"); } }) } as any;
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.deepEqual([...await findClosedPostings(readOnly, [{ role_id: "gone", external_jd_url: "https://job-boards.greenhouse.io/acme/jobs/12" }], board.fetcher)], ["gone"]);
  } finally { console.warn = warn; }
});

test("a page read with spares shows the top open options and counts the closed ones as closed", async () => {
  process.env.OPENAI_API_KEY ??= "synthetic-no-network";
  const { leaveOutClosed } = await import("./externalEvaluationResults");
  const page = { evaluations: Array.from({ length: 15 }, (_, index) => ({ id: `e${index + 1}`, role_id: `r${index + 1}` })),
    evaluationCount: 40, remainingEvaluationCount: 25, expiredRoleCount: 3, evaluationCursor: "e15" } as any;
  const kept = leaveOutClosed(page, new Set(["r2", "r9"]), 10);
  assert.deepEqual(kept.evaluations.map((item: { id: string }) => item.id), ["e1", "e3", "e4", "e5", "e6", "e7", "e8", "e10", "e11", "e12"]);
  // 38 open options remain, ten of them shown; the next page starts after the last one shown.
  assert.deepEqual([kept.evaluationCount, kept.remainingEvaluationCount, kept.expiredRoleCount, kept.evaluationCursor], [38, 28, 5, "e12"]);
  // Nothing closed: the spares go back to the rest.
  const all = leaveOutClosed(page, new Set(), 10);
  assert.deepEqual([all.evaluations.length, all.evaluationCount, all.remainingEvaluationCount, all.evaluationCursor], [10, 40, 30, "e10"]);
  // A short list has nothing after it.
  const short = leaveOutClosed({ ...page, evaluations: page.evaluations.slice(0, 3), evaluationCount: 3, remainingEvaluationCount: 0, evaluationCursor: null },
    new Set(["r1"]), 10);
  assert.deepEqual([short.evaluations.length, short.evaluationCount, short.remainingEvaluationCount, short.evaluationCursor], [2, 2, 0, null]);
});
