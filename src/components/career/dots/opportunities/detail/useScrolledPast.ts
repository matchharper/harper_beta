import { useEffect, useState, type RefObject } from "react";
import { careerPanelScroller } from "../../../careerPanelScroller";

/** Whether `target` has scrolled away above the top of what scrolls it (the panel; the page itself on a phone). */
export function useScrolledPast(target: RefObject<HTMLElement | null>) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const scroller = careerPanelScroller(element);
    const root = scroller && scroller !== document.scrollingElement ? scroller : null;
    const observer = new IntersectionObserver(
      ([entry]) => setPast(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0)),
      { root }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
  return past;
}
