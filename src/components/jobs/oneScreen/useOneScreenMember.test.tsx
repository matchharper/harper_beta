import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

test("the posting page asks once per account and posting, and the card's later answers keep what the check read", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost/jobs/acme-pm",
    pretendToBeVisual: true,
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
  const require = createRequire(import.meta.url);
  const { useOneScreenMember } = require("./useOneScreenMember");
  const { MessagesProvider } = require("@/i18n/useMessage");
  const { useAuthStore } = require("@/store/useAuthStore");
  const { supabase } = require("@/lib/supabase");
  const originalGetSession = supabase.auth.getSession;
  const originalFetch = globalThis.fetch;
  supabase.auth.getSession = async () => ({ data: { session: { access_token: "fixture-token" } }, error: null });

  const asked: string[] = [];
  const answers: Array<(body: unknown) => void> = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    const body = await new Promise<unknown>((resolve) => answers.push(resolve));
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;

  type Check = {
    status: { member: boolean; applied: { at: string | null } | null; roleId: string | null } | null;
    earlier: unknown;
    checkedMember: boolean;
    checking: boolean;
    setStatus: (next: (current: unknown) => { member: boolean; applied: { at: string | null } | null; roleId: string | null }) => void;
  };
  let latest: Check | null = null;
  const Probe = ({ slug, enabled }: { slug: string; enabled: boolean }) => {
    latest = useOneScreenMember({ slug, enabled });
    return null;
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  const render = (slug: string, enabled = true) =>
    act(async () =>
      root.render(
        <MessagesProvider locale="ko">
          <Probe slug={slug} enabled={enabled} />
        </MessagesProvider>
      )
    );
  const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const answer = async (body: unknown) => {
    await act(async () => answers.shift()?.(body));
    await flush();
  };

  try {
    // Auth still loading, then signed out: nothing is asked and nothing waits.
    useAuthStore.setState({ loading: true, user: null, session: null });
    await render("acme-pm");
    await flush();
    assert.equal(latest!.checking, false);
    await act(async () => useAuthStore.setState({ loading: false }));
    await flush();
    assert.deepEqual(asked, []);
    assert.equal(latest!.status, null);

    // Signed in: one question for this posting; until it answers, buttons wait.
    await act(async () => useAuthStore.setState({ user: { id: "user-1" } }));
    await flush();
    assert.deepEqual(asked, ["/api/talent/official-job-entry?slug=acme-pm"]);
    assert.equal(latest!.checking, true);
    await answer({ ok: true, member: true, applied: null, roleId: "role-1", earlier: null });
    assert.equal(latest!.checking, false);
    assert.deepEqual(latest!.status, { member: true, applied: null, roleId: "role-1" });
    assert.equal(latest!.checkedMember, true);

    // The page re-renders (the phone opening ?onescreen=1 keeps this page): no second question.
    await render("acme-pm");
    await flush();
    assert.equal(asked.length, 1);

    // The card's own later answer (applied) keeps what the check read.
    await act(async () => latest!.setStatus(() => ({ member: true, applied: { at: "2026-12-10T01:00:00Z" }, roleId: "role-1" })));
    assert.deepEqual((latest as Check | null)!.status?.applied, { at: "2026-12-10T01:00:00Z" });
    assert.equal(latest!.checkedMember, true);

    // Another posting: the answer above is not reused; an unfinished sign-up's earlier choices come with it.
    await render("beta-eng");
    await flush();
    assert.equal(latest!.checking, true);
    assert.equal(latest!.status, null);
    assert.deepEqual(asked, ["/api/talent/official-job-entry?slug=acme-pm", "/api/talent/official-job-entry?slug=beta-eng"]);
    await answer({
      ok: true,
      member: false,
      applied: null,
      roleId: null,
      earlier: { engagementTypes: ["contract"], profileVisibility: "exceptional_only", name: null },
    });
    assert.deepEqual(latest!.status, { member: false, applied: null, roleId: null });
    assert.equal(latest!.checkedMember, false);
    assert.deepEqual(latest!.earlier, { engagementTypes: ["contract"], profileVisibility: "exceptional_only", name: null });

    // A posting without the card asks nothing.
    await render("gamma-ops", false);
    await flush();
    assert.equal(asked.length, 2);
    assert.equal(latest!.checking, false);
    assert.equal(latest!.status, null);
  } finally {
    await act(async () => root.unmount());
    useAuthStore.setState({ loading: true, user: null, session: null });
    // The auth client loaded under this window opened its cross-tab channel (Node has BroadcastChannel) and refresh
    // timer; close both so the test process can exit.
    await supabase.auth.stopAutoRefresh?.();
    (supabase.auth as unknown as { broadcastChannel?: { close(): void } | null }).broadcastChannel?.close();
    supabase.auth.getSession = originalGetSession;
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
