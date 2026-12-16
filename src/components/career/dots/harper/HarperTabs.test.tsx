import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MessagesProvider } from "@/i18n/useMessage";
import { harperActivityDay } from "@/lib/career/harperActivity";
import type { CareerSchedule } from "@/lib/career/schedules/server";
import type { JournalListEntry } from "@/lib/career/workspace/adapters/journal";
import type { CareerSchedulesState } from "../../CareerAutomationSettingsSection";

// The schedule section reaches the Supabase client through the workspace nav, which needs these at import time.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";

async function setup() {
  // Created before the DOM exists, the Supabase client opens no cross-tab channel that would keep the test running.
  await import("@/lib/supabase");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost", pretendToBeVisual: true });
  dom.window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as never;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, DOMRect: dom.window.DOMRect,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent, sessionStorage: dom.window.sessionStorage, localStorage: dom.window.localStorage,
    MutationObserver: dom.window.MutationObserver, getComputedStyle: dom.window.getComputedStyle,
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0), cancelAnimationFrame: clearTimeout,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  return {
    doc: dom.window.document,
    render: (node: ReactNode) => act(async () => root.render(<MessagesProvider locale="ko">{node}</MessagesProvider>)),
    async teardown() {
      await act(async () => root.unmount());
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete (globalThis as Record<string, unknown>)[key];
      }
    },
  };
}

const schedule = (id: string, extra: Partial<CareerSchedule> = {}): CareerSchedule => ({
  id,
  talent_id: "talent",
  conversation_id: null,
  title: `작업 ${id}`,
  instruction: `${id}을 확인해요`,
  target_refs: {},
  timezone: "Asia/Seoul",
  next_run_at: "2099-01-05T00:00:00.000Z",
  recurrence: null,
  status: "active",
  revision: 1,
  directive_revision: 1,
  last_run_id: null,
  ...extra,
});

const schedulesState = (extra: Partial<CareerSchedulesState> = {}): CareerSchedulesState => ({
  schedules: [],
  total: 0,
  nextOffset: null,
  busy: null,
  error: "",
  loading: false,
  loadFailed: false,
  reload: async () => {},
  act: () => {},
  loadMore: async () => {},
  ...extra,
});

const texts = (doc: Document, selector: string) =>
  [...doc.querySelectorAll(selector)].map((node) => node.textContent?.trim());

