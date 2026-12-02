import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { CareerHistoryOpportunity } from "@/components/career/types";
import { MessagesProvider } from "@/i18n/useMessage";
import { appendCareerOpportunityMentionMetadata } from "@/lib/career/opportunityMentionText";
import { OpportunityType } from "@/lib/opportunityType";
import type { FetchWithAuth } from "./useCareerApi";
import { useCareerHistoryState } from "./useCareerHistoryState";

const opportunity: CareerHistoryOpportunity = {
  clickedAt: null,
  companyDescription: null,
  companyHomepageUrl: null,
  companyLinkedinUrl: null,
  companyLogoUrl: null,
  companyName: "Example",
  description: null,
  employmentTypes: [],
  externalJdUrl: "https://example.com/jobs/1",
  feedback: null,
  feedbackAt: null,
  feedbackReason: null,
  href: "https://example.com/jobs/1",
  id: "opportunity-1",
  isAccepted: false,
  isInternal: false,
  kind: "recommendation",
  location: null,
  opportunityType: OpportunityType.ExternalJd,
  postedAt: null,
  recommendedAt: "2026-09-17T00:00:00.000Z",
  recommendationReasons: [],
  roleId: "role-1",
  savedStage: null,
  sourceJobId: null,
  sourceProvider: null,
  sourceType: "external",
  status: "recommended",
  title: "Product Engineer",
  viewedAt: null,
  workMode: null,
};

for (const scenario of [
  "undo cancels feedback before commit",
  "elapsed undo window commits feedback",
] as const) {
  test(scenario, async () => {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/career",
    });
    const previousDocument = Object.getOwnPropertyDescriptor(
      globalThis,
      "document"
    );
    const previousCustomEvent = Object.getOwnPropertyDescriptor(
      globalThis,
      "CustomEvent"
    );
    const previousEvent = Object.getOwnPropertyDescriptor(globalThis, "Event");
    const previousWindow = Object.getOwnPropertyDescriptor(
      globalThis,
      "window"
    );
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: dom.window.document,
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: dom.window,
    });
    Object.defineProperty(globalThis, "Event", {
      configurable: true,
      value: dom.window.Event,
    });
    Object.defineProperty(globalThis, "CustomEvent", {
      configurable: true,
      value: dom.window.CustomEvent,
    });

    const actEnvironment = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

    let resolveFeedbackPatch!: (response: Response) => void;
    const feedbackPatch = new Promise<Response>((resolve) => {
      resolveFeedbackPatch = resolve;
    });
    let markPatchRequested!: () => void;
    const patchRequested = new Promise<void>((resolve) => {
      markPatchRequested = resolve;
    });
    // Harper follows up from the server inbox; the browser sends nothing after the PATCH.
    let otherRequestCount = 0;
    let feedbackPatchCount = 0;
    let resolveCommit!: (commit: boolean) => void;
    const commitDecision = new Promise<boolean>((resolve) => {
      resolveCommit = resolve;
    });
    const fetchWithAuth: FetchWithAuth = async (url, init) => {
      if (url === "/api/talent/opportunities" && init?.method === "PATCH") {
        feedbackPatchCount += 1;
        markPatchRequested();
        return feedbackPatch;
      }
      otherRequestCount += 1;
      throw new Error(`Unexpected request: ${url}`);
    };

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // The chat note shows on the click and the saved one takes its place.
    const notes: string[] = [];
    const savedNote = {
      id: 77,
      role: "user",
      content: "Product Engineer at Example 저장함",
      messageType: "opportunity_feedback_note",
      createdAt: "2026-09-17T00:00:01.000Z",
    };
    const hookRef: {
      current: ReturnType<typeof useCareerHistoryState> | null;
    } = { current: null };
    const Harness = () => {
      hookRef.current = useCareerHistoryState({
        autoLoad: false,
        conversationId: "conversation-1",
        enabled: false,
        fetchWithAuth,
        onHistoryActionPendingUserMessage: (pending) => {
          notes.push(`pending:${pending.messageType}:${pending.content}`);
          return (message) => notes.push(`saved:${message?.id ?? "none"}`);
        },
        onHistoryActionUserMessage: (message) => notes.push(`appended:${message.id}`),
        initialSessionPage: {
          counts: null,
          items: [opportunity],
          nextOffset: null,
        },
        userId: "user-1",
      });
      return null;
    };
    const container = dom.window.document.createElement("div");
    dom.window.document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <MessagesProvider locale="ko">
              <Harness />
            </MessagesProvider>
          </QueryClientProvider>
        );
      });
      assert.ok(hookRef.current);

      let updatePromise: Promise<boolean | void> | undefined;
      await act(async () => {
        updatePromise = hookRef.current?.onUpdateHistoryOpportunityFeedback(
          opportunity.id,
          "positive",
          { beforeCommit: () => commitDecision, promptImmediately: true }
        );
      });

      {
        assert.equal(feedbackPatchCount, 0);
        assert.equal(
          hookRef.current?.historyOpportunityById.get(opportunity.id)?.feedback,
          "positive"
        );
        assert.equal(hookRef.current?.historyOpportunityCounts.saved, 1);
        if (scenario === "undo cancels feedback before commit") {
          await act(async () => {
            resolveCommit(false);
            assert.equal(await updatePromise, false);
          });
          assert.equal(
            hookRef.current?.historyOpportunityById.get(opportunity.id)
              ?.feedback,
            null
          );
          assert.equal(hookRef.current?.historyOpportunityCounts.new, 1);
          assert.equal(hookRef.current?.historyOpportunityCounts.saved, 0);
          assert.deepEqual(hookRef.current?.historyUpdatingOpportunityIds, []);
          assert.equal(feedbackPatchCount, 0);
          assert.equal(otherRequestCount, 0);
          assert.deepEqual(notes, []);
          return;
        }
        await act(async () => {
          resolveCommit(true);
          await patchRequested;
        });
        assert.equal(feedbackPatchCount, 1);
        // No source prefix; the opportunity name links to its detail page.
        assert.deepEqual(notes, [
          `pending:opportunity_feedback_note:${appendCareerOpportunityMentionMetadata(
            "Product Engineer at Example 저장함",
            [{ label: "Product Engineer at Example", roleId: "role-1" }]
          )}`,
        ]);
      }

      await act(async () => {
        resolveFeedbackPatch(
          Response.json({
            assistantMessage: null,
            historyShouldRefresh: false,
            opportunity: {
              ...opportunity,
              feedback: "positive",
              feedbackAt: "2026-09-17T00:00:01.000Z",
              savedStage: "saved",
            },
            opportunityDiscoveryQueued: false,
            userMessage: savedNote,
          })
        );
        await updatePromise;
      });
      assert.deepEqual(notes.slice(1), ["saved:77"]);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      assert.equal(otherRequestCount, 0);
    } finally {
      await act(async () => root.unmount());
      queryClient.clear();
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
      if (previousDocument) {
        Object.defineProperty(globalThis, "document", previousDocument);
      } else {
        Reflect.deleteProperty(globalThis, "document");
      }
      if (previousWindow) {
        Object.defineProperty(globalThis, "window", previousWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
      if (previousEvent) {
        Object.defineProperty(globalThis, "Event", previousEvent);
      } else {
        Reflect.deleteProperty(globalThis, "Event");
      }
      if (previousCustomEvent) {
        Object.defineProperty(globalThis, "CustomEvent", previousCustomEvent);
      } else {
        Reflect.deleteProperty(globalThis, "CustomEvent");
      }
      dom.window.close();
    }
  });
}

