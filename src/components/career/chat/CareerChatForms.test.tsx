import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { MessagesProvider } from "@/i18n/useMessage";
import type { CareerChatPanelContextValue } from "../CareerChatPanelContext";
import type { CareerForm, CareerFormResponse } from "@/lib/career/forms/schema";
import { supabase } from "@/lib/supabase";
import { CareerChatPanelProvider } from "../CareerChatPanelContext";
import { CareerChatForms } from "./CareerChatForms";

function installMobileDom(t: TestContext) {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/career/chat", pretendToBeVisual: true });
  // A phone: every max-width query below the md breakpoint matches.
  dom.window.matchMedia = ((query: string) => ({
    matches: /max-width/.test(query), media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof dom.window.matchMedia;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window), CustomEvent: dom.window.CustomEvent,
    sessionStorage: dom.window.sessionStorage, localStorage: dom.window.localStorage,
    // The sheet's dialog moves focus into its form.
    HTMLInputElement: dom.window.HTMLInputElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    MutationObserver: dom.window.MutationObserver, NodeFilter: dom.window.NodeFilter,
    requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 0; }, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.mock.method(supabase.auth, "getSession", async () => ({ data: { session: { access_token: "fixture" } }, error: null }) as never);
  t.after(() => {
    dom.window.close();
    for (const [key, descriptor] of previous) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
  });
  return dom;
}

test("on mobile a form is a button with an unread dot until it is opened", async t => {
  const dom = installMobileDom(t);
  const form: CareerForm = { formId: 7, revision: 1, kind: "form", state: "open", title: "지원 전에 확인할 것",
    items: [{ id: "note", label: "회사에 전할 말", type: "textarea", content: "" }],
    negative: { id: "skip", label: "건너뛰기", message: "건너뛸게" },
    positive: { id: "send", label: "이대로 보내기", message: "이대로 보내줘" } };
  const responses: CareerFormResponse[] = [], posts: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ form, responses: responses.map(response => ({ response })) });
    const input = JSON.parse(String(init.body)); posts.push(input);
    for (const answer of input.responses)
      responses.push({ ...answer, requestId: `${input.requestId}:${answer.formId}`, formSnapshot: structuredClone(form) });
    form.state = "answered";
    return Response.json({ message: { id: 1, content: "", formResponses: responses } });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const document = dom.window.document;
  const button = (label: string) => [...document.querySelectorAll("button")].find(node => node.textContent?.includes(label));
  const props = (element: Element) => (element as any)[Object.keys(element).find(key => key.startsWith("__reactProps$"))!];
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RouterContext.Provider value={{ locale: "ko", query: {} } as NextRouter}><MessagesProvider locale="ko">
      <CareerChatPanelProvider value={{ conversationId: "conversation", user: { id: "user" } } as CareerChatPanelContextValue}>
        <CareerChatForms formIds={[7]} />
      </CareerChatPanelProvider>
    </MessagesProvider></RouterContext.Provider></QueryClientProvider>));
    await settle();

    assert.equal(document.querySelector("textarea"), null, "the chat shows no fields on mobile");
    const entry = button("지원 전에 확인할 것");
    assert.ok(entry, "the form is a button named by its title");
    assert.match(entry.textContent ?? "", /아직 열어 보지 않음/, "an unopened form carries the unread dot");

    await act(async () => entry.click());
    await settle();
    // The sheet itself is a Radix dialog, which this runner cannot mount (see the progress panel test); the
    // browser check covers it.
    assert.doesNotMatch(button("지원 전에 확인할 것")?.textContent ?? "", /아직 열어 보지 않음/, "opened, the dot is gone");
    assert.match(dom.window.localStorage.getItem("harper-career-forms-seen") ?? "", /user:7:1/, "and stays gone on later visits");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
