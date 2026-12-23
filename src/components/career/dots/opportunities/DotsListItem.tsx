import { motion, useReducedMotion, type Variants } from "motion/react";
import { useMemo, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DOTS_DURATION, DOTS_EASE_OUT, dotsCollapse, dotsEnter, dotsMove, dotsRise } from "../motion";
import { leftByKeeping } from "./keptNotice";

/** Cards entering together come in one after another: this far apart, and only the first few. */
const STAGGER_SECONDS = 0.04;
const STAGGERED_ITEMS = 8;

/** A card: rises into place when the list opens, closes its height when it is answered (slides right when saved). */
const riseIn: Variants = {
  initial: dotsRise.initial,
  animate: (index: number) => ({
    opacity: 1,
    y: 0,
    transition: { ...dotsEnter, delay: index < STAGGERED_ITEMS ? index * STAGGER_SECONDS : 0 },
  }),
  exit: dotsCollapse.exit,
};

/** With reduced motion an item is simply there, then gone. */
const still: Variants = { exit: { opacity: 0, transition: { duration: 0 } } };

/** A saved item goes the way it went: it slides out to the right (toward where it is kept), then its height closes. */
const keptExit = {
  opacity: 0,
  x: 64,
  height: 0,
  transition: {
    x: { duration: DOTS_DURATION.slow, ease: DOTS_EASE_OUT },
    opacity: { duration: DOTS_DURATION.slow, ease: DOTS_EASE_OUT },
    height: { ...dotsMove, delay: DOTS_DURATION.base },
  },
};

/**
 * One item of an opportunity list inside an AnimatePresence. Its height closes when it leaves, so what is below
 * slides up; spacing between items belongs inside the item (the card's margin, the row's padding) so it closes too.
 */
export function DotsListItem({
  enter,
  index = 0,
  opportunityId,
  className,
  children,
}: {
  /** rise: a card coming into the page. open: a row joining a list that is already showing. */
  enter: "rise" | "open";
  /** Position in the list, for the stagger of `rise`. */
  index?: number;
  /** Lets the list scroll back to this item after its page closes. */
  opportunityId?: string;
  className?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  // The exit is read when the item leaves, after the save that removed it marked it kept.
  const variants = useMemo<Variants>(() => {
    if (reduced) return still;
    const base = enter === "rise" ? riseIn : dotsCollapse;
    return {
      ...base,
      exit: () => (leftByKeeping(opportunityId) ? keptExit : base.exit),
    } as Variants;
  }, [enter, opportunityId, reduced]);
  return (
    <motion.li
      // It clips while its height opens or closes; the clip reaches 16px past the content on each side, so a hover fill
      // that rounds out past the text's edge (the ⋯ button) is not cut. `!`: career-floating-sky.css zeroes the margin of opportunity
      // rows in the right column (career-floating-sky.css, outside Tailwind's layer).
      className={cn("!-mx-4 overflow-hidden px-4", className)}
      data-opportunity-id={opportunityId}
      variants={variants}
      custom={index}
      initial={reduced ? false : "initial"}
      animate="animate"
      exit="exit"
    >
      {children}
    </motion.li>
  );
}
