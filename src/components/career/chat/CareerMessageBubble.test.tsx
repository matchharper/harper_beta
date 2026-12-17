import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";
import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { JSDOM } from "jsdom";

import { MessagesProvider } from "@/i18n/useMessage";
import { toUiMessage } from "@/hooks/career/careerHelpers";
import type { CareerMessage } from "@/components/career/types";
import { appendCareerOpportunityMentionMetadata } from "@/lib/career/opportunityMentionText";
import { buildOpportunityFeedbackNoteContent } from "@/lib/career/opportunityFeedbackNote";
import { toTalentMessageResponse } from "@/lib/talentOnboarding/models";
import "./cssModules.testSupport";
import CareerMessageBubble from "./CareerMessageBubble";
import { choiceRepliesByMessageId } from "@/lib/career/latestChoiceMessage";
import { extractPostingRoleIdsFromText } from "@/lib/career/postingLinks";
import { CareerChatPanelProvider, type CareerChatPanelContextValue } from "../CareerChatPanelContext";
import { CareerDotsSkinContext } from "../dots/CareerDotsSkin";

const router: NextRouter = {
  query: {},
  isReady: true,
  pathname: "/career",
  asPath: "/career",
  basePath: "",
  route: "/career",
  push: async () => true,
  replace: async () => true,
  reload() {},
  back() {},
  forward() {},
  prefetch: async () => {},
  beforePopState() {},
  isFallback: false,
  isPreview: false,
  isLocaleDomain: false,
  events: { on() {}, off() {}, emit() {} },
};

