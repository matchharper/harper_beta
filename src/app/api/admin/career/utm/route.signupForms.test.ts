import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import type { AdminCareerUtmResponse } from "@/lib/adminCareerAnalytics/types";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-key";

const json = (rows: unknown[]) =>
  new Response(JSON.stringify(rows), { headers: { "content-type": "application/json" } });

const SOURCE = "newsletter";
const people = [
  { user_id: "utm-new-join", local_id: "visit-1", created_at: "2026-12-10T05:00:00.000Z" },
  { user_id: "utm-new-done", local_id: "visit-2", created_at: "2026-12-10T06:00:00.000Z" },
  { user_id: "utm-old", local_id: "visit-3", created_at: "2026-12-01T05:00:00.000Z" },
];

test("the UTM Source funnel lists a source's sign-ups apart when some signed up before 12/10", async (t) => {
  const { supabaseServer } = await import("@/lib/supabaseServer");
  let cardStepIds = "";
  let sourceUsers = people;
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1);
        const params = url.searchParams;
        if (table === "career_utm_sources") {
          return json([
            { id: "source-1", source: SOURCE, description: null, created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z" },
          ]);
        }
        if (table === "landing_logs") {
          return json(
            sourceUsers.flatMap((person) => [
              { local_id: person.local_id, type: `new_visit:${SOURCE}`, created_at: person.created_at },
              { local_id: person.local_id, type: `login_email:${person.user_id}@example.com:${SOURCE}`, created_at: person.created_at },
            ])
          );
        }
        if (table === "talent_users") {
          return json(
            sourceUsers.map((person) => ({
              user_id: person.user_id,
              name: null,
              email: `${person.user_id}@example.com`,
              created_at: person.created_at,
              last_logined_at: null,
              resume_file_name: null,
              resume_links: [],
            }))
          );
        }
        if (table === "logs" && params.get("type") === "like.career_%") {
          return json([
            { user_id: "utm-new-join", type: "career_join_name_done", created_at: "2026-12-10T05:01:00.000Z" },
            { user_id: "utm-old", type: "career_click_onboarding_next_step_1", created_at: "2026-12-01T05:01:00.000Z" },
          ]);
        }
        if (table === "talent_setting" && params.get("select") !== "*") {
          return json([{ user_id: "utm-new-done", is_onboarding_done: true, updated_at: "2026-12-10T06:09:00.000Z" }]);
        }
        if (table === "official_job_events") cardStepIds = params.get("user_id") ?? "";
        return json([]);
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  t.mock.method(supabaseServer, "from", client.from.bind(client));
  const { GET } = await import("./route");
  const read = async () => {
    const response = await GET(
      new NextRequest(`http://localhost/api/admin/career/utm?source=${SOURCE}`, {
        headers: { "x-admin-password": "39773977" },
      })
    );
    assert.equal(response.status, 200);
    return ((await response.json()) as AdminCareerUtmResponse).selectedSource;
  };

  const mixed = await read();
  assert.deepEqual(
    mixed?.steps.map((step) => [step.key, step.count]),
    [
      ["landing_entry", 3],
      ["login_click", 0],
      ["login", 3],
      ["signup", 3],
      ["onboarding_completed", 1],
      ["returned_after_first_recommendation", 0],
    ]
  );
  assert.deepEqual(
    mixed?.signupForms?.map((form) => [form.key, form.signupCount, form.steps.map((step) => step.count)]),
    [
      // 이름: the /career/join log and the finished one; 이력서·LinkedIn and Onboarding complete: the finished one.
      ["join", 2, [2, 1, 1]],
      ["legacy", 1, [1, 0, 0, 0, 0]],
    ]
  );
  assert.ok(cardStepIds.includes("utm-new-join") && cardStepIds.includes("utm-new-done"));
  assert.ok(!cardStepIds.includes("utm-old"));

  // Only sign-ups from 12/10: the new screens' steps are rows of the funnel itself.
  sourceUsers = people.filter((person) => person.user_id !== "utm-old");
  const recent = await read();
  assert.deepEqual(recent?.signupForms, []);
  assert.deepEqual(
    recent?.steps.slice(3, 7).map((step) => [step.key, step.count, step.rateFromEntry]),
    [
      ["signup", 2, 1],
      ["onboarding_name", 2, 1],
      ["onboarding_materials", 1, 0.5],
      ["onboarding_completed", 1, 0.5],
    ]
  );
});
