"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const PanelPageContext = createContext<HTMLElement | null>(null);

/**
 * A place inside a scrolling panel or sheet where something in it can open as a page of its own (a form's resume).
 * Put it straight inside the scroller: while a page is open, its siblings there are hidden, not unmounted
 * (career-dots.css), so what was typed in them stays.
 */
export function CareerPanelPageHost({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  // The scroller says when a page is open (`data-career-panel-page-open`), so the rule that hides the rest names it
  // directly; a `:has()` with no subject of its own would be tested against every element on every change.
  useLayoutEffect(() => {
    const scroller = host?.parentElement;
    if (!host || !scroller || typeof MutationObserver === "undefined") return;
    const mark = () => {
      if (host.childNodes.length) scroller.setAttribute("data-career-panel-page-open", "");
      else scroller.removeAttribute("data-career-panel-page-open");
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(host, { childList: true });
    return () => {
      observer.disconnect();
      scroller.removeAttribute("data-career-panel-page-open");
    };
  }, [host]);
  return (
    <PanelPageContext.Provider value={host}>
      {children}
      <div ref={setHost} data-career-panel-page="" />
    </PanelPageContext.Provider>
  );
}

/** The panel this stands in, if it can hold a page. */
export const useCareerPanelPage = () => useContext(PanelPageContext);

export function panelScroller(node: HTMLElement | null) {
  for (let parent = node?.parentElement ?? null; parent; parent = parent.parentElement)
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  return null;
}

/**
 * The page over the panel's own content: it starts at its top, and the panel comes back where it was scrolled.
 * Escape goes back one step (out of a line being typed, then out of the page) and leaves the panel open.
 */
export function CareerPanelPage({ host, label, onBack, children }: {
  host: HTMLElement;
  label: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  // Read while drawing: once the page is in, what it hides no longer has its height.
  const [before] = useState(() => panelScroller(host)?.scrollTop ?? 0);
  const back = useRef(onBack);
  useLayoutEffect(() => {
    back.current = onBack;
  });
  useLayoutEffect(() => {
    const scroller = panelScroller(host);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (scroller) scroller.scrollTop = 0;
    page.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      // Before the panel or the sheet under it reads the key as its own.
      event.preventDefault();
      if (!(document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable)) back.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      // After the page has left the panel and what it hid has its height again.
      queueMicrotask(() => {
        if (page.current) return;
        if (scroller) scroller.scrollTop = before;
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      });
    };
  }, [host, before]);
  return createPortal(
    <div ref={page} role="region" aria-label={label} tabIndex={-1} className="career-panel-page">
      {children}
    </div>,
    host
  );
}