test("예약된 작업 lists what waits by its next run, then what ended, and opens a row", async () => {
  const page = await setup();
  const { HarperScheduledTab } = await import("./HarperScheduledTab");
  const opened: string[] = [];
  let more = 0;
  try {
    await page.render(
      <HarperScheduledTab
        state={schedulesState({
          schedules: [
            schedule("later", { next_run_at: "2099-03-01T00:00:00.000Z" }),
            schedule("done", { status: "completed", next_run_at: null }),
            schedule("weekly", { interval_days: 7, next_run_at: "2099-01-02T00:00:00.000Z" }),
            schedule("paused", { status: "paused", next_run_at: "2099-01-03T00:00:00.000Z" }),
          ],
          total: 4,
        })}
        onOpen={(item) => opened.push(item.id)}
      />
    );
    assert.deepEqual(texts(page.doc, ".career-dots-harper-heading"), ["예약된 작업 3개", "종료된 작업"]);
    assert.deepEqual(texts(page.doc, ".career-dots-harper-row-title"), [
      "작업 weekly",
      "작업 paused",
      "작업 later",
      "작업 done",
    ]);
    const rows = [...page.doc.querySelectorAll("li")];
    // A repeating schedule says how often at the head of its detail; a paused or ended one is dimmed and says so.
    assert.equal(rows[0].querySelector(".career-dots-harper-row-note")?.textContent, "매주");
    assert.ok(rows[0].querySelector("time[datetime='2099-01-02T00:00:00.000Z']"));
    assert.equal(rows[0].hasAttribute("data-muted"), false);
    assert.equal(rows[1].querySelector(".career-dots-harper-row-aside")?.textContent, "일시 중지");
    assert.deepEqual(rows.map((row) => row.hasAttribute("data-muted")), [false, true, false, true]);
    assert.equal(rows[2].querySelector(".career-dots-harper-row-detail")?.textContent, "later을 확인해요");

    await act(async () => rows[1].querySelector("button")!.click());
    assert.deepEqual(opened, ["paused"]);

    // More pages to come: the heading stops counting, and the next page is asked for.
    await page.render(
      <HarperScheduledTab
        state={schedulesState({
          schedules: [schedule("one")],
          total: 40,
          nextOffset: 1,
          loadMore: async () => {
            more += 1;
          },
        })}
        onOpen={() => {}}
      />
    );
    assert.deepEqual(texts(page.doc, ".career-dots-harper-heading"), ["예약된 작업"]);
    await act(async () => page.doc.querySelector<HTMLButtonElement>(".career-dots-harper-more")!.click());
    assert.equal(more, 1);

    // Loading, nothing saved, and a list that did not load.
    await page.render(<HarperScheduledTab state={schedulesState({ loading: true })} onOpen={() => {}} />);
    assert.ok(page.doc.querySelector("[role=status]"));
    await page.render(<HarperScheduledTab state={schedulesState()} onOpen={() => {}} />);
    assert.equal(page.doc.querySelector(".career-dots-harper-empty")?.textContent, "예약된 작업이 없어요");
    await page.render(
      <HarperScheduledTab
        state={schedulesState({ error: "예약된 작업을 불러오지 못했어요.", loadFailed: true })}
        onOpen={() => {}}
      />
    );
    assert.ok(page.doc.querySelector("[role=alert]"));
    assert.equal(page.doc.querySelector(".career-dots-harper-empty"), null);
  } finally {
    await page.teardown();
  }
});

test("정리한 작업 groups entries under the day they record and opens one", async () => {
  const page = await setup();
  const { HarperNotesTab } = await import("./HarperNotesTab");
  const today = harperActivityDay(Date.now(), "Asia/Seoul");
  const entry = (id: string, day: string, content = ""): JournalListEntry => ({
    id,
    title: `기록 ${id}`,
    content,
    day,
    createdAt: `${day}T15:00:00.000Z`,
  });
  const journal = {
    entries: [
      entry("c", today, "지원하기로 했다(message:509).\n\n멈춘 자리: 포트폴리오를 기다린다."),
      entry("b", today),
      entry("a", "2020-03-02"),
    ],
    total: 3,
    hasMore: false,
    loading: false,
    loadingMore: false,
    error: "",
    reload: () => undefined,
    loadMore: () => undefined,
  };
  const opened: string[] = [];
  try {
    await page.render(<HarperNotesTab journal={journal} onOpen={(item) => opened.push(item.id)} />);
    assert.deepEqual(texts(page.doc, ".career-dots-harper-heading"), ["오늘", "2020년 3월 2일"]);
    assert.deepEqual(
      [...page.doc.querySelectorAll(".career-dots-harper-list")].map((list) => list.children.length),
      [2, 1]
    );
    // The preview is the entry on one line, without the message ids Harper keeps for itself.
    assert.equal(
      page.doc.querySelector(".career-dots-harper-row-detail")?.textContent,
      "지원하기로 했다. 멈춘 자리: 포트폴리오를 기다린다."
    );
    await act(async () => page.doc.querySelectorAll("button")[2].click());
    assert.deepEqual(opened, ["a"]);

    await page.render(<HarperNotesTab journal={{ ...journal, entries: [] }} onOpen={() => {}} />);
    assert.equal(page.doc.querySelector(".career-dots-harper-empty")?.textContent, "아직 정리한 작업이 없어요");
  } finally {
    await page.teardown();
  }
});
