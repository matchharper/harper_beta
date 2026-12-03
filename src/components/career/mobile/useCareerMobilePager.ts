import { animate, useMotionValue } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEventCallback } from "@/hooks/useEventCallback";

const pages = ["home", "chat", "history"] as const;
export type CareerMobilePage = (typeof pages)[number];

type PageTransition = { from: CareerMobilePage; to: CareerMobilePage | null };
type Settlement = {
  target: CareerMobilePage;
  finished: boolean;
  stop?: () => void;
};

const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

const innerGestureSelector = [
  "[data-career-workspace-swipe-ignore]",
  "[role='dialog']",
  "[role='slider']",
  "[contenteditable]",
  "[draggable='true']",
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "label",
  "iframe",
  "[role='button']",
  "[role='tab']",
].join(",");

function ownsHorizontalGesture(target: Element, viewport: HTMLElement) {
  if (target.closest(innerGestureSelector)) return true;
  for (
    let node: Element | null = target;
    node && node !== viewport;
    node = node.parentElement
  ) {
    if (
      node.scrollWidth > node.clientWidth + 1 &&
      /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)
    ) return true;
  }
  return false;
}

export function useCareerMobilePager(
  page: CareerMobilePage | null,
  onNavigate: (next: CareerMobilePage) => void | Promise<boolean>
) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const position = useMotionValue(page ? pages.indexOf(page) : 0);
  const pageRef = useRef(page);
  const settlement = useRef<Settlement | null>(null);
  const [transition, setTransition] = useState<PageTransition | null>(null);
  const navigate = useEventCallback(onNavigate);

  useIsomorphicLayoutEffect(() => {
    pageRef.current = page;
    const current = settlement.current;
    if (current && current.target === page) {
      if (current.finished) {
        settlement.current = null;
        setTransition(null);
      }
      return;
    }
    current?.stop?.();
    settlement.current = null;
    setTransition(null);
    position.jump(page ? pages.indexOf(page) : 0);
  }, [page, position]);

  useEffect(() => () => settlement.current?.stop?.(), []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !page) return;
    const index = pages.indexOf(page);
    let touch: {
      id: number;
      x: number;
      y: number;
      time: number;
      width: number;
      horizontal: boolean;
      neighbor?: CareerMobilePage | null;
    } | null = null;

    const settle = (target: CareerMobilePage) => {
      settlement.current?.stop?.();
      const run: Settlement = { target, finished: false };
      settlement.current = run;
      const finish = () => {
        if (settlement.current !== run) return;
        run.finished = true;
        if (pageRef.current === target) {
          settlement.current = null;
          setTransition(null);
        }
      };
      const destination = pages.indexOf(target);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        position.jump(destination);
        finish();
      } else {
        const controls = animate(position, destination, {
          duration: 0.24,
          ease: [0.22, 1, 0.36, 1],
          onComplete: finish,
        });
        run.stop = () => controls.stop();
      }
      return run;
    };

    const start = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (touch?.horizontal) settle(page);
        touch = null;
        return;
      }
      if (
        settlement.current ||
        !(event.target instanceof Element) ||
        ownsHorizontalGesture(event.target, viewport) ||
        window.getSelection()?.isCollapsed === false
      ) return;
      const point = event.touches[0];
      const bounds = viewport.getBoundingClientRect();
      // Leave the screen edges available for the OS and browser back gesture.
      if (point.clientX - bounds.left < 18 || bounds.right - point.clientX < 18) return;
      touch = {
        id: point.identifier,
        x: point.clientX,
        y: point.clientY,
        time: event.timeStamp,
        width: bounds.width,
        horizontal: false,
      };
    };

    const move = (event: TouchEvent) => {
      if (!touch) return;
      const point = event.touches[0];
      if (event.touches.length !== 1 || point.identifier !== touch.id || !event.cancelable) {
        if (touch.horizontal) settle(page);
        touch = null;
        return;
      }
      const dx = point.clientX - touch.x;
      const x = Math.abs(dx);
      const y = Math.abs(point.clientY - touch.y);
      if (!touch.horizontal) {
        if (Math.max(x, y) < 10) return;
        if (y > x) {
          touch = null;
          return;
        }
        if (x < y * 1.3) return;
        touch.horizontal = true;
      }
      event.preventDefault();
      const travel = Math.max(-1, Math.min(1, -dx / touch.width));
      const neighbor = pages[index + Math.sign(travel)] ?? null;
      if (touch.neighbor !== neighbor) {
        touch.neighbor = neighbor;
        setTransition({ from: page, to: neighbor });
      }
      position.set(index + travel * (neighbor ? 1 : 0.15));
    };

    const end = (event: TouchEvent) => {
      const current = touch;
      touch = null;
      if (!current?.horizontal) return;
      const point = Array.from(event.changedTouches).find(
        (item) => item.identifier === current.id
      );
      if (event.cancelable) event.preventDefault();
      const dx = (point?.clientX ?? current.x) - current.x;
      const distance = Math.abs(dx);
      const elapsed = Math.max(1, event.timeStamp - current.time);
      const threshold = current.width * 0.4;
      const flick = distance >= 36 && distance / elapsed >= 0.55;
      const next =
        event.type === "touchend" && point && (distance >= threshold || flick)
          ? pages[index - Math.sign(dx)]
          : undefined;
      if (!next) {
        settle(page);
        return;
      }
      const run = settle(next);
      const rollback = () => {
        if (settlement.current === run) settle(page);
      };
      void Promise.resolve(navigate(next)).then((committed) => {
        if (committed === false) rollback();
      }, rollback);
    };

    viewport.addEventListener("touchstart", start, { passive: true });
    viewport.addEventListener("touchmove", move, { passive: false });
    viewport.addEventListener("touchend", end, { passive: false });
    viewport.addEventListener("touchcancel", end);
    return () => {
      viewport.removeEventListener("touchstart", start);
      viewport.removeEventListener("touchmove", move);
      viewport.removeEventListener("touchend", end);
      viewport.removeEventListener("touchcancel", end);
    };
  }, [navigate, page, position]);

  return { viewportRef, position, transition };
}
