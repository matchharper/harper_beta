import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { MessagesProvider } from "@/i18n/useMessage";
import type { EvaluatedRole } from "@/lib/career/matching/evaluatedOptions.server";
import { RolesTable } from "./EvaluatedOptions";

const role = (id: string, title: string, company: string): EvaluatedRole => ({
  roleId: id, title, companyName: company, companyLogoUrl: null, companyWorkspaceId: `company-${company}`, companyDbId: null,
  companyFoundedYear: null, companyHeadcount: null, companyNames: null, location: "Seoul", countryCode: "KR", postedAt: null,
  recommended: false, feedback: null,
});

test("a company's postings sit under its best one behind 외 N개, and open on a click", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/career/history" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element, Node: dom.window.Node, Event: dom.window.Event, MouseEvent: dom.window.MouseEvent, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.after(() => {
    dom.window.close();
    for (const [key, descriptor] of previous) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
  });
  // The list's order is the score: Toss leads with its best posting, Kakao comes second though a Toss posting is third.
  const rows = [role("t1", "ML Engineer", "Toss"), role("k1", "AI Engineer", "Kakao"), role("t2", "Data Engineer", "Toss"),
    role("t3", "Backend Engineer", "Toss")];
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => root.render(<RouterContext.Provider value={{ locale: "ko", query: {} } as NextRouter}><MessagesProvider locale="ko">
    <RolesTable rows={rows} showStatus={false} onOpen={() => {}} onLike={() => {}} />
  </MessagesProvider></RouterContext.Provider>));
  const titles = () => [...dom.window.document.querySelectorAll("tbody tr")].map((row) => row.textContent?.replace(/\s+/g, " ").trim() ?? "");
  const shown = titles();
  assert.equal(shown.length, 3);
  assert.match(shown[0], /ML Engineer/);
  assert.match(shown[1], /외 2개/);
  assert.match(shown[2], /AI Engineer/);
  assert.ok(!shown.some((line) => /Data Engineer|Backend Engineer/.test(line)));
  const toggle = dom.window.document.querySelector("button[aria-expanded]") as HTMLButtonElement;
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  await act(async () => { toggle.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const opened = titles();
  assert.equal(opened.length, 5);
  assert.match(opened[1], /접기/);
  assert.match(opened[2], /Data Engineer/);
  assert.match(opened[3], /Backend Engineer/);
  // The other postings leave the company to the one above them.
  assert.doesNotMatch(opened[2], /Toss/);
  assert.match(opened[4], /AI Engineer/);
  // One company reads as one block: no line inside it, one after its last row.
  const lines = [...dom.window.document.querySelectorAll("tbody tr")].map((row) => row.className.includes("border-b-0"));
  assert.deepEqual(lines, [true, true, true, false, false]);
  await act(async () => root.unmount());
});
