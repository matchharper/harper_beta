import type { Transition, Variants } from "motion/react";

/**
 * /career's motion, in one place. The curves and the three speeds match the CSS tokens in career-dots.css
 * (--career-dots-ease, --career-dots-ease-in-out, --career-dots-fast/base/slow), read from muse.ai's stylesheet:
 * things that enter ease out, things that move between two places ease in and out.
 */
export const DOTS_EASE_OUT = [0, 0, 0.2, 1] as const;
export const DOTS_EASE_IN_OUT = [0.4, 0, 0.2, 1] as const;
export const DOTS_DURATION = { fast: 0.12, base: 0.2, slow: 0.24 } as const;

export const dotsEnter: Transition = { duration: DOTS_DURATION.base, ease: DOTS_EASE_OUT };
export const dotsMove: Transition = { duration: DOTS_DURATION.slow, ease: DOTS_EASE_IN_OUT };
/** Small things that land on a surface: a reaction, a badge, a check. */
export const dotsPop: Transition = { type: "spring", stiffness: 520, damping: 26, mass: 0.7 };

/** A page or a block coming into the panel: 8px up while fading in, a quick fade out. */
export const dotsRise: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: dotsEnter },
  exit: { opacity: 0, transition: { duration: DOTS_DURATION.fast, ease: DOTS_EASE_OUT } },
};

/** A row leaving a list: it fades and closes its height so the rows below slide up. */
export const dotsCollapse: Variants = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: "auto", transition: dotsMove },
  exit: { opacity: 0, height: 0, transition: dotsMove },
};

/** Menus and popovers: a slight scale from their origin. */
export const dotsMenu: Variants = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: dotsEnter },
  exit: { opacity: 0, scale: 0.98, transition: { duration: DOTS_DURATION.fast, ease: DOTS_EASE_OUT } },
};
