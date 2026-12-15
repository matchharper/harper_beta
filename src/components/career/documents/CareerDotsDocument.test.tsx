import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import type { CareerDocumentContent } from "@/hooks/career/useCareerDocumentContent";
import type { ResumeContent } from "@/lib/resumes/schema";

const resume: ResumeContent = {
  language: "ko",
  basics: { name: "김하퍼", email: "harper@example.com" },
  experience: [
    {
      id: "exp-1",
      title: "백엔드 엔지니어",
      organization: "토스",
      period: "2021 - 현재",
      bullets: ["정산 시스템 운영", "결제 API 설계"],
    },
  ],
  skills: [{ id: "skill-1", title: "언어", items: ["Kotlin", "Java"] }],
};

const resumeDocument = (revision: number, content: ResumeContent): CareerDocumentContent => ({
  documentId: "doc-1",
  fileName: "김하퍼 이력서",
  kind: "resume",
  updatedAt: `2026-12-13T0${revision}:00:00.000Z`,
  revision,
  format: "resume",
  resume: content,
  renderVersion: "fixture",
});

const authoredDocument = (revision: number, content: string): CareerDocumentContent => ({
  documentId: "doc-2",
  fileName: "지원 동기",
  kind: "document",
  originType: "harper_authored_document",
  updatedAt: `2026-12-13T0${revision}:00:00.000Z`,
  revision,
  format: "authored",
  content,
  documentHtml: "<p>fixture</p>",
  renderVersion: "fixture",
});

async function mountPage() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/career/documents", pretendToBeVisual: true });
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
    "FocusEvent",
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
  const network = mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network request");
  });
  // The auth client behind the page's requests opens a cross-tab channel when it sees a browser, and an open
  // channel keeps the test process from exiting. Nothing here signs in, so it loads without one.
  const broadcastChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, writable: true, value: undefined });
  const { createRoot } = await import("react-dom/client");
  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { CareerDotsDocument } = await import("./CareerDotsDocument");
  if (broadcastChannel) Object.defineProperty(globalThis, "BroadcastChannel", broadcastChannel);
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const show = (content: CareerDocumentContent | undefined, fresh = true) =>
    act(async () => {
      root.render(
        <MessagesProvider locale="ko">
          <CareerDotsDocument
            back={null}
            title={content?.fileName ?? "문서"}
            content={content}
            fresh={fresh}
            loadFailed={false}
            previewFailed={false}
            downloading={false}
            onRetry={() => undefined}
            onPreviewError={() => undefined}
            onDownloadPdf={() => undefined}
            onCopy={() => undefined}
            onExportMarkdown={() => undefined}
            onReload={async () => content}
          />
        </MessagesProvider>
      );
    });
  const flashed = () => [...container.querySelectorAll("[data-flash]")].map((element) => element.textContent);
  const close = async () => {
    await act(async () => root.unmount());
    network.mock.restore();
    if (cssLoader) require.extensions[".css"] = cssLoader;
    else delete require.extensions[".css"];
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  return { container, show, flashed, network, close };
}

const rewritten = (change: (draft: ResumeContent) => void) => {
  const draft = structuredClone(resume);
  change(draft);
  return draft;
};

test("a resume opens as an outline, with the PDF preview loaded only when chosen", async () => {
  const page = await mountPage();
  try {
    await page.show(undefined, false);
    assert.equal(page.container.querySelector("h1")?.textContent, "문서");
    assert.ok(page.container.querySelector("[role='status'][aria-busy='true']"), "skeleton while the content loads");

    await page.show(resumeDocument(1, resume));
    assert.equal(page.container.querySelector("h1")?.textContent, "김하퍼 이력서");
    assert.equal(page.container.querySelector(".career-dots-resume h2")?.textContent, "김하퍼");
    assert.deepEqual(
      [...page.container.querySelectorAll(".career-dots-resume h3")].map((heading) => heading.textContent),
      ["경력", "기술"]
    );
    assert.equal(page.container.querySelector(".career-dots-resume h4")?.textContent, "토스");
    assert.equal(page.container.querySelector("iframe"), null);
    assert.equal(page.network.mock.callCount(), 0, "the outline loads nothing");
    assert.deepEqual(page.flashed(), [], "nothing is marked on the first load");
    assert.match(page.container.querySelector(".career-dots-doc-meta")?.textContent ?? "", /^이력서.*수정$/);

    const tabs = [...page.container.querySelectorAll<HTMLButtonElement>("[role='tab']")];
    assert.deepEqual(tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected")]), [
      ["문서", "true"],
      ["PDF 미리보기", "false"],
    ]);
    await act(async () => tabs[1].click());
    assert.equal(page.container.querySelector(".career-dots-resume"), null);
    assert.ok(page.container.querySelector(".career-dots-doc-preview"), "the PDF preview takes the outline's place");
    assert.ok(page.network.mock.callCount() > 0, "the preview asks for its assets once it is chosen");
  } finally {
    await page.close();
  }
});

