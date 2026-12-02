import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { supabase } from "@/lib/supabase";
import type { CareerChatPanelContextValue } from "../CareerChatPanelContext";
import type { CareerHistoryOpportunity } from "../types";

test("external application choices persist distinct stages and ask Harper without waiting for the save", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body><div id='root'></div></body></html>",
    { url: "http://localhost", pretendToBeVisual: true }
  );
  dom.window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof dom.window.matchMedia;
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    DocumentFragment: dom.window.DocumentFragment,
    MutationObserver: dom.window.MutationObserver,
    CustomEvent: dom.window.CustomEvent,
    NodeFilter: dom.window.NodeFilter,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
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
  const {
    default: ExternalOpportunityApplyModal,
  } = require("./ExternalOpportunityApplyModal");
  const { CareerChatPanelProvider } = require("../CareerChatPanelContext");
  const { MessagesProvider } = require("@/i18n/useMessage");
  const { supabase: browserSupabase } = require("@/lib/supabase");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const events: string[] = [];
  let save: (stage: "saved" | "applied") => Promise<boolean> = async () => true;
  let finishChat: () => void = () => {};
  const context = {
    user: { id: "fixture-user" },
    messages: [], conversationId: "fixture-conversation",
    stage: "completed",
    isOnboardingDone: true,
    onSendChatMessage: (
      args: Parameters<CareerChatPanelContextValue["onSendChatMessage"]>[0]
    ) => {
      assert.equal(args.text, "Example · Engineer에 지원할게. 지원 방법을 알아보고 필요한 자료를 준비해서 보여줘.");
      assert.deepEqual(args.opportunityMentions, [
        { label: "Example · Engineer", roleId: "external-role" },
      ]);
      events.push("send");
      return new Promise<void>((resolve) => {
        finishChat = resolve;
      });
    },
  } as unknown as CareerChatPanelContextValue;
  const item = {
    id: "external-opportunity",
    roleId: "external-role",
    companyName: "Example",
    title: "Engineer",
    externalJdUrl: "https://example.com/jobs/1",
  } as CareerHistoryOpportunity;
  const render = async (
    key: string,
    locale: "ko" | "en" = "ko",
    pending = false,
    error: string | null = null
  ) =>
    act(async () =>
      root.render(
        <RouterContext.Provider value={{ query: {}, pathname: "/career", isReady: true } as any}><QueryClientProvider client={queryClient}><MessagesProvider locale={locale}>
          <CareerChatPanelProvider value={context}>
            <ExternalOpportunityApplyModal
              key={key}
              item={item}
              pending={pending}
              error={error}
              onSave={(stage: "saved" | "applied") => {
                events.push(`save:${stage}`);
                return save(stage);
              }}
              onClose={() => events.push("close")}
              onApplied={() => events.push("applied-tab")}
              onOpenLink={(url: string) => {
                assert.equal(url, item.externalJdUrl);
                events.push("posting");
              }}
              onOpenChat={() => events.push("chat")}
            />
          </CareerChatPanelProvider>
        </MessagesProvider></QueryClientProvider></RouterContext.Provider>
      )
    );
  const button = (label: string) => {
    const found = [...dom.window.document.querySelectorAll("button")].find(
      (el) => el.textContent === label
    );
    assert.ok(found, label);
    return found;
  };
  try {
    await render("direct");
    assert.ok(button("채용 페이지 열기").classList.contains("w-full"));
    assert.ok(button("Harper와 지원하기").classList.contains("w-full"));
    await act(async () => button("채용 페이지 열기").click());
    assert.deepEqual(events, ["posting"]);

    events.length = 0;
    let finishSave: (result: boolean) => void = () => {};
    save = () =>
      new Promise<boolean>((resolve) => {
        finishSave = resolve;
      });
    await act(async () => {
      button("직접 지원했어요").click();
      button("직접 지원했어요").click();
    });
    assert.deepEqual(events, ["save:applied"]);
    assert.equal(button("직접 지원했어요").disabled, true);
    assert.equal(button("Harper와 지원하기").disabled, true);
    await act(async () => finishSave(true));
    assert.deepEqual(events, ["save:applied", "close", "applied-tab"]);

    // The request to Harper goes out and the modal closes while the save is still running.
    events.length = 0;
    save = () =>
      new Promise<boolean>((resolve) => {
        finishSave = resolve;
      });
    await render("harper");
    await act(async () => {
      button("Harper와 지원하기").click();
      button("Harper와 지원하기").click();
    });
    assert.deepEqual(events, ["send", "close", "chat", "save:saved"]);
    await act(async () => {
      finishSave(true);
      finishChat();
    });

    // A failed save does not hold back the request.
    events.length = 0;
    save = async () => false;
    await render("harper-failed-save");
    await act(async () => button("Harper와 지원하기").click());
    assert.deepEqual(events, ["send", "close", "chat", "save:saved"]);
    await act(async () => finishChat());

    events.length = 0;
    await render("save-error", "ko", false, "다시 시도해주세요.");
    assert.equal(
      dom.window.document.querySelector('[role="alert"]')?.textContent,
      "다시 시도해주세요."
    );

    events.length = 0;
    await render("pending", "en", true);
    assert.equal(button("Apply with Harper").disabled, true);
    assert.equal(button("I applied myself").disabled, true);
    await act(async () => button("I applied myself").click());
    assert.deepEqual(events, []);
  } finally {
    await act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await supabase.auth.stopAutoRefresh();
    await browserSupabase.auth.stopAutoRefresh();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
