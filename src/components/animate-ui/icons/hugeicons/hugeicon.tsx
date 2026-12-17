import { createElement, type CSSProperties } from "react";
import type { IconSvgElement } from "@hugeicons/react";

/**
 * Any icon of @hugeicons/core-free-icons in the shape animate-ui's icons take, so DotsIcon draws it like the rest:
 *
 *   import { Archive02Icon } from "@hugeicons/core-free-icons";
 *   const Archive02 = hugeicon(Archive02Icon);
 *   <DotsIcon icon={Archive02} variant="tab" />
 *
 * It has no motion of its own; an icon that should move on hover is one of animate-ui's in this folder. Each
 * element's own stroke width is dropped so the one width DotsIcon sets on the svg reaches every line.
 */
export function hugeicon(data: IconSvgElement) {
  function Hugeicon({
    size = 24,
    className,
    style,
  }: {
    size?: number;
    className?: string;
    style?: CSSProperties;
    animateOnHover?: boolean;
  }) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        className={className}
        style={style}
      >
        {data.map(([tag, { key, strokeWidth: _strokeWidth, ...attributes }], index) =>
          createElement(tag, { key: String(key ?? index), ...attributes })
        )}
      </svg>
    );
  }
  return Hugeicon;
}
