import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFINITIONS_PER_REQUEST, domainStatus, fblRateSpecs, HISTORY_MAX, listedFeedbackIds, MAX_FBL_IDS, mergeStats, metricQuery,
  noNumberDays, ourFeedbackIds, parseMetricStats, readMetricGroup, STATIC_GROUPS, syncRange, type IncomingStat, type MetricSpec,
  type StoredStat,
} from "./postmasterHistory";
import type { SpamPost } from "../agent/postmaster";

const range = { from: "2026-12-01", to: "2026-12-03" };
const at = (day: string) => {
  const [year, month, dayOfMonth] = day.split("-").map(Number);
  return { year, month, day: dayOfMonth };
};

test("the days read: up to yesterday (UTC), 14 back or 120 on a domain's first read", () => {
  const now = new Date("2026-12-07T05:00:00Z");
  assert.deepEqual(syncRange(now, 14), { from: "2026-11-23", to: "2026-12-06" });
  assert.deepEqual(syncRange(now, 120), { from: "2026-08-09", to: "2026-12-06" });
  assert.deepEqual(syncRange(now, 500), syncRange(now, 120));
});

test("every filter is Postmaster v2's documented form, and each request names its metrics m0, m1, …", () => {
  const filters = [...STATIC_GROUPS.delivery, ...STATIC_GROUPS.auth].map((spec) => spec.filter).filter(Boolean);
  assert.ok(filters.includes('error_type = "reject" AND error_reason = "spammy_content"'));
  assert.ok(filters.includes('error_type = "temp_fail"'));
  assert.ok(filters.includes('auth_type = "dkim"'));
  assert.equal(STATIC_GROUPS.spam[0].filter, undefined);
  const body = metricQuery(STATIC_GROUPS.auth, range, "token");
  assert.deepEqual(body.metricDefinitions.map((definition) => definition.name), ["m0", "m1", "m2"]);
  assert.deepEqual(body.timeQuery.dateRanges.dateRanges[0], { start: at("2026-12-01"), end: at("2026-12-03") });
  assert.equal(body.aggregationGranularity, "DAILY");
  assert.equal(body.pageToken, "token");
});

test("Feedback-ID values: Google's and ours, unsafe ones left out, at most MAX_FBL_IDS", () => {
  const specs = fblRateSpecs(["gtm-first", 'bad"id', "has space", "gtm-first", "1.us-east-1.abc=:AmazonSES"]);
  assert.deepEqual(specs.map((spec) => spec.key), ["gtm-first", "1.us-east-1.abc=:AmazonSES"]);
  assert.equal(specs[0].filter, 'feedback_loop_id = "gtm-first"');
  assert.equal(fblRateSpecs(Array.from({ length: 100 }, (_, i) => `id-${i}`)).length, MAX_FBL_IDS);
  assert.ok(ourFeedbackIds().includes("career-periodic"));
  assert.ok(ourFeedbackIds().includes("career"));
  assert.ok(ourFeedbackIds().includes("harper"));
});

test("values: numbers (an int64 comes as a string), lists merged per day, unknown names left out", () => {
  const specs: MetricSpec[] = [
    { metric: "spam_rate", key: "", standardMetric: "SPAM_RATE" },
    { metric: "delivery_error_count", key: "", standardMetric: "DELIVERY_ERROR_COUNT" },
    { metric: "fbl_ids", key: "from_header", standardMetric: "FEEDBACK_LOOP_ID", list: true },
  ];
  const rows = parseMetricStats({
    domainStats: [
      { metric: "m0", date: at("2026-12-01"), value: { doubleValue: 0.0095 } },
      { metric: "m1", date: at("2026-12-01"), value: { intValue: "12" } },
      { metric: "m2", date: at("2026-12-01"), value: { stringList: { values: ["gtm-first", "career"] } } },
      { metric: "m2", date: at("2026-12-01"), value: { stringValue: "gtm-first" } },
      { metric: "m9", date: at("2026-12-01"), value: { doubleValue: 1 } },
      { metric: "m0", date: at("2026-12-02"), value: {} },
    ],
  }, specs);
  assert.deepEqual(rows, [
    { day: "2026-12-01", metric: "spam_rate", key: "", value: 0.0095, valueList: null },
    { day: "2026-12-01", metric: "delivery_error_count", key: "", value: 12, valueList: null },
    { day: "2026-12-01", metric: "fbl_ids", key: "from_header", value: null, valueList: ["career", "gtm-first"] },
  ]);
  assert.deepEqual(listedFeedbackIds(rows), ["career", "gtm-first"]);
});

