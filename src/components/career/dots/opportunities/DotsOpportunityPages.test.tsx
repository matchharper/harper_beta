import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { supabase } from "@/lib/supabase";
import type { CareerOpenFormsSnapshot } from "@/hooks/career/useCareerOpenForms";
import type { CareerChatPanelContextValue } from "../../CareerChatPanelContext";
import type { CareerSidebarContextValue } from "../../CareerSidebarContext";
import type { CareerHistoryOpportunity } from "../../types";

const DAY_MS = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

const opportunity = (
  id: string,
  title: string,
  overrides: Partial<CareerHistoryOpportunity> = {}
): CareerHistoryOpportunity =>
  ({
    id,
    roleId: `role-${id}`,
    companyName: "Example",
    title,
    status: "active",
    feedback: "positive",
    feedbackAt: iso(-2),
    savedStage: "saved",
    sourceType: "external",
    isInternal: false,
    opportunityType: "external_jd",
    location: "서울",
    workMode: "hybrid",
    employmentTypes: ["full_time"],
    recommendationReasons: [],
    recommendedAt: iso(-3),
    externalJdUrl: `https://www.example.com/jobs/${id}`,
    companyDbId: 1,
    ...overrides,
  }) as CareerHistoryOpportunity;

// Theme B's opportunity pages as a person sees them: what each list holds, in which words, and which controls sit
// on a card or a row.
test("theme B shows 추천 as a feed to answer and 진행 상황 as stages over a feed of what each opportunity needs", async () => {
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
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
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
    IntersectionObserver: Observer,
    ResizeObserver: Observer,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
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
  require.extensions[".css"] = (module) => {
    module.exports = {};
  };
  const { default: CareerDotsRecommendedList } = require("../CareerDotsRecommendedList");
  const { default: CareerDotsProgressBoard } = require("../CareerDotsProgressBoard");
  const { DotsPassedList } = require("./DotsKeptLists");
  const { CareerChatPanelProvider } = require("../../CareerChatPanelContext");
  const { CareerSidebarProvider } = require("../../CareerSidebarContext");
  const { CareerOpenFormsSnapshotContext } = require("@/hooks/career/useCareerOpenForms");
  const { deriveHistoryOpportunityCounts } = require("@/hooks/career/careerSessionData");
  const { MessagesProvider } = require("@/i18n/useMessage");
  const { supabase: browserSupabase } = require("@/lib/supabase");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const events: string[] = [];
  const chat = {
    user: { id: "fixture-user" },
    messages: [],
    conversationId: "fixture-conversation",
    stage: "completed",
    isOnboardingDone: true,
    onSendChatMessage: async () => {},
    onPrepareChatDraft: () => {},
  } as unknown as CareerChatPanelContextValue;

  const kept = [
    opportunity("closing", "Closing Soon", { expiresAt: iso(3) }),
    opportunity("asked", "Asked"),
    opportunity("running", "Running"),
    opportunity("saved", "Just Saved"),
    opportunity("applied", "Applied", { savedStage: "applied" }),
    opportunity("interview", "Interviewing", { savedStage: "connected" }),
    opportunity("closed", "Closed", { savedStage: "closed" }),
    opportunity("put-away", "Put Away", { savedStage: "hidden" }),
    opportunity("gone", "Gone Posting", { expiresAt: iso(-1) }),
  ];
  const steps = (current: number) =>
    (["fill", "confirm", "submit"] as const).map((key, index) => ({
      key,
      state: index < current ? ("done" as const) : index === current ? ("current" as const) : ("todo" as const),
    }));
  const snapshot: CareerOpenFormsSnapshot = {
    completionCursor: null,
    forms: [],
    latestMessageId: null,
    pending: 0,
    applications: [
      {
        id: "role-asked",
        kind: "role",
        companyName: "Example",
        title: "Asked",
        status: "needs_you",
        steps: steps(1),
        action: { kind: "answer_form", formId: 7 },
        updatedAt: iso(0),
      },
      {
        id: "role-running",
        kind: "role",
        companyName: "Example",
        title: "Running",
        status: "running",
        steps: steps(0),
        updatedAt: iso(0),
      },
    ],
  };
  const history = {
    historyOpportunities: kept,
    historyOpportunityCounts: deriveHistoryOpportunityCounts(kept),
    historyLoading: false,
    historyUpdateError: "",
    onLoadMoreHistoryOpportunities: () => {},
    onLoadSavedStageHistoryOpportunityPages: () => {},
    getHistoryOpportunityPageFilterState: () => ({ loading: false, nextOffset: null }),
    talentPreferences: null,
  } as unknown as CareerSidebarContextValue;

  const render = async (page: ReactNode) =>
    act(async () =>
      root.render(
        <RouterContext.Provider value={{ query: {}, pathname: "/career", isReady: true } as unknown as NextRouter}>
          <QueryClientProvider client={queryClient}>
            <MessagesProvider locale="ko">
              <CareerChatPanelProvider value={chat}>
                <CareerSidebarProvider value={history}>
                  <CareerOpenFormsSnapshotContext.Provider value={snapshot}>
                    {page}
                  </CareerOpenFormsSnapshotContext.Provider>
                </CareerSidebarProvider>
              </CareerChatPanelProvider>
            </MessagesProvider>
          </QueryClientProvider>
        </RouterContext.Provider>
      )
    );
  const body = () => dom.window.document.body;
  const all = <E extends Element = HTMLElement>(selector: string, within: ParentNode = body()) =>
    [...within.querySelectorAll<E>(selector)];
  const labels = (within: ParentNode) =>
    all<HTMLButtonElement>("button", within).map((el) => el.textContent || el.getAttribute("aria-label"));
  const rowOf = (name: string) => {
    const found = all(".career-dots-row").find(
      (row) => row.querySelector(".career-dots-row-name")?.textContent === name
    );
    assert.ok(found, name);
    return found;
  };
  const rowStatus = (name: string) =>
    all("span", rowOf(name).querySelector(".career-dots-row-status")!)
      .filter((el) => !el.classList.contains("career-dots-row-dot"))
      .map((el) => el.textContent);
  const press = async (el: Element | null | undefined) => {
    assert.ok(el);
    await act(async () => (el as HTMLElement).click());
  };
  const key = async (el: Element | null | undefined, name: string) => {
    assert.ok(el);
    await act(async () => {
      el.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  /** What ⋯ holds: opens the menu from the keyboard, reads its items, and closes it again. */
  const menuOf = async (trigger: Element | null | undefined, openSub?: string) => {
    await key(trigger, "Enter");
    const menu = body().querySelector('[role="menu"]');
    assert.ok(menu, "the menu opens");
    const items = all('[role="menuitem"]', menu).map((el) => el.textContent);
    let sub: (string | null)[] = [];
    if (openSub) {
      const subTrigger = all('[role="menuitem"]', menu).find((el) => el.textContent === openSub);
      await key(subTrigger, "ArrowRight");
      const menus = all('[role="menu"]');
      sub = all('[role="menuitem"]', menus[menus.length - 1]).map((el) => el.textContent);
      await key(dom.window.document.activeElement, "Escape");
    }
    await key(dom.window.document.activeElement, "Escape");
    return { items, sub };
  };

  try {
    // ---- 추천: everything waiting for an answer in one list, newest first; nothing is folded away.
    const fresh = opportunity("fresh", "Fresh Role", {
      feedback: null,
      feedbackAt: null,
      savedStage: null,
      recommendedAt: iso(-1),
      viewedAt: null,
      expiresAt: iso(2),
      recommendationSummary: "최근에 한 일과 맞닿아 있어요.",
      recommendationConcerns: ["영어 면접이 있어요."],
      roleSummarySections: [
        { label: "회사", content: "Example은 개발 도구를 만들어요." },
        { label: "역할", content: "제품을 처음부터 만들어요." },
        { label: "근무", content: "근무 형태는 원격이지만 상세 설명에는 주 3일 출근이라고 적혀 있어요." },
      ],
      companyEmployeeCountRange: "51-200",
    });
    const older = opportunity("older", "Older Role", {
      feedback: null,
      feedbackAt: null,
      savedStage: null,
      recommendedAt: iso(-20),
      viewedAt: iso(-19),
    });
    const recommended = () => (
      <CareerDotsRecommendedList
        items={[fresh, older]}
        totalCount={2}
        searching
        onApply={(item: CareerHistoryOpportunity) => events.push(`apply:${item.id}`)}
        onAppliedMyself={(item: CareerHistoryOpportunity) => events.push(`applied:${item.id}`)}
        onBlockCompany={(item: CareerHistoryOpportunity) => events.push(`block:${item.id}`)}
        onKeep={(item: CareerHistoryOpportunity) => events.push(`keep:${item.id}`)}
        onNegative={(item: CareerHistoryOpportunity) => events.push(`pass:${item.id}`)}
        onPositive={(item: CareerHistoryOpportunity) => events.push(`save:${item.id}`)}
        onToggleOpportunity={(item: CareerHistoryOpportunity) => events.push(`open:${item.id}`)}
        onOpenCompanyInfo={() => {}}
        onOpenLink={() => {}}
      />
    );
    await render(recommended());
    assert.match(body().textContent ?? "", /Harper가 새 기회를 찾고 있어요\./);
    assert.ok(!(body().textContent ?? "").includes("아직 답하지 않은 추천"));
    const cards = all(".career-dots-opp");
    assert.deepEqual(
      cards.map((el) => el.querySelector(".career-dots-opp-title")?.textContent),
      ["Fresh Role", "Older Role"],
      "an older pick is in the same list, after this week's"
    );
    assert.equal(body().querySelector(".career-dots-opp-older-toggle"), null);
    assert.equal(cards[1].querySelector(".career-dots-opp-unread"), null);
    const card = cards[0];
    assert.equal(card.querySelector(".career-dots-opp-title")?.textContent, "Fresh Role");
    assert.ok(card.querySelector(".career-dots-opp-unread"), "an unseen pick is marked");
    assert.equal(card.querySelector(".career-dots-opp-facts > span[data-tone]")?.getAttribute("data-tone"), "attention");
    // The facts are the ones that head the opportunity's own page, not sentences from the posting's summary.
    const facts = card.querySelector(".career-dots-opp-facts")?.textContent ?? "";
    assert.match(facts, /서울/);
    assert.match(facts, /대면 \+ 원격/);
    assert.doesNotMatch(facts, /주 3일 출근/);
    assert.match(card.textContent ?? "", /최근에 한 일과 맞닿아 있어요\./);
    assert.match(card.textContent ?? "", /확인할 점/);
    // Outside: the way forward, two quiet answers as icons (named for screen readers), and 질문 at the far right. Behind ⋯: that they applied already,
    // that they want nothing from the company, and passing it on. The company opens from its name.
    assert.deepEqual(labels(card.querySelector(".career-dots-opp-actions")!), [
      "지원하기",
      "저장",
      "넘기기",
      "질문",
    ]);
    assert.deepEqual(
      (await menuOf(card.querySelector('button[aria-label="Example · Fresh Role 더 보기"]'))).items,
      [
        "이미 지원했어요진행 상황에 지원함으로 옮겨요",
        "이 회사 추천 안 받기Example의 기회는 더 추천하지 않아요",
        "공유하기",
      ]
    );
    await press(card.querySelector(".career-dots-opp-open"));
    await press(card.querySelector('button[aria-label="저장"]'));
    await press(card.querySelector('button[aria-label="넘기기"]'));
    await press(all("button", card).find((el) => el.textContent === "지원하기"));
    assert.deepEqual(events, ["open:fresh", "save:fresh", "pass:fresh", "apply:fresh"]);

    // ---- 진행 상황: the pipeline at a glance, then the opportunities as items of the feed.
    events.length = 0;
    const progress = (stage: string) => (
      <CareerDotsProgressBoard
        stage={stage}
        onStageChange={(next: string) => events.push(`stage:${next}`)}
        onForward={(item: CareerHistoryOpportunity) => events.push(`forward:${item.id}`)}
        onOpenDetail={(item: CareerHistoryOpportunity) => events.push(`open:${item.id}`)}
        onOpenRole={(roleId: string) => events.push(`role:${roleId}`)}
        onOpenRecommended={() => events.push("recommended")}
        onStatusChange={() => {}}
        onOpenCompanyInfo={() => {}}
        onOpenLink={() => {}}
      />
    );
    await render(progress("all"));
    // How many sit at each stage. Harper's applications in the making have not been sent, so they are still 저장함.
    assert.deepEqual(
      all(".career-dots-stage").map((el) => [
        el.querySelector(".career-dots-stage-count")?.textContent,
        el.querySelector(".career-dots-stage-label")?.textContent,
      ]),
      [
        ["4", "저장함"],
        ["1", "지원함"],
        ["1", "진행 중"],
        [undefined, "완료"],
      ]
    );
    const itemOf = (title: string) => {
      const found = all(".career-dots-opp").find(
        (el) => el.querySelector(".career-dots-opp-title")?.textContent === title
      );
      assert.ok(found, title);
      return found;
    };
    const tag = (title: string) => itemOf(title).querySelector(".career-dots-status-tag");
    const track = (title: string) => tag(title)?.textContent ?? null;
    const said = (title: string) => itemOf(title).querySelector(".career-dots-progress-body")?.textContent ?? null;
    // What asks something of the person first; then Harper's application in the making; then the furthest along.
    assert.deepEqual(
      all(".career-dots-row-section").map((section) => ({
        heading: section.querySelector("h2")?.textContent,
        items: all(".career-dots-opp-title", section).map((el) => el.textContent),
      })),
      [
        { heading: "확인이 필요해요2", items: ["Asked", "Closing Soon"] },
        { heading: "전체", items: ["Running", "Interviewing", "Applied", "Just Saved"] },
      ]
    );
    const text = body().textContent ?? "";
    // What ended, and a saved posting that closed, wait under 완료.
    for (const gone of ["내 차례", "직접 지원했어요", "불합격", "서류 탈락", "Closed", "Put Away", "Gone Posting"])
      assert.ok(!text.includes(gone), gone);

    // Each item: a tag with where it stands now, what is happening, and the thing to do next beside 질문.
    assert.equal(track("Asked"), "지원 준비 2/3");
    assert.deepEqual(labels(itemOf("Asked").querySelector(".career-dots-opp-actions")!), ["답하기", "질문"]);
    assert.equal(said("Closing Soon"), "3일 뒤 마감");
    assert.equal(track("Closing Soon"), "저장함");
    assert.deepEqual(labels(itemOf("Closing Soon").querySelector(".career-dots-opp-actions")!), ["지원하기", "질문"]);
    const runningStep = tag("Running");
    assert.equal(runningStep?.textContent, "지원 준비 1/3");
    assert.equal(runningStep?.getAttribute("data-tone"), "working");
    assert.ok(runningStep?.hasAttribute("data-live"));
    assert.equal(track("Applied"), "지원함");
    assert.equal(tag("Applied")?.getAttribute("data-tone"), "positive");
    assert.equal(track("Interviewing"), "진행 중");
    assert.deepEqual(labels(itemOf("Applied").querySelector(".career-dots-opp-actions")!), ["질문"]);
    assert.equal(itemOf("Applied").querySelector(".career-dots-opp-company")?.textContent, "Example");

    // Behind ⋯ on a kept opportunity: the stages, where the person says what happened outside Harper.
    assert.deepEqual(
      (await menuOf(itemOf("Just Saved").querySelector('button[aria-label$="더 보기"]'))).items,
      ["저장함", "지원함", "진행 중", "완료", "종료"]
    );

    await press(itemOf("Just Saved").querySelector(".career-dots-opp-open"));
    await press(all("button", itemOf("Closing Soon")).find((el) => el.textContent === "지원하기"));
    await press(all(".career-dots-stage")[1]);
    assert.deepEqual(events, ["open:saved", "forward:closing", "stage:applied"]);

    // A stage filters the feed; pressing it again shows every stage.
    events.length = 0;
    // From an empty page: items leaving a list stay while they animate out, and jsdom never finishes the animation.
    await render(null);
    await render(progress("applied"));
    assert.equal(all(".career-dots-stage")[1].getAttribute("aria-pressed"), "true");
    assert.deepEqual(
      all(".career-dots-opp-title").map((el) => el.textContent),
      ["Applied"]
    );
    await press(all(".career-dots-stage")[1]);
    assert.deepEqual(events, ["stage:all"]);

    // ---- 완료: two tabs, 종료 first. 종료 holds what ended and what was put away earlier, both named 종료.
    await render(null);
    await render(progress("offer"));
    const doneTabs = body().querySelector(".career-dots-progress-done-tabs");
    assert.deepEqual(all('[role="tab"]', doneTabs!).map((el) => [el.textContent, el.getAttribute("aria-selected")]), [
      ["종료", "true"],
      ["만료된 공고", "false"],
    ]);
    assert.deepEqual(
      all(".career-dots-opp-title").map((el) => el.textContent),
      ["Closed", "Put Away"]
    );
    assert.equal(track("Closed"), "종료");
    assert.equal(track("Put Away"), "종료");
    assert.equal(tag("Closed")?.getAttribute("data-tone"), "ended");
    // 만료된 공고: the saved posting that closed.
    await press(all('[role="tab"]', doneTabs!)[1]);
    assert.ok(all(".career-dots-opp-title").some((el) => el.textContent === "Gone Posting"));

    // ---- 넘긴 기회: when and why it was passed, and one way to take it after all.
    events.length = 0;
    const passed = opportunity("passed", "Passed Role", {
      feedback: "negative",
      feedbackAt: iso(-4),
      savedStage: null,
      listPosition: "previous",
      feedbackReason: JSON.stringify({ customReason: "출퇴근이 멀어요", selectedOptions: [] }),
    });
    await render(
      <DotsPassedList
        items={[passed]}
        onOpenDetail={(item: CareerHistoryOpportunity) => events.push(`open:${item.id}`)}
        onSave={(item: CareerHistoryOpportunity) => events.push(`save:${item.id}`)}
        onRevert={(item: CareerHistoryOpportunity) => events.push(`revert:${item.id}`)}
      />
    );
    assert.deepEqual(rowStatus("Example · Passed Role"), ["넘김", "4일 전 · 출퇴근이 멀어요"]);
    await press(all("button", rowOf("Example · Passed Role")).find((el) => el.textContent === "저장"));
    assert.deepEqual(events, ["save:passed"]);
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
