import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpsUpdateMetrics,
  changeMovesChart,
  exploreCardTotals,
  kstMidnightMs,
  latestTrackedDeploy,
  OPS_EXPLORE_CHARTS,
  OPS_HEADLINE_CHART,
  OPS_RECOMMENDATION_CHARTS,
  OPS_JOBS_WITH_ROLE_CHART,
  OPS_SURFACE_CHARTS,
  OPS_TRACKED_CHANGES,
  sumValues,
  trackedChangeComparison,
  trackedChangeDeploys,
  UPDATE_METRICS,
  updateMetricBetween,
  updateMetricChartValue,
  updateMetricPeriodValue,
  updateMetricsWindow,
  type OpsUpdateMetricsResponse,
  type UpdateMetricsJobsVisitRow,
  type UpdateMetricsExploreCardRow,
  type UpdateMetricsExploreRow,
  type UpdateMetricsSignupRow,
} from "@/lib/ops/updateMetrics";
import {
  formatUpdateMetricDelta,
  formatUpdateMetricSample,
  formatUpdateMetricValue,
  updateMetricPoints,
  updateMetricSeriesColors,
} from "@/components/ops/metrics/updateMetricPoints";
import { confirmedApplicationCtes, OVERVIEW_APPLICATIONS_SQL } from "@/lib/ops/talentMetricsOverview.sql";
import { UPDATE_METRICS_APPLICATIONS_SQL } from "@/lib/ops/updateMetrics.sql";

const DAY = 24 * 60 * 60 * 1000;
const day0 = kstMidnightMs("2026-11-20");
// Noon KST on 11/23: that day is half over.
const nowMs = day0 + 3.5 * DAY;

function signup(userId: string, offsetDays: number, overrides: Partial<UpdateMetricsSignupRow> = {}): UpdateMetricsSignupRow {
  return {
    applyWithHarperAt: null,
    disliked3d: 0,
    firstChatAt: null,
    gmailAt: null,
    gmailProposedAt: null,
    hasMaterials: false,
    liked3d: 0,
    onboardingSubmittedAt: null,
    recommendations3d: 0,
    signedUpAt: new Date(day0 + offsetDays * DAY).toISOString(),
    userId,
    ...overrides,
  };
}

const at = (offsetDays: number) => new Date(day0 + offsetDays * DAY).toISOString();

const empty = {
  applications: [],
  emails: [],
  jobsWithoutRoleUserIds: new Set<string>(),
  jobsWithRole: [],
  landing: [],
  recommendations: [],
  signups: [],
  surfaces: [],
  unseenReplies: [],
};

test("every metric a chart or folded row uses is defined", () => {
  const used = [OPS_HEADLINE_CHART, ...OPS_TRACKED_CHANGES].flatMap((chart) => [
    ...(chart.bars ?? []),
    ...(chart.lines ?? []),
    chart.primary,
  ]);
  for (const key of used) assert.ok(UPDATE_METRICS[key], key);
  // Bars share the left axis and lines the right one, so each side keeps one unit.
  for (const change of OPS_TRACKED_CHANGES) {
    const units = (keys: readonly string[] = []) => new Set(keys.map((key) => UPDATE_METRICS[key as keyof typeof UPDATE_METRICS].unit));
    assert.ok(units(change.bars).size <= 1, change.key);
    assert.ok(units(change.lines).size <= 1, change.key);
  }
  assert.equal(new Set(OPS_TRACKED_CHANGES.map((change) => change.key)).size, OPS_TRACKED_CHANGES.length);
});

test("cohort values sit on the signup day and count only the first 24 hours or 3 days", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    nowMs,
    signups: [
      signup("a", 0.1, { firstChatAt: at(0.2), recommendations3d: 2, liked3d: 1 }),
      // Chatted on day 2: inside 3 days, outside 24 hours.
      signup("b", 0.2, { firstChatAt: at(2), recommendations3d: 1 }),
      // Chatted on day 5: too late for both.
      signup("c", 0.3, { firstChatAt: at(5) }),
      signup("d", 3.2, { firstChatAt: at(3.3) }),
    ],
    to: "2026-11-30",
  });
  assert.deepEqual(result.days, ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"]);
  assert.deepEqual(result.metrics.chatRate24h?.[0], { denominator: 3, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.chatRate3d?.[0], { denominator: 3, kind: "rate", numerator: 2 });
  assert.deepEqual(result.metrics.recipientLikeRate?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.chatRate3d?.[3], { denominator: 1, kind: "rate", numerator: 1 });
  // The running day counts as the half that has passed.
  assert.deepEqual(result.metrics.signups?.[3], { days: 0.5, kind: "count", value: 1 });
});

test("mail and unseen-reply rows become counts and rates per day", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    emails: [{ choiceActed: 2, choiceEmails: 4, day: "2026-11-21", plainActed: 1, plainEmails: 6, choiceReplied: 1, plainReplied: 1 }],
    from: "2026-11-20",
    nowMs,
    to: "2026-11-23",
    unseenReplies: [{ acted: 1, day: "2026-11-22", emailed: 2, reviewed: 5 }],
  });
  assert.deepEqual(result.metrics.emailActionRate?.[1], { denominator: 10, kind: "rate", numerator: 3 });
  assert.equal(updateMetricChartValue(result.metrics.choiceEmailActionRate?.[1]), 0.5);
  assert.equal(updateMetricChartValue(result.metrics.unseenReviewed?.[2]), 5);
  assert.equal(updateMetricChartValue(result.metrics.unseenEmailActionRate?.[2]), 0.5);
  assert.equal(updateMetricChartValue(result.metrics.unseenEmailActionRate?.[0]), null);
});

test("정기 메일: reactions are read per mail on one row and per run, mailed or not, on the other", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    nowMs,
    periodicMail: [
      {
        day: "2026-11-21", inHours: 6, mailed: 8, mailReplied: 1, mailReturned: 3, mailVisited: 2, opened: 4, ran: 10,
        runReplied: 1, runReturned: 4, runVisited: 3,
      },
    ],
    to: "2026-11-23",
  });
  const value = (key: keyof typeof UPDATE_METRICS, day = 1) => updateMetricChartValue(result.metrics[key]?.[day]);
  assert.equal(value("periodicRuns"), 10);
  assert.equal(value("periodicMails"), 8);
  assert.equal(value("periodicMailRate"), 0.8);
  assert.equal(value("periodicMailDaytimeRate"), 0.75);
  assert.equal(value("periodicMailOpenRate"), 0.5);
  assert.equal(value("periodicMailVisitRate"), 0.25);
  assert.equal(value("periodicMailReplyRate"), 0.125);
  assert.equal(value("periodicMailReturnRate"), 0.375);
  assert.equal(value("periodicRunVisitRate"), 0.3);
  assert.equal(value("periodicRunReplyRate"), 0.1);
  assert.equal(value("periodicRunReturnRate"), 0.4);
  assert.equal(value("periodicRunReturnRate", 0), null);
});

