import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { FetchWithAuth } from "@/hooks/career/useCareerApi";

type Client = typeof import("./oneScreenClient");
let client: Client;

before(async () => {
  // The module's imports create Supabase clients when loaded; nothing here reaches them over the network.
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "local-check-only";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "local-check-only";
  client = await import("./oneScreenClient");
  // Let the auth client finish starting up (no session) before a test gives it a window.
  const { supabase } = await import("@/lib/supabase");
  await supabase.auth.getSession();
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

test("the member check reads what an unfinished signup chose before, and nothing for a member", async () => {
  const urls: string[] = [];
  const answer = (status: number, body: unknown): FetchWithAuth => async (url) => {
    urls.push(url);
    return json(status, body);
  };
  const read = (status: number, body: unknown) =>
    client.readOneScreenMemberStatus({ fetchWithAuth: answer(status, body), slug: "acme-pm" });

  assert.deepEqual(
    await read(200, {
      ok: true,
      member: false,
      applied: null,
      roleId: "r1",
      earlier: { engagementTypes: ["contract", "full_time"], profileVisibility: "open_to_matches", name: "  한지수 " },
    }),
    {
      member: false,
      applied: null,
      roleId: "r1",
      earlier: { engagementTypes: ["contract", "full_time"], profileVisibility: "open_to_matches", name: "한지수" },
    }
  );
  assert.equal(urls[0], "/api/talent/official-job-entry?slug=acme-pm");
  // Nothing chosen yet.
  assert.deepEqual((await read(200, { member: false, earlier: { engagementTypes: [], profileVisibility: null, name: null } }))?.earlier, {
    engagementTypes: [],
    profileVisibility: null,
    name: null,
  });
  // Values the card cannot use are dropped, not passed on.
  assert.deepEqual(
    (await read(200, { member: false, earlier: { engagementTypes: ["contract", 3, "", null], profileVisibility: "public", name: "  " } }))
      ?.earlier,
    { engagementTypes: ["contract"], profileVisibility: null, name: null }
  );
  // A member: the member card's answer as before, no earlier choices.
  assert.deepEqual(
    await read(200, { ok: true, member: true, applied: { at: "2026-12-08T01:00:00Z" }, roleId: "r1", earlier: null }),
    { member: true, applied: { at: "2026-12-08T01:00:00Z" }, roleId: "r1", earlier: null }
  );
  // An answer without the field, or a failed check.
  assert.equal((await read(200, { ok: true, member: false, applied: null, roleId: null }))?.earlier, null);
  assert.equal(await read(500, { error: "x" }), null);
});

test("the card keeps the kinds of work and profile sharing chosen before, as /career/join does, else its defaults", () => {
  // 12/10: the card starts with "Harper가 먼저 공유해요" (open_to_matches), as /career/join does.
  const defaults = { engagementTypes: ["full_time"], profileVisibility: "open_to_matches" };
  assert.deepEqual(client.oneScreenSignupChoices(null), defaults);
  assert.deepEqual(client.oneScreenSignupChoices(undefined), defaults);
  assert.deepEqual(client.oneScreenSignupChoices({ engagementTypes: [], profileVisibility: null }), defaults);
  assert.deepEqual(client.oneScreenSignupChoices({ engagementTypes: ["contract"], profileVisibility: "open_to_matches" }), {
    engagementTypes: ["contract"],
    profileVisibility: "open_to_matches",
  });
  assert.deepEqual(
    client.oneScreenSignupChoices({ engagementTypes: ["full_time", "part_time"], profileVisibility: "exceptional_only" }),
    { engagementTypes: ["full_time", "part_time"], profileVisibility: "exceptional_only" }
  );
  // Each answer on its own: an empty list takes full-time, a missing sharing choice takes the card's default.
  assert.deepEqual(client.oneScreenSignupChoices({ engagementTypes: [], profileVisibility: "open_to_matches" }), {
    engagementTypes: ["full_time"],
    profileVisibility: "open_to_matches",
  });
  assert.deepEqual(client.oneScreenSignupChoices({ engagementTypes: ["contract"], profileVisibility: null }), {
    engagementTypes: ["contract"],
    profileVisibility: "open_to_matches",
  });
  // An earlier "ask me first" still wins over the default.
  assert.deepEqual(client.oneScreenSignupChoices({ engagementTypes: [], profileVisibility: "exceptional_only" }), {
    engagementTypes: ["full_time"],
    profileVisibility: "exceptional_only",
  });
});

/** The card's server calls, answered as for someone whose signup is unfinished; records each body by path. */
function unfinishedSignupServer(session: Record<string, unknown> = {}) {
  const bodies = new Map<string, unknown>();
  const fetchWithAuth: FetchWithAuth = async (url, init) => {
    const path = url.split("?")[0];
    const body = init?.body;
    if (typeof body === "string") bodies.set(path, JSON.parse(body));
    if (path === "/api/talent/session") {
      return json(200, { ok: true, needsOnboarding: true, conversation: { id: "c1", stage: "profile" }, ...session });
    }
    // bootstrap (an account made before), preferences, settings and the start.
    return json(200, { ok: true, created: false });
  };
  return { fetchWithAuth, bodies };
}

/** A browser for the length of `run`: the submit reads the page's address and keeps the /jobs landing in storage. */
async function inBrowser<T>(run: () => Promise<T>) {
  const scope = globalThis as { window?: unknown; document?: unknown };
  const saved = { window: scope.window, document: scope.document };
  const values = new Map<string, string>();
  scope.window = {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, String(value)),
      removeItem: (key: string) => void values.delete(key),
    },
    location: { href: "https://www.matchharper.com/jobs/acme-pm", pathname: "/jobs/acme-pm", search: "" },
  };
  scope.document = { cookie: "", referrer: "" };
  try {
    return await run();
  } finally {
    scope.window = saved.window;
    scope.document = saved.document;
  }
}