test("choice selection follows sent history through reload, failure removal and later turns", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  let root = createRoot(dom.window.document.getElementById("root")!);
  const question: CareerMessage = { id: "question", role: "assistant", messageType: "chat",
    createdAt: "2026-11-04T01:00:00Z",
    content: '어떻게 할까요?[[bubble]][[CAREER_CHOICE_BUTTONS]]{"choices":[{"label":"진행","value":"진행해 주세요"},"보류"]}[[/CAREER_CHOICE_BUTTONS]]' };
  const reply: CareerMessage = { id: "reply", role: "user", messageType: "chat",
    createdAt: "2026-11-04T01:00:01Z", content: "진행해 주세요" };
  const followup: CareerMessage = { ...question, id: "followup", content: "진행할게요." };
  let history = [question];
  const render = async () => {
    const replies = choiceRepliesByMessageId(history);
    await act(async () => root.render(<RouterContext.Provider value={router}><MessagesProvider locale="ko">
      {history.map(message => <CareerMessageBubble key={message.id} message={message} isUser={message.role === "user"}
        selectedAssistantChoice={replies.get(String(message.id))} choiceActionsDisabled={history.length > 1}
        onSelectAssistantChoice={selection => { history = [...history, { ...reply, id: "temp-user-reply", content: selection.choice }]; }} />)}
    </MessagesProvider></RouterContext.Provider>));
  };
  const choice = () => [...dom.window.document.querySelectorAll("button")].find(button => button.textContent === "진행")!;
  const verify = (selected: boolean) => {
    assert.equal(choice().getAttribute("aria-pressed"), String(selected));
    assert.equal(Boolean(choice().querySelector("svg.lucide-check")), selected);
    if (selected) {
      assert.ok(choice().disabled);
    }
  };
  try {
    useCareerWorkspaceUiStore.setState({ conversationVersion: "friendly" });
    await render();
    verify(false);
    await act(async () => choice().click());
    await render();
    verify(true);
    history = [question]; // Failed admission removes the optimistic user message.
    await render();
    verify(false);
    history = [question, reply, followup];
    await render();
    verify(true);
    await act(async () => root.unmount());
    root = createRoot(dom.window.document.getElementById("root")!);
    history = JSON.parse(JSON.stringify(history)); // Reloaded message payloads.
    await render();
    verify(true);
    await act(async () => useCareerWorkspaceUiStore.setState({ conversationVersion: "professional" }));
    verify(true);
    history = [question, { ...reply, content: "다른 질문이 있어요" }];
    await render();
    verify(false);
  } finally {
    await act(async () => root.unmount());
    useCareerWorkspaceUiStore.setState({ conversationVersion: "professional" });
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("Career message links keep role designs, destinations, navigation and icon fallback", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://matchharper.com/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const destinations: unknown[] = [];
  const linkRouter = { ...router, push: async (href: unknown) => { destinations.push(href); return true; } };
  const external = "https://example.com/news?ref=chat#details";
  const internal = "https://matchharper.com/career/profile";
  try {
    await act(async () => {
      root.render(
        <RouterContext.Provider value={linkRouter}>
          <MessagesProvider locale="ko">
            {[true, false].map((isUser) => (
              <div key={String(isUser)} data-author={isUser ? "user" : "assistant"}>
                <CareerMessageBubble isUser={isUser} message={{
                  id: isUser ? "user-links" : "assistant-links",
                  role: isUser ? "user" : "assistant",
                  content: isUser
                    ? `**literal**\n${external}\n${internal}`
                    : `[**공식 발표**](${external})\n\n[프로필](${internal}) · [이메일](mailto:hello@example.com)`,
                  messageType: "chat",
                  createdAt: "2026-11-03T00:00:00Z",
                }} />
              </div>
            ))}
          </MessagesProvider>
        </RouterContext.Provider>
      );
    });
    const user = dom.window.document.querySelector('[data-author="user"]')!;
    const assistant = dom.window.document.querySelector('[data-author="assistant"]')!;
    const userLink = user.querySelector("a")!;
    const assistantLink = assistant.querySelector("a")!;
    assert.equal(userLink.getAttribute("href"), external);
    assert.equal(assistantLink.getAttribute("href"), external);
    assert.equal(userLink.textContent, external);
    assert.equal(assistantLink.textContent, "공식 발표");
    assert.notEqual(userLink.className, assistantLink.className);
    assert.equal(user.querySelector("button")?.classList.contains("text-accent-500"), true);
    assert.equal(assistant.querySelector("button")?.classList.contains("text-action"), true);
    assert.equal(user.querySelector("img"), null);
    assert.ok(user.textContent?.startsWith("**literal**\n"));
    assert.equal(assistant.querySelector('a[href^="mailto:"]'), null);
    assert.ok(assistant.textContent?.includes("이메일"));
    assert.equal(assistantLink.querySelector("img")?.getAttribute("src"), "https://www.google.com/s2/favicons?domain=example.com&sz=32");
    await act(async () => {
      user.querySelector("button")!.click();
      assistant.querySelector("button")!.click();
      assistantLink.querySelector("img")!.dispatchEvent(new dom.window.Event("error"));
    });
    assert.deepEqual(destinations, ["/career/profile", "/career/profile"]);
    assert.equal(assistantLink.querySelector("img"), null);
    assert.ok(assistantLink.querySelector("svg"));
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("inline posting links survive streaming and restored messages and open the exact role", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://matchharper.com/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const destinations: unknown[] = [];
  const linkRouter = { ...router, push: async (href: unknown) => { destinations.push(href); return true; } };
  const roleIds = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  const content = `**먼저 볼 만한 곳**\n\n- [posting](${roleIds[0]})은 Example 공고예요.\n- [posting](${roleIds[1]})을 확인해 보세요.\n\n[posting](${roleIds[0]})`;
  const preview = roleIds.map((roleId, index) => ({
    roleId, companyName: "Example", title: `Research Engineer ${index + 1}`,
  })) as NonNullable<CareerMessage["opportunityPreview"]>;
  try {
    for (const conversationVersion of ["professional", "friendly"] as const) {
      for (const typing of [true, false]) {
        const message: CareerMessage = typing ? {
          id: "streaming-postings", role: "assistant", content: `${content}[[bubble]]`,
          createdAt: "2026-11-05T00:00:00Z", messageType: "chat",
          typing: true, typingMode: "stream",
        } : toUiMessage({
          id: 123, role: "assistant", content, messageType: "chat",
          createdAt: "2026-11-05T00:00:00Z", opportunityPreview: preview,
        });
        await act(async () => {
          useCareerWorkspaceUiStore.setState({ conversationVersion });
          root.render(<RouterContext.Provider value={linkRouter}><MessagesProvider locale="ko">
            <CareerMessageBubble isUser={false} message={message} />
          </MessagesProvider></RouterContext.Provider>);
        });
        const items = [...dom.window.document.querySelectorAll("li")];
        assert.equal(items.length, 2);
        assert.equal(dom.window.document.querySelectorAll("button").length, 2);
        for (const [index, item] of items.entries()) {
          const button = item.querySelector("button")!;
          assert.ok(button);
          assert.ok(button.classList.contains("text-action"));
          assert.equal(button.textContent, typing ? "포지션" : `Example · Research Engineer ${index + 1}`);
          assert.equal(button.nextSibling?.textContent, index === 0 ? "은 Example 공고예요." : "을 확인해 보세요.");
          await act(async () => button.click());
          assert.equal(destinations.at(-1), `/career/history?historyTab=new&id=${roleIds[index]}`);
        }
        assert.doesNotMatch(dom.window.document.body.textContent ?? "", /posting|00000000/);
      }
    }
  } finally {
    await act(async () => root.unmount());
    useCareerWorkspaceUiStore.setState({ conversationVersion: "professional" });
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("saved form reference reads the latest owned revision instead of replaying old message content", () => {
  const message = toUiMessage(toTalentMessageResponse({
    id: 404, conversation_id: "conversation", user_id: "user", role: "assistant", content: "", message_type: "career_form", created_at: "2026-10-29T00:00:00Z",
    payload: { formId: 404, revision: 3, kind: "form", title: "지원 내용 확인", items: [{ id: "answer", label: "관련 경험", type: "textarea", content: { value: "저장된 초기 답변" } }], positive: { id: "continue", label: "이 내용으로 진행", message: "이 내용으로 진행해줘." } },
  }));
  const client = new QueryClient();
  client.setQueryData(["career-form-references", "conversation", 404], {
    form: { ...message.careerForm, revision: 4, state: "open", items: [{ id: "answer", label: "관련 경험", type: "textarea", content: { value: "최신 자료로 수정한 답변" } }] }, responses: [],
  });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><RouterContext.Provider value={router}><MessagesProvider locale="ko"><CareerChatPanelProvider value={{ conversationId: "conversation", user: { id: "user" } } as CareerChatPanelContextValue}><CareerMessageBubble isUser={false} message={message} /></CareerChatPanelProvider></MessagesProvider></RouterContext.Provider></QueryClientProvider>);
  const dom = new JSDOM(html);
  assert.equal(dom.window.document.querySelector("textarea")?.value, "최신 자료로 수정한 답변");
  assert.equal(dom.window.document.querySelector("[data-career-form-revision]")?.getAttribute("data-career-form-revision"), "4");
  assert.doesNotMatch(dom.window.document.body.textContent ?? "", /저장된 초기 답변/);
  assert.match(dom.window.document.body.textContent ?? "", /이 내용으로 진행/);
  dom.window.close();
});

test("user opportunity mentions keep text-action in immediate and restored messages", () => {
  const opportunityMentions = [
    { label: "Example · AI Research Engineer", roleId: "role-short" },
    { label: "Example · AI Research Engineer (Search & Agent) (경력) 채용", roleId: "role-long" },
    { label: "Other · Platform Engineer", roleId: "role-other" },
  ];
  const content = `${opportunityMentions[1].label}에 하퍼와 함께 지원하고 싶어. 지원 준비를 시작해줘.\n${opportunityMentions[2].label}와 ${opportunityMentions[1].label}도 비교해줘. https://example.com`;
  const immediate: CareerMessage = {
    id: "temp-user-mention",
    role: "user",
    content,
    opportunityMentions,
    messageType: "chat",
    createdAt: "2026-10-29T00:00:00.000Z",
  };
  const restored = toUiMessage(toTalentMessageResponse({
    id: 123,
    conversation_id: "conversation",
    user_id: "user",
    role: "user",
    content: appendCareerOpportunityMentionMetadata(content, opportunityMentions),
    message_type: "chat",
    created_at: immediate.createdAt,
  }));
  assert.deepEqual(restored.opportunityMentions, opportunityMentions);

  for (const message of [immediate, restored, { ...immediate, opportunityMentions: undefined }]) {
    const html = renderToStaticMarkup(
      <RouterContext.Provider value={router}>
        <MessagesProvider locale="ko">
          <CareerMessageBubble isUser message={message} />
        </MessagesProvider>
      </RouterContext.Provider>
    );
    const dom = new JSDOM(html);
    try {
      assert.deepEqual(
        [...dom.window.document.querySelectorAll("span.text-action")].map((node) => node.textContent),
        message.opportunityMentions
          ? [opportunityMentions[1].label, opportunityMentions[2].label, opportunityMentions[1].label]
          : []
      );
      assert.ok(dom.window.document.body.textContent?.includes("에 하퍼와 함께 지원하고 싶어. 지원 준비를 시작해줘."));
      assert.ok(dom.window.document.querySelector('a[href="https://example.com"]'));
      assert.doesNotMatch(dom.window.document.body.textContent ?? "", /HARPER_OPPORTUNITY_MENTIONS|role-short|role-long|role-other/);
    } finally {
      dom.window.close();
    }
  }
});

test("a saved-opportunity note links the opportunity name to its detail page", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const roleId = "6f1c2c1e-1111-4a2b-9c3d-123456789abc";
  const pushed: string[] = [];
  const note = toUiMessage(toTalentMessageResponse({
    id: 124,
    conversation_id: "conversation",
    user_id: "user",
    role: "user",
    content: buildOpportunityFeedbackNoteContent({
      action: "positive",
      companyName: "Supabase",
      locale: "ko",
      roleId,
      sourceType: "external",
      title: "Software Engineer - AI Tooling",
    }),
    message_type: "opportunity_feedback_note",
    created_at: "2026-11-30T00:00:00.000Z",
  }));
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(
      <RouterContext.Provider value={{ ...router, push: async (url) => { pushed.push(String(url)); return true; } }}>
        <MessagesProvider locale="ko">
          <CareerMessageBubble isUser message={note} />
        </MessagesProvider>
      </RouterContext.Provider>
    ));
    assert.equal(dom.window.document.body.textContent, "Software Engineer - AI Tooling at Supabase 저장함");
    const link = dom.window.document.querySelector("button.text-action");
    assert.equal(link?.textContent, "Software Engineer - AI Tooling at Supabase");
    await act(async () => (link as HTMLButtonElement).click());
    assert.deepEqual(pushed, [`/career/history?historyTab=new&id=${roleId}`]);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});

test("renders completed markdown spans while an assistant message is streaming", () => {
  const html = renderToStaticMarkup(
    <RouterContext.Provider value={router}>
      <MessagesProvider locale="ko">
        <CareerMessageBubble
          isUser={false}
          message={{
            id: "streaming-assistant",
            role: "assistant",
            content: "**굵게** ~~취소선~~ `코드`",
            messageType: "chat",
            createdAt: "2026-09-22T00:00:00.000Z",
            typing: true,
            typingMode: "stream",
          }}
        />
      </MessagesProvider>
    </RouterContext.Provider>
  );

  assert.match(html, /<strong[^>]*>굵게<\/strong>/);
  assert.match(html, /<del>취소선<\/del>/);
  assert.match(html, /<code[^>]*>코드<\/code>/);
  assert.doesNotMatch(html, /\*\*굵게\*\*|~~취소선~~/);
});

test("Career user and assistant bubbles cap at 700px and assistant Markdown uses the Career variant", () => {
  for (const isUser of [true, false]) {
    const html = renderToStaticMarkup(
      <RouterContext.Provider value={router}>
        <MessagesProvider locale="ko">
          <CareerMessageBubble
            isUser={isUser}
            message={{
              id: "width-preview",
              role: isUser ? "user" : "assistant",
              content:
                "# Fieldguide\n\n[회사 소개](https://example.com/company)",
              messageType: "chat",
              createdAt: "2026-09-23T00:00:00.000Z",
            }}
          />
        </MessagesProvider>
      </RouterContext.Provider>
    );
    assert.match(html, /max-w-\[min\(700px,/);
    assert.doesNotMatch(html, /max-w-\[min\((?:820|920)px,/);
    if (!isUser) {
      assert.match(html, /<h1[^>]*text-xl font-medium/);
      assert.match(html, /data-rich-text-reference="true"/);
      assert.match(html, /s2\/favicons/);
    }
  }
});


test("friendly stream reveals complete bubbles and keeps choice identity across settlement and version switches", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://matchharper.com/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const selected: unknown[] = [];
  const render = async (content: string, typing = true, isUser = false) => {
    await act(async () => root.render(<RouterContext.Provider value={router}><MessagesProvider locale="ko">
      <CareerMessageBubble isUser={isUser} onSelectAssistantChoice={s => { selected.push(s); }} message={{
        id: "original-message", role: isUser ? "user" : "assistant", content, typing, typingMode: "stream", messageType: "chat", createdAt: "2026-11-03T00:00:00Z",
      }} />
    </MessagesProvider></RouterContext.Provider>));
  };
  try {
    useCareerWorkspaceUiStore.setState({ conversationVersion: "friendly" });
    await render("첫 소식이에요![[bub");
    assert.ok(!dom.window.document.body.textContent?.includes("첫 소식"));
    await render("첫 소식이에요![[bubble]]두 번째 소식");
    assert.ok(dom.window.document.body.textContent?.includes("첫 소식이에요!"));
    assert.ok(!dom.window.document.body.textContent?.includes("두 번째"));
    const first = dom.window.document.querySelector("article");
    await render("첫 소식이에요![[bubble]]두 번째 소식도 준비했어요!");
    assert.equal(dom.window.document.querySelector("article"), first);
    await render('첫 소식이에요![[bubble]]더 볼까요?\n[[CAREER_CHOICE_BUTTONS]]\n{"choices":["네, 볼게요", "다음에 볼게요"]}\n[[/CAREER_CHOICE_BUTTONS]]', false);
    assert.equal(dom.window.document.querySelectorAll("article").length, 2);
    assert.ok(!dom.window.document.body.textContent?.includes("[["));
    assert.ok(dom.window.document.querySelector("article")?.className.includes("career-bubble-enter"));
    const choice = [...dom.window.document.querySelectorAll("button")].find(b => b.textContent?.includes("네, 볼게요"));
    assert.ok(choice);
    await act(async () => choice.click());
    assert.equal((selected[0] as { assistantMessageId: string }).assistantMessageId, "original-message");
    await act(async () => useCareerWorkspaceUiStore.setState({ conversationVersion: "professional" }));
    assert.equal(dom.window.document.querySelectorAll("article").length, 1);
    assert.ok(!dom.window.document.body.textContent?.includes("[[bubble]]"));
    await render("사용자 원문 [[bubble]]", false, true);
    assert.ok(dom.window.document.body.textContent?.includes("[[bubble]]"));
    assert.ok(dom.window.document.querySelector("article")?.className.includes("md:my-0"));
  } finally {
    await act(async () => root.unmount());
    useCareerWorkspaceUiStore.setState({ conversationVersion: "professional" });
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("saved general opportunity and view links navigate to their own records", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://matchharper.com/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const destinations: unknown[] = [];
  const routes = ["/career/opportunities/00000000-0000-4000-8000-000000000001", "/career/views/00000000-0000-4000-8000-000000000002"];
  try {
    await act(async () => root.render(<RouterContext.Provider value={{ ...router, push: async href => { destinations.push(href); return true; } }}><MessagesProvider locale="ko">
      <CareerMessageBubble isUser={false} message={{ id: "general-links", role: "assistant", messageType: "chat", createdAt: "2026-11-14T00:00:00Z", content: `[기회 보기](${routes[0]})\n\n[비교 보기](${routes[1]})` }} />
    </MessagesProvider></RouterContext.Provider>));
    for (const label of ["기회 보기", "비교 보기"]) {
      const button = [...dom.window.document.querySelectorAll("button")].find(item => item.textContent === label);
      assert.ok(button);
      await act(async () => button.click());
    }
    assert.deepEqual(destinations, routes);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("a Role's name linked as role:<id> opens its page, and a role: posting line becomes its card", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://matchharper.com/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const destinations: unknown[] = [];
  const linkRouter = { ...router, push: async (href: unknown) => { destinations.push(href); return true; } };
  const [named, card] = ["00000000-0000-4000-8000-000000000011", "00000000-0000-4000-8000-000000000012"];
  const message = toUiMessage({
    id: 124, role: "assistant", messageType: "chat", createdAt: "2026-12-01T00:00:00Z",
    content: `**Runway**의 [Research Engineer](role:${named})를 권해요. 카드도 함께 둘게요.\n\n[posting](role:${card})`,
    opportunityPreview: [{ roleId: card, companyName: "RamAIn", title: "Founding AI/ML Research Engineer" }] as NonNullable<CareerMessage["opportunityPreview"]>,
  });
  try {
    await act(async () => {
      root.render(<RouterContext.Provider value={linkRouter}><MessagesProvider locale="ko">
        <CareerMessageBubble isUser={false} message={message} />
      </MessagesProvider></RouterContext.Provider>);
    });
    const buttons = [...dom.window.document.querySelectorAll("button")];
    const name = buttons.find(button => button.textContent === "Research Engineer");
    assert.ok(name, "the Role's name is a link");
    assert.equal(name.nextSibling?.textContent, "를 권해요. 카드도 함께 둘게요.");
    await act(async () => name.click());
    assert.equal(destinations.at(-1), `/career/history?historyTab=new&id=${named}`);
    // The standalone line leaves the text; the server reads its Role for the posting card (opportunityPreview).
    assert.doesNotMatch(dom.window.document.body.textContent ?? "", /posting|role:|00000000/);
    assert.deepEqual(extractPostingRoleIdsFromText(message.content), [card]);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("theme B: a reply shows what it answers, a question about an opportunity names it, and a reaction sits on the last bubble", async () => {
  const mention = { label: "Acme · Product Engineer", roleId: "role-1" };
  const replyTo = { messageId: 8, role: "assistant" as const, excerpt: "다음 주 화요일 오후 2시에 통화 어떠세요?" };
  const restored = toUiMessage(toTalentMessageResponse({
    id: 31,
    conversation_id: "conversation",
    user_id: "user",
    role: "user",
    content: appendCareerOpportunityMentionMetadata("연봉은 어느 정도인가요?", [mention]),
    message_type: "chat",
    created_at: "2026-12-13T09:58:00.000Z",
    payload: { replyTo, reaction: { emoji: "👍", at: "2026-12-13T10:00:00.000Z" }, clientRequestId: "request-1" },
  }));
  // The saved reply and reaction come back with the message; the model-facing payload keys stay out of the text.
  assert.deepEqual(restored.replyTo, replyTo);
  assert.equal(restored.reaction, "👍");
  assert.equal(restored.content, "연봉은 어느 정도인가요?");

  const page = (dots: boolean, message: CareerMessage) => new JSDOM(renderToStaticMarkup(
    <RouterContext.Provider value={router}>
      <MessagesProvider locale="ko">
        <CareerDotsSkinContext.Provider value={dots}>
          <CareerMessageBubble isUser={message.role === "user"} message={message} />
        </CareerDotsSkinContext.Provider>
      </MessagesProvider>
    </RouterContext.Provider>
  )).window.document;

  const sent = page(true, restored);
  const quotes = [...sent.querySelectorAll("[data-career-reply-quote]")];
  assert.deepEqual(
    quotes.map((quote) => [quote.getAttribute("data-career-reply-quote"), quote.textContent]),
    [["message", "Harper 다음 주 화요일 오후 2시에 통화 어떠세요?"], ["opportunity", "Acme · Product Engineer"]]
  );
  // Both stand above the text, inside the bubble; the reaction is the person's own, at the bubble's left.
  const sentBubble = sent.querySelector("[data-chat-message-bubble]");
  assert.ok(sentBubble?.textContent?.endsWith("연봉은 어느 정도인가요?👍"));
  assert.equal(sentBubble?.querySelector("[data-career-message-reaction]")?.getAttribute("data-career-message-reaction"), "user");
  assert.equal(sentBubble?.querySelector("[data-career-reaction-pill]")?.textContent, "👍");
  // An opportunity the text already names is not named twice.
  assert.equal(
    page(true, { ...restored, content: `${mention.label} 연봉은 어느 정도인가요?` })
      .querySelectorAll('[data-career-reply-quote="opportunity"]').length,
    0
  );
  // Theme A draws none of it.
  const plain = page(false, restored);
  assert.equal(plain.querySelector("[data-career-reply-quote]"), null);
  assert.equal(plain.querySelector("[data-career-message-reaction]"), null);
  assert.equal(plain.querySelector("[data-chat-message-bubble]")?.textContent, "연봉은 어느 정도인가요?");

  const reply: CareerMessage = {
    id: 9,
    role: "assistant",
    messageType: "chat",
    createdAt: "2026-12-13T09:59:00.000Z",
    reaction: "❤️",
    content: '화요일로 잡을게요.[[bubble]]시간은 어떻게 할까요?[[CAREER_CHOICE_BUTTONS]]{"choices":["오후 2시","오후 4시"]}[[/CAREER_CHOICE_BUTTONS]]',
  };
  // Suggested answers take theme B's dashed look; theme A keeps its own.
  assert.equal(page(true, reply).querySelectorAll('[data-career-choices="dots"] > button').length, 2);
  assert.equal(page(false, reply).querySelector("[data-career-choices]"), null);

  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/career" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const removed: Array<[string | number, string | null]> = [];
  try {
    // One reaction per message: of several bubbles, the last one carries it, at Harper's right.
    useCareerWorkspaceUiStore.setState({ conversationVersion: "friendly" });
    await act(async () => root.render(<RouterContext.Provider value={router}><MessagesProvider locale="ko">
      <CareerDotsSkinContext.Provider value={true}>
        <CareerMessageBubble isUser={false} message={reply}
          onReactToMessage={(id, emoji) => { removed.push([id, emoji]); }} />
      </CareerDotsSkinContext.Provider>
    </MessagesProvider></RouterContext.Provider>));
    const bubbles = [...dom.window.document.querySelectorAll("[data-chat-message-bubble]")];
    assert.equal(bubbles.length, 2);
    assert.deepEqual(
      bubbles.map((bubble) => bubble.querySelector("[data-career-message-reaction]")?.getAttribute("data-career-message-reaction") ?? null),
      [null, "assistant"]
    );
    // Clicking the reaction takes it off.
    const pill = dom.window.document.querySelector<HTMLButtonElement>("[data-career-reaction-pill]");
    assert.equal(pill?.getAttribute("aria-label"), "❤️ 반응 지우기");
    // A reaction that was already there is drawn still: nothing floats up on load.
    assert.equal(dom.window.document.querySelector("[data-career-reaction-burst]"), null);
    await act(async () => pill?.click());
    assert.deepEqual(removed, [[9, null]]);
  } finally {
    await act(async () => root.unmount());
    useCareerWorkspaceUiStore.setState({ conversationVersion: "professional" });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