test("landing visits convert to signup and to finished onboarding within a day of the visit", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    landing: [
      { at: at(0.1), onboardedAt: at(0.3), signedUpAt: at(0.2), startedAt: at(0.15) },
      // Signed up the same day, never finished onboarding.
      { at: at(0.2), onboardedAt: null, signedUpAt: at(0.25) },
      // Signed up within the day, finished onboarding two days later.
      { at: at(0.3), onboardedAt: at(2.5), signedUpAt: at(0.4) },
      { at: at(0.4), signedUpAt: null },
    ],
    nowMs,
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.landingConversion?.[0], { denominator: 4, kind: "rate", numerator: 3 });
  assert.deepEqual(result.metrics.landingOnboardedConversion?.[0], { denominator: 4, kind: "rate", numerator: 1 });
});

test("Google job search visits count browsers and those that signed up within a day of the visit", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    googleJobs: [
      { at: at(0.1), signedUpAt: at(0.2) },
      // Signed up two days later: not within the day.
      { at: at(0.2), signedUpAt: at(2.3) },
      { at: at(0.3), signedUpAt: null },
      { at: at(1.1), signedUpAt: at(1.15) },
    ],
    nowMs,
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.googleJobsVisitors?.slice(0, 2), [
    { days: 1, kind: "count", value: 3 },
    { days: 1, kind: "count", value: 1 },
  ]);
  assert.deepEqual(result.metrics.googleJobsSignups?.[0], { days: 1, kind: "count", value: 1 });
  assert.deepEqual(result.metrics.googleJobsSignupRate?.[0], { denominator: 3, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.googleJobsSignupRate?.[1], { denominator: 1, kind: "rate", numerator: 1 });
  // Without the rows (older callers) every day is zero.
  const none = buildOpsUpdateMetrics({ ...empty, from: "2026-11-20", nowMs, to: "2026-11-23" });
  assert.deepEqual(none.metrics.googleJobsVisitors?.[0], { days: 1, kind: "count", value: 0 });
});

test("linked job rates use all attributed signups, stay on signup day, and pool people across days", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    nowMs,
    signups: [
      signup("recommended", 0.1),
      signup("no-recommendation", 0.2),
      signup("unlinked", 0.3, { recommendations3d: 1 }),
      signup("other-channel", 0.4, { recommendations3d: 1 }),
      signup("requested", 1.1),
      signup("recent", 3.2),
    ],
    jobsWithoutRoleUserIds: new Set(["unlinked"]),
    jobsWithRole: [
      { userId: "recommended", recommended3d: true, connectionRequested3d: false },
      { userId: "no-recommendation", recommended3d: false, connectionRequested3d: false },
      { userId: "requested", recommended3d: true, connectionRequested3d: true },
      { userId: "recent", recommended3d: false, connectionRequested3d: false },
      // A row outside the included signup cohort cannot enter the numerator or denominator.
      { userId: "excluded", recommended3d: true, connectionRequested3d: true },
    ],
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.jobsWithRoleRecommended?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.jobsWithRoleConnectionRequested?.[0], { denominator: 2, kind: "rate", numerator: 0 });
  assert.deepEqual(result.metrics.jobsWithRoleRecommended?.[3], { denominator: 1, kind: "rate", numerator: 0 });
  assert.equal(updateMetricChartValue(result.metrics.jobsWithRoleSignups?.[0]), 2);
  assert.equal(updateMetricChartValue(result.metrics.jobsWithoutRoleRecommended?.[0]), 1);
  assert.equal(updateMetricChartValue(result.metrics.jobsWithRoleRecommended?.[2]), null);
  const [week] = updateMetricPoints(result, { from: "2026-11-20", to: "2026-11-23" }, "week");
  assert.equal(week?.jobsWithRoleSignups, 3);
  assert.equal(week?.jobsWithRoleRecommended, 2 / 3);
  assert.equal(week?.jobsWithRoleConnectionRequested, 1 / 3);
});

test("weeks start on Monday and pool their days", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-15",
    nowMs: kstMidnightMs("2026-11-25"),
    signups: [signup("a", -4, { firstChatAt: at(-3.9) }), signup("b", 0.5), signup("c", 3.5, { firstChatAt: at(3.6) })],
    to: "2026-11-24",
  });
  const weeks = updateMetricPoints(result, { from: "2026-11-16", to: "2026-11-24" }, "week");
  assert.deepEqual(
    weeks.map((point) => [point.startDay, point.endDay, point.label]),
    [
      ["2026-11-16", "2026-11-22", "11.16"],
      ["2026-11-23", "2026-11-24", "11.23"],
    ]
  );
  assert.equal(weeks[0]?.signups, 2);
  assert.equal(weeks[0]?.chatRate3d, 0.5);
});

test("a folded row compares the days since the deploy with the 28 days before it", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-10-23",
    nowMs,
    signups: [
      signup("before-1", -10, { firstChatAt: at(-9.9) }),
      signup("before-2", -3),
      signup("after", 1, { firstChatAt: at(1.1) }),
    ],
    to: "2026-11-23",
  });
  const comparison = trackedChangeComparison(result, { deployedOn: "2026-11-20", primary: "chatRate3d" });
  assert.equal(updateMetricPeriodValue(comparison.before), 0.5);
  assert.equal(updateMetricPeriodValue(comparison.after), 1);
  // Counts compare per day: 2 signups over 28 days before, 1 over the 3.5 days since.
  const signups = trackedChangeComparison(result, { deployedOn: "2026-11-20", primary: "signups" });
  assert.equal(updateMetricPeriodValue(signups.before), 2 / 28);
  assert.equal(updateMetricPeriodValue(signups.after), 1 / 3.5);
});

test("the server reads 28 days before the earliest tracked deploy", () => {
  const earliest = OPS_TRACKED_CHANGES.flatMap((change) => change.deployedOn ?? []).sort()[0];
  assert.ok(earliest);
  const window = updateMetricsWindow({ from: "2026-11-20", to: "2026-11-24" });
  assert.equal(window.to, "2026-11-24");
  assert.ok(window.from <= earliest);
  assert.equal(
    Date.parse(`${earliest}T00:00:00Z`) - Date.parse(`${window.from}T00:00:00Z`),
    28 * DAY
  );
});

test("a chart marks only the changes that move it", () => {
  const byKey = new Map(OPS_TRACKED_CHANGES.map((change) => [change.key, change]));
  const gmail = byKey.get("2026-11-20-gmail");
  const landing = byKey.get("2026-11-20-landing");
  assert.ok(gmail && landing);
  assert.equal(changeMovesChart(gmail, "gmail"), true);
  assert.equal(changeMovesChart(landing, "gmail"), false);
  assert.equal(changeMovesChart(landing, "signups"), true);
  // The headline marks every tracked change; a change's own chart marks only itself.
  assert.equal(changeMovesChart(landing, "headline"), true);
  assert.equal(changeMovesChart(landing, { change: gmail.key }), false);
  for (const change of OPS_TRACKED_CHANGES) {
    assert.ok(change.links.every((link) => link.url.startsWith("https://")), change.key);
    assert.equal(new Set(change.talentCharts).size, change.talentCharts.length, change.key);
  }
});

