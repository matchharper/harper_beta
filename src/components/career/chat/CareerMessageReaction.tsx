import { useState, type AnimationEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { DOTS_CHAT } from "../dots/dotsChat";
import { DOTS_DURATION, DOTS_EASE_OUT, dotsPop } from "../dots/motion";

/**
 * The pill: white on the lightest shadow, the emoji at 15px. It grows a little under the pointer and gives under a
 * press. `!` on the transition: theme A's rule for every button sits outside Tailwind's layer.
 */
const PILL = cn(
  "grid h-[26px] min-w-9 place-items-center rounded-full bg-white px-[9px] text-[15px] shadow-dots-1",
  DOTS_CHAT.emoji,
  "!transition-[scale] !duration-(--career-dots-fast) !ease-dots motion-reduce:!transition-none",
  "not-disabled:cursor-pointer not-disabled:hover:scale-106 not-disabled:active:scale-94 motion-reduce:hover:scale-100"
);

/** Three small copies float up from the pill, each its own way, a beat after the one before. */
const FLOAT = cn(
  "absolute bottom-[60%] left-1/2 opacity-0 animate-dots-reaction-float",
  DOTS_CHAT.emoji
);
const FLOATS = [
  "text-[13px] [--career-dots-float-x:-16px] [--career-dots-float-y:-32px] [--career-dots-float-turn:-14deg]",
  "text-[15px] [animation-delay:40ms] [--career-dots-float-x:3px] [--career-dots-float-y:-44px] [--career-dots-float-turn:6deg]",
  "text-[11px] [animation-delay:80ms] [--career-dots-float-x:18px] [--career-dots-float-y:-28px] [--career-dots-float-turn:16deg]",
];

/**
 * Theme B: the person's reaction to a message, a small white pill over the bubble's bottom edge (Harper's at the
 * right, their own at the left). It stays mounted in every bubble so it can tell a reaction that was already there
 * (drawn still) from one set or changed on this screen (pops in, with a few copies of the emoji floating up).
 */
export function CareerMessageReaction({
  reaction,
  isUser,
  onRemove,
}: {
  reaction: string | null;
  isUser: boolean;
  onRemove?: () => void;
}) {
  const t = useCareerT();
  const reducedMotion = useReducedMotion();
  const [shown, setShown] = useState(reaction);
  const [burst, setBurst] = useState(0);
  if (shown !== reaction) {
    setShown(reaction);
    setBurst(reaction ? burst + 1 : 0);
  }
  const endBurst = (event: AnimationEvent<HTMLSpanElement>) => {
    if (event.target === event.currentTarget.lastElementChild) setBurst(0);
  };

  return (
    <AnimatePresence initial={false}>
      {reaction ? (
        <motion.span
          key={reaction}
          data-career-message-reaction={isUser ? "user" : "assistant"}
          className={cn("absolute -bottom-[13px] z-1 block", isUser ? "left-3" : "right-3")}
          initial={reducedMotion ? false : { opacity: 0, scale: 0.4 }}
          animate={{ opacity: 1, scale: 1, transition: dotsPop }}
          exit={{
            opacity: 0,
            scale: reducedMotion ? 1 : 0.6,
            transition: { duration: DOTS_DURATION.fast, ease: DOTS_EASE_OUT },
          }}
        >
          <BareButton
            type="button"
            className={PILL}
            data-career-reaction-pill=""
            aria-label={`${reaction} ${t("career.dots.chat.reaction_remove", "반응 지우기")}`}
            disabled={!onRemove}
            onClick={onRemove}
          >
            <span aria-hidden="true">{reaction}</span>
          </BareButton>
          {burst > 0 ? (
            <span
              key={burst}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 motion-reduce:hidden"
              data-career-reaction-burst=""
              onAnimationEnd={endBurst}
            >
              {FLOATS.map((float) => (
                <span key={float} className={cn(FLOAT, float)}>
                  {reaction}
                </span>
              ))}
            </span>
          ) : null}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}
