import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { CareerActionItem, CareerHighlightedAction } from "@/lib/career/actionItems";

test("a to-do card's button row runs its step, Close closes it, and the rest of the card opens the menu", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost",
    pretendToBeVisual: true,
  });
  // The modal asks whether the screen is a phone; JSDOM has no media queries.
  dom.window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof dom.window.matchMedia;
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    PointerEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    FocusEvent: dom.window.FocusEvent,
    HTMLElement: dom.window.HTMLElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    CustomEvent: dom.window.CustomEvent,
    Element: dom.window.Element,
    DocumentFragment: dom.window.DocumentFragment,
    MutationObserver: dom.window.MutationObserver,
    NodeFilter: dom.window.NodeFilter,
    HTMLInputElement: dom.window.HTMLInputElement,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const require = createRequire(import.meta.url);
  require.extensions[".css"] = (module) => { module.exports = {}; };
  const { CareerActionItemList } = require("./CareerActionItemsPanel");
  const { MessagesProvider } = require("@/i18n/useMessage");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const item: CareerActionItem = {
    id: "00000000-0000-4000-8000-000000000001",
    revision: 1,
    title: "스텔라AI에 답하기",
    description: "11월 18일에 만나고 싶다고 연락이 왔어요.",
    buttonText: "요청하기",
    action: { type: "send_message", text: "스텔라AI와 첫 통화를 잡아 주세요" },
    priority: 1,
    urgency: "normal",
  };
  const selected: CareerHighlightedAction[] = [];
  const closed: string[] = [];
  const doc = dom.window.document;
  try {
    await act(async () =>
      root.render(
        <RouterContext.Provider value={{ query: {}, pathname: "/career", isReady: true } as any}>
          <QueryClientProvider client={queryClient}>
            <MessagesProvider locale="ko">
              <CareerActionItemList
                items={[item]}
                onSelect={(action: CareerHighlightedAction) => selected.push(action)}
                onClose={(card: CareerActionItem) => closed.push(card.id)}
              />
            </MessagesProvider>
          </QueryClientProvider>
        </RouterContext.Provider>
      )
    );
    const run = doc.querySelector<HTMLElement>("[data-career-followup-run]")!;
    assert.equal(run.textContent, "요청하기");
    assert.ok(run.matches(".bg-surface-inverse"));
    assert.equal(run.querySelector("svg"), null);

    // The card's button runs the saved step at once, with no menu.
    await act(async () => run.click());
    assert.deepEqual(selected.map((action) => action.action), [item.action]);
    assert.equal(doc.querySelector("[role=dialog]"), null);

    // Close beside it closes the card at once.
    await act(async () => doc.querySelector<HTMLButtonElement>(".career-followup-close")!.click());
    assert.deepEqual(closed, [item.id]);

    // Anywhere else on the card sends nothing and opens the menu: the card's button first, then reply and close.
    const openMenu = async () => {
      await act(async () => doc.querySelector<HTMLElement>(".career-followup-title")!.click());
      return [...doc.querySelector("[role=dialog]")!.querySelectorAll("button")];
    };
    let choices = await openMenu();
    assert.equal(selected.length, 1);
    assert.deepEqual(choices.map((button) => button.textContent?.trim()), ["요청하기", "답장", "닫기"]);
    // The menu choice keeps an icon for what it does: a send-message card sends.
    assert.ok(choices[0].querySelector("svg.lucide-arrow-up"));

    // The first choice runs the same step as the card's button.
    await act(async () => choices[0].click());
    assert.deepEqual(selected.at(-1)?.action, item.action);
    assert.equal(doc.querySelector("[role=dialog]"), null);

    // Reply attaches the card without sending.
    choices = await openMenu();
    await act(async () => choices[1].click());
    assert.equal(selected.at(-1)?.action.type, "compose_reply");
    assert.equal(doc.querySelector("[role=dialog]"), null);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
