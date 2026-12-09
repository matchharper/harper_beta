import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerPanelSize } from "@/store/useCareerWorkspaceUiStore";

const MIN_PANEL_WIDTH = 360;
/** The chat keeps at least this much room beside the panel. */
const MIN_CHAT_WIDTH = 440;
const KEY_STEP = 24;

type Props = {
  /** The custom property on .career-workspace that holds the width of the size in view. */
  variable: (size: CareerPanelSize) => string;
  onResize: (size: CareerPanelSize, width: number | null) => void;
};

/**
 * The right panel's left edge: drag it to change the panel width, double-click to go back to the default.
 * Widths run from the panel's left edge to the window edge, so theme A's right inset counts as panel.
 * Theme A's stylesheet marks detail pages with --career-panel-size: large; that size keeps its own width.
 * While dragging only the CSS variable moves; the width is stored once, when the pointer lets go.
 */
export function CareerPanelResizer({ variable, onResize }: Props) {
  const t = useCareerT();

  const measure = (handle: HTMLElement) => {
    const column = handle.parentElement;
    const body = column?.parentElement;
    const chat = column?.previousElementSibling;
    if (!column || !body || !chat) return null;
    const right = body.getBoundingClientRect().right;
    const width = right - column.getBoundingClientRect().left;
    // The chat column gives up exactly what the panel takes.
    const max = width + chat.getBoundingClientRect().width - MIN_CHAT_WIDTH;
    const size: CareerPanelSize =
      getComputedStyle(body).getPropertyValue("--career-panel-size").trim() === "large"
        ? "large"
        : "small";
    const clamp = (next: number) =>
      Math.round(Math.min(Math.max(next, MIN_PANEL_WIDTH), Math.max(MIN_PANEL_WIDTH, max)));
    return { right, width, size, clamp };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const workspace = handle.closest<HTMLElement>(".career-workspace");
    const start = measure(handle);
    if (!workspace || !start) return;
    event.preventDefault();
    const property = variable(start.size);
    let width = start.width;
    // The handle sits left of the panel edge: keep the grab point's distance so the panel does not jump.
    const offset = start.width - (start.right - event.clientX);
    handle.setPointerCapture(event.pointerId);
    workspace.dataset.careerPanelResizing = "true";
    const move = (moveEvent: PointerEvent) => {
      width = start.clamp(start.right - moveEvent.clientX + offset);
      workspace.style.setProperty(property, `${width}px`);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      onResize(start.size, width);
      delete workspace.dataset.careerPanelResizing;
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
    const step = event.key === "ArrowLeft" ? KEY_STEP : -KEY_STEP;
    onResize(current.size, current.clamp(current.width + step));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("career.workspace.resize_panel", "패널 너비 조절")}
      tabIndex={0}
      className="career-panel-resizer"
      onPointerDown={handlePointerDown}
      onDoubleClick={(event) => {
        const current = measure(event.currentTarget);
        if (current) onResize(current.size, null);
      }}
      onKeyDown={handleKeyDown}
    />
  );
}
