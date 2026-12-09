import assert from "node:assert/strict";
import test from "node:test";
import { CAREER_FIRST_RECOMMENDATIONS_TRIGGER, type CareerBackgroundRun } from "./types";
import {
  NO_MATERIAL_FACT, SEARCH_FOLLOWS_FACT, firstDayFollowupFact, firstMessageInput, isFirstSearchInProgress, queueFirstRecommendations,
  readFirstDayFollowup, readFirstRecommendationsPending, recordFirstMessagePlan, signupMessageInput, type FirstMessagePlan,
} from "./runStart";

type Result = { data: unknown; error: null; count?: number };
/** A query builder that answers by table and selected columns, and records each filter. */
function fakeAdmin(answer: (table: string, columns: string, filters: string[]) => unknown, rpc?: (name: string, args: unknown) => unknown) {
  return {
    rpc: async (name: string, values: unknown) => ({ data: rpc ? rpc(name, values) : null, error: null }),
    from(table: string) {
      let columns = "";
      const filters: string[] = [];
      const result = (): Result => {
        const data = answer(table, columns, filters);
        return { data, error: null, count: typeof data === "number" ? data : undefined };
      };
      const chain: any = new Proxy({}, {
        get(_target, prop: string) {
          if (prop === "then") return (resolve: (value: Result) => void) => resolve(result());
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve(result());
          if (prop === "select") return (value: string) => { columns = value; return chain; };
          return (...args: unknown[]) => { filters.push(`${prop}:${JSON.stringify(args)}`); return chain; };
        },
      });
      return chain;
    },
  } as never;
}

const SIGNUP = "2026-12-01T00:00:00Z";
function periodicRun(createdAt: string, extra: Partial<CareerBackgroundRun> = {}): CareerBackgroundRun {
  return {
    id: "run-2", talent_id: "talent-1", conversation_id: "conversation-1", status: "handed_off", trigger: "career_schedule_due",
    trigger_payload: { sourceEvents: [{ sourceKind: "schedule", sourceId: "s-1", scheduleKey: "career_check_in" }] },
    created_at: createdAt, ...extra,
  } as CareerBackgroundRun;
}
function world(args: {
  earlierRun?: boolean; ownMessage?: boolean; seen?: string[][];
  /** After they wrote: Harper's latest message (id 50) and what they have seen, earlier recommendations, closed pages. */
  results?: { seenId: number; earlierRecommendation?: boolean; closed?: boolean };
} = {}) {
  return fakeAdmin((table, columns, filters) => {
    args.seen?.push([table, columns, ...filters]);
    const assistant = filters.includes('eq:["role","assistant"]');
    if (table === "talent_messages" && assistant) return columns === "id" ? { id: 50 } : { created_at: "2026-12-01T00:10:00Z" };
    if (table === "talent_messages" && columns === "created_at") return { created_at: SIGNUP };
    if (table === "opportunity_discovery_run") return args.earlierRun ? [{ id: "run-1" }] : [];
    if (table === "talent_messages" && columns === "id") return args.ownMessage ? [{ id: 7 }] : [];
    if (table === "career_conversation_seen" && args.results) return { message_id: args.results.seenId };
    if (table === "talent_opportunity_recommendation" && args.results) return args.results.earlierRecommendation ? [{ id: "r-0" }] : [];
    throw new Error(`unexpected read ${table} ${columns}`);
  }, (name) => {
    assert.equal(name, "career_pages_closed_v1");
    return args.results?.closed ?? false;
  });
}

test("the first default run within two days of signup is the follow-up, and knows whether they answered", async () => {
  assert.deepEqual(await readFirstDayFollowup(world(), periodicRun("2026-12-02T00:05:00Z")), { firstDay: true, answered: false, signupAt: SIGNUP, resultsUnseen: false });
  const seenResults = { seenId: 50, closed: true };
  assert.deepEqual(await readFirstDayFollowup(world({ ownMessage: true, results: seenResults }), periodicRun("2026-12-02T00:05:00Z")),
    { firstDay: true, answered: true, signupAt: SIGNUP, resultsUnseen: false });
});