test("people who clicked a place count once in a week, however many days they came back", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    nowMs,
    surfaces: [
      { day: "2026-11-20", event: "similarClickers", userId: "a" },
      { day: "2026-11-21", event: "similarClickers", userId: "a" },
      { day: "2026-11-21", event: "similarClickers", userId: "b" },
      { day: "2026-11-21", event: "similarFeedbackers", userId: "b" },
      // Outside the days read: ignored.
      { day: "2026-11-30", event: "similarClickers", userId: "c" },
    ],
    to: "2026-11-23",
  });
  assert.equal(updateMetricChartValue(result.metrics.similarClickers?.[0]), 1);
  assert.equal(updateMetricChartValue(result.metrics.similarClickers?.[1]), 2);
  assert.equal(updateMetricChartValue(result.metrics.similarFeedbackers?.[1]), 1);
  assert.equal(updateMetricChartValue(result.metrics.actionItemClickers?.[1]), 0);

  // 11/20 (Fri) to 11/23 (Mon) is two weeks on the screen; a and b are 2 people in the first, not 3.
  const [firstWeek] = updateMetricPoints(result, { from: "2026-11-20", to: "2026-11-23" }, "week");
  assert.equal(firstWeek?.similarClickers, 2);
  // Pooled, the two days hold 2 people; compared over a period, it is people per day: 3 person-days over 2 days.
  const pooled = sumValues(result.metrics.similarClickers?.slice(0, 2) ?? []);
  assert.equal(updateMetricChartValue(pooled), 2);
  assert.equal(updateMetricPeriodValue(pooled), 1.5);

  for (const chart of [...OPS_SURFACE_CHARTS, ...OPS_RECOMMENDATION_CHARTS]) {
    for (const key of [...(chart.bars ?? []), ...(chart.lines ?? [])]) assert.ok(UPDATE_METRICS[key], key);
  }
});

test("company and posting recommendations become like and click rates per recommendation day", () => {
  const row = { companies: 0, companiesClicked: 0, companiesLiked: 0, postings: 0, postingsClicked: 0, postingsLiked: 0 };
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    nowMs,
    recommendations: [
      { ...row, companies: 10, companiesClicked: 1, companiesLiked: 2, day: "2026-11-20", postings: 100, postingsClicked: 6, postingsLiked: 9 },
      // Two rows of one day add up; a week pools both days.
      { ...row, companies: 5, companiesLiked: 1, day: "2026-11-21", postings: 50, postingsClicked: 3 },
      { ...row, companies: 5, companiesClicked: 2, day: "2026-11-21" },
    ],
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.companyLikeRate?.[0], { denominator: 10, kind: "rate", numerator: 2 });
  assert.deepEqual(result.metrics.companyJoinClickRate?.[1], { denominator: 10, kind: "rate", numerator: 2 });
  assert.deepEqual(result.metrics.postingLikeRate?.[1], { denominator: 50, kind: "rate", numerator: 0 });
  assert.deepEqual(result.metrics.postingApplyClickRate?.[0], { denominator: 100, kind: "rate", numerator: 6 });
  // A day with no recommendation draws no rate.
  assert.equal(updateMetricChartValue(result.metrics.companyLikeRate?.[2]), null);
  const [week] = updateMetricPoints(result, { from: "2026-11-20", to: "2026-11-21" }, "week");
  assert.equal(week?.postingApplyClickRate, 9 / 150);
});

test("회사 연락하기: presses per chat and run recommendations, mail and Gmail among the pressed, mail among all", () => {
  const row = { chat: 0, chatClicked: 0, clickedGmail: 0, clickedMailed: 0, mailed: 0, run: 0, runClicked: 0 };
  const result = buildOpsUpdateMetrics({
    ...empty,
    companyContacts: [
      { ...row, chat: 20, chatClicked: 3, clickedGmail: 2, clickedMailed: 1, day: "2026-11-20", mailed: 2, run: 60, runClicked: 1 },
      { ...row, day: "2026-11-21", run: 40, runClicked: 2 },
    ],
    from: "2026-11-20",
    nowMs,
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.companyRecommendationsChat?.[0], { days: 1, kind: "count", value: 20 });
  assert.deepEqual(result.metrics.companyChatContactRate?.[0], { denominator: 20, kind: "rate", numerator: 3 });
  assert.deepEqual(result.metrics.companyRunContactRate?.[0], { denominator: 60, kind: "rate", numerator: 1 });
  // Mail and Gmail after a press read against every pressed recommendation, chat and run.
  assert.deepEqual(result.metrics.companyContactMailRate?.[0], { denominator: 4, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.companyContactGmailRate?.[0], { denominator: 4, kind: "rate", numerator: 2 });
  // Mail to a recommended company, pressed or asked in chat, reads against every company recommended that day.
  assert.deepEqual(result.metrics.companyMailRate?.[0], { denominator: 80, kind: "rate", numerator: 2 });
  // A day with run recommendations only has no chat press rate.
  assert.equal(updateMetricChartValue(result.metrics.companyChatContactRate?.[1]), null);
  const [week] = updateMetricPoints(result, { from: "2026-11-20", to: "2026-11-21" }, "week");
  assert.equal(week?.companyRunContactRate, 3 / 100);
});

test("대신 지원 rows become confirmed and submitted counts and a success rate per confirmation day", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    applications: [
      { confirmed: 4, day: "2026-11-20", submitted: 1 },
      // Two rows of one day add up.
      { confirmed: 2, day: "2026-11-21", submitted: 2 },
      { confirmed: 3, day: "2026-11-21", submitted: 0 },
      // Outside the days read: ignored.
      { confirmed: 9, day: "2026-11-30", submitted: 9 },
    ],
    from: "2026-11-20",
    nowMs,
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.applyConfirmed?.[0], { days: 1, kind: "count", value: 4 });
  assert.deepEqual(result.metrics.applySubmitted?.[1], { days: 1, kind: "count", value: 2 });
  assert.deepEqual(result.metrics.applySuccessRate?.[1], { denominator: 5, kind: "rate", numerator: 2 });
  assert.equal(updateMetricChartValue(result.metrics.applySuccessRate?.[0]), 0.25);
  // A day with no confirmation draws no rate, and the running day counts as the half that has passed.
  assert.equal(updateMetricChartValue(result.metrics.applySuccessRate?.[2]), null);
  assert.deepEqual(result.metrics.applyConfirmed?.[3], { days: 0.5, kind: "count", value: 0 });
  assert.equal(result.metrics.applyConfirmed?.length, result.days.length);
});

