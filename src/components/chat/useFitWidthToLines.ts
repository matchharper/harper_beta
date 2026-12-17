import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Whatever lays itself out (a card, a button, a table, code, a picture) keeps the bubble at its usual width. */
const LAID_OUT = new Set(["flex", "inline-flex", "grid", "inline-grid", "inline-block", "table", "inline-table"]);
const SKIP = "table, pre, hr, img, svg, video, iframe, canvas, button, input, textarea";

type Fitter = {
  /** Puts the bubble back at its usual width (a write). */
  reset: () => void;
  /** The width its longest line needs, or null to leave it as it is (reads only). */
  measure: () => number | null;
  apply: (width: number | null) => void;
};

/**
 * Fits bubbles together: every write that undoes the last fit first, then every read, then every write. Done one
 * bubble at a time, each bubble's read would lay the page out again after the last one's write.
 */
function fitAll(fitters: Iterable<Fitter>) {
  const list = [...fitters];
  for (const fitter of list) fitter.reset();
  const widths = list.map((fitter) => fitter.measure());
  list.forEach((fitter, index) => fitter.apply(widths[index]));
}

/** One observer per chat: when its width changes, every bubble in it is fitted again in one frame. */
const chats = new WeakMap<Element, { fitters: Set<Fitter>; observer: ResizeObserver }>();

function watchChat(chat: Element, fitter: Fitter) {
  let entry = chats.get(chat);
  if (!entry) {
    let frame = 0;
    let last = -1;
    const fitters = new Set<Fitter>();
    const observer = new ResizeObserver(([change]) => {
      const width = change.contentRect.width;
      if (width === last) return;
      last = width;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitAll(fitters));
    });
    observer.observe(chat);
    entry = { fitters, observer };
    chats.set(chat, entry);
  }
  entry.fitters.add(fitter);
  const current = entry;
  return () => {
    current.fitters.delete(fitter);
    if (current.fitters.size) return;
    current.observer.disconnect();
    chats.delete(chat);
  };
}

/**
 * Narrows a bubble of wrapped text to its longest line. A box that holds wrapped text takes all the width it may grow
 * to (CSS sizes it before it breaks the lines), so a message whose lines break early still spans the column. When its
 * words change this measures the right edge of every line of them (`[data-chat-message-text]`, or the whole bubble)
 * and sets the bubble's width to the widest, plus its padding; when the chat's width changes, every bubble in it is
 * measured again together. A bubble whose words hold anything that lays itself out is left as it is; what floats over
 * it (a reaction) is not measured.
 */
export function useFitWidthToLines(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  // The words last fitted: a render that did not change them (most renders) measures nothing.
  const fittedText = useRef<string | null>(null);
  const fitter = useRef<Fitter | null>(null);
  if (!fitter.current) {
    fitter.current = {
      reset: () => {
        if (ref.current) ref.current.style.width = "";
      },
      measure: () => {
        const bubble = ref.current;
        if (!bubble) return null;
        const page = bubble.ownerDocument;
        const view = page.defaultView;
        // A page without layout (a test's DOM) has nothing to measure.
        if (!view?.getComputedStyle || !view.NodeFilter || !page.createRange) return null;
        const styleOf = (element: Element) => view.getComputedStyle(element);
        const words = bubble.querySelector("[data-chat-message-text]") ?? bubble;
        const floating: Element[] = [];
        for (const element of words.querySelectorAll("*")) {
          if (floating.some((parent) => parent.contains(element))) continue;
          const style = styleOf(element);
          if (style.position === "absolute" || style.position === "fixed") floating.push(element);
          else if (element.matches(SKIP) || LAID_OUT.has(style.display)) return null;
        }
        const range = page.createRange();
        if (typeof range.getClientRects !== "function") return null;
        let right = -Infinity;
        const walker = page.createTreeWalker(words, view.NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim() || floating.some((parent) => parent.contains(node))) continue;
          // Words in an inline element (code, a link) end at that element's own padding and border.
          const parent = node.parentElement;
          let rects: DOMRectList;
          if (parent && parent !== words && styleOf(parent).display === "inline") rects = parent.getClientRects();
          else {
            range.selectNodeContents(node);
            rects = range.getClientRects();
          }
          for (const rect of rects) if (rect.width > 0) right = Math.max(right, rect.right);
        }
        if (!Number.isFinite(right)) return null;
        const box = bubble.getBoundingClientRect();
        const style = styleOf(bubble);
        // 1px to spare, so rounding never pushes the last word of the longest line onto a new one.
        const width = Math.ceil(right - box.left + parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth)) + 1;
        return width < box.width - 1 ? width : null;
      },
      apply: (width) => {
        if (ref.current && width != null) ref.current.style.width = `${width}px`;
      },
    };
  }

  // After a render whose words changed (a reply still streaming changes only its own bubble).
  useLayoutEffect(() => {
    const bubble = ref.current;
    if (!bubble) return;
    if (!enabled) {
      if (fittedText.current !== null) bubble.style.width = "";
      fittedText.current = null;
      return;
    }
    const text = (bubble.querySelector("[data-chat-message-text]") ?? bubble).textContent ?? "";
    if (text === fittedText.current) return;
    fittedText.current = text;
    fitAll([fitter.current!]);
  });

  // The chat's width: the bubble may grow to a share of it, so its lines break elsewhere when it changes.
  useEffect(() => {
    const bubble = ref.current;
    const own = fitter.current;
    if (!enabled || !bubble || !own || typeof ResizeObserver === "undefined") return;
    const chat = bubble.closest("[data-career-timeline]") ?? bubble.ownerDocument.documentElement;
    const stop = watchChat(chat, own);
    return () => {
      stop();
      bubble.style.width = "";
      fittedText.current = null;
    };
  }, [enabled, ref]);
}
