import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import type { CareerOpenFormsSnapshot } from "@/hooks/career/useCareerOpenForms";
import type { ResumeContent } from "@/lib/resumes/schema";

const idle: CareerOpenFormsSnapshot = { completionCursor: null, forms: [], latestMessageId: null, pending: 0 };
const working: CareerOpenFormsSnapshot = { ...idle, pending: 1, canStop: true, activities: [{ id: "run-1", logs: [] }] };

const resume = (bullet: string): ResumeContent => ({
  language: "ko",
  basics: { name: "김하퍼" },
  experience: [{ id: "exp-1", title: "백엔드 엔지니어", organization: "토스", bullets: [bullet, "결제 API 설계"] }],
});

async function mountDetail() {
  const dom = new JSDOM("<header><div id='back'></div><div id='actions'></div></header><div id='root'></div>", {
    url: "http://localhost/career/documents?documentId=doc-1",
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
    "HTMLIFrameElement",
    "SVGElement",
    "Element",
    "Node",
    "MutationObserver",
    "Event",
    "CustomEvent",
    "MessageEvent",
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
  // The auth client opens a cross-tab channel when it sees a browser; an open channel keeps the process alive.
  const broadcastChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, writable: true, value: undefined });
  const { createRoot } = await import("react-dom/client");
  // Loaded after the window exists (a server never polls) and through require, so it is the copy the page uses.
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query") as typeof import("@tanstack/react-query");
  const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { supabase } = await import("@/lib/supabase");
  const { RESUME_RENDER_VERSION } = await import("@/lib/resumes/template");
  const { CareerOpenFormsSnapshotContext } = await import("@/hooks/career/useCareerOpenForms");
  const { CareerDotsPanelChromeContext } = await import("../dots/CareerDotsPanelChrome");
  const { CareerDotsSkinContext } = await import("../dots/CareerDotsSkin");
  const { CareerDocumentDetail } = await import("./CareerDocumentDetail");
  if (broadcastChannel) Object.defineProperty(globalThis, "BroadcastChannel", broadcastChannel);

  const auth = mock.method(supabase.auth, "getSession", async () => ({
    data: { session: { access_token: "fixture" } },
    error: null,
  }) as never);
  const server = { revision: 1, bullet: "정산 시스템 운영" };
  const reads: string[] = [];
  const network = mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/talent/documents/doc-1/content")) {
      reads.push(url);
      return new Response(
        JSON.stringify({
          documentId: "doc-1",
          fileName: "김하퍼 이력서",
          kind: "resume",
          updatedAt: `2026-12-13T0${server.revision}:00:00.000Z`,
          revision: server.revision,
          format: "resume",
          resume: resume(server.bullet),
          renderVersion: RESUME_RENDER_VERSION,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url === "/api/logs") return new Response("{}", { status: 200 });
    if (url.startsWith("/api/resume-assets/")) return new Response("", { status: 200 });
    throw new Error(`Unexpected network request: ${url}`);
  });

  const backTarget = dom.window.document.getElementById("back")!;
  const actionsTarget = dom.window.document.getElementById("actions")!;
  const container = dom.window.document.getElementById("root")!;
  const client = new QueryClient();
  const root = createRoot(container);
  const backs: string[] = [];
  const show = ({ dots, work }: { dots: boolean; work: CareerOpenFormsSnapshot }) =>
    act(async () => {
      root.render(
        <RouterContext.Provider
          value={{ pathname: "/career/documents", asPath: "/career/documents", query: {}, back: () => backs.push("history") } as never}
        >
          <QueryClientProvider client={client}>
            <MessagesProvider locale="ko">
              <CareerOpenFormsSnapshotContext.Provider value={work}>
                <CareerDotsSkinContext.Provider value={dots}>
                  <CareerDotsPanelChromeContext.Provider value={dots ? { backTarget, actionsTarget } : null}>
                    <CareerDocumentDetail
                      document={{ id: "doc-1", title: "김하퍼 이력서" }}
                      onBack={() => backs.push("list")}
                    />
                  </CareerDotsPanelChromeContext.Provider>
                </CareerDotsSkinContext.Provider>
              </CareerOpenFormsSnapshotContext.Provider>
            </MessagesProvider>
          </QueryClientProvider>
        </RouterContext.Provider>
      );
    });
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  const close = async () => {
    await act(async () => root.unmount());
    client.clear();
    auth.mock.restore();
    network.mock.restore();
    if (cssLoader) require.extensions[".css"] = cssLoader;
    else delete require.extensions[".css"];
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  return { container, backTarget, actionsTarget, server, reads, backs, show, wait, close };
}

test("theme B: one way back in the panel bar, and Harper's change shows up on the open resume while it works", async () => {
  const page = await mountDetail();
  try {
    await page.show({ dots: true, work: idle });
    await page.wait(50);

    // The panel bar holds the only way back and the page's tools; the page itself has no trail.
    assert.equal(page.container.querySelector("nav"), null);
    const back = page.backTarget.querySelector("button");
    assert.equal(back?.textContent, "자료");
    await act(async () => back!.click());
    assert.deepEqual(page.backs, ["list"]);
    assert.deepEqual(
      [...page.actionsTarget.querySelectorAll("button")].map((button) => button.textContent),
      ["문서", "PDF 미리보기", "PDF 다운로드"]
    );
    assert.equal(page.container.querySelector("h1")?.textContent, "김하퍼 이력서");
    assert.equal(page.container.querySelector(".career-dots-resume h2")?.textContent, "김하퍼");
    assert.equal(page.container.querySelector("iframe"), null);
    assert.deepEqual(page.reads, ["/api/talent/documents/doc-1/content"]);

    // Harper starts a reply and saves a new revision; the page picks it up at its next four-second read.
    await page.show({ dots: true, work: working });
    page.server.revision = 2;
    page.server.bullet = "초당 2천 건 정산 시스템 운영";
    await page.wait(4_300);
    assert.deepEqual(page.reads.slice(1), ["/api/talent/documents/doc-1/content?refresh=1"]);
    assert.deepEqual(
      [...page.container.querySelectorAll("[data-flash]")].map((element) => element.textContent),
      ["초당 2천 건 정산 시스템 운영"]
    );
    assert.equal(page.container.querySelector(".career-dots-doc-changed")?.textContent, "방금 수정됨");

    // The reply ends: one more read, with nothing new to mark.
    await page.show({ dots: true, work: idle });
    await page.wait(50);
    assert.equal(page.reads.length, 3);
    assert.deepEqual(
      [...page.container.querySelectorAll("[data-flash]")].map((element) => element.textContent),
      ["초당 2천 건 정산 시스템 운영"]
    );
  } finally {
    await page.close();
  }
});

test("theme A keeps its trail and opens the resume as the PDF preview", async () => {
  const page = await mountDetail();
  try {
    await page.show({ dots: false, work: idle });
    await page.wait(50);
    const trail = page.container.querySelector("nav");
    assert.equal(trail?.querySelector("button")?.textContent, "문서");
    await act(async () => trail!.querySelector("button")!.click());
    assert.deepEqual(page.backs, ["list"]);
    assert.equal(page.backTarget.childElementCount, 0);
    assert.equal(page.actionsTarget.childElementCount, 0);
    assert.equal(page.container.querySelector(".career-dots-resume"), null);
    assert.ok(page.container.querySelector("[aria-busy='true'] iframe"), "the PDF preview is being prepared");
    assert.ok(
      [...page.container.querySelectorAll("button")].some((button) => button.textContent === "PDF 다운로드")
    );
  } finally {
    await page.close();
  }
});