test("a week of 대신 지원 pools its days like the /ops/metrics weekly bars", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    applications: [
      { confirmed: 10, day: "2026-11-16", submitted: 4 },
      { confirmed: 6, day: "2026-11-18", submitted: 4 },
      { confirmed: 4, day: "2026-11-23", submitted: 3 },
    ],
    from: "2026-11-16",
    nowMs: kstMidnightMs("2026-11-25"),
    to: "2026-11-24",
  });
  const weeks = updateMetricPoints(result, { from: "2026-11-16", to: "2026-11-24" }, "week");
  assert.equal(weeks[0]?.applyConfirmed, 16);
  assert.equal(weeks[0]?.applySubmitted, 8);
  assert.equal(weeks[0]?.applySuccessRate, 0.5);
  assert.equal(weeks[1]?.applySuccessRate, 0.75);
});

test("대신 지원 daily SQL shares /ops/metrics' application rules with its own parameters", () => {
  // Same fragment, only the sentence placeholders differ: update metrics passes them as $4/$5, /ops/metrics as $5/$6.
  assert.ok(OVERVIEW_APPLICATIONS_SQL.includes(confirmedApplicationCtes({ notSubmitted: "$6", submitted: "$5" })));
  assert.ok(UPDATE_METRICS_APPLICATIONS_SQL.includes(confirmedApplicationCtes({ notSubmitted: "$5", submitted: "$4" })));
  assert.ok(!/\$6\b/.test(UPDATE_METRICS_APPLICATIONS_SQL));
});

test("대신 지원 changes mark only the 대신지원 성공률 chart and read its three metrics", () => {
  const applyChanges = OPS_TRACKED_CHANGES.filter((change) => change.key.includes("-apply-"));
  assert.deepEqual(
    applyChanges.map((change) => [change.key, change.deployedOn]),
    [
      ["2026-11-28-apply-confirm-progress", "2026-11-28"],
      ["2026-11-23-apply-batch", "2026-11-23"],
      ["2026-11-18-apply-login-code", "2026-11-18"],
    ]
  );
  for (const change of applyChanges) {
    assert.deepEqual(change.talentCharts, ["applySuccess"], change.key);
    assert.deepEqual(change.bars, ["applyConfirmed", "applySubmitted"], change.key);
    assert.deepEqual(change.lines, ["applySuccessRate"], change.key);
    assert.equal(change.primary, "applySuccessRate", change.key);
    // Submitted is part of confirmed: stacking the two would count it twice.
    assert.notEqual(change.stackBars, true, change.key);
    assert.equal(changeMovesChart(change, "applySuccess"), true, change.key);
    assert.equal(changeMovesChart(change, "applyDelegation"), false, change.key);
  }
  // Newest deploy first, a row that later deploys were merged into by its latest.
  const deployed = OPS_TRACKED_CHANGES.map((change) => latestTrackedDeploy(change).deployedOn);
  assert.deepEqual(deployed, [...deployed].sort().reverse());
});

test("a change deployed after the last day read has no after period yet", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    applications: [{ confirmed: 4, day: "2026-11-22", submitted: 2 }],
    from: "2026-10-30",
    nowMs,
    to: "2026-11-30",
  });
  const comparison = trackedChangeComparison(result, { deployedOn: "2026-11-27", primary: "applySuccessRate" });
  assert.equal(comparison.after, null);
  assert.equal(updateMetricPeriodValue(comparison.before), 0.5);
});

test("posting entrants count as applied for a 맡김 or their own 직접 지원, and as connected only when it reached the company", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    jobsUserIds: new Set(["a", "b", "c", "d"]),
    jobsWithoutRoleUserIds: new Set(["a", "b", "c"]),
    nowMs: day0 + 12 * DAY,
    signups: [
      // Applied directly on day 2: applied, not connected.
      signup("a", 0.1, { appliedAt: at(2), onboardingSubmittedAt: at(0.2) }),
      // 대신 지원 submitted on day 3.
      signup("b", 0.2, { appliedAt: at(1), connectedAt: at(3), onboardingSubmittedAt: at(0.3) }),
      // Applied on day 9: too late. Never finished the form.
      signup("c", 0.3, { appliedAt: at(9) }),
      // A role posting, never finished the form, connected by a mail reply on day 4.
      signup("d", 0.4, { appliedAt: at(4), connectedAt: at(4) }),
      // Not from a posting.
      signup("e", 0.5, { appliedAt: at(1), connectedAt: at(1) }),
    ],
    to: "2026-11-20",
  });
  assert.deepEqual(result.metrics.jobsWithoutRoleApplied7d?.[0], { denominator: 3, kind: "rate", numerator: 2 });
  assert.deepEqual(result.metrics.jobsWithoutRoleConnected7d?.[0], { denominator: 3, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.jobsUnfinishedSignups?.[0], { days: 1, kind: "count", value: 2 });
  assert.deepEqual(result.metrics.jobsUnfinishedApplied7d?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.jobsUnfinishedConnected7d?.[0], { denominator: 2, kind: "rate", numerator: 1 });
});

test("추천·지원 소요시간 rows: pooled minutes and rates, likers once a week, a second posting the same day", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    applyRequests: [
      { day: "2026-11-21", formMinutes: 4, submitted: true, userId: "a" },
      { day: "2026-11-21", formMinutes: null, submitted: false, userId: "a" },
      { day: "2026-11-21", formMinutes: 8, submitted: false, userId: "b" },
      { day: "2026-11-22", formMinutes: null, submitted: true, userId: "b" },
    ],
    from: "2026-11-20",
    nowMs,
    recommendationTurns: [
      { day: "2026-11-21", liked: 1, minutes: 2, recommendations: 4, userId: "a" },
      { day: "2026-11-21", liked: 0, minutes: 4, recommendations: 1, userId: "b" },
      { day: "2026-11-22", liked: 2, minutes: 9, recommendations: 5, userId: "a" },
    ],
    to: "2026-11-23",
  });
  const on = (key: Parameters<typeof updateMetricBetween>[1], start: string, end = start) =>
    updateMetricPeriodValue(updateMetricBetween(result, key, start, end));
  assert.equal(on("recommendationTurnMinutes", "2026-11-21"), 3);
  assert.equal(on("recommendationLikeRate", "2026-11-21"), 0.2);
  // Pooled: 15 minutes over 3 replies, 3 likes over 10 recommendations.
  assert.equal(on("recommendationTurnMinutes", "2026-11-20", "2026-11-23"), 5);
  assert.equal(on("recommendationLikeRate", "2026-11-20", "2026-11-23"), 0.3);
  // a liked on both days: one person in the week.
  assert.equal(updateMetricChartValue(updateMetricBetween(result, "recommendationLikers", "2026-11-20", "2026-11-23")), 1);
  assert.equal(updateMetricChartValue(updateMetricBetween(result, "recommendationTurns", "2026-11-21", "2026-11-21")), 2);

  assert.equal(on("applyFormMinutes", "2026-11-21"), 6);
  assert.equal(on("applyRequestSubmitRate", "2026-11-21"), 1 / 3);
  assert.equal(on("applyFormSubmitRate", "2026-11-21"), 0.5);
  assert.equal(on("applyRepeatRate", "2026-11-21"), 0.5);
  // Over two days: a on 11/21 asked twice; b once on each day.
  assert.equal(on("applyRepeatRate", "2026-11-20", "2026-11-23"), 1 / 3);
  // No form shown on 11/22: no time to average.
  assert.equal(on("applyFormMinutes", "2026-11-22"), null);
  // Not deployed: the folded row shows the last 28 days read as its baseline.
  const comparison = trackedChangeComparison(result, { deployedOn: null, primary: "applyRequestSubmitRate" });
  assert.equal(comparison.after, null);
  assert.equal(updateMetricPeriodValue(comparison.before), 0.5);
});

