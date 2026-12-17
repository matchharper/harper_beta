import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { CAREER_DOTS_PANEL_MIN_RATIO } from "@/store/useCareerWorkspaceUiStore";

/** The chat keeps at least this much room beside the panel. */
const MIN_CHAT_WIDTH = 360;
const KEY_STEP = 0.02;

type DragEnd = "panel" | "chat" | null;

/** Where a drag would close a column: the panel near the window's right edge, the chat near its left. */
const closeZone = (total: number) => ({
  panel: Math.max(160, total * 0.2),
  chat: Math.max(120, total * 0.1),
});

/**
 * The edge between theme B's chat and panel. Dragging it changes the panel's share of the two columns. The panel
 * stops at 45% and the chat at 360px; keep dragging past either stop toward the window edge and that column
 * closes (the panel leaves for the chat alone, the chat leaves for the panel alone). Moving back before letting
 * go brings it back. While dragging only CSS moves; the result is stored once, when the pointer lets go.
 */
export function CareerDotsPanelResizer({
  onResize,
  onClosePanel,
  onCloseChat,
}: {
  onResize: (ratio: number | null) => void;
  onClosePanel: () => void;
  onCloseChat: () => void;
}) {
  const t = useCareerT();

  const measure = (handle: HTMLElement) => {
    const column = handle.parentElement;
    const chat = column?.previousElementSibling;
    if (!column || !chat) return null;
    const left = chat.getBoundingClientRect().left;
    const right = column.getBoundingClientRect().right;
    const total = right - left;
    if (total <= 0) return null;
    const min = total * CAREER_DOTS_PANEL_MIN_RATIO;
    const max = Math.max(min, total - MIN_CHAT_WIDTH);
    return {
      left,
      right,
      total,
      width: column.getBoundingClientRect().width,
      clamp: (width: number) => Math.min(Math.max(width, min), max),
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const workspace = handle.closest<HTMLElement>(".career-workspace");
    const start = measure(handle);
    if (!workspace || !start) return;
    event.preventDefault();
    const zone = closeZone(start.total);
    // Keep the grab point's distance from the edge so the panel does not jump on the first move.
    const offset = start.width - (start.right - event.clientX);
    let width = start.width;
    let closing: DragEnd = null;
    // The width goes on the panel column, the one element that reads it: a custom property set on the workspace
    // restyles everything under it. Pointer moves come faster than frames, so it is written once a frame.
    const column = handle.closest<HTMLElement>(".career-right-column") ?? workspace;
    let frame = 0;
    const draw = () => {
      frame = 0;
      column.style.setProperty("--career-dots-panel-basis", `${width}px`);
      if (closing) workspace.dataset.careerPanelClosing = closing;
      else delete workspace.dataset.careerPanelClosing;
    };
    handle.setPointerCapture(event.pointerId);
    workspace.dataset.careerPanelResizing = "true";
    handle.dataset.resizing = "";
    const move = (moveEvent: PointerEvent) => {
      const wanted = start.right - moveEvent.clientX + offset;
      closing =
        start.right - moveEvent.clientX < zone.panel
          ? "panel"
          : moveEvent.clientX - start.left < zone.chat
            ? "chat"
            : null;
      width = start.clamp(wanted);
      if (!frame) frame = window.requestAnimationFrame(draw);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      delete workspace.dataset.careerPanelResizing;
      delete handle.dataset.resizing;
      if (frame) window.cancelAnimationFrame(frame);
      delete workspace.dataset.careerPanelClosing;
      column.style.removeProperty("--career-dots-panel-basis");
      if (closing === "panel") return onClosePanel();
      if (closing === "chat") return onCloseChat();
      onResize(width / start.total);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const current = measure(event.currentTarget);
    if (!current) return;
    event.preventDefault();
    const step = (event.key === "ArrowLeft" ? KEY_STEP : -KEY_STEP) * current.total;
    onResize(current.clamp(current.width + step) / current.total);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("career.workspace.resize_panel", "패널 너비 조절")}
      tabIndex={0}
      // A 16px grip astride the column's edge; its 2px line shows on hover, on focus and while dragged.
      className={cn(
        "absolute inset-y-0 -left-2 z-5 w-4 cursor-col-resize touch-none outline-none",
        "after:absolute after:inset-y-0 after:left-1.75 after:w-0.5 after:bg-transparent after:content-['']",
        "after:transition-colors after:duration-(--career-dots-base) after:ease-dots",
        "hover:after:bg-dots-border-heavy focus-visible:after:bg-dots-tertiary data-resizing:after:bg-dots-tertiary"
      )}
      onPointerDown={handlePointerDown}
      onDoubleClick={() => onResize(null)}
      onKeyDown={handleKeyDown}
    />
  );
}
