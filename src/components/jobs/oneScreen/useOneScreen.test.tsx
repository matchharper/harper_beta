import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, type ContextType, type FormEvent } from "react";
import { createRoot } from "react-dom/client";

type Call = { url: string; path: string; method: string; body: Record<string, unknown> | undefined };

test("a card account becomes a Harper account once its code is confirmed, and its sign-up counts once", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost/jobs/acme-pm",
    pretendToBeVisual: true,
  });
  // A PC screen: after the submit the card opens Career's opportunities.
  Object.defineProperty(dom.window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  // The server, as the bootstrap answers: the first bootstrap of an account makes it (created), later ones find it.
  const calls: Call[] = [];
  const made = new Set<string>();
  /** The account a request is made as (the auth store's, once it is loaded below). */
  let signedInId = () => "";
  let memberAnswer: Record<string, unknown> = {};
  let bootstrapGate: Promise<void> | null = null;
  let running = 0;
  let mostAtOnce = 0;
  const originalFetch = globalThis.fetch;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const path = url.split("?")[0];
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url, path, method: init?.method ?? "GET", body });
    if (path === "/api/talent/official-job-entry") return json(memberAnswer);
    if (path === "/api/talent/auth/bootstrap") {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      try {
        if (bootstrapGate) await bootstrapGate;
        const userId = signedInId();
        const created = !made.has(userId);
        made.add(userId);
        return json({ ok: true, created });
      } finally {
        running -= 1;
      }
    }
    if (path === "/api/talent/session") {
      return json({ ok: true, needsOnboarding: true, conversation: { id: "c1", stage: "profile" } });
    }
    // Supabase's REST (the /jobs landing log) answers empty; the rest (events, the code, preferences, settings, start)
    // answers ok.
    if (url.startsWith("http")) return new Response("", { status: 201 });
    return json({ ok: true });
  }) as typeof fetch;

  // GA reads its id when it loads: set before the card's modules load.
  const previousGaId = process.env.NEXT_PUBLIC_GA_ID;
  process.env.NEXT_PUBLIC_GA_ID = "G-TEST";
  const { useOneScreen } = await import("./useOneScreen");
  const { useOneScreenMember } = await import("./useOneScreenMember");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
  const { useAuthStore } = await import("@/store/useAuthStore");
  signedInId = () => String(useAuthStore.getState().user?.id ?? "");
  const { supabase } = await import("@/lib/supabase");
  const originalGetSession = supabase.auth.getSession;
  supabase.auth.getSession = (async () => ({
    data: { session: { access_token: "fixture-token" } },
    error: null,
  })) as unknown as typeof supabase.auth.getSession;

  type Card = ReturnType<typeof useOneScreen>;
  type Layout = "card" | "page";
  const job = { slug: "acme-pm", companyName: "Acme", roleTitle: "Product Manager", roleId: "role-1" };
  let latest: Card | null = null;
  const card = () => {
    assert.ok(latest);
    return latest;
  };
  const OneCard = ({ layout, member }: { layout: Layout; member: ReturnType<typeof useOneScreenMember> }) => {
    latest = useOneScreen({ job, kind: "role", locale: "ko", layout, similarPlaces: null, member });
    return null;
  };
  // The posting page: one member check, and one card at a time (the hidden PC card, or the phone's ?onescreen=1).
  const PostingPage = ({ layout }: { layout: Layout }) => {
    const member = useOneScreenMember({ slug: job.slug, enabled: true });
    return <OneCard key={layout} layout={layout} member={member} />;
  };
  const pushed: string[] = [];
  const router = {
    isReady: true,
    query: { slug: job.slug },
    asPath: "/jobs/acme-pm",
    pathname: "/jobs/[slug]",
    push: async (href: string) => {
      pushed.push(href);
      return true;
    },
    replace: async () => true,
    prefetch: async () => undefined,
    events: { on() {}, off() {}, emit() {} },
  } as unknown as ContextType<typeof RouterContext>;
  const root = createRoot(dom.window.document.getElementById("root")!);
  const render = (page: string, layout: Layout) =>
    act(async () =>
      root.render(
        <RouterContext.Provider value={router}>
          <MessagesProvider locale="ko">
            <PostingPage key={page} layout={layout} />
          </MessagesProvider>
        </RouterContext.Provider>
      )
    );
  const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 50 && !done(); i++) await flush();
    assert.ok(done());
  };
  const settle = async () => {
    for (let i = 0; i < 10; i++) await flush();
  };
  const count = (path: string) => calls.filter((call) => call.path === path).length;
  const bootstraps = () => calls.filter((call) => call.path === "/api/talent/auth/bootstrap");
  const signUps = () =>
    ((dom.window as unknown as { dataLayer?: unknown[][] }).dataLayer ?? []).filter((entry) => entry[1] === "sign_up");
  const notMember = { ok: true, member: false, applied: null, roleId: "role-1", earlier: null };
  const signIn = (id: string, persona: "talent" | "company" | null) =>
    act(async () =>
      useAuthStore.setState({
        loading: false,
        session: null,
        persona,
        user: { id, email: `${id}@example.com`, app_metadata: {}, user_metadata: {} } as never,
      })
    );
  // Another visit: the page opens signed out (so the page before asks nothing), then the account signs in on it.
  const visit = async (page: string, layout: Layout, id: string, persona: "talent" | "company" | null) => {
    await act(async () => useAuthStore.setState({ loading: false, session: null, persona: null, user: null }));
    await render(page, layout);
    await signIn(id, persona);
  };
  const submitWith = async (name: string) => {
    await act(async () => {
      card().name.onChange(name);
      card().material.onLinkedinUrlChange("https://www.linkedin.com/in/example");
    });
    await act(async () => card().handleSubmit({ preventDefault() {} } as FormEvent));
  };

  try {
    // Verified then left: the code confirmed on the PC card signs the account in for Career; once the member check
    // says it has not signed up, the card makes it a Harper account with this posting as its landing, as /career/join
    // does right after its code. Nothing is submitted.
    memberAnswer = notMember;
    await visit("left", "card", "user-1", "talent");
    await until(() => count("/api/talent/session") === 1);
    assert.equal(bootstraps().length, 1);
    const opened = bootstraps()[0];
    assert.equal(opened.method, "POST");
    assert.equal(opened.body?.landingPath, "/jobs/acme-pm");
    assert.equal(opened.body?.landingSource, "official_jobs");
    assert.equal(typeof opened.body?.landingLocalId, "string");
    assert.equal(opened.body?.locale, "ko");
    assert.ok(calls.some((call) => call.url === "/api/talent/session?locale=ko&statusOnly=1"));
    assert.deepEqual(
      signUps().map((entry) => entry[2]),
      [{ flow: "official_jobs_onescreen", method: "one_screen" }]
    );
    assert.equal(count("/api/talent/onboarding/start"), 0);

    // The phone opens ?onescreen=1: the page keeps its member check, and the account is not made again.
    await render("left", "page");
    await settle();
    assert.equal(count("/api/talent/official-job-entry"), 1);
    assert.equal(bootstraps().length, 1);

    // Verified then submitted: the submit's own bootstrap finds the account, so the sign-up event stays one.
    await submitWith("테스트 사용자");
    await until(() => pushed.length === 1);
    assert.equal(bootstraps().length, 2);
    assert.equal(signUps().length, 1);
    assert.deepEqual(pushed, ["/career/history?historyTab=new"]);
    const start = calls.find((call) => call.path === "/api/talent/onboarding/start");
    assert.deepEqual(start?.body?.oneScreen, { slug: "acme-pm", kind: "role" });
    assert.deepEqual(start?.body?.links, ["https://www.linkedin.com/in/example"]);
    // 12/10: no earlier choice, so "Harper가 먼저 공유해요", recorded as sign-up's default rather than their change.
    const sharing = calls.find((call) => call.path === "/api/talent/settings")?.body;
    assert.equal(sharing?.profileVisibility, "open_to_matches");
    assert.equal(sharing?.profileVisibilitySource, "signup_default");

    // A submit while the account is still being made waits for it: never two bootstraps at once.
    let release = () => {};
    bootstrapGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await visit("waits", "card", "user-2", "talent");
    await until(() => bootstraps().length === 3);
    await submitWith("테스트 사용자 2");
    await settle();
    assert.equal(bootstraps().length, 3);
    release();
    bootstrapGate = null;
    await until(() => pushed.length === 2);
    assert.equal(bootstraps().length, 4);
    assert.equal(mostAtOnce, 1);
    assert.equal(signUps().length, 2);

    // The main button first, then the code: the submit waiting for the code does not hold the account back. The member
    // check answers before the card's verified step (the privacy record is still saving), the submit then stops at the
    // missing CV or LinkedIn, and the person leaves: the account was made all the same.
    await act(async () => useAuthStore.setState({ loading: false, session: null, persona: null, user: null }));
    await render("button-first", "card");
    await act(async () => card().account.emailCode.setEmail("user-3@example.com"));
    await act(async () => card().handleSubmit({ preventDefault() {} } as FormEvent));
    await until(() => count("/api/official-jobs/one-screen/code") === 1);
    await signIn("user-3", "talent");
    await until(() => bootstraps().length === 5);
    await act(async () => card().account.onVerified());
    await settle();
    assert.ok(card().errors.material);
    assert.equal(bootstraps().length, 5);
    assert.equal(signUps().length, 3);
    assert.equal(count("/api/talent/onboarding/start"), 2);

    // A member, and a company sign-in browsing the posting, are not made Harper accounts.
    const checks = count("/api/talent/official-job-entry");
    memberAnswer = { ok: true, member: true, applied: null, roleId: "role-1", earlier: null };
    await visit("member", "card", "user-4", "talent");
    await settle();
    memberAnswer = notMember;
    await visit("company", "card", "user-5", "company");
    await settle();
    assert.equal(count("/api/talent/official-job-entry"), checks + 2);
    assert.equal(bootstraps().length, 5);
    assert.equal(signUps().length, 3);
  } finally {
    await act(async () => root.unmount());
    useAuthStore.setState({ loading: true, user: null, session: null, persona: null });
    // The auth client loaded under this window opened its cross-tab channel (Node has BroadcastChannel) and refresh
    // timer; close both so the test process can exit.
    await supabase.auth.stopAutoRefresh?.();
    (supabase.auth as unknown as { broadcastChannel?: { close(): void } | null }).broadcastChannel?.close();
    supabase.auth.getSession = originalGetSession;
    globalThis.fetch = originalFetch;
    if (previousGaId === undefined) delete process.env.NEXT_PUBLIC_GA_ID;
    else process.env.NEXT_PUBLIC_GA_ID = previousGaId;
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
