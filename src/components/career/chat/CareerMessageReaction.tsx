import { useState, type AnimationEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { DOTS_DURATION, DOTS_EASE_OUT, dotsPop } from "../dots/motion";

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
          className="career-dots-reaction"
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
            className="career-dots-reaction-pill"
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
              className="career-dots-reaction-burst"
              onAnimationEnd={endBurst}
            >
              <span>{reaction}</span>
              <span>{reaction}</span>
              <span>{reaction}</span>
            </span>
          ) : null}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}