test("a revision that arrives while the page is open marks what changed and says so, then settles", async () => {
  const page = await mountPage();
  try {
    await page.show(resumeDocument(1, resume));
    assert.equal(page.container.querySelector(".career-dots-doc-changed"), null);

    // The same revision read again (a poll with nothing new) changes nothing.
    await page.show(resumeDocument(1, resume));
    assert.deepEqual(page.flashed(), []);

    await page.show(
      resumeDocument(
        2,
        rewritten((draft) => {
          draft.experience![0].bullets![0] = "초당 2천 건 정산 시스템 운영";
          draft.skills![0].items.push("Go");
        })
      )
    );
    assert.deepEqual(page.flashed(), ["초당 2천 건 정산 시스템 운영", "언어Kotlin, Java, Go"]);
    assert.equal(page.container.querySelector(".career-dots-doc-changed")?.textContent, "방금 수정됨");
    const phase = page.container.querySelector("[data-flash]")?.getAttribute("data-flash");

    // A second change before the first has settled plays again: the mark flips.
    await page.show(
      resumeDocument(
        3,
        rewritten((draft) => {
          draft.experience![0].bullets![0] = "초당 3천 건 정산 시스템 운영";
          draft.skills![0].items.push("Go");
        })
      )
    );
    assert.deepEqual(page.flashed(), ["초당 3천 건 정산 시스템 운영"]);
    assert.notEqual(page.container.querySelector("[data-flash]")?.getAttribute("data-flash"), phase);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 4_200));
    });
    assert.deepEqual(page.flashed(), []);
    assert.equal(page.container.querySelector(".career-dots-doc-changed"), null);
    assert.match(page.container.querySelector(".career-dots-doc-meta")?.textContent ?? "", /수정$/);
  } finally {
    await page.close();
  }
});

test("content kept from an earlier visit is replaced without marks by the first read of this visit", async () => {
  const page = await mountPage();
  try {
    await page.show(resumeDocument(1, resume), false);
    await page.show(
      resumeDocument(
        2,
        rewritten((draft) => {
          draft.basics.name = "김하퍼 (Harper Kim)";
        })
      )
    );
    assert.equal(page.container.querySelector(".career-dots-resume h2")?.textContent, "김하퍼 (Harper Kim)");
    assert.deepEqual(page.flashed(), []);
    assert.equal(page.container.querySelector(".career-dots-doc-changed"), null);
  } finally {
    await page.close();
  }
});

test("a document Harper wrote shows its Markdown and marks the blocks rewritten while open", async () => {
  const page = await mountPage();
  try {
    await page.show(authoredDocument(1, "# 지원 동기\n\n결제 인프라를 5년간 운영했습니다.\n\n감사합니다."));
    assert.equal(page.container.querySelector(".career-dots-doc-markdown h1")?.textContent, "지원 동기");
    assert.equal(page.container.querySelector("iframe"), null);
    assert.deepEqual(page.flashed(), []);

    await page.show(
      authoredDocument(
        2,
        "# 지원 동기\n\n토스의 정산 문제에 끌렸습니다.\n\n결제 인프라를 5년간 운영했습니다.\n\n감사합니다."
      )
    );
    assert.deepEqual(page.flashed(), ["토스의 정산 문제에 끌렸습니다."]);
    assert.equal(page.container.querySelector(".career-dots-doc-changed")?.textContent, "방금 수정됨");
  } finally {
    await page.close();
  }
});

test("the person edits a block of a document Harper wrote where it is read, and the edit goes to be saved", async () => {
  const page = await mountPage();
  try {
    await page.show(authoredDocument(1, "# 지원 동기\n\n결제 인프라를 5년간 운영했습니다.\n\n(여기 이력 추가)"));
    const blocks = [...page.container.querySelectorAll<HTMLElement>(".career-dots-doc-block")];
    assert.deepEqual(blocks.map((block) => block.textContent), ["지원 동기", "결제 인프라를 5년간 운영했습니다.", "(여기 이력 추가)"]);

    await act(async () => blocks[1].click());
    const input = page.container.querySelector<HTMLTextAreaElement>(".career-dots-doc-block-input");
    assert.equal(input?.value, "결제 인프라를 5년간 운영했습니다.");

    // Typing waits a moment before it saves; leaving the block saves at once.
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "결제 인프라를 6년간 운영했습니다.");
      input!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => {
      input!.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
    });
    assert.equal(page.container.querySelector(".career-dots-doc-block-input"), null);
    // No one is signed in here, so the save is refused, and the page says so rather than keeping unsaved text.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    assert.match(page.container.querySelector(".career-dots-doc-meta")?.textContent ?? "", /저장하지 못했어요/);
  } finally {
    await page.close();
  }
});

test("a resume kept only as a PDF says so and shows the PDF in place when asked", async () => {
  const page = await mountPage();
  try {
    const legacy: CareerDocumentContent = {
      documentId: "doc-3",
      fileName: "예전 이력서.pdf",
      kind: "resume",
      updatedAt: "2026-11-01T00:00:00.000Z",
      revision: 1,
      format: "pdf",
      previewUrl: "https://files.example.com/preview?token=first",
      downloadUrl: "https://files.example.com/download?token=first",
    };
    await page.show(legacy);
    assert.equal(page.container.querySelector("iframe"), null);
    assert.equal(page.container.querySelector("[role='tab']"), null, "no outline to switch to");
    const open = [...page.container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "PDF 보기"
    );
    assert.ok(open);
    await act(async () => open.click());
    const address = page.container.querySelector("iframe")?.getAttribute("src");
    assert.equal(address, "https://files.example.com/preview?token=first#view=FitH&navpanes=0");

    // A later read signs new addresses; the open frame keeps the one it was opened with.
    await page.show({ ...legacy, previewUrl: "https://files.example.com/preview?token=second" });
    assert.equal(page.container.querySelector("iframe")?.getAttribute("src"), address);
    assert.equal(page.container.querySelector(".career-dots-doc-changed"), null);
  } finally {
    await page.close();
  }
});
