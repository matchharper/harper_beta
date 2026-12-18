import assert from "node:assert/strict";
import test from "node:test";
import {
  applySiteOf,
  buildOpsTalentMetricsOverview,
  type OverviewSignupRow,
} from "@/lib/ops/talentMetricsOverview";
import { OVERVIEW_TREND_SQL } from "@/lib/ops/talentMetricsOverview.sql";

const now = new Date("2026-11-18T03:00:00.000Z");
const days = (count: number) => count * 24 * 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();

function signup(
  userId: string,
  signedUpAgoDays: number,
  steps: Partial<
    Record<"firstChat" | "gmail" | "delegated" | "connected" | "applyClicked" | "applyHarperClicked", number>
  > = {},
  inFunnel = false
): OverviewSignupRow {
  const signedUpAt = now.getTime() - days(signedUpAgoDays);
  const step = (key: keyof typeof steps) =>
    steps[key] === undefined
      ? null
      : new Date(signedUpAt + days(steps[key]!)).toISOString();
  return {
    applyClickedAt: step("applyClicked"),
    applyHarperClickedAt: step("applyHarperClicked"),
    bucketStart: "2026-11-02",
    connectedAt: step("connected"),
    delegatedAt: step("delegated"),
    firstChatAt: step("firstChat"),
    gmailAt: step("gmail"),
    inFunnel,
    isComparison: false,
    isCurrent: true,
    signedUpAt: new Date(signedUpAt).toISOString(),
    userId,
  };
}

test("funnel counts the last 7 days of signups; channel and Gmail rates count every signup's first 7 days so far", () => {
  const overview = buildOpsTalentMetricsOverview({
    applications: [],
    attribution: new Map([
      ["a", { channel: "jobs", jobSlug: "job-1" }],
      ["b", { channel: "linkedin", jobSlug: null }],
    ]),
    filters: { from: "2026-10-20", interval: "week", to: "2026-11-18" },
    generatedAt: now,
    jobs: [{ companyName: "Acme", isPublished: true, roleTitle: "Engineer", slug: "job-1" }],
    pending: [],
    signups: [
      signup("a", 10, { connected: 2, delegated: 1, firstChat: 0.1, gmail: 0.5 }),
      signup("b", 9, { firstChat: 8, gmail: 3 }),
      signup("c", 2, { firstChat: 0.1 }, true),
      signup("d", 5, { connected: 3, delegated: 1 }, true),
    ],
    trendRows: [
      { activeTalents: 0, applyDelegated: 0, connectedTalents: null, externalConnectedTalents: 0, externalConnections: 0, internalConnections: 0, key: "2026-11-02", rowType: "bucket" },
    ],
  });

  // a connected Gmail on day 0.5 and b on day 3; c and d, still inside their 7 days, stay in the base.
  assert.equal(overview.trend[0].gmailRate24h, 1 / 4);
  assert.equal(overview.trend[0].gmailRate7d, 2 / 4);

  assert.deepEqual(
    overview.funnel.steps.map((step) => [step.key, step.count]),
    [["signup", 2], ["firstChat", 1], ["gmail", 0], ["delegated", 1], ["connected", 1]]
  );
  assert.equal(overview.funnel.medianDaysToConnection, 3);
  assert.deepEqual([overview.funnel.from, overview.funnel.to], ["2026-11-11", "2026-11-17"]);
  assert.equal(overview.summary.signups, 4);
  assert.equal(overview.summary.jobsSignupShare, 1 / 4);
  const jobs = overview.channels.find((row) => row.key === "jobs");
  assert.equal(jobs?.connectedRate, 1);
  // A signup without attribution belongs to 기타. c and d signed up 2 and 5 days ago; d connected on day 3.
  const other = overview.channels.find((row) => row.key === "other");
  assert.equal(other?.signups, 2);
  assert.equal(other?.connectedRate, 1 / 2);
  assert.deepEqual(overview.postings, [
    { companyName: "Acme", delegated: 1, isPublished: true, roleTitle: "Engineer", signups: 1, slug: "job-1" },
  ]);
});

test("apply delegation rates count every signup in the bucket and what they clicked within 24 or 96 hours so far", () => {
  const overview = buildOpsTalentMetricsOverview({
    applications: [],
    attribution: new Map(),
    filters: { from: "2026-10-20", interval: "week", to: "2026-11-18" },
    generatedAt: now,
    jobs: [],
    pending: [],
    signups: [
      signup("a", 10, { applyClicked: 0.2, applyHarperClicked: 0.5 }),
      signup("b", 9, { applyClicked: 0.5, applyHarperClicked: 3 }),
      signup("c", 8, { applyClicked: 2, applyHarperClicked: 5 }),
      // Signed up an hour ago and has not clicked yet: still in the base.
      signup("d", 1 / 24),
    ],
    trendRows: [
      { activeTalents: 0, applyDelegated: 0, connectedTalents: null, externalConnectedTalents: 0, externalConnections: 0, internalConnections: 0, key: "2026-11-02", rowType: "bucket" },
    ],
  });

  assert.equal(overview.trend[0].applyClickRate24h, 2 / 4);
  assert.equal(overview.trend[0].applyHarperRate24h, 1 / 4);
  assert.equal(overview.trend[0].applyHarperRate96h, 2 / 4);
  assert.equal(overview.trend[0].applyHarperTalents96h, 2);
});

