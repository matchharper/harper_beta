import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import type { CareerSidebarContextValue } from "../CareerSidebarContext";
import type { CareerTalentDocument } from "../types";

const document = (patch: Partial<CareerTalentDocument> & Pick<CareerTalentDocument, "id" | "fileName">): CareerTalentDocument => ({
  kind: "document",
  storagePath: null,
  contentType: null,
  sizeBytes: null,
  isPublic: false,
  isPrimary: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  originType: null,
  originId: null,
  downloadUrl: null,
  ...patch,
});

const documents = [
  document({ id: "resume-1", fileName: "김하퍼 이력서", kind: "resume", originType: "harper_generated_resume" }),
  document({ id: "upload-1", fileName: "포트폴리오.pdf", storagePath: "files/portfolio.pdf", contentType: "application/pdf" }),
];

async function mountLibrary({ panel }: { panel: boolean }) {
  const dom = new JSDOM("<header id='bar'></header><div id='root'></div>", {
    url: "http://localhost/career/documents",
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
    "HTMLInputElement",
    "SVGElement",
    "Element",
    "Node",
    "MutationObserver",
    "Event",
    "CustomEvent",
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
  const network = mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network request");
  });
  // The auth client opens a cross-tab channel when it sees a browser; an open channel keeps the process alive.
  const broadcastChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, writable: true, value: undefined });
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query") as typeof import("@tanstack/react-query");
  const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { supabase } = await import("@/lib/supabase");
  const { CareerSidebarProvider } = await import("../CareerSidebarContext");
  const { CareerDotsPanelChromeContext } = await import("./CareerDotsPanelChrome");
  const { default: CareerDotsLibrary } = await import("./CareerDotsLibrary");
  if (broadcastChannel) Object.defineProperty(globalThis, "BroadcastChannel", broadcastChannel);
  const auth = mock.method(supabase.auth, "getSession", async () => ({ data: { session: null }, error: null }));

  const value: Partial<CareerSidebarContextValue> = {
    user: null,
    talentDocuments: documents,
    profileLinks: ["https://www.linkedin.com/in/harper"],
    savedProfileLinks: ["https://www.linkedin.com/in/harper"],
    profileSavePending: false,
    resumeFile: null,
    savedResumeDownloadUrl: null,
    savedResumeFileName: null,
    savedResumeStoragePath: null,
  };
  const bar = dom.window.document.getElementById("bar")!;
  const container = dom.window.document.getElementById("root")!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  const noop = () => undefined;
  await act(async () => {
    root.render(
      <RouterContext.Provider
        value={
          {
            pathname: "/career/documents",
            asPath: "/career/documents",
            query: {},
            replace: async () => true,
          } as never
        }
      >
        <QueryClientProvider client={client}>
          <MessagesProvider locale="ko">
            <CareerSidebarProvider value={value as CareerSidebarContextValue}>
              <CareerDotsPanelChromeContext.Provider value={panel ? { backTarget: null, actionsTarget: bar } : null}>
                <CareerDotsLibrary
                  connections={null}
                  hasUnsavedLinkChanges={false}
                  onAddDocument={noop}
                  onDeleteDocument={noop}
                  onEditDocument={noop}
                  onLinkedinRefresh={noop}
                  onOpenCallNote={noop}
                  onOpenDocument={noop}
                  onRenameDocument={noop}
                  onResumeReadFailure={noop}
                  onSaveLinks={async () => true}
                  onUploadComplete={noop}
                />
              </CareerDotsPanelChromeContext.Provider>
            </CareerSidebarProvider>
          </MessagesProvider>
        </QueryClientProvider>
      </RouterContext.Provider>
    );
  });
  const cardNames = (selector: string) =>
    [...container.querySelectorAll(`${selector} .career-dots-file-name`)].map((element) => element.textContent);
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
  return { dom, bar, container, cardNames, close };
}

test("in the desktop panel the library's tools sit in the panel bar and the library has no title of its own", async () => {
  const page = await mountLibrary({ panel: true });
  try {
    assert.equal(page.container.querySelector("h1"), null);
    assert.equal(page.container.querySelector(".career-dots-library-head"), null);
    assert.ok(page.bar.querySelector(".career-dots-library-tools [aria-label='정렬']"));
    assert.ok(page.bar.querySelector("input[type='search'], input"), "search is in the bar");
    assert.ok(
      [...page.bar.querySelectorAll("button")].some((button) => button.textContent?.includes("추가")),
      "추가 is in the bar"
    );
    assert.equal(page.container.querySelector(".career-dots-library-tools"), null);

    // Files and links only: the profile is a page of its own, not a card here.
    assert.deepEqual(page.cardNames(".career-dots-file"), ["김하퍼 이력서", "포트폴리오.pdf", "링크드인"]);

    const search = page.bar.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(page.dom.window.HTMLInputElement.prototype, "value")!.set!.call(search, "포트");
      search.dispatchEvent(new page.dom.window.Event("input", { bubbles: true }));
    });
    assert.deepEqual(page.cardNames(".career-dots-file"), ["포트폴리오.pdf"]);

    // 보기 is a menu of the two layouts; the chosen one carries the check.
    const viewMenu = async () => {
      await act(async () => {
        page.bar
          .querySelector("[aria-label='보기']")!
          .dispatchEvent(new page.dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return [...page.dom.window.document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    };
    await act(async () => (await viewMenu()).find((item) => item.textContent === "목록으로 보기")!.click());
    assert.deepEqual(page.cardNames(".career-dots-file-row"), ["포트폴리오.pdf"]);
    assert.deepEqual(
      (await viewMenu()).map((item) => [item.textContent, Boolean(item.querySelector("svg.lucide-check"))]),
      [
        ["카드로 보기", false],
        ["목록으로 보기", true],
      ]
    );
  } finally {
    await page.close();
  }
});

test("outside the panel the library keeps its own header with the title and the tools", async () => {
  const page = await mountLibrary({ panel: false });
  try {
    assert.equal(page.container.querySelector(".career-dots-library-head h1")?.textContent, "자료");
    assert.ok(page.container.querySelector(".career-dots-library-head .career-dots-library-tools"));
    assert.equal(page.bar.childElementCount, 0);
  } finally {
    await page.close();
  }
});
