import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, type ContextType } from "react";
import { createRoot } from "react-dom/client";

test("the card shows what fits the account: its sign-in, a member's card, the check, and a CV without LinkedIn", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost/jobs/acme-pm",
    pretendToBeVisual: true,
  });
  Object.defineProperty(dom.window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  const globals = {
    window: dom.window,
    self: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    File: dom.window.File,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    // next/link prefetches when idle; jsdom has no idle callback.
    requestIdleCallback: (run: () => void) => setTimeout(run, 0),
    cancelIdleCallback: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;

  const { default: OfficialJobOneScreen } = await import("./OfficialJobOneScreen");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
  const { useAuthStore } = await import("@/store/useAuthStore");
  const { supabase } = await import("@/lib/supabase");
  const originalGetSession = supabase.auth.getSession;
  supabase.auth.getSession = (async () => ({
    data: { session: { access_token: "fixture-token" } },
    error: null,
  })) as unknown as typeof supabase.auth.getSession;

  type MemberCheck = Parameters<typeof OfficialJobOneScreen>[0]["member"];
  const memberCheck = (overrides: Partial<MemberCheck>): MemberCheck => ({
    status: null,
    earlier: null,
    checkedMember: false,
    checking: false,
    signedInForCareer: true,
    setStatus: () => {},
    openAccountOnce: () => {},
    afterAccountOpening: async (run) => run(),
    ...overrides,
  });
  const job = {
    id: "job-1",
    slug: "acme-pm",
    companyName: "Acme",
    roleTitle: "Product Manager",
    roleId: "role-1",
    companyLogoUrl: null,
  };
  const router = {
    isReady: true,
    query: { slug: job.slug },
    asPath: "/jobs/acme-pm",
    pathname: "/jobs/[slug]",
    push: async () => true,
    replace: async () => true,
    prefetch: async () => undefined,
    events: { on() {}, off() {}, emit() {} },
  } as unknown as ContextType<typeof RouterContext>;
  const root = createRoot(dom.window.document.getElementById("root")!);
  const show = (props: {
    kind?: "role" | "bundle";
    similarPlaces?: number | null;
    member: MemberCheck;
  }) =>
    act(async () =>
      root.render(
        <RouterContext.Provider value={router}>
          <MessagesProvider locale="ko">
            <OfficialJobOneScreen
              job={job}
              kind={props.kind ?? "role"}
              locale="ko"
              layout="card"
              similarPlaces={props.similarPlaces ?? null}
              postingHref="/jobs/acme-pm"
              member={props.member}
            />
          </MessagesProvider>
        </RouterContext.Provider>
      )
    );
  const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const text = () => dom.window.document.body.textContent ?? "";
  const linkedinField = () => dom.window.document.querySelector("input[type=url]");
  const nameField = () => dom.window.document.querySelector("input[autocomplete=name], input[id$='-name']");
  const signIn = (google: boolean) =>
    act(async () =>
      useAuthStore.setState({
        loading: false,
        session: null,
        persona: "talent",
        user: {
          id: "user-1",
          email: "someone@example.com",
          app_metadata: google ? { provider: "google" } : { provider: "email" },
          user_metadata: google ? { full_name: "테스트 사용자" } : {},
        } as never,
      })
    );

  try {
    // Not signed in, a posting with nothing similar ready: the line under the title says what its button does.
    await act(async () => useAuthStore.setState({ loading: false, session: null, persona: null, user: null }));
    await show({ kind: "bundle", similarPlaces: 0, member: memberCheck({ signedInForCareer: false }) });
    await flush();
    assert.match(text(), /가입하면 Harper가 원하시는 조건을 여쭤보고 이 공고와 비슷한 자리를 찾아 드려요\./);
    assert.doesNotMatch(text(), /비슷한 자리를 담아 드려요/);
    assert.match(text(), /가입하고 비슷한 공고 추천받기/);
    assert.match(text(), /계정 \(이메일\)/);

    // Signed in with Google: the progress row says so.
    await signIn(true);
    await show({ member: memberCheck({ status: { member: false, applied: null, roleId: "role-1" } }) });
    await flush();
    assert.match(text(), /계정 \(Google\)/);
    assert.doesNotMatch(text(), /계정 \(이메일\)/);
    assert.match(text(), /가입하면 Harper 채팅에서 실제 회사와 보낼 자료를 보여 드려요/);

    // A CV is enough: LinkedIn, selected at the start, is no longer left selected with an empty field.
    assert.ok(linkedinField(), "LinkedIn starts selected, with its field");
    const fileInput = dom.window.document.querySelector("input[type=file]") as HTMLInputElement;
    const cv = new dom.window.File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [cv] });
    await act(async () => fileInput.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
    await flush();
    assert.equal(linkedinField(), null);
    assert.match(text(), /cv\.pdf/);
    assert.match(text(), /가입까지 2개 중 2개 완료/);
    const submit = dom.window.document.querySelector("button[type=submit]") as HTMLButtonElement;
    assert.equal(submit.disabled, false);
    assert.match(submit.textContent ?? "", /가입하고 지원하기/);

    // While a signed-in account's member check runs: the account and a short wait, no sign-up fields, no "가입하면".
    await signIn(false);
    await show({ member: memberCheck({ checking: true }) });
    await flush();
    assert.match(text(), /someone@example\.com/);
    assert.match(text(), /계정 확인 중/);
    assert.equal(linkedinField(), null);
    assert.equal(nameField(), null);
    assert.equal(dom.window.document.querySelector("input[type=file]"), null);
    assert.equal(dom.window.document.querySelector("button[type=submit]"), null);
    assert.doesNotMatch(text(), /가입하면/);

    // A member's card: no "가입하면" line, whether they applied or not, on any kind of posting.
    for (const [kind, similarPlaces, status, words] of [
      ["role", null, { member: true, applied: null, roleId: "role-1" }, /지원하기/],
      ["role", null, { member: true, applied: { at: "2026-12-03T01:00:00Z" }, roleId: "role-1" }, /진행 상황 보기/],
      ["bundle", 3, { member: true, applied: null, roleId: null }, /공고 보기/],
      ["bundle", 0, { member: true, applied: null, roleId: null }, /비슷한 공고 추천받기/],
    ] as const) {
      await show({ kind, similarPlaces, member: memberCheck({ status, checkedMember: true }) });
      await flush();
      assert.doesNotMatch(text(), /가입하면/);
      assert.match(text(), /Talk to Harper/);
      assert.match(text(), words);
    }
  } finally {
    await act(async () => root.unmount());
    useAuthStore.setState({ loading: true, user: null, session: null, persona: null });
    await supabase.auth.stopAutoRefresh?.();
    (supabase.auth as unknown as { broadcastChannel?: { close(): void } | null }).broadcastChannel?.close();
    supabase.auth.getSession = originalGetSession;
    globalThis.fetch = originalFetch;
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