test("apply sites group subdomains and pending waits split by days", () => {
  const overview = buildOpsTalentMetricsOverview({
    applications: [
      { at: at(-days(1)), bucketStart: "2026-11-16", host: "job-boards.eu.greenhouse.io", isCurrent: true, sentence: null, status: "completed", submitted: true },
      { at: at(-days(2)), bucketStart: "2026-11-16", host: "job-boards.greenhouse.io", isCurrent: true, sentence: "Stopped before submission.", status: "completed", submitted: false },
      { at: at(-days(3)), bucketStart: "2026-11-16", host: "teamkai.career.greetinghr.com", isCurrent: true, sentence: null, status: "failed", submitted: false },
      { at: at(-days(40)), bucketStart: "2026-10-05", host: "wanted.co.kr", isCurrent: false, sentence: null, status: "completed", submitted: false },
    ],
    attribution: new Map(),
    filters: { from: "2026-10-20", interval: "week", to: "2026-11-18" },
    generatedAt: now,
    jobs: [],
    pending: [
      { since: at(-days(1)), talentId: "a" },
      { since: at(-days(4)), talentId: "a" },
      { since: at(-days(20)), talentId: "b" },
    ],
    signups: [],
    trendRows: [
      { activeTalents: 5, applyDelegated: 4, connectedTalents: null, externalConnectedTalents: 0, externalConnections: 1, internalConnections: 0, key: "2026-11-16", rowType: "bucket" },
    ],
  });

  assert.deepEqual(overview.applySites, [
    { attempts: 1, host: "greetinghr.com", submitted: 0 },
    { attempts: 2, host: "greenhouse.io", submitted: 1 },
  ]);
  assert.equal(overview.applyFailures.length, 2);
  assert.equal(overview.trend[0].applySubmitted, 1);
  assert.equal(overview.trend[0].applyConfirmed, 3);
  assert.equal(overview.trend[0].applyDelegated, 4);
  assert.equal(overview.trend[0].applySuccessRate, 1 / 3);
  assert.deepEqual(
    overview.pendingConnections,
    {
      buckets: [
        { count: 1, label: "0~2일" },
        { count: 1, label: "3~6일" },
        { count: 1, label: "7일 이상" },
      ],
      requests: 3,
      talents: 2,
    }
  );
  assert.equal(applySiteOf("recruit.wanted.co.kr"), "wanted.co.kr");
  assert.equal(applySiteOf(null), "알 수 없음");
});

test("a channel none of whose signups has had 7 days still shows its rates so far", () => {
  const overview = buildOpsTalentMetricsOverview({
    applications: [],
    attribution: new Map([
      ["c", { channel: "agent_sourcing", jobSlug: null }],
      ["d", { channel: "agent_sourcing", jobSlug: null }],
    ]),
    filters: { from: "2026-10-20", interval: "week", to: "2026-11-18" },
    generatedAt: now,
    jobs: [],
    pending: [],
    signups: [
      signup("a", 10, { firstChat: 0.1 }),
      signup("b", 9),
      signup("c", 2, { firstChat: 0.1 }, true),
      signup("d", 5, { connected: 3, delegated: 1 }, true),
    ],
    trendRows: [],
  });

  const agent = overview.channels.find((row) => row.key === "agent_sourcing");
  assert.deepEqual(
    [agent?.signups, agent?.firstChatRate, agent?.delegatedRate, agent?.connectedRate],
    [2, 1 / 2, 1 / 2, 1 / 2]
  );
  const other = overview.channels.find((row) => row.key === "other");
  assert.deepEqual([other?.signups, other?.firstChatRate], [2, 1 / 2]);
  // No signups at all: no rate.
  const seo = overview.channels.find((row) => row.key === "seo");
  assert.deepEqual([seo?.signups, seo?.firstChatRate], [0, null]);
});

test("activity leaves out Harper's own logs: tool calls and outside-service cost receipts", () => {
  // Shaun 11/22: 하퍼가 남긴 비용 기록은 활동이 아님 (career_provider_usage, src/lib/career/resources/providerUsage.ts).
  assert.match(OVERVIEW_TREND_SQL, /left\(coalesce\(log\.type, ''\), 16\) <> 'career_tool_call'/);
  assert.match(OVERVIEW_TREND_SQL, /and log\.type <> 'career_provider_usage'/);
});