/** A fake domainStats:query: `answer(body)` per call, the bodies kept. */
function fakePost(answer: (body: ReturnType<typeof metricQuery>, call: number) => Awaited<ReturnType<SpamPost>>) {
  const bodies: Array<ReturnType<typeof metricQuery>> = [];
  const post: SpamPost = async (body) => {
    bodies.push(body as ReturnType<typeof metricQuery>);
    return answer(body as ReturnType<typeof metricQuery>, bodies.length);
  };
  return { post, bodies };
}

test("a group's requests: DEFINITIONS_PER_REQUEST metrics each, pages followed", async () => {
  assert.ok(STATIC_GROUPS.delivery.length > DEFINITIONS_PER_REQUEST);
  const { post, bodies } = fakePost((body) => ({
    ok: true,
    body: body.pageToken
      ? { domainStats: [{ metric: "m0", date: at("2026-12-02"), value: { doubleValue: 0.01 } }] }
      : { domainStats: [{ metric: "m0", date: at("2026-12-01"), value: { doubleValue: 0.02 } }], nextPageToken: "next" },
  }));
  const read = await readMetricGroup(post, STATIC_GROUPS.delivery, range);
  assert.equal(read.status, "ok");
  assert.equal(read.requests, 4);
  assert.equal(bodies[0].metricDefinitions.length, DEFINITIONS_PER_REQUEST);
  assert.equal(bodies[2].metricDefinitions.length, STATIC_GROUPS.delivery.length - DEFINITIONS_PER_REQUEST);
  // The first spec of each request is m0: delivery_error_rate (all) and then the 11th spec.
  assert.equal(read.rows.length, 4);
});

test("a refused request keeps the other requests' values; a missing setup step is named", async () => {
  const partial = await readMetricGroup(fakePost((_, call) => (call === 1
    ? { ok: false, status: 400, body: { error: { status: "INVALID_ARGUMENT", message: "bad filter" } } }
    : { ok: true, body: { domainStats: [{ metric: "m0", date: at("2026-12-01"), value: { doubleValue: 0.5 } }] } })).post,
  STATIC_GROUPS.delivery, range);
  assert.equal(partial.status, "partial");
  assert.equal(partial.rows.length, 1);
  assert.match(partial.error ?? "", /400/);

  const setup = await readMetricGroup(fakePost(() => ({ ok: false, status: 403, body: { error: { status: "PERMISSION_DENIED" } } })).post,
    STATIC_GROUPS.spam, range);
  assert.equal(setup.status, "setup");
  assert.match(setup.error ?? "", /도메인/);

  const thrown = await readMetricGroup(async () => { throw new Error("timeout"); }, STATIC_GROUPS.auth, range);
  assert.equal(thrown.status, "error");

  const late = await readMetricGroup(fakePost(() => ({ ok: true, body: {} })).post, STATIC_GROUPS.auth, range, { deadline: Date.now() - 1 });
  assert.equal(late.status, "error");
  assert.equal(late.requests, 0);
});

test("a day the spam read gave no number is kept as such", () => {
  const read: IncomingStat[] = [{ day: "2026-12-02", metric: "spam_rate", key: "", value: 0.001, valueList: null }];
  assert.deepEqual(noNumberDays(range, read).map((row) => row.day), ["2026-12-01", "2026-12-03"]);
  assert.ok(noNumberDays(range, read).every((row) => row.value === null && row.metric === "spam_rate"));
});