test("someone who wrote, then left before the first recommendations and never saw them, still gets the follow-up", async () => {
  const read = (results: { seenId: number; earlierRecommendation?: boolean; closed?: boolean }) =>
    readFirstDayFollowup(world({ ownMessage: true, results }), periodicRun("2026-12-02T00:05:00Z"));
  assert.equal((await read({ seenId: 40, closed: true }) as { resultsUnseen?: boolean }).resultsUnseen, true);
  // Still open on a page, recommended to before signup, or seen: they don't.
  assert.equal((await read({ seenId: 40, closed: false }) as { resultsUnseen?: boolean }).resultsUnseen, false);
  assert.equal((await read({ seenId: 40, closed: true, earlierRecommendation: true }) as { resultsUnseen?: boolean }).resultsUnseen, false);
  assert.equal((await read({ seenId: 50, closed: true }) as { resultsUnseen?: boolean }).resultsUnseen, false);
  const fact = await firstDayFollowupFact(world(), periodicRun("2026-12-02T00:05:00Z"),
    { firstDay: true, answered: true, signupAt: SIGNUP, resultsUnseen: true });
  assert.match(fact, /closed Harper before its message with their first recommendations and have not seen it/);
});

test("any of their own actions counts as an answer, apart from the receipt and stopping a reply; the receipt read uses its index", async () => {
  const seen: string[][] = [];
  await readFirstDayFollowup(world({ seen }), periodicRun("2026-12-02T00:05:00Z"));
  const receipt = seen.find(([table, columns]) => table === "talent_messages" && columns === "created_at")!;
  assert.ok(receipt.includes('eq:["role","user"]') && receipt.includes('eq:["message_type","profile_submit"]'));
  const own = seen.find(([table, columns]) => table === "talent_messages" && columns === "id")!;
  assert.ok(own.includes('eq:["role","user"]'));
  assert.ok(own.some((filter) => filter.startsWith("or:") && filter.includes("message_type.is.null")
    && filter.includes("message_type.not.in.(profile_submit,career_turn_stop,onboarding_status)")), own.join(" "));
});

test("a later default run, a second one, or another kind of run is not the follow-up", async () => {
  assert.deepEqual(await readFirstDayFollowup(world(), periodicRun("2026-12-03T00:05:00Z")), { firstDay: false });
  assert.deepEqual(await readFirstDayFollowup(world({ earlierRun: true }), periodicRun("2026-12-02T00:05:00Z")), { firstDay: false });
  const notPeriodic = periodicRun("2026-12-02T00:05:00Z", { trigger: "career_daily_due", trigger_payload: { sourceEvents: [{ sourceKind: "appointment", sourceId: "a-1" }] } });
  assert.deepEqual(await readFirstDayFollowup(fakeAdmin(() => { throw new Error("no read expected"); }), notPeriodic), { firstDay: false });
});

test("the follow-up brings recommendations when Harper has something to search from, and asks again when it doesn't", async () => {
  const followup = { firstDay: true as const, answered: false, signupAt: SIGNUP };
  const withResume = fakeAdmin((table) => (table === "talent_users" ? { resume_text: "CV", deleted_at: null } : 0));
  const fact = await firstDayFollowupFact(withResume, periodicRun("2026-12-02T00:05:00Z"), followup);
  assert.match(fact, /first default run since they finished signing up \(2026-12-01 09:00 Asia\/Seoul\)/);
  assert.match(fact, /about a day after Harper first wrote to them\./);
  assert.match(fact, /follow-up to what Harper sent them: it brings recommendations\./);
  assert.doesNotMatch(fact, /not seen/);
  const nothing = fakeAdmin((table) => (table === "talent_users" ? { resume_text: "", bio: null, headline: null, deleted_at: null } : 0));
  const asks = await firstDayFollowupFact(nothing, periodicRun("2026-12-02T00:05:00Z"), followup);
  assert.match(asks, /nothing about their work to search from, so it asks again/);
  assert.doesNotMatch(asks, /brings recommendations/);
});

