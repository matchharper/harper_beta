import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { MessagesProvider } from "@/i18n/useMessage";
import type { CareerTalentDocument } from "@/components/career/types";
import { CareerSidebarProvider } from "@/components/career/CareerSidebarContext";
import CareerDocumentsSettingsSection from "./CareerDocumentsSettingsSection";

const router = { query: {}, isReady: true, pathname: "/career/documents", asPath: "/career/documents", basePath: "", route: "/career/documents",
  push: async () => true, replace: async () => true, reload() {}, back() {}, forward() {}, prefetch: async () => {}, beforePopState() {},
  isFallback: false, isPreview: false, isLocaleDomain: false, events: { on() {}, off() {}, emit() {} } } as unknown as NextRouter;

const document = (overrides: Partial<CareerTalentDocument>): CareerTalentDocument => ({
  id: "doc", kind: "document", fileName: "doc.pdf", storagePath: null, contentType: null, sizeBytes: null,
  isPublic: false, isPrimary: false, createdAt: "2026-12-01T11:18:45Z", updatedAt: "2026-12-01T11:18:45Z",
  originType: null, originId: null, downloadUrl: null, ...overrides,
});

test("documents Harper wrote open in the document view, like its generated resumes", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://matchharper.com/career/documents" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  const opened: string[] = [];
  const documents = [
    // 2026-12-01: a resume Harper wrote as Markdown, with no file and no content type.
    document({ id: "authored", fileName: "Hojin Kim – Resume (David AI, Research Engineer).pdf", originType: "harper_authored_document" }),
    document({ id: "generated", kind: "resume", fileName: "Hojin Kim – Resume.pdf", originType: "harper_generated_resume" }),
    document({ id: "nothing", fileName: "Nothing to open.pdf" }),
  ];
  const profile = {
    onResumeFileChange: () => {}, onSaveTalentProfile: async () => true, onUpdateTalentDocument: async () => true,
    profileSavePending: false, resumeFile: null, savedProfileLinks: [], savedResumeDownloadUrl: null,
    savedResumeFileName: null, savedResumeStoragePath: null,
  };
  try {
    await act(async () => root.render(
      <RouterContext.Provider value={router}><MessagesProvider locale="ko"><QueryClientProvider client={new QueryClient()}>
        <CareerSidebarProvider value={profile as any}>
          <CareerDocumentsSettingsSection documents={documents} onAddDocument={() => {}} onDeleteDocument={() => {}}
            onEditDocument={() => {}} onOpenCallNote={() => {}} onOpenDocument={item => opened.push(item.id)}
            onRenameDocument={() => {}} onUploadComplete={() => {}} />
        </CareerSidebarProvider>
      </QueryClientProvider></MessagesProvider></RouterContext.Provider>));
    for (const item of documents) {
      const card = dom.window.document.querySelector<HTMLElement>(`[aria-label="${item.fileName}"]`);
      if (item.id === "nothing") { assert.equal(card, null, "a document with nothing to open is not a link"); continue; }
      assert.ok(card, `${item.id} opens`);
      await act(async () => card.click());
    }
    assert.deepEqual(opened, ["authored", "generated"]);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