const T0 = "2026-12-06T00:00:00.000Z";
const T1 = "2026-12-07T00:00:00.000Z";
const stored = (over: Partial<StoredStat>): StoredStat => ({
  domain: "matchharper.com", day: "2026-12-03", metric: "spam_rate", key: "", value: null, value_list: null,
  first_read_at: T0, number_at: null, read_at: T0, history: [], ...over,
});
const incoming = (value: number | null): IncomingStat => ({ day: "2026-12-03", metric: "spam_rate", key: "", value, valueList: null });

test("merge: new days, a number that came, one read again, one Google changed", () => {
  // New: a number, and a day with none.
  assert.deepEqual(mergeStats("matchharper.com", [], [incoming(0.0095)], T1)[0],
    stored({ value: 0.0095, first_read_at: T1, number_at: T1, read_at: T1 }));
  assert.deepEqual(mergeStats("matchharper.com", [], [incoming(null)], T1)[0], stored({ first_read_at: T1, read_at: T1 }));
  // No number before, one now: not a revision.
  assert.deepEqual(mergeStats("matchharper.com", [stored({})], [incoming(0.0114)], T1)[0],
    stored({ value: 0.0114, number_at: T1, read_at: T1 }));
  // The same number again: only read_at moves.
  assert.deepEqual(mergeStats("matchharper.com", [stored({ value: 0.0114, number_at: T0 })], [incoming(0.0114)], T1)[0],
    stored({ value: 0.0114, number_at: T0, read_at: T1 }));
  // Google changed it (12/3: 0.00% read on 12/6, about 1.14% on 12/7): the old one goes to history.
  const changed = mergeStats("matchharper.com", [stored({ value: 0, number_at: T0 })], [incoming(0.0114)], T1)[0];
  assert.equal(changed.value, 0.0114);
  assert.equal(changed.number_at, T1);
  assert.deepEqual(changed.history, [{ value: 0, value_list: null, number_at: T0, read_at: T0 }]);
});

test("merge: a read without a number never erases one, and history keeps the last HISTORY_MAX", () => {
  assert.deepEqual(mergeStats("matchharper.com", [stored({ value: 0.003, number_at: T0 })], [incoming(null)], T1), []);
  assert.deepEqual(mergeStats("matchharper.com", [stored({})], [incoming(null)], T1)[0], stored({ read_at: T1 }));
  const long = Array.from({ length: HISTORY_MAX }, (_, i) => ({ value: i, value_list: null, number_at: T0, read_at: T0 }));
  const merged = mergeStats("matchharper.com", [stored({ value: 99, number_at: T0, history: long })], [incoming(100)], T1)[0];
  assert.equal(merged.history.length, HISTORY_MAX);
  assert.equal(merged.history.at(-1)?.value, 99);
  assert.equal(merged.history[0].value, 1);
});

test("merge: lists compare as lists", () => {
  const list = (values: string[]): IncomingStat => ({ day: "2026-12-03", metric: "fbl_ids", key: "from_header", value: null, valueList: values });
  const before = stored({ metric: "fbl_ids", key: "from_header", value_list: ["a", "b"], number_at: T0 });
  assert.equal(mergeStats("matchharper.com", [before], [list(["a", "b"])], T1)[0].history.length, 0);
  assert.deepEqual(mergeStats("matchharper.com", [before], [list(["a"])], T1)[0].history[0].value_list, ["a", "b"]);
});

test("a domain's status: the spam rate decides whether the read counts, the rest whether it is whole", () => {
  const ok = { status: "ok" as const, rows: 1, requests: 1 };
  assert.equal(domainStatus({ spam: ok, delivery: ok, auth: ok, fbl_ids: ok, fbl_rates: ok }), "ok");
  assert.equal(domainStatus({ spam: ok, delivery: { ...ok, status: "error" } }), "partial");
  assert.equal(domainStatus({ spam: { ...ok, status: "error" }, delivery: ok }), "error");
  assert.equal(domainStatus({ spam: { ...ok, status: "setup" } }), "setup");
});