test("the follow-up knows when they never saw Harper's latest chat message, with the first recommendations", async () => {
  const followup = { firstDay: true as const, answered: false, signupAt: SIGNUP };
  const admin = (seenId: number) => fakeAdmin((table, _columns, filters) => {
    if (table === "talent_users") return { resume_text: "CV", deleted_at: null };
    if (table === "talent_experiences") return 0;
    if (table === "talent_messages") {
      assert.ok(filters.includes('eq:["role","assistant"]') && filters.includes(`gt:["created_at","${SIGNUP}"]`));
      return { id: 50 };
    }
    if (table === "career_conversation_seen") return { message_id: seenId };
    throw new Error(`unexpected read ${table}`);
  });
  const unseen = await firstDayFollowupFact(admin(40), periodicRun("2026-12-02T00:05:00Z"), followup);
  assert.match(unseen, /it brings recommendations\. They have not seen Harper's latest chat message: what it recommended there is in their opportunities, unseen\./);
  const seen = await firstDayFollowupFact(admin(50), periodicRun("2026-12-02T00:05:00Z"), followup);
  assert.doesNotMatch(seen, /not seen/);
});

// ---------------------------------------------------------------------------
// The first message after signup, and the message with its search's results (Shaun 12/01)

type Call = { table: string; columns: string; filters: string[]; insert?: Record<string, any> };
/** Like fakeAdmin, and keeps every call; an insert answers with the error `insertError` gives. */
function recordingAdmin(args: { material: boolean; lastUserMessageId?: number; insertError?: { code: string; message: string } | null }) {
  const calls: Call[] = [];
  const admin = {
    from(table: string) {
      const call: Call = { table, columns: "", filters: [] };
      calls.push(call);
      const result = () => {
        if (call.insert) return { data: null, error: args.insertError ?? null };
        if (table === "talent_users") return { data: args.material ? { resume_text: "CV", deleted_at: null } : { resume_text: "", bio: null, headline: null, deleted_at: null }, error: null };
        if (table === "talent_experiences") return { data: null, error: null, count: 0 };
        if (table === "talent_messages") return { data: args.lastUserMessageId ? { id: args.lastUserMessageId } : null, error: null };
        if (table === "opportunity_discovery_run") return { data: [{ id: "run-results" }], error: null };
        throw new Error(`unexpected read ${table}`);
      };
      const chain: any = new Proxy({}, {
        get(_target, prop: string) {
          if (prop === "then") return (resolve: (value: unknown) => void) => resolve(result());
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve(result());
          if (prop === "select") return (value: string) => { call.columns = value; return chain; };
          if (prop === "insert") return (value: Record<string, any>) => { call.insert = value; return chain; };
          return (...values: unknown[]) => { call.filters.push(`${prop}:${JSON.stringify(values)}`); return chain; };
        },
      });
      return chain;
    },
  } as never;
  return { admin, calls };
}
function stubs(needsFirstSearch: boolean, options: { keepFails?: boolean } = {}) {
  const published: unknown[] = [];
  const searched: string[] = [];
  const plans: FirstMessagePlan[] = [];
  return {
    published, searched, plans,
    deps: {
      needsFirstSearch: async () => needsFirstSearch,
      firstRecommendationsInput: async (_admin: unknown, userId: string) => { searched.push(userId); return ["search fact", "## options"]; },
      recordPlan: async (_admin: unknown, _runId: string, plan: FirstMessagePlan) => {
        if (options.keepFails) throw new Error("coverage changed concurrently");
        plans.push(plan);
      },
      publish: async (job: unknown) => { published.push(job); },
    },
  };
}
function firstMessageRun(extra: Partial<CareerBackgroundRun> = {}): CareerBackgroundRun {
  return { id: "run-first", talent_id: "talent-1", conversation_id: "conversation-1", status: "completed", trigger: "conversation_completed",
    trigger_payload: { runContract: "career_agent_v1" }, coverage: { firstMessage: { plan: "search_follows" } },
    created_at: new Date(Date.now() - 60_000).toISOString(), completed_at: new Date(Date.now() - 5_000).toISOString(), ...extra } as CareerBackgroundRun;
}

test("the first message says the search follows it, brings a saved search's options, or asks without material, and keeps which", async () => {
  const run = firstMessageRun({ status: "handed_off", coverage: {} });
  const follows = stubs(true);
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: true }).admin, run, follows.deps), [SEARCH_FOLLOWS_FACT]);
  assert.deepEqual(follows.searched, [], "no search runs before the first message");
  assert.deepEqual(follows.plans, ["search_follows"]);
  const saved = stubs(false);
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: true }).admin, run, saved.deps), ["search fact", "## options"]);
  assert.deepEqual(saved.plans, ["options"]);
  const none = stubs(true);
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: false }).admin, run, none.deps), [NO_MATERIAL_FACT]);
  assert.deepEqual(none.searched, []);
  assert.deepEqual(none.plans, ["no_material"]);
});

