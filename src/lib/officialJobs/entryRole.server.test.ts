import assert from "node:assert/strict";
import test from "node:test";

import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import {
  OFFICIAL_JOBS_ENTRY_ROLE_SAVED_RECORD,
  saveOfficialJobsEntryRole,
} from "./entryRole.server";

const ENTRY_SUMMARY =
  "Entry from Talk to Harper: Sierra / Agent Strategist. This navigation records interest, not introduction or profile-sharing consent.";

function fakeAdmin(args: {
  intentSource?: string;
  job?: Record<string, unknown> | null;
  role?: Record<string, unknown> | null;
  rpcError?: string;
}) {
  const rpcCalls: { name: string; input: Record<string, unknown> }[] = [];
  const updates: { values: Record<string, unknown>; filters: [string, unknown][] }[] = [];
  const admin = {
    from(table: string) {
      const filters: [string, unknown][] = [];
      let values: Record<string, unknown> | null = null;
      const result = () => {
        if (values) {
          updates.push({ values, filters: [...filters] });
          return { data: null, error: null };
        }
        if (table === "talent_activity_events")
          return {
            data: [
              {
                id: "intent-1",
                conversation_id: "conversation-1",
                created_at: "2026-11-25T11:49:00.000Z",
                event_type: "official_jobs_signup_intent",
                source: args.intentSource ?? "official_jobs_onboarding:sierra-agent-strategist",
                summary: ENTRY_SUMMARY,
              },
            ],
            error: null,
          };
        return { data: null, error: null };
      };
      const query = {
        select: () => query,
        update: (input: Record<string, unknown>) => {
          values = input;
          return query;
        },
        eq: (key: string, value: unknown) => {
          filters.push([key, value]);
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data:
            table === "official_jobs"
              ? args.job === undefined
                ? { company_name: "Sierra", role_id: "role-1", role_title: "Agent Strategist", is_published: true, updated_at: "2026-11-20T00:00:00.000Z" }
                : args.job
              : table === "company_roles"
                ? args.role === undefined
                  ? { expires_at: null, information: {}, is_expired: false, source_type: "internal", status: "active", company: { company_name: "Sierra" } }
                  : args.role
                : null,
          error: null,
        }),
        then: (onFulfilled: (value: ReturnType<typeof result>) => unknown) =>
          Promise.resolve(result()).then(onFulfilled),
      };
      return query;
    },
    rpc: async (name: string, input: Record<string, unknown>) => {
      rpcCalls.push({ name, input });
      if (args.rpcError) return { data: null, error: { message: args.rpcError } };
      return { data: { recommendationId: "rec-1", created: true, visible: true }, error: null };
    },
  } as unknown as TalentAdminClient;
  return { admin, rpcCalls, updates };
}

const input = { userId: "talent-1", conversationId: "conversation-1", userMessageId: 42 };

test("a sign-up from a Harper-connected posting saves its Role and records the save on the entry", async () => {
  const { admin, rpcCalls, updates } = fakeAdmin({});
  const result = await saveOfficialJobsEntryRole({ admin, ...input });

  assert.deepEqual(result, { status: "saved", recommendationId: "rec-1", roleId: "role-1" });
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, "ensure_requested_internal_role_v1");
  assert.deepEqual(rpcCalls[0].input, {
    p_talent: "talent-1",
    p_role: "role-1",
    p_operation: "official_jobs_entry:42",
    p_source: {
      conversationId: "conversation-1",
      userMessageId: 42,
      officialJobSlug: "sierra-agent-strategist",
      via: "official_jobs_entry",
    },
  });
  assert.deepEqual(updates, [
    {
      values: { summary: `${ENTRY_SUMMARY} ${OFFICIAL_JOBS_ENTRY_ROLE_SAVED_RECORD}` },
      filters: [["id", "intent-1"]],
    },
  ]);
});

test("a posting without an open Harper Role saves nothing", async () => {
  for (const setup of [
    { job: { company_name: "High-Growth AI Startups", role_id: null, role_title: "Software Engineer", is_published: true } },
    { role: { expires_at: null, information: {}, is_expired: false, source_type: "internal", status: "ended" } },
    { intentSource: "gtm_agent_mail:mail-1" },
  ]) {
    const { admin, rpcCalls, updates } = fakeAdmin(setup);
    assert.deepEqual(await saveOfficialJobsEntryRole({ admin, ...input }), { status: "none" });
    assert.equal(rpcCalls.length, 0);
    assert.equal(updates.length, 0);
  }
});

test("a failed save leaves the entry record unchanged and does not throw", async () => {
  const { admin, updates } = fakeAdmin({ rpcError: "internal_role_unavailable" });
  const result = await saveOfficialJobsEntryRole({ admin, ...input });
  assert.deepEqual(result, { status: "failed", reason: "internal_role_unavailable" });
  assert.equal(updates.length, 0);
});