test("an application still running stays out of the success rate, the sites and the failures", () => {
  const overview = buildOpsTalentMetricsOverview({
    applications: [
      // Two attempts at one posting: the retry submitted.
      { at: at(-days(1)), attempts: 2, bucketStart: "2026-11-16", host: "jobs.ashbyhq.com", inProgress: false, isCurrent: true, sentence: null, status: "completed", submitted: true },
      { at: at(-days(1)), attempts: 3, bucketStart: "2026-11-16", host: "boards.greenhouse.io", inProgress: false, isCurrent: true, sentence: "Not submitted.", status: "completed", submitted: false },
      { at: at(0), attempts: 1, bucketStart: "2026-11-16", host: "jobs.lever.co", inProgress: true, isCurrent: true, sentence: null, status: "running", submitted: false },
    ],
    attribution: new Map(),
    filters: { from: "2026-10-20", interval: "week", to: "2026-11-18" },
    generatedAt: now,
    jobs: [],
    pending: [],
    signups: [],
    trendRows: [
      { activeTalents: 0, applyDelegated: 0, connectedTalents: null, externalConnectedTalents: 0, externalConnections: 1, internalConnections: 0, key: "2026-11-16", rowType: "bucket" },
    ],
  });

  assert.deepEqual(
    [overview.trend[0].applyConfirmed, overview.trend[0].applyInProgress, overview.trend[0].applySubmitted, overview.trend[0].applyAttempts],
    [3, 1, 1, 6]
  );
  assert.equal(overview.trend[0].applySuccessRate, 1 / 2);
  assert.deepEqual(overview.applySites, [
    { attempts: 1, host: "greenhouse.io", submitted: 0 },
    { attempts: 1, host: "ashbyhq.com", submitted: 1 },
  ]);
  assert.deepEqual(overview.applyFailures.map((row) => row.host), ["boards.greenhouse.io"]);
});

test("before a source's first row its metric is blank, and a comparison needs the source from its start", () => {
  const kst = (date: string) => `${date}T00:00:00+09:00`;
  const overview = buildOpsTalentMetricsOverview({
    applications: [],
    attribution: new Map(),
    filters: { from: "2026-10-27", interval: "week", to: "2026-11-16" },
    generatedAt: now,
    jobs: [],
    pending: [],
    signups: [
      // Signed up before Gmail connections were recorded: out of the Gmail base.
      { ...signup("a", 10, { gmail: 0.5 }), bucketStart: "2026-11-03" },
      { ...signup("b", 9), bucketStart: "2026-11-03" },
      { ...signup("c", 5, { connected: 1 }, true), bucketStart: "2026-11-10" },
      { ...signup("d", 4, { gmail: 0.2 }, true), bucketStart: "2026-11-10" },
    ],
    tracking: {
      applications: kst("2026-11-04"),
      applyClicks: null,
      gmail: new Date(now.getTime() - days(9.5)).toISOString(),
      harperClicks: kst("2026-10-20"),
      introductions: kst("2026-11-04"),
    },
    trendRows: [
      { activeTalents: 3, applyDelegated: 0, connectedTalents: null, externalConnectedTalents: 0, endAt: kst("2026-11-03"), externalConnections: 0, internalConnections: 0, key: "2026-10-27", rowType: "bucket", startAt: kst("2026-10-27") },
      { activeTalents: 3, applyDelegated: 2, connectedTalents: null, externalConnectedTalents: 0, endAt: kst("2026-11-10"), externalConnections: 4, internalConnections: 5, key: "2026-11-03", rowType: "bucket", startAt: kst("2026-11-03") },
      { activeTalents: 3, applyDelegated: 1, connectedTalents: null, externalConnectedTalents: 0, endAt: kst("2026-11-17"), externalConnections: 1, internalConnections: 2, key: "2026-11-10", rowType: "bucket", startAt: kst("2026-11-10") },
      { activeTalents: 9, applyDelegated: 3, connectedTalents: 7, externalConnectedTalents: null, endAt: kst("2026-11-17"), externalConnections: 5, internalConnections: 7, key: "current", rowType: "period", startAt: kst("2026-10-27") },
      { activeTalents: 8, applyDelegated: 0, connectedTalents: 0, externalConnectedTalents: null, endAt: kst("2026-10-27"), externalConnections: 0, internalConnections: 0, key: "comparison", rowType: "period", startAt: kst("2026-10-06") },
    ],
  });

  // The week before 11/04 has no connections or applications to count; the week it began in does.
  assert.deepEqual(
    overview.trend.map((point) => [point.externalConnections, point.internalConnections, point.applyConfirmed, point.applyDelegated]),
    [[null, null, null, 0], [4, 5, 0, 2], [1, 2, 0, 1]]
  );
  // No 지원하기 click was ever recorded.
  assert.deepEqual(overview.trend.map((point) => point.applyClickRate24h), [null, null, null]);
  // a signed up before the first Gmail connection: the 11/03 bucket's base is b alone.
  assert.deepEqual(overview.trend.map((point) => point.gmailRate24h), [null, 0, 1 / 2]);
  // The current period counts what was recorded; the comparison predates the sources.
  assert.deepEqual(
    [overview.summary.externalConnections, overview.summary.internalConnections, overview.summary.connectedTalents],
    [5, 7, 7]
  );
  assert.deepEqual(
    [overview.comparison.externalConnections, overview.comparison.internalConnections, overview.comparison.connectedTalents],
    [null, null, null]
  );
  assert.equal(overview.comparison.activeTalents, 8);
});
