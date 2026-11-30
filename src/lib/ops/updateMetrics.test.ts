import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpsUpdateMetrics,
  changeMovesChart,
  kstMidnightMs,
  OPS_HEADLINE_CHART,
  OPS_SURFACE_CHARTS,
  OPS_TRACKED_CHANGES,
  sumValues,
  trackedChangeComparison,
  UPDATE_METRICS,
  updateMetricChartValue,
  updateMetricPeriodValue,
  updateMetricsWindow,
  type UpdateMetricsSignupRow,
} from "@/lib/ops/updateMetrics";
import { updateMetricPoints } from "@/components/ops/metrics/updateMetricPoints";

const DAY = 24 * 60 * 60 * 1000;
const day0 = kstMidnightMs("2026-11-20");
// Noon KST on 11/23: that day is half over.
const nowMs = day0 + 3.5 * DAY;

function signup(userId: string, offsetDays: number, overrides: Partial<UpdateMetricsSignupRow> = {}): UpdateMetricsSignupRow {
  return {
    applyWithHarperAt: null,
    costUsd3d: 0,
    disliked3d: 0,
    firstChatAt: null,
    gmailAt: null,
    gmailProposedAt: null,
    hasMaterials: false,
    liked3d: 0,
    llmMs3d: 0,
    onboardingSubmittedAt: null,
    recommendations3d: 0,
    signedUpAt: new Date(day0 + offsetDays * DAY).toISOString(),
    userId,
    ...overrides,
  };
}

const at = (offsetDays: number) => new Date(day0 + offsetDays * DAY).toISOString();

const empty = {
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
  const earliest = OPS_TRACKED_CHANGES.map((change) => change.deployedOn).sort()[0];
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

  for (const chart of OPS_SURFACE_CHARTS) {
    for (const key of chart.bars ?? []) assert.ok(UPDATE_METRICS[key], key);
  }
});