test("the card's sign-up saves the earlier choices, or its defaults when there are none", async () => {
  const submit = async (
    earlier: Parameters<Client["submitOneScreenEntry"]>[0]["earlier"],
    session?: Record<string, unknown>
  ) => {
    const server = unfinishedSignupServer(session);
    const result = await inBrowser(() =>
      client.submitOneScreenEntry({
        fetchWithAuth: server.fetchWithAuth,
        slug: "acme-pm",
        kind: "role",
        name: "한지수",
        linkedinUrl: "https://www.linkedin.com/in/example",
        resumeFile: null,
        locale: "ko",
        earlier,
      })
    );
    assert.deepEqual(result, { status: "done" });
    return {
      preferences: server.bodies.get("/api/talent/preferences"),
      settings: server.bodies.get("/api/talent/settings"),
    };
  };
  // "onboarding": a choice they made before, applied now; "signup_default": nothing chosen, so the activity record says
  // sign-up set the default rather than that they changed it (12/10).
  const settings = (profileVisibility: string, profileVisibilitySource = "onboarding") => ({
    preferredLocale: "ko",
    profileVisibility,
    profileVisibilitySource,
  });

  // What the member check read.
  assert.deepEqual(
    await submit({ engagementTypes: ["contract", "full_time"], profileVisibility: "open_to_matches", name: "한지수" }),
    { preferences: { engagementTypes: ["contract", "full_time"] }, settings: settings("open_to_matches") }
  );
  // Nothing chosen before: the card's defaults (12/10: open_to_matches, as /career/join).
  assert.deepEqual(await submit({ engagementTypes: [], profileVisibility: null, name: null }), {
    preferences: { engagementTypes: ["full_time"] },
    settings: settings("open_to_matches", "signup_default"),
  });
  assert.deepEqual(await submit(null, { onboardingProgress: null }), {
    preferences: { engagementTypes: ["full_time"] },
    settings: settings("open_to_matches", "signup_default"),
  });
  // An earlier "ask me first" is kept, from the member check or from the session's progress record.
  assert.deepEqual(await submit({ engagementTypes: [], profileVisibility: "exceptional_only", name: null }), {
    preferences: { engagementTypes: ["full_time"] },
    settings: settings("exceptional_only"),
  });
  assert.deepEqual(
    await submit(null, { onboardingProgress: { step: "profile", engagementTypes: [], profileVisibility: "exceptional_only" } }),
    { preferences: { engagementTypes: ["full_time"] }, settings: settings("exceptional_only") }
  );
  // A code confirmed just now (the member check has not read the account): the session's progress record.
  assert.deepEqual(
    await submit(null, {
      onboardingProgress: { step: "profile", engagementTypes: ["part_time"], profileVisibility: "open_to_matches" },
    }),
    { preferences: { engagementTypes: ["part_time"] }, settings: settings("open_to_matches") }
  );
});
