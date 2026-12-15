import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import React, { act } from "react";
import { JSDOM } from "jsdom";

type Reading = ReturnType<typeof import("./useCareerDocumentContent").useCareerDocumentContent>;

async function mountReader(respond: () => Response) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/career/documents", pretendToBeVisual: true });
  const names = ["window", "document", "navigator", "Event", "CustomEvent", "IS_REACT_ACT_ENVIRONMENT"];
  const previous = names.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const key of names)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: key === "IS_REACT_ACT_ENVIRONMENT" ? true : (dom.window as unknown as Record<string, unknown>)[key],
    });
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "fixture";
  // The auth client opens a cross-tab channel when it sees a browser; an open channel keeps the process alive.
  const broadcastChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, writable: true, value: undefined });
  const { createRoot } = await import("react-dom/client");
  // The query library decides at load whether it runs in a browser (a server never polls), so it loads after the
  // window exists, and through require so it is the copy the hook itself uses.
  const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)(
    "@tanstack/react-query"
  ) as typeof import("@tanstack/react-query");
  const { supabase } = await import("@/lib/supabase");
  const { useCareerDocumentContent } = await import("./useCareerDocumentContent");
  if (broadcastChannel) Object.defineProperty(globalThis, "BroadcastChannel", broadcastChannel);

  const auth = mock.method(supabase.auth, "getSession", async () => ({
    data: { session: { access_token: "fixture" } },
    error: null,
  }) as never);
  const requests: string[] = [];
  const network = mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return respond();
  });
  const client = new QueryClient();
  const root = createRoot(dom.window.document.getElementById("root")!);
  const reading: { current: Reading | null } = { current: null };
  const Probe = ({ live, updatedAt }: { live: boolean; updatedAt?: string }) => {
    reading.current = useCareerDocumentContent({ documentId: "doc-1", live, updatedAt });
    return null;
  };
  const show = (live: boolean, updatedAt?: string) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Probe live={live} updatedAt={updatedAt} />
        </QueryClientProvider>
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
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  return { requests, reading, show, wait, close };
}

test("an open document is read again while Harper works, once more when the work ends, and when the list reports a newer save", async () => {
  const { RESUME_RENDER_VERSION } = await import("@/lib/resumes/template");
  let revision = 1;
  const reader = await mountReader(
    () =>
      new Response(
        JSON.stringify({
          documentId: "doc-1",
          fileName: "이력서",
          kind: "resume",
          updatedAt: `saved-${revision}`,
          revision,
          format: "resume",
          resume: { language: "ko", basics: { name: "김하퍼" } },
          renderVersion: RESUME_RENDER_VERSION,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  try {
    await reader.show(false, "saved-1");
    await reader.wait(50);
    assert.deepEqual(reader.requests, ["/api/talent/documents/doc-1/content"], "the first read is the person opening it");
    assert.equal(reader.reading.current?.data?.revision, 1);
    assert.equal(reader.reading.current?.fresh, true);
    assert.equal(reader.reading.current?.failed, false);
    const first = reader.reading.current?.data;

    // Harper starts working: nothing is read at once, then the document is read again four seconds later.
    await reader.show(true, "saved-1");
    await reader.wait(300);
    assert.equal(reader.requests.length, 1);
    await reader.wait(4_000);
    assert.deepEqual(reader.requests.slice(1), ["/api/talent/documents/doc-1/content?refresh=1"]);
    assert.equal(reader.reading.current?.data, first, "content that did not change keeps its identity");

    // The work ends after one more save: one read brings it in without waiting for the next poll.
    revision = 2;
    await reader.show(false, "saved-1");
    await reader.wait(50);
    assert.equal(reader.requests.length, 3);
    assert.equal(reader.reading.current?.data?.revision, 2);

    // The list catching up to the save already on screen reads nothing; a save the page has not seen does.
    await reader.show(false, "saved-2");
    await reader.wait(50);
    assert.equal(reader.requests.length, 3);
    revision = 3;
    await reader.show(false, "saved-3");
    await reader.wait(50);
    assert.equal(reader.requests.length, 4);
    assert.equal(reader.reading.current?.data?.revision, 3);
  } finally {
    await reader.close();
  }
});

test("a document that is gone fails once and is not asked for again", async () => {
  const reader = await mountReader(
    () =>
      new Response(JSON.stringify({ error: "Document not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })
  );
  try {
    await reader.show(true);
    await reader.wait(300);
    assert.equal(reader.reading.current?.failed, true);
    assert.equal(reader.reading.current?.data, undefined);
    assert.equal(reader.requests.length, 1);
  } finally {
    await reader.close();
  }
});