test("24-hour recommendations sit on the signup day and count anyone recommended in their first day", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    nowMs,
    signups: [
      // Recommended 2 hours after signing up, without ever chatting.
      signup("a", 0.1, { firstRecommendedAt: at(0.18), recommendations3d: 3 }),
      // First recommendation on day 2: inside 3 days, outside 24 hours.
      signup("b", 0.2, { firstRecommendedAt: at(1.5), recommendations3d: 1 }),
      signup("c", 0.3),
      // Signed up 2 hours ago on the running day: recommended so far.
      signup("d", 3.4, { firstRecommendedAt: at(3.45), recommendations3d: 1 }),
    ],
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.recommendedRate24h?.[0], { denominator: 3, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.recommendedRate24h?.[3], { denominator: 1, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.recommendationRecipients?.[0], { days: 1, kind: "count", value: 2 });
});

test("reply signups, introduction-waiting updates and profile views become counts and a rate per day", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    events: [
      { day: "2026-11-21", profileViews: 2, replySignups: 1, waitingActed: 1, waitingUpdates: 4 },
      { day: "2026-11-22", profileViews: 0, replySignups: 3, waitingActed: 0, waitingUpdates: 0 },
    ],
    from: "2026-11-20",
    nowMs,
    to: "2026-11-23",
  });
  assert.deepEqual(result.metrics.replySignups?.[2], { days: 1, kind: "count", value: 3 });
  assert.deepEqual(result.metrics.waitingUpdates?.[1], { days: 1, kind: "count", value: 4 });
  assert.equal(updateMetricChartValue(result.metrics.waitingUpdateActionRate?.[1]), 0.25);
  // No update that day: no rate, not 0%.
  assert.equal(updateMetricChartValue(result.metrics.waitingUpdateActionRate?.[2]), null);
  assert.equal(updateMetricChartValue(result.metrics.companyProfileViews?.[1]), 2);
  // Pooled over the days: 1 acted of 4 updates.
  assert.equal(
    updateMetricPeriodValue(updateMetricBetween(result, "waitingUpdateActionRate", "2026-11-20", "2026-11-23")),
    0.25
  );
});

test("the Harper redesign rows put up by mistake are gone (2026-12-01)", () => {
  assert.equal(OPS_TRACKED_CHANGES.some((change) => change.title.startsWith("Harper 재설계")), false);
  assert.equal(OPS_TRACKED_CHANGES.some((change) => change.key.startsWith("harper-redesign-")), false);
});

test("this deploy is read on the rows that were already there, with one new row for introductions waiting", () => {
  const byKey = new Map(OPS_TRACKED_CHANGES.map((change) => [change.key, change]));
  assert.deepEqual(byKey.get("2026-11-24-first-greeting")?.lines, ["chatRate24h", "recommendedRate24h"]);
  assert.deepEqual(byKey.get("2026-11-27-jobs-unfinished-mail")?.bars, ["jobsUnfinishedSignups", "replySignups"]);
  assert.equal(byKey.get("2026-12-01-introduction-waiting")?.primary, "waitingUpdateActionRate");
});

test("a later deploy merged into a row marks its own day with its own words, and the row compares around it (2026-12-02, 2026-12-07)", () => {
  const byKey = new Map(OPS_TRACKED_CHANGES.map((change) => [change.key, change]));
  const gmail = byKey.get("2026-11-20-gmail")!;
  const deploys = trackedChangeDeploys(gmail);
  assert.deepEqual(deploys.map((deploy) => deploy.deployedOn), ["2026-11-20", "2026-12-02", "2026-12-07", "2026-12-10"]);
  assert.ok(deploys.every((deploy) => deploy.key === gmail.key && deploy.later === undefined), "each mark opens the row");
  assert.doesNotMatch(deploys[0].detail, /12\/2|12-02|2026-12/, "the first deploy's words don't carry the later one");
  assert.deepEqual(deploys[1].links.map((link) => link.label), ["PR #523"]);
  assert.deepEqual(deploys[2].links.map((link) => link.label), ["PR #617", "PR #618"]);
  assert.deepEqual(deploys[1].talentCharts, ["gmail"], "a later deploy marks the row's charts unless it says otherwise");
  assert.deepEqual(latestTrackedDeploy(gmail), { deployedOn: "2026-12-10", primary: "gmailRate" });
  // Only the deploy the user asked to stand out is drawn solid; the deploys before it stay dashed (2026-12-10).
  assert.deepEqual(deploys.map((deploy) => deploy.line), [undefined, undefined, undefined, "solid"]);
  const greeting = byKey.get("2026-11-24-first-greeting")!;
  assert.deepEqual(latestTrackedDeploy(greeting), { deployedOn: "2026-12-01", primary: "recommendedRate24h" });
  for (const change of OPS_TRACKED_CHANGES) {
    const later = change.later ?? [];
    assert.ok(later.every((release, index) => release.deployedOn > (index ? later[index - 1].deployedOn : change.deployedOn ?? "")), change.key);
    // A merged deploy's words live in its own entry, not appended to the first deploy's.
    for (const release of later) assert.ok(!change.detail.includes(release.deployedOn) && !change.detail.includes(`${Number(release.deployedOn.slice(5, 7))}/${Number(release.deployedOn.slice(8, 10))}`), change.key);
  }
  for (const key of ["2026-11-24-first-greeting", "2026-11-27-jobs-unfinished-mail", "2026-11-24-email-choice-buttons"]) {
    assert.deepEqual(byKey.get(key)?.later?.map((release) => release.deployedOn), ["2026-12-01"], key);
  }
});

test("every series in a chart has its own color", () => {
  for (const chart of [OPS_HEADLINE_CHART, OPS_JOBS_WITH_ROLE_CHART, ...OPS_SURFACE_CHARTS, ...OPS_EXPLORE_CHARTS, ...OPS_RECOMMENDATION_CHARTS, ...OPS_TRACKED_CHANGES]) {
    const colors = updateMetricSeriesColors(chart);
    const series = [...(chart.bars ?? []), ...(chart.lines ?? [])];
    assert.equal(new Set(series.map((key) => colors.get(key))).size, series.length, series.join(","));
  }
});

