import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpsUpdateMetrics,
  changeMovesChart,
  kstMidnightMs,
  OPS_HEADLINE_CHART,
  OPS_RECOMMENDATION_CHARTS,
  OPS_SURFACE_CHARTS,
  OPS_TRACKED_CHANGES,
  sumValues,
  trackedChangeComparison,
  UPDATE_METRICS,
  updateMetricBetween,
  updateMetricChartValue,
  updateMetricPeriodValue,
  updateMetricsWindow,
  type UpdateMetricsSignupRow,
} from "@/lib/ops/updateMetrics";
import { updateMetricPoints } from "@/components/ops/metrics/updateMetricPoints";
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
  // Newest deploy first.
  const deployed = OPS_TRACKED_CHANGES.map((change) => change.deployedOn);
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

test("the Harper redesign rows: contacts acted on, pooled averages, and a baseline before any deploy", () => {
  const result = buildOpsUpdateMetrics({
    ...empty,
    backgroundRuns: [{ day: "2026-11-22", memoryReviews: 3, periodicActed: 1, periodicContacts: 4, periodicRuns: 10 }],
    delegatedWorks: [
      { day: "2026-11-22", finished: 2, finishedMinutes: 2, works: 2 },
      { day: "2026-11-23", finished: 2, finishedMinutes: 7, works: 3 },
    ],
    from: "2026-11-20",
    nowMs: kstMidnightMs("2026-11-24") + 12 * 60 * 60 * 1000,
    to: "2026-11-24",
  });
  const at = (key: Parameters<typeof updateMetricBetween>[1], day: string) =>
    updateMetricPeriodValue(updateMetricBetween(result, key, day, day));
  assert.equal(at("periodicContactActionRate", "2026-11-22"), 0.25);
  assert.equal(at("memoryReviews", "2026-11-22"), 3);
  assert.equal(at("delegatedWorkMinutes", "2026-11-23"), 3.5);
  // Pooled over both days: 9 minutes over 4 finished works, not the average of the two daily averages.
  assert.equal(updateMetricPeriodValue(updateMetricBetween(result, "delegatedWorkMinutes", "2026-11-20", "2026-11-24")), 2.25);
  // Not deployed: no after, and the last 28 days read are the before.
  const comparison = trackedChangeComparison(result, { deployedOn: null, primary: "delegatedWorkMinutes" });
  assert.equal(comparison.after, null);
  assert.equal(updateMetricPeriodValue(comparison.before), 2.25);
});
