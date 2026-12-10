import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createSignupFormEvidence } from "./signupFormSteps";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-key";

const json = (rows: unknown[]) =>
  new Response(JSON.stringify(rows), { headers: { "content-type": "application/json" } });

const idsOf = (filter: string | null) => (filter ?? "").replace(/^in\.\(/, "").replace(/\)$/, "").split(",");

test("reads the card steps and the progress record for sign-ups from 12/10 only", async (t) => {
  const { supabaseServer } = await import("@/lib/supabaseServer");
  const { addNewSignupScreensEvidence } = await import("./signupFormSteps.server");
  const requests: URL[] = [];
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url);
        const table = url.pathname.split("/").at(-1);
        const params = url.searchParams;
        if (table === "official_job_events") {
          assert.equal(params.get("event_type"), "eq.job_onescreen_step");
          assert.deepEqual(idsOf(params.get("user_id")).sort(), ["card-google", "join-email"]);
          return json([
            { user_id: "card-google", created_at: "2026-12-10T05:00:10.000Z", metadata: { step: "email_verified" } },
            { user_id: "card-google", created_at: "2026-12-10T05:00:20.000Z", metadata: { step: "name_done", source: "google" } },
            { user_id: "card-google", created_at: "2026-12-10T05:01:00.000Z", metadata: { step: "material_done", material: "linkedin" } },
            { user_id: null, created_at: "2026-12-10T05:02:00.000Z", metadata: { step: "name_done", source: "typed" } },
          ]);
        }
        if (table === "talent_setting") {
          assert.equal(params.get("select"), "*");
          assert.deepEqual(idsOf(params.get("user_id")).sort(), ["card-google", "join-email"]);
          return json([
            { user_id: "join-email", is_onboarding_done: false, onboarding_progress: { step: "profile", engagementTypes: [] } },
            { user_id: "card-google", is_onboarding_done: true, onboarding_progress: null },
          ]);
        }
        throw new Error(`unexpected read: ${url.pathname}`);
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  t.mock.method(supabaseServer, "from", client.from.bind(client));

  const evidence = new Map([
    ["join-email", createSignupFormEvidence({ signupAt: "2026-12-10T12:00:00.000Z" })],
    ["card-google", createSignupFormEvidence({ signupAt: "2026-12-10T05:00:00.000Z" })],
    ["before-1210", createSignupFormEvidence({ signupAt: "2026-12-08T05:00:00.000Z" })],
  ]);
  await addNewSignupScreensEvidence(evidence);

  assert.equal(evidence.get("join-email")?.progressPastName, true);
  assert.deepEqual(evidence.get("join-email")?.nameAt, []);
  assert.equal(evidence.get("card-google")?.progressPastName, false);
  assert.deepEqual(evidence.get("card-google")?.nameAt, ["2026-12-10T05:00:20.000Z"]);
  assert.deepEqual(evidence.get("card-google")?.materialAt, ["2026-12-10T05:01:00.000Z"]);
  assert.deepEqual(evidence.get("before-1210"), createSignupFormEvidence({ signupAt: "2026-12-08T05:00:00.000Z" }));

  requests.length = 0;
  await addNewSignupScreensEvidence(
    new Map([["before-1210", createSignupFormEvidence({ signupAt: "2026-12-08T05:00:00.000Z" })]])
  );
  assert.equal(requests.length, 0);
});