test("Userflow rows: start clicks, the landing's login screen, the in-app hop, Ashley clicks and per-path signups", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    ashleyClicks: [
      { at: at(0.1), ctaAt: at(0.15), onboardedAt: at(0.3), signedUpAt: at(0.2) },
      // Signed up four days after the click: too late.
      { at: at(0.2), onboardedAt: at(4.4), signedUpAt: at(4.3) },
    ],
    from: "2026-11-20",
    // A /jobs sign-up screen (the login page or the posting card) first opened in an in-app browser.
    jobsInApp: [
      { at: at(0.3), outsideAt: at(0.31) },
      { at: at(0.4), outsideAt: null },
      // Opened in Safari·Chrome two days later: outside the day.
      { at: at(1.1), outsideAt: at(3.2) },
    ],
    jobsUserIds: new Set(["jobs"]),
    landing: [
      { at: at(0.1), signedUpAt: at(0.2), startedAt: at(0.15) },
      { at: at(0.2), signedUpAt: null, startedAt: null },
    ],
    landingUserIds: new Set(["landing", "quiet"]),
    nowMs,
    signups: [
      signup("landing", 0.1, { applyRequestAt: at(2), chats3d: 3, onboardedAt: at(0.2), recurringTaskAt: at(5) }),
      signup("quiet", 0.2, { chats3d: 2, onboardingSubmittedAt: at(0.3) }),
      signup("jobs", 0.3, { onboardedAt: null, recurringTaskAt: at(1) }),
      signup("ashley", 0.4, { applyRequestAt: at(0.5), onboardedAt: at(0.45) }),
    ],
    to: "2026-11-23",
  });
  const metrics = result.metrics;
  assert.deepEqual(metrics.landingStartRate?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  // Only the landing's start click: /jobs never used this login screen, so its in-app screens stay out (2026-12-10).
  assert.deepEqual(metrics.loginScreens?.[0], { days: 1, kind: "count", value: 1 });
  assert.deepEqual(metrics.loginSignupRate?.[0], { denominator: 1, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.loginScreens?.[1], { days: 1, kind: "count", value: 0 });
  assert.deepEqual(metrics.inAppNotices?.[0], { days: 1, kind: "count", value: 2 });
  assert.deepEqual(metrics.inAppOutsideRate?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.inAppOutsideRate?.[1], { denominator: 1, kind: "rate", numerator: 0 });
  assert.deepEqual(metrics.landingSignups?.[0], { days: 1, kind: "count", value: 2 });
  assert.deepEqual(metrics.ashleyClickers?.[0], { days: 1, kind: "count", value: 2 });
  assert.deepEqual(metrics.ashleyClickSignupRate?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.ashleyClickCtaRate?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.ashleyClickOnboardedRate?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  // The submission log stands in when the earlier onboarding time is missing.
  assert.deepEqual(metrics.landingSignupOnboardedRate?.[0], { denominator: 2, kind: "rate", numerator: 2 });
  assert.deepEqual(metrics.jobsSignupOnboardedRate?.[0], { denominator: 1, kind: "rate", numerator: 0 });
  assert.deepEqual(metrics.landingChatThrice3d?.[0], { denominator: 2, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.recurringTask3d?.[0], { denominator: 4, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.applyRequest3d?.[0], { denominator: 4, kind: "rate", numerator: 2 });
  const userflow = OPS_TRACKED_CHANGES.filter((change) => change.key.startsWith("userflow-"));
  assert.equal(userflow.length, 6);
  // Shipped on 12/10 except the in-app browser hop, which still shows the last 28 days.
  assert.deepEqual(userflow.filter((change) => change.deployedOn === null).map((change) => change.key), ["userflow-in-app-browser"]);
});

test("/jobs 공고 카드 가입: the /jobs path is read from the posting visit, on one row (2026-12-10)", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    jobsVisits: [
      // Finished signing up (the card's 가입하기, or the login page and the form before it) within a day of the view.
      { at: at(0.1), finishedAt: at(0.5) },
      // Finished two days after the view: outside the day.
      { at: at(0.2), finishedAt: at(2.3) },
      { at: at(0.3), finishedAt: null },
      { at: at(1.2), finishedAt: at(1.4) },
    ],
    nowMs,
    to: "2026-11-23",
  });
  const metrics = result.metrics;
  assert.deepEqual(metrics.jobsVisitors?.[0], { days: 1, kind: "count", value: 3 });
  assert.deepEqual(metrics.jobsVisitFinished?.[0], { days: 1, kind: "count", value: 1 });
  assert.deepEqual(metrics.jobsVisitFinishRate?.[0], { denominator: 3, kind: "rate", numerator: 1 });
  assert.deepEqual(metrics.jobsVisitFinishRate?.[1], { denominator: 1, kind: "rate", numerator: 1 });

  const byKey = new Map(OPS_TRACKED_CHANGES.map((change) => [change.key, change]));
  const card = byKey.get("jobs-signup-card")!;
  assert.equal(card.primary, "jobsVisitFinishRate");
  // The card's steps as one funnel of bars, from the visit to 온보딩 완료 (12/10), and its drop-off as the second line.
  assert.deepEqual(card.bars, [
    "jobsVisitors",
    "jobsCardStarters",
    "jobsCardVerified",
    "jobsCardNamed",
    "jobsCardMaterials",
    "jobsVisitFinished",
  ]);
  // The board's /jobs onboarding rate stays as the third line, for its history before the card (not the primary).
  assert.deepEqual(card.lines, ["jobsVisitFinishRate", "jobsCardFinishRate", "jobsSignupOnboardedRate"]);
  assert.match(UPDATE_METRICS.jobsSignupOnboardedRate.detail, /100%/);
  assert.equal(card.stepBars, true);
  assert.equal(card.later, undefined, "a row of its own: no other row's comparison moves to the card's day");
  // One place for the /jobs path: the landing rows no longer draw it.
  const jobsPath = new Set([...(card.bars ?? []), ...(card.lines ?? [])]);
  for (const change of OPS_TRACKED_CHANGES.filter((item) => item.key !== card.key)) {
    assert.ok(![...(change.bars ?? []), ...(change.lines ?? [])].some((key) => jobsPath.has(key)), change.key);
  }
  assert.deepEqual(byKey.get("userflow-onboarding")?.lines, ["landingSignupOnboardedRate"]);
  assert.deepEqual(byKey.get("userflow-onboarding")?.bars, ["landingSignups"]);
  // Not deployed rows sit at the top, above the 12/10 rows.
  assert.deepEqual(OPS_TRACKED_CHANGES.slice(0, 4).map((change) => change.key), [
    "userflow-in-app-browser",
    "periodic-mail-hours",
    "periodic-mail-sent",
    card.key,
  ]);
});

