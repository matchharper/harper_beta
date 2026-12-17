import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

// update_setting stop_all leaves the same state as pausing all contact in
// account settings: Harper's periodic run paused and profile sharing off.
const stubs: Record<string, unknown> = {
  "server-only": {},
  // Loaded by unrelated Career tools at import time; not used here.
  jsdom: { JSDOM: class {} },
  dotenv: { config: () => ({}) },
};
const nodeModule = Module as unknown as { _load: (name: string, parent: unknown, main: boolean) => unknown };
const originalLoad = nodeModule._load;
nodeModule._load = function (name: string, parent: unknown, main: boolean) {
  return name in stubs ? stubs[name] : originalLoad.call(this, name, parent, main);
};
delete process.env.DATABASE_URL;
delete process.env.CAREER_ROLE_SEARCH_DATABASE_URL;
const toolsPromise = import("./tools");

function admin(existing: Record<string, unknown>, runStatus = "active") {
  const writes: Array<{ table: string; kind: string; payload: any }> = [];
  let setting: Record<string, unknown> = { user_id: "talent", ...existing };
  const run = { id: "run", talent_id: "talent", schedule_key: "career_check_in", status: runStatus, revision: 1, interval_days: 3, target_refs: {}, timezone: "Asia/Seoul" };
  return {
    writes,
    run,
    get setting() { return setting; },
    async rpc(name: string, args: any) {
      if (name === "ensure_career_check_in") return { data: { id: run.id }, error: null };
      if (name === "write_career_schedule") {
        writes.push({ table: "talent_agent_schedules", kind: "rpc", payload: args.p_input });
        run.status = args.p_input.action === "pause" ? "paused" : "active";
        run.revision += 1;
        return { data: run, error: null };
      }
      return { data: null, error: null };
    },
    from(table: string) {
      const query: any = {
        select: () => query,
        eq: () => query,
        in: () => query,
        is: () => query,
        neq: () => query,
        not: () => query,
        order: () => query,
        limit: () => query,
        upsert(payload: any) {
          writes.push({ table, kind: "upsert", payload });
          if (table === "talent_setting") setting = { ...setting, ...payload };
          return query;
        },
        async insert(payload: any) {
          writes.push({ table, kind: "insert", payload });
          return { data: null, error: null };
        },
        async single() { return query.maybeSingle(); },
        async maybeSingle() {
          if (table === "talent_setting") return { data: setting, error: null };
          if (table === "talent_agent_schedules") return { data: { ...run }, error: null };
          return { data: null, error: null };
        },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve({ data: table === "talent_agent_schedules" ? [{ ...run }] : [], error: null }).then(resolve);
        },
      };
      return query;
    },
  };
}

async function updateSetting(db: ReturnType<typeof admin>, action: string) {
  const { getEnabledTalentTools } = await toolsPromise;
  const tool = getEnabledTalentTools("chat").find((entry) => entry.name === "update_setting");
  assert.ok(tool?.execute);
  return tool.execute(
    { action },
    { admin: db, userId: "talent", conversationId: "conversation", userMessageId: 10 } as never,
  ) as Promise<Record<string, any>>;
}

test("stop_all pauses the periodic run and stops profile sharing together", async () => {
  const db = admin({ profile_visibility: "exceptional_only" });
  const result = await updateSetting(db, "stop_all");
  assert.equal(db.run.status, "paused");
  assert.equal(db.setting.profile_visibility, "dont_share");
  assert.deepEqual(result.settings, { periodicContact: false, profileVisibility: "dont_share" });
  const pause = db.writes.find((write) => write.table === "talent_agent_schedules");
  assert.equal(pause?.payload.actor, "user");
  assert.equal(pause?.payload.source_message_id, 10);
  const event = db.writes.find((write) => write.table === "talent_activity_events");
  assert.ok(event);
  assert.ok(event.payload.changed_domains.includes("periodicContact"));
  assert.ok(event.payload.changed_domains.includes("profileVisibility"));
});

test("stop_all for someone whose profile is already private still pauses the run", async () => {
  const db = admin({ profile_visibility: "dont_share" });
  const result = await updateSetting(db, "stop_all");
  assert.equal(db.run.status, "paused");
  assert.equal(result.settings.periodicContact, false);
});

// People who write "unsubscribe" or "no more emails" rarely answer a scope
// question, so asking first left every Harper mail switched on for them.
test("a plain unsubscribe is stop_all, not a scope question", async () => {
  const { getEnabledTalentTools } = await toolsPromise;
  const tool = getEnabledTalentTools("chat").find((entry) => entry.name === "update_setting");
  assert.ok(tool);
  assert.doesNotMatch(tool.description, /ask one scope clarifier instead of calling/i);
  assert.match(tool.description, /unsubscribe[^.]*\) is stop_all/i);
  assert.deepEqual((tool.parameters as any).properties.action.enum, ["stop_all", "resume"]);
});

test("resume restarts the run and shares a private profile for a strong fit again", async () => {
  const db = admin({ profile_visibility: "dont_share" }, "paused");
  const result = await updateSetting(db, "resume");
  assert.equal(db.run.status, "active");
  assert.deepEqual(result.settings, { periodicContact: true, profileVisibility: "exceptional_only" });
});
