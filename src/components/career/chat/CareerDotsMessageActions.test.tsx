import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  CareerComposerReplyContext,
  useCareerComposerReply,
} from "@/components/career/CareerComposerReplyContext";
import { CareerDotsSkinContext } from "@/components/career/dots/CareerDotsSkin";
import type {
  CareerComposerReplyTarget,
  CareerMessage,
} from "@/components/career/types";
import { MessagesProvider } from "@/i18n/useMessage";
import { useToastStore } from "@/store/useToastStore";

test("theme B: react, reply and more beside the bubble, the same menu on right-click, one emoji per message", async () => {
  const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousSupabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";

  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost",
  });
  let copiedText = "";
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (name: string, value: unknown) => {
    previousGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  };
  setGlobal("navigator", {
    clipboard: {
      writeText: async (text: string) => {
        copiedText = text;
      },
    },
  });
  setGlobal("document", dom.window.document);
  setGlobal("window", dom.window);
  for (const name of [
    "HTMLElement",
    "Element",
    "Node",
    "NodeFilter",
    "CustomEvent",
    "MutationObserver",
    "DOMRect",
    "HTMLInputElement",
    "SVGElement",
  ]) {
    setGlobal(name, Reflect.get(dom.window, name));
  }
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  // jsdom has neither observer; the menu's position and the icons' hover animation ask for them.
  for (const name of ["ResizeObserver", "IntersectionObserver"]) {
    setGlobal(
      name,
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  }
  dom.window.matchMedia = (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
  // The menu's popover measures the page when its module loads: load it once the page exists.
  const { CareerMessageActions } = await import("./CareerMessageActions");

  const actEnvironment = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

  const doc = dom.window.document;
  const container = doc.createElement("div");
  doc.body.append(container);
  const root = createRoot(container);
  const reactions: Array<[string | number, string | null]> = [];
  let deleteCallCount = 0;
  let message: CareerMessage = {
    content: "화요일 오후 2시에 통화 어떠세요?[[bubble]]편하신 시간을 알려 주세요.",
    createdAt: "2026-09-05T03:58:00.000Z",
    id: 42,
    messageType: "chat",
    role: "assistant",
  };
  // The chat panel holds the reply target in the app; here a stand-in does, and shows what it holds.
  function ReplyTargetHolder({ children }: { children: ReactNode }) {
    const [replyTarget, setReplyTarget] = useState<CareerComposerReplyTarget | null>(null);
    return (
      <CareerComposerReplyContext.Provider value={{ replyTarget, setReplyTarget }}>
        {children}
      </CareerComposerReplyContext.Provider>
    );
  }
  function ReplyProbe() {
    const { replyTarget } = useCareerComposerReply();
    return <output data-reply="true">{JSON.stringify(replyTarget)}</output>;
  }
  const render = () =>
    act(async () => {
      root.render(
        <MessagesProvider locale="ko" persistPreference={false}>
          <CareerDotsSkinContext.Provider value={true}>
            <ReplyTargetHolder>
              <ReplyProbe />
              <div data-career-message-container="true" data-career-message-role={message.role}>
                <span data-chat-message-bubble="true">메시지</span>
                <CareerMessageActions
                  message={message}
                  onDeleteMessage={() => {
                    deleteCallCount += 1;
                    return false;
                  }}
                  onReactToMessage={(id, emoji) => {
                    reactions.push([id, emoji]);
                  }}
                />
              </div>
            </ReplyTargetHolder>
          </CareerDotsSkinContext.Provider>
        </MessagesProvider>
      );
    });
  // The menu leaves with a short fade.
  const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 300)));
  const button = (label: string) =>
    doc.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const click = (element: HTMLElement | null | undefined) => {
    assert.ok(element);
    return act(async () => element.click());
  };
  const menu = () => doc.querySelector<HTMLElement>(".career-dots-message-menu");
  const emoji = (value: string) =>
    [...(menu()?.querySelectorAll<HTMLButtonElement>(".career-dots-emoji-button") ?? [])].find(
      (item) => item.textContent === value
    );
  const menuItems = () =>
    [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];

  try {
    await render();
    const actions = container.querySelector('[data-career-message-actions="true"]');
    assert.ok(actions);
    // Three quiet buttons in place of today's time, copy and delete.
    assert.deepEqual(
      [...actions.querySelectorAll("button")].map((item) => item.getAttribute("aria-label")),
      ["반응 남기기", "답장하기", "더 보기"]
    );
    assert.equal(actions.querySelector("time"), null);
    assert.equal(button("메시지 복사"), null);
    assert.equal(menu(), null);

    // More: the time, six emoji and "+", then reply, copy, delete.
    await click(button("더 보기"));
    assert.equal(menu()?.getAttribute("data-view"), "menu");
    assert.equal(button("더 보기")?.getAttribute("aria-expanded"), "true");
    assert.equal(actions.getAttribute("data-career-message-actions-open"), "true");
    assert.match(menu()?.querySelector("time")?.textContent ?? "", /^오(전|후) \d{1,2}:\d{2}$/);
    assert.deepEqual(
      [...menu()!.querySelectorAll(".career-dots-emoji-row button")].map((item) => item.textContent),
      ["👍", "❤️", "😂", "😮", "😢", "🙏", ""]
    );
    assert.deepEqual(menuItems().map((item) => item.textContent), ["답장하기", "복사", "삭제"]);

    // One emoji sets the reaction and closes everything.
    await click(emoji("👍"));
    assert.deepEqual(reactions, [[42, "👍"]]);
    await settle();
    assert.equal(menu(), null);
    assert.equal(actions.getAttribute("data-career-message-actions-open"), null);

    // From the react button the row of emoji opens alone; the same emoji again takes the reaction off.
    message = { ...message, reaction: "👍" };
    await render();
    await click(button("반응 남기기"));
    assert.equal(menu()?.getAttribute("data-view"), "reactions");
    assert.equal(menuItems().length, 0);
    assert.equal(menu()?.querySelector("time"), null);
    assert.equal(emoji("👍")?.getAttribute("aria-pressed"), "true");
    assert.equal(emoji("❤️")?.getAttribute("aria-pressed"), "false");
    await click(emoji("👍"));
    assert.deepEqual(reactions.at(-1), [42, null]);
    await settle();

    // "+" opens the grid; another emoji replaces the reaction.
    await click(button("반응 남기기"));
    await click(button("다른 이모지 고르기"));
    assert.equal(menu()?.getAttribute("data-view"), "picker");
    assert.equal(menu()?.querySelectorAll(".career-dots-emoji-button").length, 80);
    assert.deepEqual(
      [...menu()!.querySelectorAll("h3")].map((item) => item.textContent),
      ["표정", "손짓", "마음과 기호", "축하와 일"]
    );
    await click(emoji("🚀"));
    assert.deepEqual(reactions.at(-1), [42, "🚀"]);
    await settle();
    assert.equal(menu(), null);

    // Right-click on the bubble opens the same menu at the cursor.
    const bubble = container.querySelector<HTMLElement>('[data-chat-message-bubble="true"]');
    assert.ok(bubble);
    const contextEvent = new dom.window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 220,
      clientY: 180,
    });
    await act(async () => bubble.dispatchEvent(contextEvent));
    assert.equal(contextEvent.defaultPrevented, true);
    assert.equal(menu()?.getAttribute("data-view"), "menu");

    // Delete keeps its confirm step; closing the menu forgets the first press.
    await click(menuItems()[2]);
    assert.equal(deleteCallCount, 0);
    assert.equal(menuItems()[2].textContent, "한 번 더 눌러 삭제");
    await act(async () => {
      doc.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await settle();
    assert.equal(menu(), null);
    await click(button("더 보기"));
    assert.equal(menuItems()[2].textContent, "삭제");
    await click(menuItems()[2]);
    await click(menuItems()[2]);
    assert.equal(deleteCallCount, 1);

    // Copy takes the text as it reads and says so.
    const toastsBeforeCopy = useToastStore.getState().list.length;
    await click(menuItems()[1]);
    assert.equal(copiedText, "화요일 오후 2시에 통화 어떠세요?\n\n편하신 시간을 알려 주세요.");
    assert.equal(useToastStore.getState().list.length, toastsBeforeCopy + 1);
    await settle();
    assert.equal(menu(), null);

    // Reply names the message above the input: who wrote it and one line of it.
    assert.equal(doc.querySelector('[data-reply="true"]')?.textContent, "null");
    await click(button("답장하기"));
    assert.deepEqual(JSON.parse(doc.querySelector('[data-reply="true"]')?.textContent ?? "null"), {
      kind: "message",
      messageId: 42,
      role: "assistant",
      excerpt: "화요일 오후 2시에 통화 어떠세요? 편하신 시간을 알려 주세요.",
    });

    // A card that is not a bubble keeps today's row.
    message = { ...message, messageType: "career_turn_activity" };
    await render();
    assert.equal(button("반응 남기기"), null);
    assert.ok(container.querySelector('[data-career-message-actions="true"] time'));
    assert.ok(button("메시지 복사"));
  } finally {
    await act(async () => root.unmount());
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    if (previousSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl;
    if (previousSupabaseAnonKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousSupabaseAnonKey;
    for (const [name, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  }
});