test("/jobs 공고 카드 가입: the card's steps count each visitor once on the visit day, from the card's deploy day", () => {
  const visit = (offset: number, steps: Partial<UpdateMetricsJobsVisitRow>): UpdateMetricsJobsVisitRow => ({
    at: at(offset),
    finishedAt: null,
    ...steps,
  });
  const jobsVisits = [
    // The email way: name and résumé first, then the code on 가입하기, then the sign-up.
    visit(0.1, { cardStartedAt: at(0.11), finishedAt: at(0.2), materialAt: at(0.13), namedAt: at(0.12), verifiedAt: at(0.15) }),
    // Google: back with the account's name, then LinkedIn, and left before 가입하기.
    visit(0.2, { cardStartedAt: at(0.21), materialAt: at(0.24), verifiedAt: at(0.22) }),
    // Opened the card on a phone and left.
    visit(0.3, { cardStartedAt: at(0.31) }),
    // Only read the posting.
    visit(0.4, {}),
    // Came back two days after the visit: outside the day.
    visit(0.5, { cardStartedAt: at(2.6), finishedAt: at(2.7), verifiedAt: at(2.65) }),
    // The next day's visitor started there.
    visit(1.2, { cardStartedAt: at(1.25), verifiedAt: at(1.3) }),
  ];
  const result = buildOpsUpdateMetrics({ ...empty, from: "2026-11-20", jobsCardSince: "2026-11-20", jobsVisits, nowMs, to: "2026-11-23" });
  const first = (key: keyof typeof result.metrics) => result.metrics[key]?.[0];
  assert.deepEqual(first("jobsVisitors"), { days: 1, kind: "count", value: 5 });
  assert.deepEqual(first("jobsCardStarters"), { days: 1, kind: "count", value: 3 });
  assert.deepEqual(first("jobsCardVerified"), { days: 1, kind: "count", value: 2 });
  assert.deepEqual(first("jobsCardNamed"), { days: 1, kind: "count", value: 1 });
  assert.deepEqual(first("jobsCardMaterials"), { days: 1, kind: "count", value: 2 });
  assert.deepEqual(first("jobsVisitFinished"), { days: 1, kind: "count", value: 1 });
  assert.deepEqual(first("jobsCardFinishRate"), { denominator: 3, kind: "rate", numerator: 1 });
  assert.deepEqual(result.metrics.jobsCardStarters?.[1], { days: 1, kind: "count", value: 1 });

  // A week pools its days without counting a visitor twice: each is on their visit day only.
  const week = updateMetricPoints(result, { from: "2026-11-20", to: "2026-11-23" }, "week");
  assert.equal(updateMetricChartValue(week[0].values.jobsCardStarters), 4);

  // From the deploy day only: the days before stay blank (the A/B card was another card on some postings).
  const fromDeploy = buildOpsUpdateMetrics({ ...empty, from: "2026-11-20", jobsCardSince: "2026-11-21", jobsVisits, nowMs, to: "2026-11-23" });
  assert.equal(fromDeploy.metrics.jobsCardStarters?.[0], undefined);
  assert.deepEqual(fromDeploy.metrics.jobsCardStarters?.[1], { days: 1, kind: "count", value: 1 });
  assert.deepEqual(fromDeploy.metrics.jobsVisitors?.[0], { days: 1, kind: "count", value: 5 }, "the visit and its finish are on every day");
  const days = updateMetricPoints(fromDeploy, { from: "2026-11-20", to: "2026-11-23" }, "day");
  assert.equal(days[0].values.jobsCardStarters, null);
  // Not deployed yet: no step is counted at all.
  const beforeDeploy = buildOpsUpdateMetrics({ ...empty, from: "2026-11-20", jobsCardSince: null, jobsVisits, nowMs, to: "2026-11-23" });
  assert.deepEqual(beforeDeploy.metrics.jobsCardStarters, []);
  assert.deepEqual(beforeDeploy.metrics.jobsCardFinishRate, []);
  // A JSON round trip (the saved result) keeps the blanks blank.
  const saved = JSON.parse(JSON.stringify(fromDeploy)) as OpsUpdateMetricsResponse;
  assert.equal(updateMetricPoints(saved, { from: "2026-11-20", to: "2026-11-23" }, "day")[0].values.jobsCardStarters, null);
  assert.equal(updateMetricBetween(saved, "jobsCardStarters", "2026-11-20", "2026-11-23")?.kind, "count");

  // The funnel's six bars each get their own shade of one color.
  const card = OPS_TRACKED_CHANGES.find((change) => change.key === "jobs-signup-card")!;
  const colors = updateMetricSeriesColors(card);
  assert.equal(new Set((card.bars ?? []).map((key) => colors.get(key))).size, 6);
});

test("a result saved by the build before the /jobs card row still draws every chart and folded row (2026-12-10)", () => {
  const current = buildOpsUpdateMetrics({
    ...empty,
    from: "2026-11-20",
    jobsInApp: [{ at: at(0.3), outsideAt: null }],
    jobsVisits: [{ at: at(0.1), finishedAt: at(0.5) }],
    landing: [{ at: at(0.1), signedUpAt: at(0.2), startedAt: at(0.15) }],
    landingUserIds: new Set(["landing"]),
    nowMs,
    signups: [signup("landing", 0.1, { onboardedAt: at(0.2) })],
    to: "2026-11-23",
  });
  // ops_metric_snapshots keeps the response as JSON. The previous build had none of the metrics this row added, and its
  // builder took jobsLogins (never part of the response); an extra key from an older build is kept here too.
  const added = [
    "landingSignups",
    "jobsVisitors",
    "jobsVisitFinished",
    "jobsVisitFinishRate",
    "jobsCardStarters",
    "jobsCardVerified",
    "jobsCardNamed",
    "jobsCardMaterials",
    "jobsCardFinishRate",
  ] as const;
  const old = JSON.parse(JSON.stringify(current)) as OpsUpdateMetricsResponse;
  for (const key of added) delete old.metrics[key];
  Object.assign(old.metrics, { jobsLogins: [{ days: 1, kind: "count", value: 3 }] });
  Object.assign(old, { jobsLogins: [] });

  const charts = [
    OPS_HEADLINE_CHART,
    OPS_JOBS_WITH_ROLE_CHART,
    ...OPS_SURFACE_CHARTS,
    ...OPS_EXPLORE_CHARTS,
    ...OPS_RECOMMENDATION_CHARTS,
    ...OPS_TRACKED_CHANGES,
  ];
  let cells = 0;
  for (const interval of ["day", "week"] as const) {
    const points = updateMetricPoints(old, { from: "2026-11-20", to: "2026-11-23" }, interval);
    assert.ok(points.length > 0);
    for (const point of points) for (const key of added) assert.equal(point.values[key], null, key);
    // What each chart's tooltip writes per point (OpsUpdateMetricChart PointTooltip): blank, not a throw.
    for (const chart of charts) {
      for (const point of points) {
        for (const key of [...(chart.lines ?? []), ...(chart.bars ?? [])]) {
          formatUpdateMetricValue(UPDATE_METRICS[key].unit, point.values[key], "chart");
          formatUpdateMetricSample(point.values[key]);
          cells += 1;
        }
      }
    }
  }
  // Each folded row's before → after (ChangeRow → Comparison) and the ranged values (RangeValue).
  for (const change of OPS_TRACKED_CHANGES) {
    const deploy = latestTrackedDeploy(change);
    const { after, before } = trackedChangeComparison(old, deploy);
    formatUpdateMetricDelta(deploy.primary, before, after);
    formatUpdateMetricValue(UPDATE_METRICS[deploy.primary].unit, before, "period");
    formatUpdateMetricValue(UPDATE_METRICS[deploy.primary].unit, after, "period");
  }
  for (const key of OPS_JOBS_WITH_ROLE_CHART.lines) {
    formatUpdateMetricSample(updateMetricBetween(old, key, "2026-11-20", "2026-11-23"));
  }
  exploreCardTotals(old, "2026-11-20", "2026-11-23");

  const card = OPS_TRACKED_CHANGES.find((change) => change.key === "jobs-signup-card")!;
  assert.deepEqual(trackedChangeComparison(old, latestTrackedDeploy(card)), { after: null, before: null });
  assert.equal(formatUpdateMetricValue("percent", null, "period"), "–");
  assert.deepEqual(formatUpdateMetricDelta(card.primary, null, null), { better: null, text: "" });
  // The rows that kept their metrics still read them from the old result, the board's /jobs onboarding rate included.
  assert.ok(cells > 0);
  assert.ok(old.metrics.jobsSignupOnboardedRate, "the previous build had it");
  assert.notEqual(
    updateMetricPoints(old, { from: "2026-11-20", to: "2026-11-23" }, "day")[0].values.jobsSignupOnboardedRate,
    undefined
  );
  assert.equal(updateMetricChartValue(updateMetricPoints(old, { from: "2026-11-20", to: "2026-11-23" }, "day")[0].values.loginScreens), 1);
});