test("a continuation or retry of the first message keeps the plan it was given, even once a saved search exists", async () => {
  // Harper's own search during the first part saved one: deciding again would drop the results message already promised.
  const follows = stubs(false);
  const promised = firstMessageRun({ status: "handed_off", coverage: { firstMessage: { plan: "search_follows" } } });
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: true }).admin, promised, follows.deps), [SEARCH_FOLLOWS_FACT]);
  assert.deepEqual(follows.plans, [], "the kept plan is not written again");
  assert.deepEqual(follows.searched, []);
  const options = stubs(true);
  const brought = firstMessageRun({ status: "handed_off", coverage: { firstMessage: { plan: "options" } } });
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: true }).admin, brought, options.deps), ["search fact", "## options"]);
  assert.deepEqual(options.plans, []);
  const none = stubs(true);
  const asked = firstMessageRun({ status: "handed_off", coverage: { firstMessage: { plan: "no_material" } } });
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: true }).admin, asked, none.deps), [NO_MATERIAL_FACT]);
  assert.deepEqual(none.plans, []);
});

test("a first message whose promise could not be kept runs the search before it instead", async () => {
  const run = firstMessageRun({ status: "handed_off", coverage: {} });
  const unkept = stubs(true, { keepFails: true });
  assert.deepEqual(await firstMessageInput(recordingAdmin({ material: true }).admin, run, unkept.deps), ["search fact", "## options"]);
  assert.deepEqual(unkept.searched, ["talent-1"]);
});

test("the plan is merged into the run's coverage with a compare-and-set", async () => {
  const updates: Record<string, any>[] = [];
  const filters: string[] = [];
  const admin = {
    from() {
      let update: Record<string, any> | null = null;
      const chain: any = new Proxy({}, {
        get(_target, prop: string) {
          if (prop === "maybeSingle") return async () => ({ data: { coverage: { followPreparation: { status: "ready" } } }, error: null });
          if (prop === "update") return (value: Record<string, any>) => { update = value; updates.push(value); return chain; };
          if (prop === "select") return (value: string) => (update && value === "id" ? Promise.resolve({ data: [{ id: "run-first" }], error: null }) : chain);
          return (...values: unknown[]) => { if (update) filters.push(`${prop}:${JSON.stringify(values)}`); return chain; };
        },
      });
      return chain;
    },
  } as never;
  await recordFirstMessagePlan(admin, "run-first", "search_follows");
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].coverage.followPreparation, { status: "ready" }, "other writers' keys stay");
  assert.equal(updates[0].coverage.firstMessage.plan, "search_follows");
  assert.ok(filters.some(filter => filter.startsWith("contains:")) && filters.some(filter => filter.startsWith("containedBy:")));
});

test("the results message runs the search; other runs get nothing from here", async () => {
  const results = stubs(true);
  const resultsRun = firstMessageRun({ trigger: CAREER_FIRST_RECOMMENDATIONS_TRIGGER, status: "handed_off" });
  assert.deepEqual(await signupMessageInput(recordingAdmin({ material: true }).admin, resultsRun, results.deps), ["search fact", "## options"]);
  assert.deepEqual(results.searched, ["talent-1"]);
  assert.deepEqual(await signupMessageInput(recordingAdmin({ material: true }).admin, periodicRun("2026-12-02T00:05:00Z"), results.deps), []);
});

test("after the first message, the results message is queued once, handed off, with its reply published", async () => {
  const { admin, calls } = recordingAdmin({ material: true, lastUserMessageId: 41 });
  const queued = stubs(true);
  const id = await queueFirstRecommendations(admin, firstMessageRun(), queued.deps);
  assert.ok(id);
  const insert = calls.find(call => call.insert)?.insert;
  assert.equal(insert?.id, id);
  assert.equal(insert?.trigger, CAREER_FIRST_RECOMMENDATIONS_TRIGGER);
  assert.equal(insert?.status, "handed_off");
  assert.equal(insert?.dedupe_key, "career-first-recommendations:talent-1");
  assert.equal(insert?.conversation_id, "conversation-1");
  assert.equal(insert?.trigger_payload.runContract, "career_agent_v1");
  assert.equal(insert?.trigger_payload.firstMessageRunId, "run-first");
  assert.equal(insert?.trigger_payload.agentInvocation.replyId, `background:${id}`);
  assert.equal(insert?.trigger_payload.agentInvocation.sourceMessageCursor, 41);
  assert.deepEqual(queued.published, [{ userId: "talent-1", conversationId: "conversation-1", replyId: `background:${id}`,
    backgroundRunId: id, checkpointKey: `accepted:${id}` }]);
  const cursor = calls.find(call => call.table === "talent_messages")!;
  assert.ok(cursor.filters.includes('eq:["role","user"]') && cursor.filters.includes('eq:["conversation_id","conversation-1"]'));
});

