import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

test("/career waits for the onboarding status and redirects only a user who needs onboarding", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body><div id='root'></div></body></html>",
    { url: "http://localhost/career", pretendToBeVisual: true }
  );
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ])
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  const require = createRequire(import.meta.url);
  const { useTalentOnboardingRedirect } = require("./useTalentOnboardingStatus");
  const { MessagesProvider } = require("@/i18n/useMessage");
  const { supabase } = require("@/lib/supabase");
  const originalGetSession = supabase.auth.getSession;
  const originalFetch = globalThis.fetch;
  supabase.auth.getSession = async () => ({
    data: { session: { access_token: "fixture-token" } },
    error: null,
  });

  let respond: (needsOnboarding: boolean, extra?: Record<string, unknown>) => void = () => {};
  globalThis.fetch = (async (url: string) => {
    assert.equal(url, "/api/talent/onboarding/status");
    const [needsOnboarding, extra] = await new Promise<[boolean, Record<string, unknown>]>((resolve) => {
      respond = (value, more = {}) => resolve([value, more]);
    });
    return new Response(JSON.stringify({ needsOnboarding, ...extra }), { status: 200 });
  }) as typeof fetch;

  const replaced: unknown[] = [];
  let latest: { isOnboardingDone: boolean; needsOnboarding: boolean } | null =
    null;
  const Probe = () => {
    latest = useTalentOnboardingRedirect({
      enabled: true,
      inviteToken: null,
      mail: null,
      userId: "fixture-user",
    });
    return null;
  };
  const router = {
    query: { source: "landing", lid: "fixture-lid" },
    pathname: "/career/[[...tab]]",
    asPath: "/career?source=landing&lid=fixture-lid",
    isReady: true,
    replace: async (target: unknown) => {
      replaced.push(target);
      return true;
    },
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  const render = async (queryClient: QueryClient) =>
    act(async () =>
      root.render(
        <RouterContext.Provider value={router as any}>
          <QueryClientProvider client={queryClient}>
            <MessagesProvider locale="ko">
              <Probe />
            </MessagesProvider>
          </QueryClientProvider>
        </RouterContext.Provider>
      )
    );
  const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

  try {
    // Existing member: the workspace stays on loading until the status arrives, then opens without a redirect.
    const existing = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(existing);
    await flush();
    assert.equal(latest!.isOnboardingDone, false);
    assert.deepEqual(replaced, []);
    await act(async () => respond(false));
    await flush();
    assert.equal(latest!.isOnboardingDone, true);
    assert.deepEqual(replaced, []);

    // New member: the loading screen goes straight to /career/join, keeping the landing attribution and a #5 mail.
    await act(async () => root.render(null));
    router.query = { source: "landing", lid: "fixture-lid", gtm: "fixture-mail", next: "apply_on_behalf" } as any;
    const fresh = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(fresh);
    await flush();
    assert.deepEqual(replaced, []);
    await act(async () => respond(true));
    await flush();
    assert.equal(latest!.isOnboardingDone, false);
    assert.deepEqual(replaced, [
      {
        pathname: "/career/join",
        query: { lid: "fixture-lid", source: "landing", gtm: "fixture-mail", next: "apply_on_behalf" },
      },
    ]);

    // From a /jobs posting: back to its card (12/10: the 5-step form is gone; /jobs signs up on the card).
    await act(async () => root.render(null));
    replaced.length = 0;
    router.query = { source: "official_jobs", job_slug: "fixture-job", lid: "fixture-lid" } as any;
    const posting = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(posting);
    await flush();
    await act(async () => respond(true));
    await flush();
    assert.deepEqual(replaced, [{ pathname: "/jobs/fixture-job", query: { onescreen: "1", lid: "fixture-lid" } }]);

    // From /jobs without a posting in the address: /career/join with the /jobs source.
    await act(async () => root.render(null));
    replaced.length = 0;
    router.query = { source: "official_jobs", lid: "fixture-lid", ab: "official_jobs_layout_v1_b" } as any;
    const jobsNoPosting = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(jobsNoPosting);
    await flush();
    await act(async () => respond(true));
    await flush();
    assert.deepEqual(replaced, [
      { pathname: "/career/join", query: { source: "official_jobs", lid: "fixture-lid", ab: "official_jobs_layout_v1_b" } },
    ]);

    // Back with nothing in the address, after a first signup from a /jobs posting: that posting's card.
    await act(async () => root.render(null));
    replaced.length = 0;
    router.query = {} as any;
    const jobsReturning = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(jobsReturning);
    await flush();
    await act(async () => respond(true, { signedUpFromJobs: true, signupJobSlug: "first-job" }));
    await flush();
    assert.deepEqual(replaced, [{ pathname: "/jobs/first-job", query: { onescreen: "1" } }]);

    // A call start from a Harper email: /career/join carries it on (it used to open the 5-step form).
    await act(async () => root.render(null));
    replaced.length = 0;
    router.query = { start: "call", emailReply: "draft", emailReplySig: "sig" } as any;
    const call = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(call);
    await flush();
    await act(async () => respond(true));
    await flush();
    assert.deepEqual(replaced, [{ pathname: "/career/join", query: { start: "call", emailReply: "draft", emailReplySig: "sig" } }]);
  } finally {
    await act(async () => root.unmount());
    // With window and document defined, the browser Supabase client's auth opens a BroadcastChannel for cross-tab
    // session sync when the module loads; an open channel keeps Node's event loop alive after the test.
    (supabase.auth as unknown as { broadcastChannel?: { close(): void } | null }).broadcastChannel?.close();
    supabase.auth.getSession = originalGetSession;
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
