import React, { act } from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import {
  CareerChatPanelProvider,
  type CareerChatPanelContextValue,
} from "../CareerChatPanelContext";
import { useCareerComposerReply } from "../CareerComposerReplyContext";
import {
  CareerSidebarProvider,
  type CareerSidebarContextValue,
} from "../CareerSidebarContext";
import { MessagesProvider } from "@/i18n/useMessage";

test("Cmd/Ctrl+Enter queues a message until the running turn ends", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fixture-anon-key";
  const { default: CareerComposerSection } =
    await import("./CareerComposerSection");
  const dom = new JSDOM("<html><body><div id='root'></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost",
  });
  Object.assign(dom.window.HTMLElement.prototype, {
    attachEvent() {},
    detachEvent() {},
  });
  const globals = [
    "window",
    "document",
    "HTMLElement",
    "HTMLTextAreaElement",
    "navigator",
    "getComputedStyle",
    "Event",
    "CustomEvent",
    "KeyboardEvent",
    "IS_REACT_ACT_ENVIRONMENT",
    "IntersectionObserver",
  ];
  const previous = globals.map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
  );
  for (const key of globals)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value:
        key === "IS_REACT_ACT_ENVIRONMENT"
          ? true
          : key === "getComputedStyle"
            ? dom.window.getComputedStyle.bind(dom.window)
            : key === "IntersectionObserver"
              ? // jsdom has none; a reply target's close button (DotsIconButton) moves its icon on hover through it.
                class {
                  observe() {}
                  unobserve() {}
                  disconnect() {}
                }
              : (dom.window as unknown as Record<string, unknown>)[key],
    });
  dom.window.matchMedia = () =>
    ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  // Load react-dom after the DOM exists so it uses native input events.
  const { createRoot } = await import("react-dom/client");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const sent: string[] = [];
  // A real send resolves only after its reply stream settles.
  const replies: (() => void)[] = [];
  const settleReplies = () =>
    act(async () => {
      for (const settle of replies.splice(0)) settle();
    });
  let cancelled = 0;
  const doc = dom.window.document;
  const render = (canStopChat: boolean) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterContext.Provider value={{ locale: "ko", query: {} } as NextRouter}>
            <CareerSidebarProvider value={{} as CareerSidebarContextValue}>
              <MessagesProvider locale="ko">
                <CareerChatPanelProvider
                  value={
                    {
                      messages: [],
                      user: { id: "fixture" },
                      conversationId: "fixture-conversation",
                      stage: "chat",
                      inputMode: "text",
                      isOnboardingDone: true,
                      pendingActionsOverride: [],
                      interviewProgress: { percent: 100 },
                      scrollRef: { current: null },
                      canStopChat,
                      onCancelChat: () => {
                        cancelled += 1;
                      },
                      onSendChatMessage: async (
                        input: Parameters<CareerChatPanelContextValue["onSendChatMessage"]>[0]
                      ) => {
                        sent.push(input.text);
                        await new Promise<void>((resolve) => replies.push(resolve));
                      },
                    } as unknown as CareerChatPanelContextValue
                  }
                >
                  <CareerComposerSection />
                </CareerChatPanelProvider>
              </MessagesProvider>
            </CareerSidebarProvider>
          </RouterContext.Provider>
        </QueryClientProvider>
      )
    );
  const type = async (value: string) => {
    const textarea = doc.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    )!.set!;
    await act(async () => {
      setter.call(textarea, value);
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  };
  const press = (init: KeyboardEventInit) =>
    act(async () => {
      doc.querySelector("textarea")!.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })
      );
    });
  const queuedTexts = () =>
    [...doc.querySelectorAll("ol li")]
      // A closing region keeps its last rows hidden while it animates out.
      .filter((item) => !item.closest('[aria-hidden="true"]'))
      .map((item) => item.textContent);
  try {
    // While a turn runs, plain Enter still sends right away.
    await render(true);
    await type("지금 바로");
    await press({});
    assert.deepEqual(sent, ["지금 바로"]);

    await type("첫 번째");
    await press({ metaKey: true });
    await type("두 번째");
    await press({ ctrlKey: true });
    await type("지울 것");
    await press({ metaKey: true });
    assert.deepEqual(sent, ["지금 바로"]);
    assert.equal(doc.querySelector("textarea")!.value, "");
    assert.ok(doc.querySelector('ol[aria-label="답변이 끝나면 보낼 메시지"]'));
    assert.deepEqual(queuedTexts(), ["첫 번째", "두 번째", "지울 것"]);

    const removeButtons = doc.querySelectorAll<HTMLButtonElement>(
      'button[aria-label="보낼 메시지에서 빼기"]'
    );
    await act(async () => removeButtons[2].click());
    assert.deepEqual(queuedTexts(), ["첫 번째", "두 번째"]);

    // The turn ends: only the first queued message goes; it starts the next turn.
    await render(false);
    assert.deepEqual(sent, ["지금 바로", "첫 번째"]);
    await render(true);
    await settleReplies();
    assert.deepEqual(sent, ["지금 바로", "첫 번째"]);
    assert.deepEqual(queuedTexts(), ["두 번째"]);
    await render(false);
    assert.deepEqual(sent, ["지금 바로", "첫 번째", "두 번째"]);
    assert.deepEqual(queuedTexts(), []);
    await settleReplies();

    // With no running turn, Cmd+Enter just sends.
    await type("바로 전송");
    await press({ metaKey: true });
    assert.deepEqual(sent.at(-1), "바로 전송");

    // Stopping the turn drops the queue as well.
    await render(true);
    // While typing during a turn, only the send button shows.
    assert.ok(doc.querySelector('button[aria-label="중단"]'));
    await type("중단되면 사라짐");
    assert.equal(doc.querySelector('button[aria-label="중단"]'), null);
    assert.ok(doc.querySelector('button[aria-label="메시지 보내기"]'));
    await press({ metaKey: true });
    assert.deepEqual(queuedTexts(), ["중단되면 사라짐"]);
    await act(async () =>
      doc.querySelector<HTMLButtonElement>('button[aria-label="중단"]')!.click()
    );
    assert.equal(cancelled, 1);
    assert.deepEqual(queuedTexts(), []);
    await render(false);
    assert.equal(sent.at(-1), "바로 전송");
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("a reply target above the input goes with the message, and an open document page is sent as viewed", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fixture-anon-key";
  const { default: CareerComposerSection } =
    await import("./CareerComposerSection");
  const dom = new JSDOM("<html><body><div id='root'></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost",
  });
  Object.assign(dom.window.HTMLElement.prototype, {
    attachEvent() {},
    detachEvent() {},
  });
  const globals = [
    "window",
    "document",
    "HTMLElement",
    "HTMLTextAreaElement",
    "navigator",
    "getComputedStyle",
    "Event",
    "CustomEvent",
    "KeyboardEvent",
    "IS_REACT_ACT_ENVIRONMENT",
    "IntersectionObserver",
  ];
  const previous = globals.map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
  );
  for (const key of globals)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value:
        key === "IS_REACT_ACT_ENVIRONMENT"
          ? true
          : key === "getComputedStyle"
            ? dom.window.getComputedStyle.bind(dom.window)
            : key === "IntersectionObserver"
              ? // jsdom has none; a reply target's close button (DotsIconButton) moves its icon on hover through it.
                class {
                  observe() {}
                  unobserve() {}
                  disconnect() {}
                }
              : (dom.window as unknown as Record<string, unknown>)[key],
    });
  dom.window.matchMedia = () =>
    ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  const { createRoot } = await import("react-dom/client");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const root = createRoot(dom.window.document.getElementById("root")!);
  type SendInput = Parameters<CareerChatPanelContextValue["onSendChatMessage"]>[0];
  const sent: SendInput[] = [];
  let failNextSend = false;
  const doc = dom.window.document;
  const harperMessage = {
    kind: "message" as const,
    messageId: 8,
    role: "assistant" as const,
    excerpt: "다음 주 화요일 오후 2시에 통화 어떠세요?",
  };
  const opportunity = {
    kind: "opportunity" as const,
    mention: { label: "Acme · Product Engineer", roleId: "role-1" },
  };
  // 답장하기 on a message and 질문하기 on an opportunity both set the target from elsewhere on the screen.
  function Targets() {
    const { setReplyTarget } = useCareerComposerReply();
    return (
      <>
        <button data-set="message" type="button" onClick={() => setReplyTarget(harperMessage)} />
        <button data-set="opportunity" type="button" onClick={() => setReplyTarget(opportunity)} />
      </>
    );
  }
  const render = (router: Partial<NextRouter> = { query: {}, asPath: "/career" }) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterContext.Provider value={{ locale: "ko", ...router } as NextRouter}>
            <CareerSidebarProvider value={{} as CareerSidebarContextValue}>
              <MessagesProvider locale="ko">
                <CareerChatPanelProvider
                  value={
                    {
                      messages: [],
                      user: { id: "fixture" },
                      conversationId: "fixture-conversation",
                      stage: "chat",
                      inputMode: "text",
                      isOnboardingDone: true,
                      pendingActionsOverride: [],
                      interviewProgress: { percent: 100 },
                      scrollRef: { current: null },
                      canStopChat: false,
                      onSendChatMessage: async (input: SendInput) => {
                        sent.push(input);
                        if (failNextSend) {
                          failNextSend = false;
                          input.onError?.();
                        }
                      },
                    } as unknown as CareerChatPanelContextValue
                  }
                >
                  <Targets />
                  <CareerComposerSection />
                </CareerChatPanelProvider>
              </MessagesProvider>
            </CareerSidebarProvider>
          </RouterContext.Provider>
        </QueryClientProvider>
      )
    );
  const click = (selector: string) =>
    act(async () => doc.querySelector<HTMLButtonElement>(selector)!.click());
  const send = async (value: string) => {
    const textarea = doc.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    )!.set!;
    await act(async () => {
      setter.call(textarea, value);
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await act(async () => {
      textarea.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });
  };
  const target = () => doc.querySelector("[data-career-reply-target]");
  try {
    await render();
    assert.equal(target(), null);

    // A message: who wrote it and one line of it, and the input stays empty.
    await click('[data-set="message"]');
    assert.equal(target()?.getAttribute("data-career-reply-target"), "message");
    assert.equal(target()?.querySelector("[data-career-quote-label]")?.textContent, "Harper에게 답장하는 중");
    assert.equal(target()?.querySelector("[data-career-quote-body]")?.textContent, "다음 주 화요일 오후 2시에 통화 어떠세요?");
    assert.equal(doc.querySelector("textarea")!.value, "");
    await send("네, 좋아요");
    assert.equal(sent.at(-1)?.text, "네, 좋아요");
    assert.deepEqual(sent.at(-1)?.replyTo, { messageId: 8, role: "assistant", excerpt: harperMessage.excerpt });
    assert.deepEqual(sent.at(-1)?.opportunityMentions, []);
    assert.equal(sent.at(-1)?.viewedDocumentId, undefined);
    assert.equal(target(), null);

    // One target at a time: the newer one replaces the older. An opportunity goes as the message's mention.
    await click('[data-set="message"]');
    await click('[data-set="opportunity"]');
    assert.equal(doc.querySelectorAll("[data-career-reply-target]").length, 1);
    assert.equal(target()?.getAttribute("data-career-reply-target"), "opportunity");
    assert.equal(target()?.querySelector("[data-career-quote-body]")?.textContent, "Acme · Product Engineer");
    assert.equal(doc.querySelector("textarea")!.value, "");
    await send("연봉이 궁금해요");
    assert.equal(sent.at(-1)?.text, "연봉이 궁금해요");
    assert.equal(sent.at(-1)?.replyTo, undefined);
    assert.deepEqual(sent.at(-1)?.opportunityMentions, [opportunity.mention]);
    assert.equal(target(), null);

    // ✕ takes the target off; the next message is a plain one.
    await click('[data-set="message"]');
    await click('button[aria-label="답장 대상 지우기"]');
    assert.equal(target(), null);
    await send("그냥 질문");
    assert.equal(sent.at(-1)?.replyTo, undefined);

    // A send that fails gives the target back with the text.
    await click('[data-set="message"]');
    failNextSend = true;
    await send("실패할 답장");
    assert.equal(target()?.getAttribute("data-career-reply-target"), "message");
    assert.equal(doc.querySelector("textarea")!.value, "실패할 답장");
    await click('button[aria-label="답장 대상 지우기"]');

    // A document page, at its address and at the earlier one, is sent as what was open.
    const documentId = "0b9d6a0e-5a55-4a0c-9d0b-6f3a3c1c2d10";
    await render({ query: { documentId }, asPath: `/career/documents?documentId=${documentId}` });
    await send("이 문서 요약해줘");
    assert.equal(sent.at(-1)?.viewedDocumentId, documentId);
    await render({ query: { documentId }, asPath: `/career/profile?documentId=${documentId}` });
    await send("경력 부분만 다시");
    assert.equal(sent.at(-1)?.viewedDocumentId, documentId);
    await render({ query: { tab: ["history"], id: "role-1" }, asPath: "/career/history?id=role-1" });
    await send("이 공고는 어때");
    assert.equal(sent.at(-1)?.viewedDocumentId, undefined);
    assert.equal(sent.at(-1)?.viewedRoleId, "role-1");
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