test("no results message unless the first message said one follows, for another run, or for an old first message; a second one is not queued", async () => {
  for (const run of [
    firstMessageRun({ coverage: { firstMessage: { plan: "options" } } }),
    firstMessageRun({ coverage: { firstMessage: { plan: "no_material" } } }),
    firstMessageRun({ coverage: {} }),
    firstMessageRun({ trigger: "gmail_connected" }),
    firstMessageRun({ status: "handed_off" }),
    firstMessageRun({ completed_at: new Date(Date.now() - 7 * 3600_000).toISOString() }),
  ]) {
    const { admin, calls } = recordingAdmin({ material: true });
    const queued = stubs(true);
    assert.equal(await queueFirstRecommendations(admin, run, queued.deps), null);
    assert.equal(calls.length, 0, "decided from the run alone");
    assert.deepEqual(queued.published, []);
  }
  const again = recordingAdmin({ material: true, insertError: { code: "23505", message: "duplicate key" } });
  const second = stubs(true);
  assert.equal(await queueFirstRecommendations(again.admin, firstMessageRun(), second.deps), null);
  assert.deepEqual(second.published, [], "the first one's reply was already published");
  const broken = recordingAdmin({ material: true, insertError: { code: "57014", message: "timeout" } });
  await assert.rejects(queueFirstRecommendations(broken.admin, firstMessageRun(), stubs(true).deps), /timeout/);
  // A publish that fails leaves the handed-off row for the recovery scan.
  const unpublished = stubs(true);
  unpublished.deps.publish = async () => { throw new Error("queue unavailable"); };
  assert.ok(await queueFirstRecommendations(recordingAdmin({ material: true }).admin, firstMessageRun(), unpublished.deps));
});

test("a reply while the results message is on its way knows the search is running, for a recent run only", async () => {
  const { admin, calls } = recordingAdmin({ material: true });
  const [fact] = await readFirstRecommendationsPending(admin, "talent-1");
  assert.match(fact, /Their first search is running.*a message of their own when it finishes/);
  assert.match(fact, /A reply before then answers what they said and leaves the options to that message/);
  const query = calls.find(call => call.table === "opportunity_discovery_run")!;
  assert.ok(query.filters.includes(`eq:["trigger","${CAREER_FIRST_RECOMMENDATIONS_TRIGGER}"]`));
  assert.ok(query.filters.includes('eq:["status","handed_off"]'));
  assert.ok(query.filters.some(filter => filter.startsWith('gt:["created_at"')));
});

test("the first search shows as in progress from the message that promises it until its results are out", async () => {
  const now = new Date().toISOString();
  const status = async (results: unknown, first: unknown) => isFirstSearchInProgress(fakeAdmin((_table, _columns, filters) =>
    filters.some(filter => filter.includes(CAREER_FIRST_RECOMMENDATIONS_TRIGGER)) ? results : first), "talent-1");
  const promised = { status: "handed_off", coverage: { firstMessage: { plan: "search_follows" } } };
  assert.equal(await status(null, promised), true);
  assert.equal(await status(null, { ...promised, status: "completed" }), true);
  assert.equal(await status(null, { status: "handed_off", coverage: { firstMessage: { plan: "no_material" } } }), false);
  assert.equal(await status(null, { status: "completed", coverage: null }), false);
  assert.equal(await status(null, null), false);
  assert.equal(await status({ status: "handed_off", created_at: now }, null), true);
  assert.equal(await status({ status: "completed", created_at: now }, promised), false);
  assert.equal(await status({ status: "handed_off", created_at: "2026-01-01T00:00:00Z" }, null), false);
});
