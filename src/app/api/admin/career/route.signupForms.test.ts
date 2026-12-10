import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import type { AdminCareerAnalyticsResponse } from "@/lib/adminCareerAnalytics/types";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-key";

const json = (rows: unknown[]) =>
  new Response(JSON.stringify(rows), { headers: { "content-type": "application/json" } });

// Three sign-ups on 12/10 (KST) and two before it, each leaving different traces.
const users = [
  { user_id: "new-join", created_at: "2026-12-10T05:00:00.000Z" },
  { user_id: "new-card-google", created_at: "2026-12-10T06:00:00.000Z" },
  { user_id: "new-no-logs", created_at: "2026-12-10T07:00:00.000Z" },
  { user_id: "old-form", created_at: "2026-12-05T05:00:00.000Z" },
  { user_id: "old-done", created_at: "2026-12-04T05:00:00.000Z" },
].map((user) => ({
  ...user,
  email: `${user.user_id}@example.com`,
  last_logined_at: null,
  resume_file_name: null,
  resume_links: [],
}));

const careerLogs = [
  { user_id: "new-join", type: "career_signup_completed", created_at: "2026-12-10T05:00:00.000Z" },
  { user_id: "new-join", type: "career_join_name_done", created_at: "2026-12-10T05:01:00.000Z" },
  { user_id: "new-join", type: "career_join_material_done", created_at: "2026-12-10T05:02:00.000Z" },
  { user_id: "old-form", type: "career_click_onboarding_next_step_1", created_at: "2026-12-05T05:01:00.000Z" },
];

async function postAnalytics(dateRange?: { startDate: string; endDate: string }) {
  const { POST } = await import("./route");
  const response = await POST(
    new NextRequest("http://localhost/api/admin/career", {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-password": "39773977" },
      body: JSON.stringify(dateRange ? { dateRange } : {}),
    })
  );
  assert.equal(response.status, 200);
  return (await response.json()) as AdminCareerAnalyticsResponse;
}

test("the Overview funnel counts 12/10 sign-ups on 이름 → 이력서·LinkedIn, and lists both groups apart when they mix", async (t) => {
  const { supabaseServer } = await import("@/lib/supabaseServer");
  const newSignupReads: string[] = [];
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1);
        const params = url.searchParams;
        if (table === "talent_users") return json(users);
        if (table === "logs") return json(params.get("type") === "like.career_%" ? careerLogs : []);
        if (table === "talent_setting" && params.get("select") === "*") {
          newSignupReads.push("talent_setting");
          return json([
            { user_id: "new-no-logs", is_onboarding_done: false, onboarding_progress: { step: "profile" } },
          ]);
        }
        if (table === "talent_setting") {
          return json([
            { user_id: "old-done", is_onboarding_done: true, updated_at: "2026-12-04T05:30:00.000Z" },
          ]);
        }
        if (table === "talent_activity_events") {
          return json([
            { talent_id: "new-card-google", event_type: "onboarding_completed", created_at: "2026-12-10T06:10:00.000Z" },
          ]);
        }
        if (table === "official_job_events") {
          newSignupReads.push(`official_job_events:${params.get("user_id")}`);
          return json([
            { user_id: "new-card-google", created_at: "2026-12-10T06:00:30.000Z", metadata: { step: "name_done", source: "google" } },
          ]);
        }
        return json([]);
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  t.mock.method(supabaseServer, "from", client.from.bind(client));

  // The whole history holds sign-ups from both sides of 12/10: Signup goes straight to Onboarding complete.
  const all = await postAnalytics();
  assert.deepEqual(
    all.funnel.map((step) => [step.key, step.count]),
    [
      ["landing_entry", 0],
      ["login_click", 0],
      ["login", 0],
      ["signup", 5],
      ["onboarding_completed", 2],
      ["returned_after_first_recommendation", 0],
    ]
  );
  assert.deepEqual(
    (all.signupForms ?? []).map((form) => [
      form.key,
      form.signupCount,
      form.steps.map((step) => [step.key, step.count]),
    ]),
    [
      ["join", 3, [["onboarding_name", 3], ["onboarding_materials", 2], ["onboarding_completed", 1]]],
      [
        "legacy",
        2,
        [
          ["onboarding_basic", 2],
          ["onboarding_role", 1],
          ["onboarding_profile", 1],
          ["onboarding_visibility", 1],
          ["onboarding_completed", 1],
        ],
      ],
    ]
  );
  assert.ok(newSignupReads.includes("talent_setting"));
  const cardRead = newSignupReads.find((read) => read.startsWith("official_job_events:")) ?? "";
  assert.ok(cardRead.includes("new-join") && cardRead.includes("new-no-logs"));
  assert.ok(!cardRead.includes("old-form") && !cardRead.includes("old-done"));

  // 12/10 alone: no earlier sign-up, so the new screens' steps are funnel rows with their own explanation.
  const day = await postAnalytics({ startDate: "2026-12-10", endDate: "2026-12-10" });
  assert.deepEqual(day.signupForms, []);
  assert.deepEqual(
    day.funnel.slice(3, 7).map((step) => [step.key, step.count, step.rateFromPrevious]),
    [
      ["signup", 3, null],
      ["onboarding_name", 3, 1],
      ["onboarding_materials", 2, 2 / 3],
      ["onboarding_completed", 1, 0.5],
    ]
  );
  assert.match(day.funnel[4].tooltip ?? "", /onboarding_progress/);
});
