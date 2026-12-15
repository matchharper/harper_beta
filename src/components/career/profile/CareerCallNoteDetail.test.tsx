import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import type { CareerSidebarContextValue } from "../CareerSidebarContext";

async function mountCallNote({ dots, fails = false }: { dots: boolean; fails?: boolean }) {
  const dom = new JSDOM("<header><div id='back'></div><div id='actions'></div></header><div id='root'></div>", {
    url: "http://localhost/career/documents?callNoteId=note-1",
    pretendToBeVisual: true,
  });
  // jsdom has no media queries or viewport observers; the animated icons ask for both.
  Object.defineProperty(dom.window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
  });
  Object.defineProperty(dom.window, "IntersectionObserver", {
    configurable: true,
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  const names = [
    "window",
    "document",
    "HTMLElement",
    "SVGElement",
    "Element",
    "Node",
    "MutationObserver",
    "Event",
    "CustomEvent",
    "navigator",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "IntersectionObserver",
    "IS_REACT_ACT_ENVIRONMENT",
  ];
  const previous = names.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const key of names) {
    const value = (dom.window as unknown as Record<string, unknown>)[key];
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value:
        key === "IS_REACT_ACT_ENVIRONMENT" ? true : typeof value === "function" && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value,
    });
  }
  const require = createRequire(import.meta.url);
  const cssLoader = require.extensions[".css"];
  require.extensions[".css"] = (module) => {
    module.exports = {};
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "fixture";
  const network = mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network request");
  });
  // The auth client opens a cross-tab channel when it sees a browser; an open channel keeps the process alive.
  const broadcastChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, writable: true, value: undefined });
  const { createRoot } = await import("react-dom/client");
  const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { CareerSidebarProvider } = await import("../CareerSidebarContext");
  const { CareerDotsPanelChromeContext } = await import("../dots/CareerDotsPanelChrome");
  const { CareerDotsSkinContext } = await import("../dots/CareerDotsSkin");
  const { default: CareerCallNoteDetail } = await import("./CareerCallNoteDetail");
  if (broadcastChannel) Object.defineProperty(globalThis, "BroadcastChannel", broadcastChannel);

  const value: Partial<CareerSidebarContextValue> = {
    user: null,
    callStartPending: false,
    onStartCallMode: async () => true,
    onReadTalentCallNote: async () => {
      if (fails) throw new Error("fixture");
      return {
        callNote: {
          schema_version: 1,
          call_id: "call-1",
          conversation_id: "conversation-1",
          started_at: "2026-12-01T01:00:00.000Z",
          ended_at: "2026-12-01T01:05:10.000Z",
          duration_seconds: 310,
          entries: [
            { role: "harper", text: "요즘 어떤 일을 찾고 계세요?", timestamp: null },
            { role: "user", text: "결제 쪽 백엔드를 보고 있어요.", timestamp: null },
          ],
        },
        createdAt: "2026-12-01T01:05:10.000Z",
        updatedAt: "2026-12-01T01:05:10.000Z",
      };
    },
  };
  const backTarget = dom.window.document.getElementById("back")!;
  const actionsTarget = dom.window.document.getElementById("actions")!;
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <RouterContext.Provider
        value={{ pathname: "/career/documents", asPath: "/career/documents", query: {}, back: () => undefined } as never}
      >
        <MessagesProvider locale="ko">
          <CareerSidebarProvider value={value as CareerSidebarContextValue}>
            <CareerDotsSkinContext.Provider value={dots}>
              <CareerDotsPanelChromeContext.Provider value={dots ? { backTarget, actionsTarget } : null}>
                <CareerCallNoteDetail documentId="note-1" onBack={() => undefined} />
              </CareerDotsPanelChromeContext.Provider>
            </CareerDotsSkinContext.Provider>
          </CareerSidebarProvider>
        </MessagesProvider>
      </RouterContext.Provider>
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  const buttons = (scope: Element) => [...scope.querySelectorAll("button")].map((button) => button.textContent);
  const close = async () => {
    await act(async () => root.unmount());
    network.mock.restore();
    if (cssLoader) require.extensions[".css"] = cssLoader;
    else delete require.extensions[".css"];
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  return { container, backTarget, actionsTarget, buttons, close };
}

test("theme B: a call note uses the panel bar for the way back and its call button, and the document frame", async () => {
  const page = await mountCallNote({ dots: true });
  try {
    assert.equal(page.container.querySelector("nav"), null);
    assert.deepEqual(page.buttons(page.backTarget), ["자료"]);
    assert.deepEqual(page.buttons(page.actionsTarget), ["콜 이어서 하기"]);
    assert.equal(page.container.querySelector(".career-dots-doc-head h1")?.textContent, "Harper와의 통화");
    assert.match(page.container.querySelector(".career-dots-doc-meta")?.textContent ?? "", /^통화 기록.*5분 10초$/);
    assert.match(page.container.querySelector(".career-dots-doc-sheet")?.textContent ?? "", /결제 쪽 백엔드를 보고 있어요\./);
    assert.deepEqual(page.buttons(page.container), [], "no second back or title controls on the page");
  } finally {
    await page.close();
  }
});

test("theme B: a call note that fails to load offers a retry, with the way back still only in the bar", async () => {
  const page = await mountCallNote({ dots: true, fails: true });
  try {
    assert.ok(page.container.querySelector("[role='alert']"));
    assert.deepEqual(page.buttons(page.container), ["다시 시도"]);
    assert.deepEqual(page.buttons(page.backTarget), ["자료"]);
  } finally {
    await page.close();
  }
});

test("theme A: a call note keeps its trail and its own header", async () => {
  const page = await mountCallNote({ dots: false });
  try {
    assert.equal(page.container.querySelector("nav button")?.textContent, "문서");
    assert.equal(page.backTarget.childElementCount, 0);
    assert.ok(page.buttons(page.container).includes("콜 이어서 하기"));
    assert.equal(page.container.querySelector(".career-dots-doc"), null);
  } finally {
    await page.close();
  }
});