test("saved board recovers an exhausted page after cache loss and keeps it through session hydration", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  const previous = new Map(["window", "document", "Event", "CustomEvent", "IS_REACT_ACT_ENVIRONMENT"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    Event: { configurable: true, value: dom.window.Event },
    CustomEvent: { configurable: true, value: dom.window.CustomEvent },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, writable: true, value: true },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const saved = { ...opportunity, feedback: "positive" as const, savedStage: "saved" as const };
  let requests = 0;
  let hook!: ReturnType<typeof useCareerHistoryState>;
  const fetchWithAuth: FetchWithAuth = async (url) => {
    if (url.includes("summary=true")) return Response.json({ counts: { total: 1, new: 0, saved: 1, archived: 0, newInternal: 0, newExternalUnread: 0, savedStages: { saved: 1, applied: 0, connected: 0, offer: 0, closed: 0, hidden: 0 } } });
    requests += 1;
    return Response.json({ savedStagePages: { saved: { items: [saved], nextOffset: null } } });
  };
  function Harness() {
    hook = useCareerHistoryState({ autoLoad: false, conversationId: null, enabled: true, userId: "fixture", fetchWithAuth });
    return null;
  }
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MessagesProvider locale="ko"><Harness /></MessagesProvider></QueryClientProvider>));
    await act(async () => { await hook.loadSavedStageHistoryOpportunityPages(["saved"]); });
    await settle();
    assert.equal(hook.historyOpportunities.length, 1);
    await act(async () => hook.hydrateHistoryOpportunities([], null));
    await settle();
    assert.equal(hook.historyOpportunities[0]?.id, saved.id, "session hydration preserves the saved card");
    await act(async () => client.setQueriesData({ queryKey: ["career-history-opportunities"] }, { pages: [{ items: [], nextOffset: null, counts: null }], pageParams: [0] }));
    await settle();
    assert.equal(hook.historyOpportunities.length, 0);
    await act(async () => { await hook.loadSavedStageHistoryOpportunityPages(["saved"]); });
    await settle();
    assert.equal(requests, 2, "the automatic batch path must reload even after its cursor was exhausted");
    assert.equal(hook.historyOpportunities[0]?.id, saved.id);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});