test("둘러보기 counts the people who pressed 시작하기 and who opened 전체 보기, each once a day", () => {
  const row = (day: string, userId: string, did: Partial<UpdateMetricsExploreRow>): UpdateMetricsExploreRow => ({
    day,
    started: false,
    userId,
    viewedAll: false,
    ...did,
  });
  const result = buildOpsUpdateMetrics({
    ...empty,
    explore: [
      row("2026-11-20", "a", { started: true, viewedAll: true }),
      row("2026-11-20", "b", { started: true }),
      row("2026-11-20", "c", { viewedAll: true }),
      // a came back the next day and only opened 전체 보기.
      row("2026-11-21", "a", { viewedAll: true }),
    ],
    from: "2026-11-20",
    nowMs,
    to: "2026-11-23",
  });
  const first = (key: keyof typeof result.metrics) => result.metrics[key]?.[0];
  assert.equal(updateMetricChartValue(first("exploreStarters")), 2);
  assert.equal(updateMetricChartValue(first("exploreAllViewers")), 2);

  // Two days pooled count a once.
  const twoDays = (key: keyof typeof result.metrics) => sumValues(result.metrics[key]?.slice(0, 2) ?? []);
  assert.equal(updateMetricChartValue(twoDays("exploreAllViewers")), 2);
  assert.equal(updateMetricChartValue(twoDays("exploreStarters")), 2);

  for (const chart of OPS_EXPLORE_CHARTS) {
    for (const key of [...(chart.bars ?? []), ...(chart.lines ?? [])]) assert.ok(UPDATE_METRICS[key], key);
  }
});

test("둘러보기 카드별 counts each person once over the range, with each rate's numerator within its denominator", () => {
  const row = (day: string, cardId: string, userId: string, did: Partial<UpdateMetricsExploreCardRow>): UpdateMetricsExploreCardRow => ({
    cardId,
    day,
    handed: false,
    hid: false,
    opened: false,
    openedHome: false,
    shownHome: false,
    userId,
    ...did,
  });
  const result = buildOpsUpdateMetrics({
    ...empty,
    exploreCardList: [
      { id: "taste", status: "active", title: "좋은 회사" },
      { id: "call", status: "active", title: "통화" },
      { id: "linkedin", status: "active", title: "링크드인" },
      { id: "cold_outreach", status: "archived", title: "공고 없는 회사" },
      { id: "deadline", status: "archived", title: "마감" },
    ],
    exploreCardRows: [
      // taste: a saw it on the home two days and opened it there on the second; b saw it and did nothing.
      row("2026-11-20", "taste", "a", { shownHome: true }),
      row("2026-11-21", "taste", "a", { handed: true, opened: true, openedHome: true, shownHome: true }),
      row("2026-11-20", "taste", "b", { shownHome: true }),
      // c opened it in 전체 보기 and handed it over another day: opened, not handed on the day opened.
      row("2026-11-20", "taste", "c", { opened: true }),
      row("2026-11-21", "taste", "c", { handed: true }),
      // call: opened and started from 전체 보기 by d.
      row("2026-11-21", "call", "d", { handed: true, opened: true }),
      // An archived card someone hid; outside the range for another.
      row("2026-11-21", "cold_outreach", "b", { hid: true }),
      row("2026-11-30", "deadline", "e", { opened: true }),
    ],
    from: "2026-11-20",
    nowMs,
    to: "2026-11-23",
  });
  const cards = exploreCardTotals(result, "2026-11-20", "2026-11-23");
  assert.deepEqual(cards.map((card) => card.id), ["taste", "call", "linkedin", "cold_outreach"]);
  const [taste, call] = cards;
  assert.equal(taste?.shownHome, 2);
  assert.deepEqual(taste?.homeOpenRate, { denominator: 2, kind: "rate", numerator: 1 });
  assert.equal(taste?.opened, 2);
  assert.equal(taste?.handed, 2);
  assert.deepEqual(taste?.openHandRate, { denominator: 2, kind: "rate", numerator: 1 });
  assert.equal(call?.shownHome, 0);
  assert.deepEqual(call?.openHandRate, { denominator: 1, kind: "rate", numerator: 1 });
  assert.equal(cards[3]?.hid, 1);
  // One day only: a had not opened it yet.
  assert.deepEqual(exploreCardTotals(result, "2026-11-20", "2026-11-20")[0]?.homeOpenRate, {
    denominator: 2,
    kind: "rate",
    numerator: 0,
  });
});

test("대신 지원 1~3차 (12/10) marks the apply rows and the 대신지원 성공률 chart with a solid line", () => {
  const byKey = new Map(OPS_TRACKED_CHANGES.map((change) => [change.key, change]));
  for (const key of ["apply-speed-form", "apply-speed-submit"]) {
    const deploys = trackedChangeDeploys(byKey.get(key)!);
    assert.deepEqual(deploys.map((deploy) => [deploy.deployedOn, deploy.line]), [["2026-12-03", undefined], ["2026-12-10", "solid"]], key);
  }
  const submit = trackedChangeDeploys(byKey.get("apply-speed-submit")!).at(-1)!;
  assert.equal(changeMovesChart(submit, "applySuccess"), true);
  assert.deepEqual(submit.links.map((link) => link.label), ["PR #637"]);
  // Every other mark stays dashed.
  const solid = OPS_TRACKED_CHANGES.flatMap(trackedChangeDeploys).filter((deploy) => deploy.line === "solid");
  assert.deepEqual([...new Set(solid.map((deploy) => deploy.deployedOn))], ["2026-12-10"]);
  assert.deepEqual(solid.map((deploy) => deploy.key).sort(), ["2026-11-20-gmail", "apply-speed-form", "apply-speed-submit"]);
});
