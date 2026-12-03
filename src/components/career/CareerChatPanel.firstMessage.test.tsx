import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import type { CareerChatPanelContextValue } from "./CareerChatPanelContext";
import type { CareerSidebarContextValue } from "./CareerSidebarContext";

test("after signup, Harper's first message is awaited with the working indicator, not the page loader", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
  const { supabase } = await import("@/lib/supabase");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/career?start=chat", pretendToBeVisual: true });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    Node: dom.window.Node,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  dom.window.HTMLElement.prototype.scrollTo = () => {};
  const require = createRequire(import.meta.url);
  const previousCssLoader = require.extensions[".css"];
  require.extensions[".css"] = (module) => { module.exports = {}; };
  t.after(() => {
    if (previousCssLoader) require.extensions[".css"] = previousCssLoader;
    else delete require.extensions[".css"];
  });

  const { createRoot } = await import("react-dom/client");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { CareerChatPanelProvider } = await import("./CareerChatPanelContext");
  const { CareerSidebarProvider } = await import("./CareerSidebarContext");
  const { default: CareerChatPanel } = await import("./CareerChatPanel");
  t.mock.method(supabase.auth, "getSession", async () => ({ data: { session: { access_token: "fixture" } }, error: null }));
  t.mock.method(globalThis, "fetch", async () => Response.json({ sessions: [], outputs: [], opportunities: [], actions: [] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  // The page's own load, before the conversation is known.
  let panel = {
    user: { id: "signup-user" },
    conversationId: null,
    sessionPending: true,
    stage: "completed",
    inputMode: "text",
    isOnboardingDone: true,
    messages: [],
    activeThinkingLogs: [],
    sessionReengagementThinkingLogs: [],
    thinkingLogsByMessageId: {},
    profileLinks: [],
    pendingActionsOverride: [],
    interviewProgress: { percent: 100 },
    scrollRef: { current: null },
  } as unknown as CareerChatPanelContextValue;
  const render = () => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <RouterContext.Provider value={{ isReady: true, locale: "ko", query: {} } as NextRouter}>
          <MessagesProvider locale="ko">
            <CareerSidebarProvider value={{} as CareerSidebarContextValue}>
              <CareerChatPanelProvider value={panel}>
                <CareerChatPanel />
              </CareerChatPanelProvider>
            </CareerSidebarProvider>
          </MessagesProvider>
        </RouterContext.Provider>
      </QueryClientProvider>
    );
  });
  const pageLoader = () => dom.window.document.body.textContent?.includes("하퍼가 들어오고 있습니다");
  const working = () => dom.window.document.querySelector(".chat-live-dots");
  try {
    await render();
    assert.ok(pageLoader(), "the page loader covers loading the conversation");
    assert.equal(working(), null);

    // Signed up: only the signup receipt exists and Harper's first turn is running.
    panel = {
      ...panel,
      conversationId: "signup-conversation",
      sessionPending: false,
      messages: [{ id: 1, role: "user", content: "이력서를 제출했어요.", messageType: "profile_submit", createdAt: "2026-12-01T12:39:47.000Z" }],
    };
    await render();
    assert.ok(!pageLoader(), "waiting for Harper is not shown as the page loading");
    assert.ok(working(), "Harper's working indicator shows until the first message arrives");

    panel = {
      ...panel,
      messages: [
        ...panel.messages,
        { id: 2, role: "assistant", content: "안녕하세요, Harper예요.", messageType: "chat", createdAt: "2026-12-01T12:41:21.000Z" },
      ],
    };
    await render();
    assert.equal(working(), null, "the indicator leaves once Harper has spoken");
    assert.ok(dom.window.document.body.textContent?.includes("안녕하세요, Harper예요."));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    await supabase.auth.stopAutoRefresh();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
