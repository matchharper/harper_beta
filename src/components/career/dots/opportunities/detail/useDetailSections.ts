import { useLayoutEffect, useRef, useState } from "react";

/** The element whose scrolling moves `element`: theme B's panel on desktop; the page itself (null) elsewhere. */
function scrollParentOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

type Measured = { visible: string; active: string | null; stuck: boolean };

/**
 * What the sticky block of an opportunity's page needs to know about the page under it: which sections are on
 * screen at all (several draw themselves from their own requests and may turn out empty), which one the person is
 * reading, and whether the block has reached the top of the scroller. Read from the page as it is laid out, after
 * every scroll and every change of its content.
 */
export function useDetailSections(ids: readonly string[]) {
  const rootRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const key = ids.join("|");
  const [measured, setMeasured] = useState<Measured>({ visible: "", active: null, stuck: false });

  // Before paint, so the row of section links is there (or not) from the first frame.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const sticky = stickyRef.current;
    if (!root || !sticky) return;
    const scroller = scrollParentOf(root);
    const sectionIds = key ? key.split("|") : [];
    let frame = 0;

    const measure = () => {
      frame = 0;
      const stickyBox = sticky.getBoundingClientRect();
      const top = scroller ? scroller.getBoundingClientRect().top : 0;
      const line = stickyBox.bottom + 24;
      const visible: string[] = [];
      let active: string | null = null;
      for (const id of sectionIds) {
        const section = root.querySelector<HTMLElement>(`[data-detail-section="${id}"]`);
        if (!section || section.getClientRects().length === 0) continue;
        visible.push(id);
        if (section.getBoundingClientRect().top <= line) active = id;
      }
      // At the end of the page the last section may never reach the line: it is still the one being read.
      const atEnd = scroller
        ? scroller.scrollTop > 0 &&
          scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
        : window.scrollY > 0 &&
          window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const next: Measured = {
        visible: visible.join("|"),
        active: atEnd ? (visible.at(-1) ?? null) : (active ?? visible[0] ?? null),
        // Stuck once it reaches the scroller's top edge (it sits flush there, over the scroller's top padding).
        stuck: stickyBox.top <= top + 0.5,
      };
      setMeasured((current) =>
        current.visible === next.visible &&
        current.active === next.active &&
        current.stuck === next.stuck
          ? current
          : next
      );
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };

    measure();
    const target: EventTarget = scroller ?? window;
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [key]);

  const scrollTo = (id: string) => {
    const section = rootRef.current?.querySelector<HTMLElement>(`[data-detail-section="${id}"]`);
    section?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  return {
    rootRef,
    stickyRef,
    visible: measured.visible ? measured.visible.split("|") : [],
    active: measured.active,
    stuck: measured.stuck,
    scrollTo,
  };
}