for (const succeeds of [true, false]) {
  test(`saving a current opportunity ${succeeds ? "commits without chat or list reload" : "restores the new card on failure"}`, async () => {
    const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
    const previous = new Map(["window", "document", "Event", "CustomEvent", "IS_REACT_ACT_ENVIRONMENT"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: dom.window },
      document: { configurable: true, value: dom.window.document },
      Event: { configurable: true, value: dom.window.Event },
      CustomEvent: { configurable: true, value: dom.window.CustomEvent },
      IS_REACT_ACT_ENVIRONMENT: { configurable: true, writable: true, value: true },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRoot(dom.window.document.getElementById("root")!);
    const current = { ...opportunity, listPosition: "current" as const };
    const requests: unknown[] = [];
    let resolvePatch!: (response: Response) => void;
    const patch = new Promise<Response>(resolve => { resolvePatch = resolve; });
    let hook!: ReturnType<typeof useCareerHistoryState>;
    const fetchWithAuth: FetchWithAuth = async (url, init) => {
      assert.equal(url, "/api/talent/opportunities");
      assert.equal(init?.method, "PATCH");
      requests.push(JSON.parse(String(init?.body)));
      return patch;
    };
    function Harness() {
      hook = useCareerHistoryState({ autoLoad: false, conversationId: "conversation-1", enabled: false, userId: "fixture", fetchWithAuth,
        initialSessionPage: { counts: null, items: [current], nextOffset: null } });
      return null;
    }
    try {
      await act(async () => root.render(<QueryClientProvider client={client}><MessagesProvider locale="ko"><Harness /></MessagesProvider></QueryClientProvider>));
      let result!: Promise<boolean>;
      await act(async () => { result = hook.onUpdateHistoryOpportunitySavedStage(current.id, "saved", current); });
      assert.equal(hook.historyOpportunityCounts.new, 0);
      assert.equal(hook.historyOpportunityCounts.saved, 1);
      assert.equal(requests.length, 1);
      assert.deepEqual(requests[0], { action: "feedback", feedback: "positive", opportunityId: current.id, savedStage: "saved", locale: "ko" });
      await act(async () => {
        resolvePatch(succeeds ? Response.json({ opportunity: { ...current, feedback: "positive", savedStage: "saved" } }) : Response.json({ error: "save failed" }, { status: 500 }));
        assert.equal(await result, succeeds);
      });
      assert.equal(requests.length, 1, "saving never waits for a conversation or full list reload");
      assert.equal(hook.historyOpportunityCounts.new, succeeds ? 0 : 1);
      assert.equal(hook.historyOpportunityCounts.saved, succeeds ? 1 : 0);
      assert.equal(hook.historyOpportunities[0]?.feedback, succeeds ? "positive" : null);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
      dom.window.close();
    }
  });
}

test("an initial history request failure settles loading and exposes its error", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  const previous = new Map(["window", "document", "Event", "CustomEvent", "IS_REACT_ACT_ENVIRONMENT"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    Event: { configurable: true, value: dom.window.Event },
    CustomEvent: { configurable: true, value: dom.window.CustomEvent },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, writable: true, value: true },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  let hook!: ReturnType<typeof useCareerHistoryState>;
  const fetchWithAuth: FetchWithAuth = async () => Response.json({ error: "History query failed" }, { status: 500 });
  function Harness() {
    hook = useCareerHistoryState({ conversationId: null, enabled: true, userId: "fixture", fetchWithAuth });
    return null;
  }
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MessagesProvider locale="ko"><Harness /></MessagesProvider></QueryClientProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(hook.historyInitialLoading, false);
    assert.equal(hook.historyLoaded, true);
    assert.equal(hook.historyUpdateError, "History query failed");
    assert.equal(hook.historyOpportunities.length, 0);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
